// Staff Kanban: the Firestore / Storage data layer behind kanban-page.js.
//
// Collections (see kanban-staff-board/REQUIREMENTS.md §12 and the matching
// blocks in ../../firestore.rules / ../../storage.rules):
//   kanbanTasks/{PH-n}                 one ticket, in full; the doc id is its key
//   kanbanCards/{PH-n}                 the light copy the board reads: only what a
//                                      card shows (core.cardOf). Written in the
//                                      same batch as its ticket, by every writer
//   kanbanTasks/{PH-n}/comments/{id}   comments (rich HTML + plain text)
//   kanbanTasks/{PH-n}/activity/{id}   append-only log: moves, hand-offs, flags
//   kanbanCounters/main                nextNumber, taken in a transaction
//   kanbanSettings/main                field settings, tester, current release
//   kanbanSprints/{id}                 name, start, end
//   kanbanPerfEvents/{id}              what the monthly summary counts; written by the server only (functions/kanban-perf.js)
//   kanbanNotifications/{id}           written by the fan-out trigger (functions/kanban-notify.js); read by kanban-bell.js
//   memberDirectory/{email}            names and photos of every member,
//                                      kept by functions/index.js (the full
//                                      consoleUsers list is admin-only)
//   Storage kanban/{PH-n}/…            screenshots, recordings, attachments
//
// Loading (KB §13 performance): the cards of every open ticket, of the 300
// most recently closed, and — when a release is picked — of everything in that
// release. All single-field queries, so no composite index is needed. The full
// ticket (description, links, attachments) is read when its modal opens. While
// kanbanCards is behind kanbanTasks (before the server's backfill has run) the
// board reads kanbanTasks, so no ticket ever disappears.
import {
  collection, doc, getDoc, getDocs, updateDoc, onSnapshot, query, where, orderBy, limit,
  serverTimestamp, writeBatch, runTransaction, increment, deleteField, getCountFromServer, arrayUnion, arrayRemove,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { ref as storageRef, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-storage.js";
import {
  searchTokens, htmlToText, mentionsIn, keyOf, keyNumber, normaliseSettings, queryToken,
  cardOf, cardPatchOf, externaliseInlineImages, dataUriParts, decodeCriteria, encodeCriteria, acCounts, linkChanges, inverseOf,
  setPersonAliases, normNeedsWork, reactionToggle,
} from "./kanban-core.js";

export const CLOSED_LIMIT = 300;
export const SERVER_SEARCH_LIMIT = 200;

// Firestore Timestamp | Date | ISO string | millis → ISO string ("" if none).
export function isoOf(v) {
  if (!v) return "";
  if (typeof v === "string") return v;
  if (typeof v.toDate === "function") return v.toDate().toISOString();
  if (typeof v.toMillis === "function") return new Date(v.toMillis()).toISOString();
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "number") return new Date(v).toISOString();
  return "";
}

// A stored task as the page uses it (the prototype's shape).
export function taskFromDoc(id, d) {
  return {
    key: id,
    number: typeof d.number === "number" ? d.number : keyNumber(id),
    type: d.type || "task",
    title: d.title || "",
    description: d.description || "",
    descriptionText: d.descriptionText || "",
    status: d.status || "backlog",
    resolution: d.resolution || null,
    rank: typeof d.rank === "number" ? d.rank : 0,
    assignee: d.assignee || "",
    previousAssignee: d.previousAssignee || "",
    reporter: d.reporter || "",
    release: d.release || "",
    sprint: d.sprint || "",
    project: d.project || "",
    interfaceId: d.interfaceId || "",
    estimate: typeof d.estimate === "number" ? d.estimate : "",
    logged: typeof d.logged === "number" ? d.logged : 0,
    priority: d.priority || "",
    due: d.due || "",
    labels: Array.isArray(d.labels) ? d.labels : [],
    epic: d.epic || "",
    links: Array.isArray(d.links) ? d.links : [],
    // An admin's unlock of a locked ticket (yrjTyVBTfy09asCsoxqN); the server clears it.
    lockOverride: d.lockOverride && typeof d.lockOverride === "object" ? d.lockOverride : null,
    // The question bank's review ticket (KB-TASK-12b): written by the server only.
    questionReview: d.questionReview && typeof d.questionReview === "object" ? d.questionReview : null,
    flagged: !!d.flagged,
    needsMoreWork: normNeedsWork(d.needsMoreWork),
    reactions: d.reactions && typeof d.reactions === "object" ? d.reactions : {},
    watchers: Array.isArray(d.watchers) ? d.watchers : [],
    attachments: Array.isArray(d.attachments) ? d.attachments : [],
    acceptanceCriteria: decodeCriteria(d.acceptanceCriteria),
    acTotal: Array.isArray(d.acceptanceCriteria) ? acCounts(d.acceptanceCriteria).total : Number.isInteger(d.acTotal) ? d.acTotal : 0,
    acDone: Array.isArray(d.acceptanceCriteria) ? acCounts(d.acceptanceCriteria).done : Number.isInteger(d.acDone) ? d.acDone : 0,
    attachmentCount: Array.isArray(d.attachments) ? d.attachments.length : typeof d.attachmentCount === "number" ? d.attachmentCount : 0,
    commentCount: typeof d.commentCount === "number" ? d.commentCount : 0,
    // Send to Agent (KB-AGENT-1): written by the server only.
    ...(Array.isArray(d.agentTickets) ? { agentTickets: d.agentTickets.filter((x) => x && typeof x.id === "string") } : {}),
    ...(Number.isInteger(d.agentTotal) && d.agentTotal > 0 ? { agentTotal: d.agentTotal, agentDone: Number.isInteger(d.agentDone) ? d.agentDone : 0 } : {}),
    created: isoOf(d.createdAt),
    createdBy: d.createdBy || "",
    updated: isoOf(d.updatedAt),
    closedAt: isoOf(d.closedAt),
  };
}

// Derived fields every write that touches their sources must refresh.
export function derivedFields(t) {
  const descriptionText = htmlToText(t.description || "").slice(0, 20000);
  return {
    descriptionText,
    mentions: mentionsIn(t.description || ""),
    searchTokens: searchTokens({ key: t.key, title: t.title, labels: t.labels, descriptionText }),
  };
}
const DERIVED_FROM = ["title", "description", "labels"];

// The fields of a task that are stored as they are.
export const STORED_FIELDS = ["type", "title", "description", "status", "resolution", "rank", "assignee", "previousAssignee", "reporter", "release", "sprint", "project", "estimate", "logged", "priority", "due", "labels", "epic", "links", "flagged", "attachments", "acceptanceCriteria", "watchers", "needsMoreWork", "passRating"];

// backfill: asks the server to fill kanbanCards from kanbanTasks (idempotent).
export function createStore({ db, storage, me, backfill = null, onChange = () => {}, onError = () => {} }) {
  const tasks = new Map();       // key -> card (open + closed + release): the board
  const extra = new Map();       // key -> task fetched on demand: never on the board
  const full = new Map();        // key -> the full ticket, as last read or saved
  const texts = new Map();       // key -> description text, from the server's search hits
  const sources = new Map();     // key -> Set of listener names that hold it
  let boardColl = "kanbanCards"; // "kanbanTasks" while the cards are behind
  const state = {
    tasks, extra, texts, settings: normaliseSettings(null), settingsLoaded: false, sprints: [], members: [], membersLoaded: false,
    ready: { open: false, closed: false }, rev: 0, doneTotal: null,
  };
  const unsubs = [];
  let releaseUnsub = null, releaseWatched = "";
  const changed = (what) => { try { onChange(what); } catch (e) { onError(e); } };

  // state.rev counts changes to what the board holds, so the page can keep
  // derived lists (every ticket as an array) until it moves.
  const bump = () => { state.rev++; };
  function hold(name, id, data) {
    tasks.set(id, taskFromDoc(id, data));
    if (!sources.has(id)) sources.set(id, new Set());
    sources.get(id).add(name);
  }
  function release(name, id) {
    const set = sources.get(id);
    if (!set || !set.has(name)) return;
    set.delete(name);
    if (!set.size) { sources.delete(id); tasks.delete(id); }
  }
  // A listener's first snapshot is the whole result: whatever it held before
  // and isn't in it any more goes. After that only the changed documents arrive.
  function absorb(name, snap) {
    const seen = new Set();
    snap.forEach((d) => { seen.add(d.id); hold(name, d.id, d.data({ serverTimestamps: "estimate" })); });
    for (const [key, set] of [...sources]) if (set.has(name) && !seen.has(key)) release(name, key);
    bump();
  }
  function absorbChanges(name, snap) {
    for (const ch of snap.docChanges()) {
      if (ch.type === "removed") release(name, ch.doc.id);
      else hold(name, ch.doc.id, ch.doc.data({ serverTimestamps: "estimate" }));
    }
    bump();
  }
  // Tickets fetched on demand (an epic's children, a linked ticket, a search
  // hit) are kept beside the board's own, so they can be named and opened
  // without appearing in its columns.
  function pin(list) { for (const t of list) if (!tasks.has(t.key)) extra.set(t.key, t); bump(); }
  const get = (key) => tasks.get(key) || extra.get(key) || null;

  const tasksRef = collection(db, "kanbanTasks");
  const cardsRef = collection(db, "kanbanCards");
  const boardRef = () => collection(db, boardColl);
  const cardDoc = (key) => doc(db, "kanbanCards", key);
  const listen = (name, q, after) => {
    let first = true;
    return onSnapshot(q, (snap) => {
      const moved = !first && (name === "open" || name === "closed") && snap.docChanges().some((c) => c.type !== "modified");
      if (first) absorb(name, snap); else absorbChanges(name, snap);
      if ((name === "closed" && first) || moved) refreshDoneTotal();
      first = false;
      if (after) after();
      changed("tasks");
    }, (err) => onError(err));
  };
  // The Done column's total: a count() query, asked again only when a ticket
  // enters or leaves Done, never on every snapshot.
  let doneTimer = 0;
  function refreshDoneTotal() {
    clearTimeout(doneTimer);
    doneTimer = setTimeout(async () => {
      try {
        const n = await countOf(query(boardRef(), where("open", "==", false)));
        if (n !== state.doneTotal) { state.doneTotal = n; changed("tasks"); }
      } catch (e) { /* the loaded cards still count */ }
    }, 250);
  }

  // The board's two listeners (open tickets, the latest closed), on the cards
  // or, while they are behind, on the tickets.
  let boardUnsubs = [], stopped = false;
  function listenBoard() {
    boardUnsubs.splice(0).forEach((u) => u());
    boardUnsubs.push(listen("open", query(boardRef(), where("open", "==", true)), () => { state.ready.open = true; }));
    boardUnsubs.push(listen("closed", query(boardRef(), orderBy("closedAt", "desc"), limit(CLOSED_LIMIT)), () => { state.ready.closed = true; }));
    if (releaseWatched) { const r = releaseWatched; releaseWatched = ""; watchRelease(r); }
  }
  const countOf = async (ref) => (await getCountFromServer(ref)).data().count;
  // (the two counts are asked for together: the board waits on one round trip, not two)
  const cardsBehind = async () => { const [cards, tasks] = await Promise.all([countOf(cardsRef), countOf(tasksRef)]); return cards < tasks; };
  // Which collection the board reads. Behind: read the tickets, ask the server
  // to fill the cards, and move to them when they have caught up.
  async function chooseBoard() {
    // The cards are listened to at once: the local cache answers before the network does, and the
    // two counts below (a server round trip) no longer stand between opening the page and its cards.
    boardColl = "kanbanCards";
    listenBoard();
    let behind = false;
    // A count that can't be read (offline, a dropped connection) says nothing about the cards: stay on them.
    // Reading every open ticket in full instead is the costly path, for the one case the cards are known behind.
    try { behind = await cardsBehind(); } catch (e) { behind = false; }
    if (!behind || stopped) return;
    boardColl = "kanbanTasks";
    listenBoard();
    changed("tasks");
    if (!backfill) return;
    try {
      await backfill();
      if (!stopped && !(await cardsBehind()) && !stopped) { boardColl = "kanbanCards"; listenBoard(); changed("tasks"); }
    } catch (e) { console.warn("staff kanban: card backfill:", e); }
  }

  function start() {
    unsubs.push(() => boardUnsubs.splice(0).forEach((u) => u()));
    chooseBoard();
    unsubs.push(onSnapshot(doc(db, "kanbanSettings", "main"), (s) => {
      state.settings = normaliseSettings(s.exists() ? s.data() : null);
      state.settingsLoaded = true;
      changed("settings");
    }, onError));
    unsubs.push(onSnapshot(collection(db, "kanbanSprints"), (snap) => {
      state.sprints = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.start || "").localeCompare(String(b.start || "")));
      changed("sprints");
    }, onError));
    // A second sign-in address of the same person (consoleConfig/identity,
    // written only by scripts/set-owner-claim.js): folded into its person
    // everywhere kanban-core's canonicalEmail() is used. No address lives in
    // the code; a refusal or a missing doc simply means no aliases.
    unsubs.push(onSnapshot(doc(db, "consoleConfig", "identity"), (snap) => {
      setPersonAliases(snap.exists() ? (snap.data() || {}).personAliases : null);
      changed("members");
    }, () => { /* not readable: no aliases */ }));
    unsubs.push(onSnapshot(collection(db, "memberDirectory"), (snap) => {
      state.members = snap.docs.map((d) => ({ email: d.id, ...d.data() })).filter((m) => !m.disabled);
      state.membersLoaded = true;
      changed("members");
    }, onError));
  }
  function stop() { stopped = true; for (const w of warm.values()) w(); unsubs.splice(0).forEach((u) => u()); if (releaseUnsub) releaseUnsub(); releaseUnsub = null; releaseWatched = ""; }

  // Every ticket of one release, closed ones included (the board's Release filter).
  function watchRelease(releaseId) {
    if (releaseId === releaseWatched) return;
    if (releaseUnsub) { releaseUnsub(); releaseUnsub = null; absorb("release", { forEach() {} }); }
    releaseWatched = releaseId || "";
    if (releaseId) releaseUnsub = listen("release", query(boardRef(), where("release", "==", releaseId)));
  }

  // ── Reads on demand ──────────────────────────────────────────────────
  // The full ticket, read fresh: what the board holds is only its card.
  // A save shows at once (updateTask) and may read the ticket before it commits; until the
  // commit is on its way, a read from the server would hand back the ticket without that save.
  // `sending` holds such patches, and every read lays them over what the server said.
  const sending = new Map();     // key -> [patch, …] not yet handed to a commit
  const withCount = (t, p) => ({
    ...t, ...p,
    ...("attachments" in p ? { attachmentCount: (p.attachments || []).length } : {}),
    ...("acceptanceCriteria" in p ? { acTotal: acCounts(p.acceptanceCriteria).total, acDone: acCounts(p.acceptanceCriteria).done } : {}),
  });
  async function readTask(key) {
    const s = await getDoc(doc(db, "kanbanTasks", key));
    return s.exists() ? taskFromDoc(s.id, s.data()) : null;
  }
  const cardStamp = (key) => { const c = tasks.get(key); return c ? c.updated || "" : null; };
  const readWith = new Map();    // key -> its card's stamp when the full copy was asked for
  async function fetchTask(key) {
    // (the stamp is taken before the read: a write that lands while it is in flight moves the card on)
    const stamp0 = cardStamp(key);
    let t = await readTask(key);
    if (!t) { full.delete(key); readWith.delete(key); return null; }
    for (const p of sending.get(key) || []) t = withCount(t, p);
    full.set(key, t);
    if (stamp0 == null) readWith.delete(key); else readWith.set(key, stamp0);
    pin([t]);
    return t;
  }
  // The full ticket the page already holds, when it is still the ticket as it stands: every
  // save writes the ticket's card too (stamped with the time of the write), and the card is
  // live. So a copy read while the card carried the stamp it carries now has not been
  // written to since. Null when there is no such copy, the card has moved on, or a save of
  // this browser's own is still on its way.
  function current(key) {
    const f = full.get(key);
    return f && readWith.has(key) && readWith.get(key) === cardStamp(key) && !(sending.get(key) || []).length ? f : null;
  }
  // A ticket's comments and activity, asked for as soon as it is being opened, so they are
  // read alongside the ticket itself and not after it. The modal's own listeners join these
  // (one query, one read); they are let go a little later.
  const warm = new Map();
  function warmThread(key) {
    if (!key || warm.has(key) || stopped) return;
    const offs = ["comments", "activity"].map((sub) => onSnapshot(collection(db, "kanbanTasks", key, sub), () => {}, () => {}));
    const timer = setTimeout(() => off(), 20000);
    const off = () => { clearTimeout(timer); warm.delete(key); offs.forEach((u) => { try { u(); } catch (e) { /* already gone */ } }); };
    warm.set(key, off);
  }
  // A ticket's full record as the page last read or saved it (else the card).
  const getFull = (key) => full.get(key) || get(key);
  async function fetchChildren(epicKey) {
    const snap = await getDocs(query(boardRef(), where("epic", "==", epicKey)));
    const list = snap.docs.map((d) => taskFromDoc(d.id, d.data()));
    pin(list);
    return list;
  }
  // KB-TASK-6: one array-contains query on searchTokens, capped; the page
  // ranks the result together with what it already holds.
  // The query is on one word of what was typed, so typing on (or back) often asks for the word just asked for.
  // An answer is reused for a minute: each one reads up to 200 whole tickets.
  const SEARCH_REUSE_MS = 60000;
  const searched = new Map();
  function searchServer(q) {
    const token = queryToken(q);
    if (!token) return Promise.resolve([]);
    const hit = searched.get(token);
    if (hit && Date.now() - hit.at < SEARCH_REUSE_MS) return hit.p;
    const p = (async () => {
      const snap = await getDocs(query(tasksRef, where("searchTokens", "array-contains", token), limit(SERVER_SEARCH_LIMIT)));
      const list = snap.docs.map((d) => taskFromDoc(d.id, d.data()));
      for (const t of list) texts.set(t.key, t.descriptionText);
      pin(list);
      return list;
    })();
    searched.set(token, { p, at: Date.now() });
    p.catch(() => { if (searched.get(token) && searched.get(token).p === p) searched.delete(token); });
    if (searched.size > 200) searched.delete(searched.keys().next().value);
    return p;
  }
  function watchComments(key, cb) {
    return onSnapshot(collection(db, "kanbanTasks", key, "comments"), (snap) => {
      cb(snap.docs.map((d) => { const x = d.data({ serverTimestamps: "estimate" }); return { id: d.id, author: x.author, html: x.html || "", text: x.text || "", at: isoOf(x.at), edited: !!x.editedAt, voice: x.via === "voice", reactions: x.reactions || {} }; }));
    }, onError);
  }
  // A ticket's activity log read once, newest first: the newest `max` lines, or all of them
  // (max 0). The staff summary card (KB-LANE-2) reads a person's tickets this way.
  async function readActivity(key, max = 0) {
    const ref = collection(db, "kanbanTasks", key, "activity");
    const snap = await getDocs(max ? query(ref, orderBy("at", "desc"), limit(max)) : ref);
    return snap.docs.map((d) => { const x = d.data({ serverTimestamps: "estimate" }); return { id: d.id, who: x.who, text: x.text || "", at: isoOf(x.at) }; });
  }
  function watchActivity(key, cb) {
    return onSnapshot(collection(db, "kanbanTasks", key, "activity"), (snap) => {
      cb(snap.docs.map((d) => { const x = d.data({ serverTimestamps: "estimate" }); return { id: d.id, who: x.who, text: x.text || "", at: isoOf(x.at) }; }));
    }, onError);
  }

  // ── Writes ───────────────────────────────────────────────────────────
  const stamp = () => ({ updatedAt: serverTimestamp(), updatedBy: me });
  function activityOps(batch, key, texts) {
    for (const text of texts || []) {
      if (!text) continue;
      batch.set(doc(collection(db, "kanbanTasks", key, "activity")), { who: me, text: String(text).slice(0, 500), at: serverTimestamp() });
    }
  }
  function statusExtras(status) {
    return status === "done" ? { open: false, closedAt: serverTimestamp() } : { open: true, closedAt: deleteField() };
  }
  function storedPatch(patch) {
    const out = {};
    for (const k of STORED_FIELDS) if (k in patch) out[k] = patch[k] === undefined ? null : patch[k];
    if ("acceptanceCriteria" in out) out.acceptanceCriteria = encodeCriteria(out.acceptanceCriteria);
    if ("estimate" in out && (out.estimate === "" || out.estimate == null)) out.estimate = null;
    if ("resolution" in out && !out.resolution) out.resolution = null;
    return out;
  }

  // The card of a ticket, written in the same batch or transaction as the
  // ticket itself. On the cards (the usual case) only the changed fields are
  // merged, so a concurrent change to another field is kept; while the cards
  // are behind, the whole card is written from the ticket.
  function cardOps(b, key, cur, patch, closed) {
    const part = cardPatchOf(patch);
    const data = boardColl === "kanbanCards" && cur && tasks.has(key) ? part : { ...cardOf({ ...cur, ...patch, key }), ...part };
    Object.assign(data, closed || {}, stamp());
    b.set(cardDoc(key), data, { merge: true });
  }
  // The other side of every link added or removed (KB-TASK-5): the other ticket
  // carries the reverse type, written in the same batch. A ticket that no longer
  // exists is left alone. Returns the tickets touched, for the local copies.
  async function linkOps(b, key, before, after) {
    const { added, removed } = linkChanges(before, after);
    const touched = [];
    for (const [list, add] of [[added, true], [removed, false]]) {
      for (const l of list) {
        if (l.key === key) continue;
        const ref = doc(db, "kanbanTasks", l.key);
        if (!(await getDoc(ref)).exists()) continue;
        const inv = inverseOf(key, l);
        b.update(ref, { links: add ? arrayUnion(inv) : arrayRemove(inv), ...stamp() });
        activityOps(b, l.key, [`${add ? "linked" : "unlinked"}: ${inv.type} ${key}`]);
        touched.push({ key: l.key, inv, add });
      }
    }
    return touched;
  }
  // What a write needs of a ticket that the board may not hold.
  async function ensure(key) { return get(key) || full.get(key) || (await fetchTask(key)) || {}; }

  // New ticket: PH-n from the counter, in one transaction (KB-TASK-1).
  async function createTask(fields, activity) {
    let linkedOnCreate = [];
    const counterRef = doc(db, "kanbanCounters", "main");
    const key = await runTransaction(db, async (tx) => {
      const c = await tx.get(counterRef);
      const n = c.exists() && typeof c.data().nextNumber === "number" ? c.data().nextNumber : 1;
      const key = keyOf(n);
      const t = { ...fields, key };
      // Reads first: which linked tickets exist (transactions read before they write).
      const linked = [];
      for (const l of t.links || []) if (l.key !== key && (await tx.get(doc(db, "kanbanTasks", l.key))).exists()) linked.push(l);
      const data = {
        ...storedPatch(t), ...derivedFields(t),
        key, number: n, status: t.status || "backlog", ...statusExtras(t.status || "backlog"),
        commentCount: 0, createdAt: serverTimestamp(), createdBy: me, ...stamp(),
      };
      if (data.closedAt && data.open) delete data.closedAt;
      if (data.open) delete data.closedAt;
      tx.set(counterRef, { nextNumber: n + 1, updatedAt: serverTimestamp() });
      tx.set(doc(db, "kanbanTasks", key), data);
      tx.set(cardDoc(key), { ...cardOf({ ...t, key, ...data }), ...(data.open ? {} : { closedAt: data.closedAt }), ...stamp() });
      for (const l of linked) tx.update(doc(db, "kanbanTasks", l.key), { links: arrayUnion(inverseOf(key, l)), ...stamp() });
      return { key, linked };
    }).then((r) => { linkedOnCreate = r.linked; return r.key; });
    // What was just written is the ticket: kept as its full copy, so nothing reads it back.
    // (Its stamp is this browser's clock, not the server's: the first open still reads it fresh.)
    const now = new Date().toISOString();
    const made = taskFromDoc(key, { ...storedPatch({ ...fields, key }), ...derivedFields({ ...fields, key }), status: fields.status || "backlog", commentCount: 0, createdBy: me, createdAt: now, updatedAt: now });
    full.set(key, made);
    pin([made]);
    if ((activity && activity.length) || linkedOnCreate.length) {
      // The log lines follow the ticket; creating it doesn't wait for them.
      const b = writeBatch(db);
      activityOps(b, key, activity);
      for (const l of linkedOnCreate) activityOps(b, l.key, [`linked: ${inverseOf(key, l).type} ${key}`]);
      b.commit().catch(onError);
    }
    return key;
  }

  // patch: stored fields to change; activity: lines for the log. Other
  // tickets' patches (an epic's children) ride in the same batch.
  async function updateTask(key, patch, activity, others = []) {
    // Optimistic, and before anything is awaited: the change is on the board in the same
    // turn as the click or the drop, whatever this save has to read first. The listener's
    // echo replaces it a moment later; a failed write puts the old values back.
    const put = (k, v) => { if (!v) return; (tasks.has(k) ? tasks : extra).set(k, v); bump(); };
    const before = [[key, get(key), patch], ...others.map((o) => [o.key, get(o.key), o.patch])];
    let fullBefore = full.get(key), derived = {}, otherFull = [];
    const late = [];
    const show = () => {
      for (const [k, v, p] of before) put(k, v ? withCount(v, p) : null);
      if (fullBefore) full.set(key, { ...withCount(fullBefore, patch), ...derived });
    };
    show();
    if (!sending.has(key)) sending.set(key, []);
    sending.get(key).push(patch);
    const sent = () => { const l = sending.get(key) || []; const i = l.indexOf(patch); if (i >= 0) l.splice(i, 1); if (!l.length) sending.delete(key); };
    try {
      const b = writeBatch(db);
      // What a write needs of a ticket that the board may not hold.
      let cur = before[0][1] || fullBefore;
      if (!cur) { cur = (await readTask(key)) || {}; if (cur.key) { before[0][1] = cur; fullBefore = cur; pin([cur]); late.push(before[0]); } }
      // Search words come from the description, which a card doesn't hold.
      const derive = DERIVED_FROM.some((k) => k in patch);
      // (the ticket as the server has it now: its description for the search words, its links for their other sides)
      const fresh = (derive && !("description" in patch)) || "links" in patch ? await readTask(key) : null;
      if (fresh) fullBefore = fresh;
      const whole = fresh || cur;
      const data = { ...storedPatch(patch), ...stamp() };
      // The other side of a changed link rides in the same batch; the ticket's own
      // links are read in full, as a card holds none.
      const touchedLinks = "links" in patch ? await linkOps(b, key, (fresh || cur).links || [], patch.links || []) : [];
      if (derive) { Object.assign(data, derivedFields({ ...whole, ...patch, key })); derived = { descriptionText: data.descriptionText }; }
      const closed = "status" in patch ? statusExtras(patch.status) : null;
      if (closed) Object.assign(data, closed);
      b.update(doc(db, "kanbanTasks", key), data);
      cardOps(b, key, cur, patch, closed);
      activityOps(b, key, activity);
      for (const o of others) {
        const row = before.find((r) => r[0] === o.key);
        const kid = row[1] || full.get(o.key) || (await readTask(o.key)) || {};
        if (!row[1] && kid.key) { row[1] = kid; pin([kid]); late.push(row); }
        b.update(doc(db, "kanbanTasks", o.key), { ...storedPatch(o.patch), ...stamp() });
        cardOps(b, o.key, kid, o.patch, null);
        activityOps(b, o.key, o.activity);
      }
      // What was read on the way: a ticket the board didn't hold, and the full copy as the server has it.
      for (const row of late) put(row[0], withCount(row[1], row[2]));
      if (fullBefore) full.set(key, { ...withCount(fullBefore, patch), ...derived });
      otherFull = touchedLinks.filter((x) => full.has(x.key)).map((x) => [x.key, full.get(x.key)]);
      for (const x of touchedLinks) {
        const f = full.get(x.key);
        if (f) full.set(x.key, { ...f, links: x.add ? [...(f.links || []).filter((l) => !(l.type === x.inv.type && l.key === x.inv.key)), x.inv] : (f.links || []).filter((l) => !(l.type === x.inv.type && l.key === x.inv.key)) });
      }
      const done = b.commit();
      // From here the SDK holds the write, and every read sees it.
      sent();
      await done;
    } catch (err) {
      sent();
      for (const [k, v] of before) put(k, v);
      for (const [k, v] of otherFull) full.set(k, v);
      if (fullBefore) full.set(key, fullBefore);
      changed("tasks");
      throw err;
    }
  }

  // A change to a ticket's acceptance criteria (KB-TASK-12), made against the
  // latest copy in a transaction so two people ticking different items never
  // overwrite each other. `change(list)` gets the current decoded list and
  // returns { list, activity: [lines] } (or null for no change).
  async function changeCriteria(key, change) {
    const ref = doc(db, "kanbanTasks", key);
    const res = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error(`${key} no longer exists`);
      const cur = decodeCriteria(snap.data().acceptanceCriteria);
      const out = change(cur);
      if (!out) return null;
      const n = acCounts(out.list);
      tx.update(ref, { acceptanceCriteria: encodeCriteria(out.list), ...stamp() });
      // (while the cards are behind, a card is written whole so it is never a fragment)
      const counts = boardColl === "kanbanCards" ? { acTotal: n.total, acDone: n.done } : cardOf({ ...snap.data(), key, acceptanceCriteria: encodeCriteria(out.list) });
      tx.set(cardDoc(key), { ...counts, ...stamp() }, { merge: true });
      for (const text of out.activity || []) if (text) tx.set(doc(collection(db, "kanbanTasks", key, "activity")), { who: me, text: String(text).slice(0, 500), at: serverTimestamp() });
      return out.list;
    });
    if (res) {
      const n = acCounts(res), fresh = (t) => (t ? { ...t, acceptanceCriteria: res, acTotal: n.total, acDone: n.done } : t);
      const held = get(key);
      if (held) { (tasks.has(key) ? tasks : extra).set(key, fresh(held)); bump(); }
      if (full.has(key)) full.set(key, fresh(full.get(key)));
      changed("tasks");
    }
    return res;
  }

  // Collects a batch's writes and commits them in a transaction: unlike a batch, it takes nothing off
  // the board until the server has agreed, and it fails when offline instead of being sent later.
  function collectWrites() {
    const ops = [];
    return {
      set: (...a) => { ops.push(["set", a]); },
      update: (...a) => { ops.push(["update", a]); },
      delete: (...a) => { ops.push(["delete", a]); },
      commit: () => runTransaction(db, async (tx) => { for (const [op, a] of ops) tx[op](...a); }),
    };
  }

  // Deleting an epic unlinks its children (KB-TASK-7).
  async function deleteTask(key) {
    const kids = await fetchChildren(key);
    const own = (await fetchTask(key).catch(() => null)) || full.get(key) || {};
    const b = collectWrites();
    // The tickets it was linked to forget it.
    await linkOps(b, key, own.links || [], []);
    for (const k of kids) {
      b.update(doc(db, "kanbanTasks", k.key), { epic: "", ...stamp() });
      cardOps(b, k.key, k, { epic: "" });
      activityOps(b, k.key, [`removed from epic ${key} (deleted)`]);
    }
    b.delete(doc(db, "kanbanTasks", key));
    b.delete(cardDoc(key));
    await b.commit();
    tasks.delete(key); extra.delete(key); full.delete(key); sources.delete(key); bump();
    changed("tasks");
  }

  // Takes a ticket out of its epic or parent, on the server first (the same rule as a delete).
  async function removeFromParent(key, parentKey, kind) {
    const cur = await ensure(key);
    const b = collectWrites();
    b.update(doc(db, "kanbanTasks", key), { epic: "", ...stamp() });
    cardOps(b, key, cur, { epic: "" });
    activityOps(b, key, [`removed from ${kind} ${parentKey}`]);
    await b.commit();
    for (const m of [tasks, extra, full]) if (m.has(key)) m.set(key, { ...m.get(key), epic: "" });
    bump(); changed("tasks");
  }

  // via: "voice" marks a comment that was dictated (KB-VOICE-1), so its author is shown it to check.
  async function addComment(key, { html, text, via }) {
    const b = writeBatch(db);
    b.set(doc(collection(db, "kanbanTasks", key, "comments")), { author: me, html, text: String(text || "").slice(0, 20000), mentions: mentionsIn(html), ...(via === "voice" ? { via } : {}), at: serverTimestamp() });
    b.update(doc(db, "kanbanTasks", key), { commentCount: increment(1), ...stamp() });
    // (the card counts it too; before the cards are filled the count is written whole)
    const cur = await ensure(key);
    b.set(cardDoc(key), boardColl === "kanbanCards" && tasks.has(key)
      ? { commentCount: increment(1), ...stamp() }
      : { ...cardOf({ ...cur, key }), commentCount: (cur.commentCount || 0) + 1, ...stamp() }, { merge: true });
    await b.commit();
  }

  // Edit your own comment (KB-MOD-3): html, text, mentions and editedAt only. The
  // ticket itself isn't written, so the edit tells nobody but the people newly @mentioned
  // (functions/kanban-notify.js commentEdited).
  async function editComment(key, id, { html, text }) {
    const b = writeBatch(db);
    b.update(doc(db, "kanbanTasks", key, "comments", id), { html, text: String(text || "").slice(0, 20000), mentions: mentionsIn(html), editedAt: serverTimestamp() });
    activityOps(b, key, ["edited a comment"]);
    await b.commit();
  }
  // React to a comment, or to the ticket itself (no id), or take your own reaction back (KB-MOD-3b). Only its
  // `reactions` is written, one address at a time, so it is no edit of the comment or the ticket and two people
  // reacting at once are both kept.
  async function toggleReaction(key, id, kind, reactions) {
    const ref = id ? doc(db, "kanbanTasks", key, "comments", id) : doc(db, "kanbanTasks", key), change = reactionToggle(reactions, kind, me);
    if (change.add) await updateDoc(ref, { [`reactions.${kind}`]: arrayUnion(change.add) });
    else await Promise.all(change.remove.map((e) => updateDoc(ref, { [`reactions.${kind}`]: arrayRemove(e) })));
  }
  // A ticket's own reactions while it is open: they are no edit, so its card never says they changed.
  function watchReactions(key, cb) {
    return onSnapshot(doc(db, "kanbanTasks", key), (snap) => {
      const reactions = (snap.exists() && snap.data().reactions) || {};
      if (full.has(key)) full.set(key, { ...full.get(key), reactions });
      cb(reactions);
    }, onError);
  }
  // One month of what the performance summary counts (KB-PERF), live. cb(list, error).
  function watchPerf(month, cb) {
    return onSnapshot(query(collection(db, "kanbanPerfEvents"), where("month", "==", month)), (snap) => cb(snap.docs.map((d) => d.data())), (err) => cb(null, err));
  }
  // Delete a comment: its author, or an admin for anyone's (the rules check which).
  async function deleteComment(key, id) {
    const b = collectWrites();
    b.delete(doc(db, "kanbanTasks", key, "comments", id));
    b.update(doc(db, "kanbanTasks", key), { commentCount: increment(-1), ...stamp() });
    const cur = await ensure(key);
    b.set(cardDoc(key), boardColl === "kanbanCards" && tasks.has(key)
      ? { commentCount: increment(-1), ...stamp() }
      : { ...cardOf({ ...cur, key }), commentCount: Math.max(0, (cur.commentCount || 0) - 1), ...stamp() }, { merge: true });
    activityOps(b, key, ["deleted a comment"]);
    await b.commit();
  }

  // Watch / stop watching a ticket (KB-NAV-2); the fan-out trigger reads watchers[].
  async function setWatching(key, on) {
    const cur = (await fetchTask(key)) || (await ensure(key));
    const list = (cur.watchers || []).filter((x) => x !== me);
    if (on) list.push(me);
    await updateDoc(doc(db, "kanbanTasks", key), { watchers: list, ...stamp() });
    if (full.has(key)) full.set(key, { ...full.get(key), watchers: list });
  }

  // contentType: what to store the file as when the caller knows better than
  // blob.type (an attachment whose type the browser left empty).
  async function upload(key, blob, name, contentType = "") {
    const safe = String(name || "file").replace(/[^\w.\-]+/g, "_").slice(-80);
    const path = `kanban/${key || "new"}/${Date.now()}-${safe}`;
    const r = storageRef(storage, path);
    await uploadBytes(r, blob, { contentType: contentType || blob.type || "application/octet-stream" });
    return { url: await getDownloadURL(r), path };
  }

  // Inline screenshots in a description (a paste the editor kept as a data:
  // URI) go to Storage and the description holds their URLs. Returns the new HTML.
  async function externaliseImages(key, html) {
    return externaliseInlineImages(html, async (uri) => {
      const parts = dataUriParts(uri);
      if (!parts) return uri;
      const bin = atob(parts.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const ext = (parts.contentType.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "png";
      return (await upload(key, new Blob([bytes], { type: parts.contentType }), `screenshot.${ext}`)).url;
    });
  }

  // Send to Agent (KB-AGENT-1): a ticket's agent tickets on the Agent Board,
  // live, one listener each (a ticket links at most 50). cb(Map id → item|null).
  function watchAgentTickets(ids, cb) {
    const found = new Map();
    const unsubs = [...new Set(ids || [])].slice(0, 50).map((id) => onSnapshot(doc(db, "backlogItems", id), (snap) => {
      found.set(id, snap.exists() ? { id, ...snap.data() } : null);
      cb(new Map(found));
    }, () => { found.set(id, null); cb(new Map(found)); }));
    return () => unsubs.forEach((u) => { try { u(); } catch (e) { /* already gone */ } });
  }

  // The agent status roll-up (YXmH8Ps10jL63duvdscx): the server's summary of
  // a ticket's agent tickets, readable by every member (the agent tickets
  // themselves are their owner's). cb(summary | null when not written yet).
  function watchAgentRollup(key, cb) {
    return onSnapshot(doc(db, "kanbanTasks", key, "agentRollup", "status"), (snap) => cb(snap.exists() ? snap.data() : null), () => cb(null));
  }

  // Cross-board dependencies (yrjTyVBTfy09asCsoxqN): every ticket's lock as
  // the server keeps it (kanbanLocks: what it waits on and blocks, on either
  // board, and whether it is locked). Only tickets with such links have one.
  // cb(Map key → lock doc).
  function watchLocks(cb) {
    return onSnapshot(collection(db, "kanbanLocks"), (snap) => {
      const m = new Map();
      snap.forEach((d) => m.set(d.id, d.data()));
      cb(m);
    }, () => cb(new Map()));
  }
  // An admin unlocks a locked ticket with a reason, logged in its activity.
  // blockers: the keys still open, which the unlock covers.
  async function unlockTask(key, reason, blockers) {
    const why = String(reason || "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!why) throw new Error("A reason is needed to unlock a ticket");
    const b = writeBatch(db);
    b.update(doc(db, "kanbanTasks", key), { lockOverride: { by: me, at: new Date().toISOString(), reason: why, blockers: (blockers || []).slice(0, 50) }, ...stamp() });
    activityOps(b, key, [`unlocked by an admin: ${why}`]);
    await b.commit();
    const f = full.get(key);
    if (f) full.set(key, { ...f, lockOverride: { by: me, reason: why, blockers } });
  }

  async function saveSettings(patch) {
    const b = writeBatch(db);
    b.set(doc(db, "kanbanSettings", "main"), { ...patch, updatedAt: serverTimestamp(), updatedBy: me }, { merge: true });
    await b.commit();
  }
  async function addSprint({ name, start, end }) {
    const b = writeBatch(db);
    b.set(doc(collection(db, "kanbanSprints")), { name: String(name).trim().slice(0, 80), start: start || "", end: end || "", createdAt: serverTimestamp(), createdBy: me });
    await b.commit();
  }

  return {
    state, get, getFull, current, warmThread, start, stop, watchRelease, fetchTask, fetchChildren, searchServer, watchComments, watchActivity, readActivity,
    createTask, updateTask, changeCriteria, deleteTask, removeFromParent, addComment, editComment, deleteComment, toggleReaction, watchReactions, watchPerf, setWatching, upload, externaliseImages, saveSettings, addSprint, watchAgentTickets, watchAgentRollup, watchLocks, unlockTask, backfill: () => (backfill ? backfill() : Promise.resolve()),
  };
}
