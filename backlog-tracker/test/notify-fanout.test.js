// One Notify Claude click → one Routine session PER TICKET, in parallel
// (4 Oct 2026). Drives the REAL functions/index.js notifyOnProjectReadyForReview
// handler under stubbed Firebase SDKs (same approach as
// routine-binding-trigger.test.js) with a fake fire endpoint, so no emulator,
// credentials or network.
//
// Why: a click used to start ONE session holding every selected ticket; it
// built one of eight Display Types tickets and parked the rest. And the
// prompt carried no comments, so a decision recorded on a card never
// reached the session.
//
// Run with:  node test/notify-fanout.test.js
"use strict";
const assert = require("assert");
const Module = require("module");
// The real spacing between fires is for the live endpoint; the stub needs none.
process.env.FIRE_SPACING_MS = "0";

function makeFakeDb(seed) {
  const state = JSON.parse(JSON.stringify(seed));
  const writes = [];
  function docRef(collection, id) {
    return {
      async get() {
        const raw = state[collection] && state[collection][id];
        return { exists: raw !== undefined, data: () => raw };
      },
      async set(data, opts) {
        writes.push({ collection, id, data, opts });
        state[collection] = state[collection] || {};
        if (opts && opts.mergeFields) {
          // Only the named paths, each replaced whole.
          const doc = { ...(state[collection][id] || {}) };
          for (const field of opts.mergeFields) {
            const keys = field.split("."), last = keys.pop();
            let to = doc, from = data;
            for (const k of keys) { to[k] = { ...(to[k] || {}) }; to = to[k]; from = from[k]; }
            to[last] = from[last];
          }
          state[collection][id] = doc;
        } else if (opts && opts.merge) {
          state[collection][id] = deepMerge(state[collection][id] || {}, data);
        } else state[collection][id] = data;
      },
    };
  }
  function query(name, filters) {
    return {
      where: (f, op, v) => query(name, filters.concat([[f, op, v]])),
      async get() {
        const docs = Object.entries(state[name] || {})
          .filter(([, d]) => filters.every(([f, op, v]) => op === "==" && d[f] === v))
          .map(([id, d]) => ({ id, data: () => d }));
        return { docs };
      },
    };
  }
  return {
    collection: (name) => ({ doc: (id) => docRef(name, id), where: (f, op, v) => query(name, [[f, op, v]]) }),
    __state: state, __writes: writes,
  };
}

const DELETE = { __delete: true };

// Firestore's set(..., {merge: true}) merges maps deeply and removes a key
// whose value is FieldValue.delete().
function deepMerge(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === DELETE) delete out[k];
    else if (v && typeof v === "object" && v.constructor === Object && out[k] && typeof out[k] === "object" && out[k].constructor === Object) out[k] = deepMerge(out[k], v);
    else out[k] = v;
  }
  return out;
}

function loadIndex(db, secrets) {
  const stubs = {
    "firebase-functions/v2/firestore": { onDocumentUpdated: (o, h) => h, onDocumentWritten: (o, h) => h },
    "firebase-functions/params": { defineSecret: (name) => ({ value: () => secrets[name] || "" }) },
    "firebase-functions/logger": { info() {}, warn() {}, error() {}, debug() {} },
    "firebase-admin/app": { initializeApp: () => ({}) },
    "firebase-admin/firestore": {
      getFirestore: () => db,
      FieldValue: { serverTimestamp: () => ({}), arrayUnion: (...items) => ({ items }), delete: () => DELETE },
    },
    "firebase-admin/auth": { getAuth: () => ({}) },
    "firebase-functions/v2/https": { onRequest: (o, h) => h },
    "google-auth-library": { GoogleAuth: class {} },
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    for (const p of ["../functions/index.js", "../functions/mcp-server.js"]) delete require.cache[require.resolve(p)];
    return require("../functions/index.js");
  } finally {
    Module._load = originalLoad;
  }
}

const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
const PID = "proj1";
function seed() {
  return {
    backlogItems: {
      a: { projectId: PID, status: "backlog", type: "feature", title: "Ticket A", desc: "Do A",
        notes: [{ author: "owner@example.com", text: "DECIDED: the automated score wins.", at: "2026-10-03T23:32:02Z" }] },
      b: { projectId: PID, status: "backlog", type: "bug", title: "Ticket B", desc: "Fix B" },
      c: { projectId: PID, status: "backlog", type: "feature", title: "Ticket C", desc: "Do C" },
      blocked: { projectId: PID, status: "backlog", type: "feature", title: "Blocked", desc: "x", blocked: { reason: "needs-decision" } },
      other: { projectId: "elsewhere", status: "backlog", type: "feature", title: "Other project", desc: "x" },
    },
    projects: { [PID]: { name: "Display Types" } },
  };
}

// The REAL sweep (run-backlog-automation.js) on the state a click left behind:
// its Firestore REST calls are answered from db.__state. → the ids it asks to build.
let automation = null;
async function sweepAfter(db, now) {
  if (!automation) {
    const fs = require("fs"), path = require("path");
    const key = path.join(fs.mkdtempSync(path.join(require("os").tmpdir(), "fanout-")), "sa.json");
    const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
    fs.writeFileSync(key, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
    process.env.GOOGLE_APPLICATION_CREDENTIALS = key;
    automation = require("../scripts/run-backlog-automation.js");
  }
  const { tv, fdoc } = automation;
  const s = db.__state, requested = [];
  const enc = (d) => Object.fromEntries(Object.entries({ ...d, ...(d.notes && d.notes.items ? { notes: d.notes.items } : {}) }).map(([k, v]) => [k, tv(v)]));
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const realFetch = global.fetch;
  global.fetch = async (url, o = {}) => {
    if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
    if (url.endsWith(":commit")) return reply(200, { writeResults: [{}] }); // a note
    const patch = o.method === "PATCH" ? fdoc(JSON.parse(o.body).fields) : null;
    if (url.endsWith(":runQuery")) {
      const rows = o.body.includes("buildSession.usageLimit.at") ? [] : Object.entries(s.backlogItems).filter(([, d]) => d.status === "backlog");
      return reply(200, rows.map(([id, d]) => ({ document: { name: `x/backlogItems/${id}`, fields: enc(d) } })));
    }
    if (url.includes("/systemStatus/usageLimits")) {
      if (!patch) return reply(200, { fields: enc(s.systemStatus.usageLimits) });
      const id = url.match(/caps\.([A-Za-z0-9_]+)/)[1];
      if (patch.caps[id]) s.systemStatus.usageLimits.caps[id] = patch.caps[id]; else delete s.systemStatus.usageLimits.caps[id];
      return reply(200);
    }
    const [, col, id] = url.match(/\/(projects|backlogItems)\/([A-Za-z0-9_]+)(?:\?|$)/) || [];
    assert.ok(col, `unexpected call: ${url}`);
    if (patch && patch.notifyItemIds) requested.push(...patch.notifyItemIds);
    else if (patch) Object.assign(s[col][id], patch);
    return reply(200, { fields: enc(s[col][id] || {}) });
  };
  try { await automation.sweepUsageLimits(now); await automation.flushBuildRequests(); } finally { global.fetch = realFetch; }
  return requested;
}

let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}

function fireStub({ failFor = [] } = {}) {
  const calls = [];
  let inFlight = 0, maxInFlight = 0, n = 0;
  const fn = async (url, opts) => {
    const text = JSON.parse(opts.body).text;
    calls.push(text);
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    if (failFor.some((id) => text.includes(`(ticket ${id})`))) return { ok: false, status: 429, text: async () => "slow down" };
    n++;
    return { ok: true, json: async () => ({ claude_code_session_id: `session_${n}` }) };
  };
  fn.calls = calls; fn.max = () => maxInFlight;
  return fn;
}

async function click(db, mod, extra = {}) {
  const before = { name: "Display Types" };
  const after = { name: "Display Types", notifyRequestedAt: ts(Date.now()), ...extra };
  await mod.notifyOnProjectReadyForReview({ params: { projectId: PID }, data: { before: { data: () => before }, after: { data: () => after } } });
}

(async () => {
  const secrets = { CLAUDE_ROUTINE_FIRE_URL: "https://api.anthropic.com/v1/fire", CLAUDE_ROUTINE_TOKEN: "tok" };

  await test("one slice of a ticket sends the whole group: those that need nothing start at once, the other is held", async () => {
    const s = seed();
    const ids = ["a", "b", "c", "d"], slice = (n) => ({ sliceGroup: { id: "a", title: "Big", slice: n + 1, of: 4, itemIds: ids, laneKeys: [`file:${n}.js`] }, desc: "## Outcome\nx\n## Spec reference\nREQUIREMENTS.md → \"One section\"" });
    ids.forEach((id, n) => { s.backlogItems[id] = { projectId: PID, status: "backlog", type: "feature", title: `Slice ${n + 1}`, ...slice(n) }; });
    s.backlogItems.c.dependsOnItemIds = ["a"];
    s.backlogItems.loose = { projectId: PID, status: "backlog", type: "bug", title: "Loose", desc: "x" };
    const db = makeFakeDb(s), mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod, { notifyItemIds: ["b"] }); } finally { global.fetch = realFetch; }
    assert.deepStrictEqual(ids.map((id) => stub.calls.filter((x) => x.includes(`(ticket ${id})`)).length), [1, 1, 0, 1]);
    assert.strictEqual(stub.calls.length, 3, "and no ticket outside the group");
    const at = ["a", "b", "d"].map((id) => new Date(db.__state.backlogItems[id].lastFire.at).getTime());
    assert.ok(Math.max(...at) - Math.min(...at) < 60000, "within a minute of each other");
    assert.strictEqual(db.__state.backlogItems.c.blocked.reason, "waiting-on-dependency");
    assert.match(db.__state.backlogItems.c.blocked.note, /Waiting for: Slice 1/);
  });

  await test("an automatic request that names no tickets starts nothing; a person's click with none still sends the whole Backlog", async () => {
    const starts = async (extra) => {
      const db = makeFakeDb(seed()), mod = loadIndex(db, secrets);
      const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
      try { await click(db, mod, extra); } finally { global.fetch = realFetch; }
      return [stub.calls.length, db.__writes.length > 0];
    };
    const at = ts(Date.now()), automatic = { notifyRequestedAt: at, notifyAutomationAt: at };
    for (const ids of [[], null, undefined]) assert.deepStrictEqual(await starts({ ...automatic, notifyItemIds: ids }), [0, false], `automatic, ${JSON.stringify(ids)}`);
    assert.strictEqual((await starts({ ...automatic, notifyItemIds: ["b"] }))[0], 1);
    for (const ids of [[], null]) assert.strictEqual((await starts({ notifyItemIds: ids }))[0], 3, "a person");
    assert.strictEqual((await starts({ notifyAutomationAt: ts(1), notifyItemIds: [] }))[0], 3, "a person, after an earlier automatic request");
  });

  await test("Ready for Dev ends the wait of a ticket that came due with auto-build off", async () => {
    const s = seed(), at = "2026-10-03T00:00:00Z";
    s.backlogItems.b.scheduledRun = { state: "ready", at, settledAt: at };
    const db = makeFakeDb(s), mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod, { notifyItemIds: ["a", "b"] }); } finally { global.fetch = realFetch; }
    assert.strictEqual(stub.calls.length, 2);
    assert.deepStrictEqual(db.__state.backlogItems.b.scheduledRun, { state: "started", at, settledAt: at });
    assert.ok(!("scheduledRun" in db.__state.backlogItems.a));
    // An automatic request never starts one that waits; a click that is held has ended the wait.
    const waits = { state: "ready", at, settledAt: at }, now = ts(Date.now());
    const go = async (more, extra, caps) => {
      const x = seed(); Object.assign(x.backlogItems.b, { scheduledRun: waits, ...more }); if (caps) x.systemStatus = { usageLimits: { caps } };
      const d = makeFakeDb(x), m = loadIndex(d, secrets), f = fireStub(); global.fetch = f;
      try { await click(d, m, { notifyItemIds: ["b"], ...extra }); } finally { global.fetch = realFetch; }
      return [f.calls.length, d.__state.backlogItems.b];
    };
    let [calls, b] = await go({}, { notifyRequestedAt: now, notifyAutomationAt: now });
    assert.deepStrictEqual([calls, b.scheduledRun], [0, waits]);
    [calls, b] = await go({ dependsOnItemIds: ["c"] }, {});
    assert.deepStrictEqual([calls, b.blocked.reason, b.scheduledRun.state], [0, "waiting-on-dependency", "started"]);
    const cap = { model: "all", account: "shared", since: new Date(), resetsAt: new Date(Date.now() + 3600e3) };
    [calls, b] = await go({}, {}, { shared__all: cap });
    assert.deepStrictEqual([calls, !!b.usageLimit, b.scheduledRun.state, b.lastFire], [0, true, "started", undefined]);
  });

  await test("a click with three buildable tickets starts three sessions, one ticket each", async () => {
    const db = makeFakeDb(seed());
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod); } finally { global.fetch = realFetch; }
    assert.strictEqual(stub.calls.length, 3, "one fire per buildable ticket (blocked and other-project skipped)");
    for (const id of ["a", "b", "c"]) {
      const text = stub.calls.find((t) => t.includes(`(ticket ${id})`));
      assert.ok(text, `a session for ${id}`);
      assert.ok(text.includes("has 1 item in Backlog"), "keeps the default-flow prompt shape");
      assert.ok(text.includes("each of the others is being built right now by its own parallel session"));
      assert.ok(text.includes(`PATCH backlogItems/${id} with buildSession.status`), "reports on its own card");
      assert.ok(text.includes("Before setting patchReady, run the tests for what you changed") && text.includes("npm run test:fast") && text.includes("Retail-media-insights && npm run test:ci") && text.includes("/opt/pw-browsers/chromium"),
        "every build is told to run the suites for what it changed plus the fast checks, and that a browser is there");
      assert.ok(text.includes("train-only") && text.includes("what you ran and what you left to the train"), "the long suites are left to the train, and the note says what ran");
      // Heartbeat and build attempt (14 Nov 2026): the fire names its attempt,
      // and the card stores the same id as the current one.
      const attempt = (text.match(/HEARTBEAT — build attempt ([0-9a-f]{16})\./) || [])[1];
      assert.ok(attempt, "the fire carries a build attempt id and the heartbeat rule");
      assert.ok(text.includes(`buildSession.attemptId "${attempt}"`) && text.includes("buildSession.heartbeatAt") && text.includes("at least every 10 minutes"), "told what to send and how often");
      assert.ok(text.includes(`patchAttemptId "${attempt}"`) && text.includes("do NOT set patchReady"), "told to stop if superseded, and to send its id with the patch");
      assert.strictEqual(db.__state.backlogItems[id].buildAttemptId, attempt, "the card stores the current attempt");
      assert.strictEqual(db.__state.backlogItems[id].lastFire.buildAttemptId, attempt, "and its fire record marks a session that was told to beat");
      assert.ok(!text.includes("PATCH projects/proj1 with notifyRoutine.status"), "never flips the project's spinner itself");
    }
    const r = db.__state.projects[PID].notifyRoutine;
    assert.strictEqual(r.mode, "per-item");
    assert.strictEqual(r.status, "in-progress");
    assert.deepStrictEqual(r.sentItemIds.sort(), ["a", "b", "c"]);
    assert.strictEqual(r.sessions.length, 3);
    assert.ok(r.sessions.every((s) => s.sessionId && !s.error));
  });

  // 20 Oct 2026: "Ready for Dev — N new" sent the whole column while a build was
  // running, and every ticket on both trains was built twice.
  await test("a second click never starts another session for a ticket the first click is still building", async () => {
    const sd = seed();
    const firedAt = new Date(Date.now() - 4 * 60 * 1000);
    sd.backlogItems.a.lastFire = { status: "started", at: firedAt, sessionId: "session_old" };
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    const running = { status: "in-progress", mode: "per-item", firedAt, sentItemIds: ["a"], sessions: [{ itemId: "a", sessionId: "session_old", sessionUrl: "https://claude.ai/code/session_old" }] };
    try { await click(db, mod, { notifyRoutine: running }); } finally { global.fetch = realFetch; }
    assert.ok(!stub.calls.some((t) => t.includes("(ticket a)")), "no second session for a");
    assert.deepStrictEqual(stub.calls.map((t) => /\(ticket (\w+)\)/.exec(t)[1]).sort(), ["b", "c"]);
    const r = db.__state.projects[PID].notifyRoutine;
    assert.deepStrictEqual(r.sentItemIds.sort(), ["a", "b", "c"], "a stays on the record as building");
    assert.ok(r.sessions.some((x) => x.itemId === "a" && x.sessionId === "session_old"), "a's session link is kept");
  });

  await test("a click that only names tickets already being built fires nothing and keeps the running record", async () => {
    const sd = seed();
    const firedAt = new Date(Date.now() - 2 * 60 * 1000);
    sd.backlogItems.a.lastFire = { status: "started", at: firedAt, sessionId: "session_old" };
    const running = { status: "in-progress", mode: "per-item", firedAt, sentItemIds: ["a"] };
    sd.projects[PID].notifyRoutine = running;
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod, { notifyRoutine: running, notifyItemIds: ["a"] }); } finally { global.fetch = realFetch; }
    assert.strictEqual(stub.calls.length, 0);
    assert.deepStrictEqual(db.__state.projects[PID].notifyRoutine.sentItemIds, ["a"]);
  });

  await test("a ticket whose session already reported, or whose fire never started, is built again", async () => {
    const sd = seed();
    const firedAt = new Date(Date.now() - 10 * 60 * 1000);
    sd.backlogItems.a.lastFire = { status: "started", at: firedAt };
    sd.backlogItems.a.buildSession = { status: "done", reportedAt: new Date(Date.now() - 60 * 1000) };
    sd.backlogItems.b.lastFire = { status: "retrying", at: firedAt, error: "429" };
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod, { notifyRoutine: { status: "in-progress", mode: "per-item", firedAt, sentItemIds: ["a", "b"] }, notifyItemIds: ["a", "b"] }); } finally { global.fetch = realFetch; }
    assert.strictEqual(stub.calls.length, 2);
  });

  await test("a click clears the previous record's finishedAt, closedAt and stalledItemIds", async () => {
    const sd = seed();
    sd.projects[PID].notifyRoutine = { status: "stalled", finishedAt: "2026-10-03T10:00:00Z", closedAt: "2026-10-03T11:00:00Z", stalledItemIds: ["a"], mode: "per-item" };
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod); } finally { global.fetch = realFetch; }
    const r = db.__state.projects[PID].notifyRoutine;
    assert.strictEqual(r.status, "in-progress");
    for (const k of ["finishedAt", "closedAt", "stalledItemIds"]) assert.ok(!(k in r), `${k} cleared`);
  });

  await test("the ticket's comments ride along, so a recorded decision reaches its session", async () => {
    const db = makeFakeDb(seed());
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod, { notifyItemIds: ["a"] }); } finally { global.fetch = realFetch; }
    assert.strictEqual(stub.calls.length, 1);
    assert.ok(stub.calls[0].includes("DECIDED: the automated score wins."));
    assert.ok(!stub.calls[0].includes("sent together"), "a lone ticket has no sibling block");
  });

  await test("a click whose tickets are all blocked writes a visible error and fires nothing", async () => {
    const db = makeFakeDb(seed());
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod, { notifyItemIds: ["blocked"] }); } finally { global.fetch = realFetch; }
    assert.strictEqual(stub.calls.length, 0, "nothing fired");
    const r = db.__state.projects[PID].notifyRoutine;
    assert.strictEqual(r.status, "error");
    assert.strictEqual(r.errorMessage, "Every selected ticket is waiting on your answer — answer it on the card");
    assert.ok(r.firedAt);
  });

  await test("sessions start a few at a time, not all at once", async () => {
    const s = seed();
    for (let i = 0; i < 9; i++) s.backlogItems[`x${i}`] = { projectId: PID, status: "backlog", type: "feature", title: `X${i}`, desc: "d" };
    const db = makeFakeDb(s);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod); } finally { global.fetch = realFetch; }
    assert.strictEqual(stub.calls.length, 12);
    assert.ok(stub.max() <= 4, `at most 4 in flight, saw ${stub.max()}`);
  });

  await test("one failed fire doesn't sink the others, and is reported", async () => {
    const db = makeFakeDb(seed());
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub({ failFor: ["b"] }); global.fetch = stub;
    try { await click(db, mod); } finally { global.fetch = realFetch; }
    const r = db.__state.projects[PID].notifyRoutine;
    assert.strictEqual(r.status, "in-progress", "two of three started");
    assert.match(r.errorMessage, /1 of 3 sessions failed to start/);
    assert.strictEqual(r.sessions.find((x) => x.itemId === "b").error.includes("429"), true);
  });

  await test("each card records its own fire outcome: the session, or the error and when it will be retried", async () => {
    const db = makeFakeDb(seed());
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub({ failFor: ["b"] }); global.fetch = stub;
    try { await click(db, mod); } finally { global.fetch = realFetch; }
    const a = db.__state.backlogItems.a.lastFire;
    assert.strictEqual(a.status, "started");
    assert.ok(a.sessionId && !a.error);
    const b = db.__state.backlogItems.b.lastFire;
    assert.strictEqual(b.status, "retrying", "a 429 is tried again");
    assert.match(b.error, /429/);
    assert.strictEqual(b.attempts, 1);
    assert.ok(b.nextAttemptAt.getTime() > Date.now() + 4 * 60 * 1000, "about five minutes out");
    assert.ok(b.requestedAt, "tied to the request that caused it");
  });

  await test("after a 429 the rest of the batch is deferred, not fired into the same wall", async () => {
    const s = seed();
    for (let i = 0; i < 6; i++) s.backlogItems[`x${i}`] = { projectId: PID, status: "backlog", type: "feature", title: `X${i}`, desc: "d" };
    const db = makeFakeDb(s);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub({ failFor: ["a"] }); global.fetch = stub;
    try { await click(db, mod, { notifyItemIds: ["a", "x0", "x1", "x2", "x3", "x4", "x5"] }); } finally { global.fetch = realFetch; }
    assert.ok(stub.calls.length < 7, `stopped firing once throttled (fired ${stub.calls.length})`);
    const deferred = Object.values(db.__state.backlogItems).filter((i) => i.lastFire && i.lastFire.status === "retrying" && i.lastFire.attempts === 0);
    assert.ok(deferred.length >= 1, "deferred cards wait without using an attempt");
  });

  // Usage limits (Faw9GxbibepaXQxZoidk, 22 Dec 2026): functions/usage-limits.js.
  const limited = (when) => async (url, opts) => {
    const text = JSON.parse(opts.body).text;
    limited.calls.push(text);
    const body = when(text);
    return body ? { ok: false, status: 429, text: async () => body } : { ok: true, json: async () => ({ claude_code_session_id: "session_ok" }) };
  };
  const clickWith = async (sd, when) => {
    limited.calls = [];
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; global.fetch = limited(when);
    try { await click(db, mod); } finally { global.fetch = realFetch; }
    return db;
  };
  await test("every model capped: the click stops with the tag on each ticket, no fire is retried and no retry is used", async () => {
    const reset = new Date(Date.now() + 3600 * 1000);
    const db = await clickWith(seed(), () => `You've hit your usage limit, resets ${reset.toISOString()}`);
    assert.ok(limited.calls.length <= 3, "at most the fires already going out");
    for (const id of ["a", "b", "c"]) {
      const it = db.__state.backlogItems[id];
      assert.strictEqual(new Date(it.usageLimit.resetsAt).getTime(), reset.getTime(), id);
      assert.ok(!it.lastFire && !it.blocked && !it.rebuildStartRetries, "no attempt, no flag, no retry");
    }
    assert.strictEqual(Object.keys(db.__state.systemStatus.usageLimits.caps).length, 1);
    assert.strictEqual(db.__state.projects[PID].notifyRoutine.status, "done", "the board does not wait for sessions that never started");
    // The next click does not even try.
    const again = await clickWith(JSON.parse(JSON.stringify(db.__state)), () => null);
    assert.strictEqual(limited.calls.length, 0);
    assert.ok(again.__state.backlogItems.a.usageLimit);
  });
  await test("one model capped: the ticket is built on the other in the same click", async () => {
    const db = await clickWith(seed(), (text) => (text.includes("MODEL REQUIREMENT: ADVANCED") ? null : "Sonnet usage limit reached"));
    const it = db.__state.backlogItems.b;
    assert.deepStrictEqual([it.lastFire.status, it.lastFire.model, it.lastFire.account, it.usageLimit], ["started", "advanced", "shared", undefined]);
    assert.match(it.preflight.reason, /usage limit for Standard is reached/);
  });
  await test("Test step 3: the first Standard limit of a click moves the ticket to the Advanced (Opus) Routine, not back to the capped one", async () => {
    const sd = seed();
    sd.backlogItems = { b: sd.backlogItems.b };
    sd.modelRoutineBindings = { advanced: { fireUrl: "https://api.anthropic.com/v1/opus/fire", token: "opus-token" } };
    const urls = [];
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch;
    global.fetch = async (url) => {
      urls.push(url.includes("/opus/") ? "opus" : "shared");
      return url.includes("/opus/") ? { ok: true, json: async () => ({ claude_code_session_id: "session_opus" }) } : { ok: false, status: 429, text: async () => "USAGE_LIMIT_REACHED" };
    };
    try { await click(db, mod, { notifyItemIds: ["b"] }); } finally { global.fetch = realFetch; }
    assert.deepStrictEqual(urls, ["shared", "opus"]);
    const it = db.__state.backlogItems.b;
    assert.deepStrictEqual([it.lastFire.status, it.lastFire.model, it.lastFire.firedVia, it.usageLimit], ["started", "advanced", "advanced", undefined]);
    assert.deepStrictEqual(Object.values(db.__state.systemStatus.usageLimits.caps).map((c) => c.account), ["shared"], "the Opus Routine is not capped");
  });
  await test("Test step 4: a test build refused again waits 15 minutes, then 30, then 60, then 60", async () => {
    const sd = seed();
    sd.backlogItems = { b: sd.backlogItems.b };
    let db = await clickWith(sd, () => "USAGE_LIMIT_REACHED");
    const gaps = [];
    const read = () => { const [[id, c]] = Object.entries(db.__state.systemStatus.usageLimits.caps); gaps.push(Math.round((new Date(c.nextProbeAt) - new Date(c.detectedAt)) / 60000)); return [id, c]; };
    let [id, cap] = read();
    for (let i = 0; i < 3; i++) {
      // What sweepUsageLimits writes when the test is due, then the click it asks for.
      const s = JSON.parse(JSON.stringify(db.__state));
      s.systemStatus.usageLimits.caps[id] = { ...cap, probe: { itemId: "b", at: new Date().toISOString() } };
      db = await clickWith(s, () => "USAGE_LIMIT_REACHED");
      assert.strictEqual(limited.calls.length, 1, "one test, not one per model");
      [id, cap] = read();
      assert.strictEqual(cap.probe, null);
    }
    assert.deepStrictEqual(gaps, [15, 30, 60, 60]);
    assert.ok(db.__state.backlogItems.b.usageLimit && !db.__state.backlogItems.b.lastFire, "still stopped, no try used");
  });
  await test("Test step 4: a whole-account limit that seemed to lift, then a refusal that names one model: 30 minutes, not 15", async () => {
    const sd = seed();
    sd.backlogItems = { b: { ...sd.backlogItems.b, model: "fable" } };
    sd.systemStatus = { usageLimits: { caps: { c_shared__all: { account: "shared", model: "all", probes: 0, probe: null, resetsAt: null, liftedAt: new Date(Date.now() - 300000).toISOString() } } } };
    const db = await clickWith(sd, () => "Fable usage limit reached");
    const cap = db.__state.systemStatus.usageLimits.caps.c_shared__fable;
    assert.strictEqual(new Date(cap.nextProbeAt) - new Date(cap.detectedAt), 30 * 60000);
    assert.ok(db.__state.backlogItems.b.usageLimit);
  });
  for (const known of [false, true]) {
    await test(`Test step 4: a limit met again minutes after a test build lifted it holds, ${known ? "until the reset time Claude gave" : "with no reset time given: 30 minutes, then 60"}`, async () => {
      const MIN = 60 * 1000, T0 = Date.now(), reset = new Date(T0 + 180 * MIN);
      const body = known ? `You've hit your usage limit, resets ${reset.toISOString()}` : "USAGE_LIMIT_REACHED";
      const id = "c_shared__all";
      const sd = seed();
      sd.backlogItems = { b: sd.backlogItems.b };
      // As sweepUsageLimits leaves a cap whose test build sent a heartbeat.
      sd.systemStatus = { usageLimits: { caps: {
        [id]: { account: "shared", model: "all", source: "fire", text: "", detectedAt: new Date(T0 - 25 * MIN).toISOString(), resetsAt: null, nextProbeAt: null, probes: 0, probe: null, liftedAt: new Date(T0 - 5 * MIN).toISOString() },
        c_other: { account: "member:x", model: "all", probes: 2 },
      } } };
      const clickAt = async (state, now) => {
        const realNow = Date.now;
        Date.now = () => now;
        try { return await clickWith(state, () => body); } finally { Date.now = realNow; }
      };
      const db = await clickAt(sd, T0);
      assert.strictEqual(limited.calls.length, 1, "the lifted cap let it through, and it was refused");
      const { [id]: cap, c_other } = db.__state.systemStatus.usageLimits.caps;
      assert.ok(!cap.liftedAt, "the new limit is in force");
      assert.deepStrictEqual(c_other, { account: "member:x", model: "all", probes: 2 }, "another account's cap is untouched");
      await clickAt(JSON.parse(JSON.stringify(db.__state)), T0 + MIN);
      assert.strictEqual(limited.calls.length, 0, "the next click is held");
      // The sweep, every 2 minutes, and the refused start each time it asks for one.
      const starts = [];
      let live = db;
      for (let m = 2; m <= 184; m += 2) {
        const asked = await sweepAfter(live, T0 + m * MIN);
        if (!asked.length) continue;
        starts.push(m);
        if (known) break;
        live = await clickAt(JSON.parse(JSON.stringify(live.__state)), T0 + m * MIN);
        assert.strictEqual(limited.calls.length, 1);
      }
      assert.deepStrictEqual(starts, known ? [182] : [30, 90, 150]);
      assert.ok(!live.__state.backlogItems.b.rebuildStartRetries, "no try used");
    });
  }
  await test("once the limit has lifted the build starts and the tag goes; an ordinary 429 is not a limit", async () => {
    const sd = seed();
    sd.backlogItems.a.usageLimit = { since: new Date().toISOString(), models: ["standard"], accounts: { standard: "shared" }, resetsAt: new Date(Date.now() - 600000).toISOString() };
    const db = await clickWith(sd, (text) => (text.includes("(ticket a)") ? null : '{"error":{"type":"rate_limit_error"}}'));
    assert.strictEqual(db.__state.backlogItems.a.usageLimit, null);
    assert.strictEqual(db.__state.backlogItems.b.lastFire.status, "retrying");
    assert.ok(!db.__state.backlogItems.b.usageLimit);
  });

  await test("a retry that succeeds replaces the retrying record with the session", async () => {
    const s = seed();
    s.backlogItems.b.lastFire = { status: "retrying", attempts: 1, error: "429", nextAttemptAt: new Date(0) };
    const db = makeFakeDb(s);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod, { notifyItemIds: ["b"] }); } finally { global.fetch = realFetch; }
    const b = db.__state.backlogItems.b.lastFire;
    assert.strictEqual(b.status, "started");
    assert.strictEqual(b.attempts, 2);
    assert.strictEqual(b.error, null);
  });

  await test("retry policy: 429, 5xx and no answer retry; other 4xx do not; three attempts over about 15 minutes", async () => {
    const mod = loadIndex(makeFakeDb(seed()), secrets);
    const plan = mod.__test.fireRetryPlan;
    const now = 1_000_000;
    for (const status of [429, 500, 502, 503, null]) assert.strictEqual(plan({ status, attempts: 1, now }).retry, true, String(status));
    for (const status of [400, 401, 403, 404, 422]) assert.strictEqual(plan({ status, attempts: 1, now }).retry, false, String(status));
    assert.strictEqual(plan({ status: 429, attempts: 1, now }).nextAttemptAt.getTime(), now + 5 * 60 * 1000);
    assert.strictEqual(plan({ status: 429, attempts: 2, now }).nextAttemptAt.getTime(), now + 10 * 60 * 1000);
    assert.strictEqual(plan({ status: 429, attempts: 3, now }).retry, false, "the third attempt is the last");
    assert.strictEqual(plan({ status: 429, attempts: 0, deferred: true, deferrals: 0, now }).retry, true);
    assert.strictEqual(plan({ status: 429, attempts: 0, deferred: true, deferrals: 6, now }).retry, false, "deferral is bounded");
  });

  await test("a 4xx that shouldn't be retried is recorded as failed, with no next attempt", async () => {
    const mod = loadIndex(makeFakeDb(seed()), secrets);
    const r = mod.__test.lastFireRecord({ result: { error: "Routine fire endpoint responded with status 401", status: 401, buildAttemptId: "ffffffffffffffff" }, prior: {}, requestedAt: null });
    assert.ok(!("buildAttemptId" in r), "a fire that started no session does not replace the card's current attempt");
    assert.strictEqual(r.status, "failed");
    assert.strictEqual(r.nextAttemptAt, null);
    assert.match(r.error, /401/);
  });

  await test("a build's fire text opens with the ticket's current state, and gives a comment relayed over MCP in full", async () => {
    const mod = loadIndex(makeFakeDb(seed()), secrets);
    const sent = [];
    const fetchImpl = async (url, o) => { sent.push(JSON.parse(o.body).text); return { ok: true, status: 200, json: async () => ({ claude_code_session_id: "s" }) }; };
    const items = [{ id: "a", title: "A", desc: "Outcome", notes: [{ author: "sam@ph.example", via: "mcp", text: "DECIDED: short" }], dependsOnItemIds: ["dep1"] }];
    const full = `DECIDED: ${"keep one list, ".repeat(150)}end of decision`;
    const fire = (contextFor) => mod.__test.fireBuildSessionsPerItem({ items, fireUrl: "https://fire.test", token: "t", projectId: "p", projectName: "P", prefix: "", suffix: "", fetchImpl, spacingMs: 0, contextFor });
    await fire(async () => ({ state: { current: "Left: the tablet view." }, notes: [{ ...items[0].notes[0], text: full, full: true }] }));
    assert.match(sent[0], /=== TICKET CONTEXT \(read first\) ===\nCurrent state[^\n]*\nLeft: the tablet view\./);
    assert.ok(sent[0].indexOf("TICKET CONTEXT") < sent[0].indexOf("Comments on this ticket"));
    assert.ok(sent[0].includes("end of decision"));
    assert.ok(sent[0].includes("backlogItems/dep1/context/state"));
    const [r] = await fire(async () => { throw new Error("unreadable"); });
    assert.strictEqual(r.sessionId, "s", "a context that cannot be read never stops a build");
    assert.match(sent[1], /DECIDED: short/);
  });

  await test("itemNotesBlock keeps the newest comments and truncates long ones", async () => {
    const mod = loadIndex(makeFakeDb(seed()), secrets);
    const notes = Array.from({ length: 20 }, (_, i) => ({ author: "x", text: i === 19 ? "y".repeat(3000) : `n${i}`, at: "t" }));
    const block = mod.__test.itemNotesBlock({ notes });
    assert.ok(!block.includes("- x (t): n0\n"), "oldest dropped");
    assert.ok(block.includes("n8") && block.includes("…"));
  });

  await test("a build request with twelve long relayed comments, a long description and a full current state fits the endpoint", async () => {
    const mod = loadIndex(makeFakeDb(seed()), secrets);
    const notes = Array.from({ length: 12 }, (_, i) => ({ author: "sam@ph.example", via: "mcp", at: `t${i}`, contextId: `n-${i}`, full: true, text: `DECISION ${i}: ${"é".repeat(5000)} end${i}` }));
    const item = { id: "t1", type: "feature", title: "T", desc: "d".repeat(12000), notes };
    const contextState = { current: "s".repeat(6000), updatedAt: new Date(0), updatedBy: "claude" };
    const text = (extra) => mod.__test.perItemFireText({ item, siblings: [item], projectId: "p", projectName: "P", buildAttemptId: "a1", contextState, ...extra });
    const size = (t) => Buffer.byteLength(JSON.stringify({ text: t }));
    for (const t of [text({}), text({ prefix: "p".repeat(14000), suffix: "s".repeat(4000) })]) {
      assert.ok(Buffer.byteLength(t) <= 60 * 1024 && size(t) < 64 * 1024, `${Buffer.byteLength(t)} bytes`);
      for (let i = 0; i < 12; i++) assert.ok(t.includes(`DECISION ${i}:`), `comment ${i} is at least named`);
      assert.ok(t.includes("full text: backlogItems/t1/contextHistory/n-0]"), "and says where the rest is");
    }
    const room = (i) => text({}).split("\n").find((l) => l.includes(`DECISION ${i}:`)).length;
    assert.ok(room(11) > 3900 && room(0) < 500, "the newest get the room");
    assert.ok(Buffer.byteLength(mod.__test.itemNotesBlock(item)) < 18200, "the block has a limit of its own");
  });

  await test("deploy request: 50 items with 10 KB descriptions stay under 60 KiB and list every id, title and commit", async () => {
    const mod = loadIndex(makeFakeDb(seed()), secrets);
    const items = Array.from({ length: 50 }, (_, i) => ({ id: `id${i}`, type: "feature", title: `Title ${i}`, desc: "d".repeat(10240), deployCommit: `sha${i}` }));
    const out = mod.__test.buildDeployFireText(items, (lines) => `HEAD\n${lines}\nTAIL`);
    assert.ok(!out.error, out.error);
    assert.ok(Buffer.byteLength(out.text) < 60 * 1024);
    items.forEach((i) => assert.ok(out.text.includes(i.id) && out.text.includes(i.title) && out.text.includes(i.deployCommit)));
    assert.ok(!out.text.includes("ddddd"), "descriptions are not sent");
  });

  await test("deploy request: a text that cannot fit names its size instead of firing", async () => {
    const mod = loadIndex(makeFakeDb(seed()), secrets);
    const out = mod.__test.buildDeployFireText([{ id: "a", type: "bug", title: "t" }], (lines) => `${"x".repeat(70000)}${lines}`);
    assert.match(out.error, /bytes for 1 items, over the 61440-byte limit/);
  });

  await test("deploy click: 18 long tickets fire once, body within 64 KiB; a 400 surfaces its body", async () => {
    const s = seed();
    s.projects[PID].deployBranch = "deploy/x";
    for (let i = 0; i < 18; i++) s.backlogItems[`t${i}`] = { projectId: PID, status: "ready-to-publish", type: "feature", title: `Long ${i}`, desc: "z".repeat(4000), deployCommit: `c${i}` };
    for (const reject of [false, true]) {
      const db = makeFakeDb(s);
      const mod = loadIndex(db, secrets);
      const bodies = [];
      const realFetch = global.fetch;
      global.fetch = async (url, opts) => {
        bodies.push(Buffer.byteLength(opts.body));
        return reject ? { ok: false, status: 400, text: async () => "bad payload" } : { ok: true, json: async () => ({ claude_code_session_id: "s1" }) };
      };
      try {
        const before = { name: "Display Types" };
        const after = { name: "Display Types", deployBranch: "deploy/x", deployNotifyRequestedAt: ts(Date.now()) };
        await mod.notifyOnProjectReadyToDeploy({ params: { projectId: PID }, data: { before: { data: () => before }, after: { data: () => after } } });
      } finally { global.fetch = realFetch; }
      assert.strictEqual(bodies.length, 1);
      assert.ok(bodies[0] <= 64 * 1024, `body ${bodies[0]}`);
      const r = db.__state.projects[PID].deployRoutine;
      if (reject) { assert.strictEqual(r.status, "error"); assert.match(r.errorMessage, /status 400.*bad payload/); }
      else assert.strictEqual(r.status, "in-progress");
    }
  });

  // A ticket refused at deploy after its WordPress side went live (a1url1yfUzDeQ2TIRPyZ).
  await test("a deploy request names the pages a refused ticket left on the website, and says nothing when there are none", async () => {
    for (const left of [true, false]) {
      const s = seed();
      s.backlogItems.shipping = { projectId: PID, status: "ready-to-publish", type: "feature", title: "Ships", deployCommit: "c1" };
      s.backlogItems.gone = { projectId: PID, status: "backlog", title: "Taken off", ...(left ? { "wordpressStep.status": "restore" } : {}) };
      s.backlogItems.elsewhere = { projectId: "other", status: "backlog", title: "Another project's", "wordpressStep.status": "restore" };
      const mod = loadIndex(makeFakeDb(s), secrets);
      const realFetch = global.fetch; const bodies = [];
      global.fetch = async (url, opts) => { bodies.push(JSON.parse(opts.body).text || ""); return { ok: true, json: async () => ({ claude_code_session_id: "s1" }) }; };
      try { await mod.notifyOnProjectReadyToDeploy({ params: { projectId: PID }, data: { before: { data: () => ({}) }, after: { data: () => ({ name: "PH Website", deployBranch: "deploy/x", deployNotifyRequestedAt: ts(Date.now()) }) } } }); } finally { global.fetch = realFetch; }
      const text = bodies.find((t) => t.includes("=== DEPLOY REQUEST"));
      assert.strictEqual(text.includes('Still on the website from a ticket that was refused at deploy: gone ("Taken off")'), left);
      assert.ok(!text.includes("elsewhere"));
    }
  });

  // ── Sessions that cannot start (GLSHHTwOUCcuz7VshLUF, 24 Dec 2026) ──────
  const REAL = { CLAUDE_ROUTINE_FIRE_URL: "https://api.anthropic.com/v1/claude_code/routines/trig_0secret/fire", CLAUDE_ROUTINE_TOKEN: "sk-ant-oat01-secret" };
  const noSecret = (v, where) => { for (const s of ["trig_0secret", "sk-ant-oat01-secret"]) assert.ok(!JSON.stringify(v).includes(s), `${s} in ${where}`); };
  const echo = `overloaded: ${REAL.CLAUDE_ROUTINE_FIRE_URL} with Bearer ${REAL.CLAUDE_ROUTINE_TOKEN}`;
  const withStub = async (stub, fn) => { const real = global.fetch; global.fetch = stub; try { await fn(); } finally { global.fetch = real; } };
  const deploy = (mod, after) => mod.notifyOnProjectReadyToDeploy({ params: { projectId: PID }, data: { before: { data: () => ({}) }, after: { data: () => ({ name: "PH Website", deployBranch: "deploy/x", deployNotifyRequestedAt: ts(Date.parse("2026-12-24T11:02:00.123Z")), ...after }) } } });

  await test("what the fire call answered is kept on lastFire (status, message, Routine, model), never the token or the fire address", async () => {
    const db = makeFakeDb(seed());
    const mod = loadIndex(db, REAL);
    await withStub(async () => ({ ok: false, status: 503, text: async () => echo }), () => click(db, mod, { notifyItemIds: ["a"] }));
    const f = db.__state.backlogItems.a.lastFire;
    assert.deepStrictEqual([f.httpStatus, f.status, f.firedVia, f.account, f.model, f.deferred], [503, "retrying", "shared", "shared", "standard", false]);
    assert.match(f.detail, /^overloaded: /);
    noSecret(db.__state.backlogItems, "the card"); noSecret(db.__state.projects, "the project");
    await withStub(async () => { throw new Error(`Failed to parse URL from ${REAL.CLAUDE_ROUTINE_FIRE_URL}`); }, () => click(db, mod, { notifyItemIds: ["a"] }));
    noSecret(db.__state.backlogItems, "the card after a network error");
    assert.strictEqual(db.__state.backlogItems.a.lastFire.detail, null, "the answer before is not left behind");
  });

  await test("ten fires of a build that never starts leave one [pre-flight] note per model, and a session that starts makes the next one news again", async () => {
    const db = makeFakeDb(seed());
    const mod = loadIndex(db, secrets);
    const said = [];
    const fire = async (model) => {
      db.__writes.length = 0;
      db.__state.backlogItems.a.modelFallback = { from: "standard", to: model, at: new Date(), reason: "x", tried: [] };
      await withStub(fireStub(), () => click(db, mod, { notifyItemIds: ["a"] }));
      said.push(...db.__writes.filter((w) => w.id === "a" && w.data.notes).flatMap((w) => w.data.notes.items).filter((n) => /^\[pre-flight\] Model/.test(n.text)));
    };
    for (let n = 0; n < 10; n++) await fire(n % 2 ? "advanced" : "standard");
    assert.deepStrictEqual(said.map((n) => n.text.match(/build: ([^.]+)\./)[1]), ["Standard", "Advanced (Opus)"]);
    assert.strictEqual(db.__state.backlogItems.a.preflight.model, "advanced", "the card still says which model it is on");
    db.__state.backlogItems.a.buildSession = { attemptId: db.__state.backlogItems.a.buildAttemptId, heartbeatAt: new Date() };
    await fire("standard");
    assert.strictEqual(said.length, 3);
  });

  await test("the Deploy fire asks for a heartbeat first, names its click, and records the train, the Routine and a clean lastAppliedItemId", async () => {
    const s = seed();
    s.backlogItems.x = { projectId: PID, status: "ready-to-publish", type: "feature", title: "X", deployCommit: "c1" };
    s.projects[PID].deployRoutine = { lastAppliedItemId: "older", heartbeatAt: "2026-12-20T00:00:00Z" };
    const db = makeFakeDb(s); const mod = loadIndex(db, REAL); let text = "";
    await withStub(async (u, o) => { text = JSON.parse(o.body).text || text; return { ok: true, status: 200, json: async () => ({ claude_code_session_id: "s1" }) }; }, () => deploy(mod));
    const line = text.split("\n").find((l) => l.startsWith("HEARTBEAT, your first action"));
    assert.ok(text.indexOf(line) < text.indexOf("Items:"));
    assert.ok(line.includes("click of 2026-12-24T11:02:00.123Z") && line.includes("every 10 minutes through every step") && line.includes("updateMask.fieldPaths=deployRoutine.heartbeatAt and no other field"));
    const p = db.__state.projects[PID];
    assert.deepStrictEqual([p.deployRoutine.status, p.deployRoutine.account, p.deployRoutine.httpStatus, p.deployRoutine.lastAppliedItemId], ["in-progress", "shared", 200, null]);
    const { deployTrainKey } = require("../functions/card-state");
    assert.strictEqual(p.deployClickTrain.key, deployTrainKey([{ id: "x", ...s.backlogItems.x }]));
    assert.strictEqual(p.deployClickTrain.clickAt.toMillis(), Date.parse("2026-12-24T11:02:00.123Z"));
  });

  await test("a Deploy fire refused for a usage limit is recorded as one and said first; the token and address are kept out", async () => {
    const s = seed();
    s.backlogItems.x = { projectId: PID, status: "ready-to-publish", title: "X", deployCommit: "c1" };
    const db = makeFakeDb(s); const mod = loadIndex(db, REAL);
    const resets = new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 19) + "Z";
    await withStub(async () => ({ ok: false, status: 429, text: async () => `You've hit your weekly limit, resets ${resets}. ${echo}` }), () => deploy(mod));
    const r = db.__state.projects[PID].deployRoutine;
    assert.match(r.errorMessage, /^Usage limit reached, lifts .* Sydney time\. Routine fire endpoint responded with status 429/);
    const [cap] = Object.values(db.__state.systemStatus.usageLimits.caps);
    assert.deepStrictEqual([cap.account, cap.model, cap.resetsAt.getTime()], ["shared", "all", Date.parse(resets)]);
    noSecret(db.__state, "anything stored");
  });

  await test("a Deploy session that reports after its release was flagged as silent starts the automation, and its reason is the refusal on record", async () => {
    const s = seed();
    s.backlogItems.x = { projectId: PID, status: "ready-to-publish", title: "X", deployCommit: "c1", blocked: { reason: "waiting-on-input", kind: "wordpress-step" } };
    const at = Date.parse("2026-12-24T19:29:00Z");
    const silent = { ...s.projects[PID], repoFolder: "ph-website", deployNotifyRequestedAt: "2026-12-24T19:03:00Z", deployRequestHandledAt: "2026-12-24T19:03:00Z", deploySilence: { clickAt: "2026-12-24T19:03:00Z", at: new Date(at).toISOString(), message: "Not merged: silent" },
      deployRoutine: { status: "error", sessionId: "s1", firedAt: "2026-12-24T19:03:05Z", finishedAt: new Date(at).toISOString(), errorMessage: "Not merged: silent" }, deployRefused: { reason: "Not merged: silent", retry: true } };
    const report = { ...silent, deployRoutine: { ...silent.deployRoutine, finishedAt: "2026-12-24T19:42:00Z", errorMessage: "A fact check failed" } };
    s.projects[PID] = JSON.parse(JSON.stringify(report));
    const db = makeFakeDb(s); const mod = loadIndex(db, { ...REAL, GH_DISPATCH_TOKEN: "gh" }); let n = 0;
    const event = (b, a) => ({ params: { projectId: PID }, data: { before: { data: () => b }, after: { data: () => a } } });
    await withStub(async (url) => { if (/dispatches/.test(url)) n++; return { ok: true, status: 204, json: async () => ({}), text: async () => "" }; }, async () => {
      await mod.onProjectReadyForAutomation(event(silent, report));
      await mod.onDeployRoutineSettled(event(silent, report));
      assert.strictEqual(n, 1);
      await mod.onProjectReadyForAutomation(event(report, { ...report, name: "Renamed" }));
      assert.strictEqual(n, 1, "once");
    });
    assert.deepStrictEqual([db.__state.projects[PID].deployRefused.reason, db.__state.projects[PID].deployRefused.retry], ["A fact check failed", false]);
  });

  // Per-ticket model requirement (t1CU2q6LlxGd5pFB9vwG): the requirement rides
  // in each ticket's own fire, and the automation refuses an Advanced patch
  // that wasn't built on Opus.
  await test("an Advanced ticket's fire carries the Opus rule; a Standard one only asks for builtByModel", async () => {
    const sd = seed();
    sd.backlogItems.a.model = "advanced";
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(db, mod); } finally { global.fetch = realFetch; }
    const a = stub.calls.find((t) => t.includes("(ticket a)"));
    const b = stub.calls.find((t) => t.includes("(ticket b)"));
    assert.ok(a.includes("=== MODEL REQUIREMENT: ADVANCED (Claude Opus) ==="), "Advanced block present");
    assert.ok(a.includes('model "opus"') && a.includes("build it here on this session's own model") && !a.includes('reason: "model-unavailable"') && a.includes("builtByModel"), "delegate, else build anyway (never flag), record");
    assert.ok(a.includes("=== ADVISOR PRE-FLIGHT") && a.includes("Advanced (Opus)"), "the pre-flight's pick and why");
    assert.ok(a.includes("Per-ticket model requirement"), "points at the instructions section");
    assert.ok(!b.includes("MODEL REQUIREMENT: ADVANCED"), "no Advanced block on a Standard ticket");
    assert.ok(b.includes("Model requirement: Standard") && b.includes("builtByModel"));
    assert.ok(a.includes("=== ADVISOR: Fable (claude-fable-5-2) ===") && b.includes("=== ADVISOR: Fable (claude-fable-5-2) ==="), "every build fire names the advisor");
  });

  await test("the review fire tags each ticket's model and asks for reviewedByModel", async () => {
    const sd = seed();
    Object.assign(sd.backlogItems.a, { status: "ready-for-testing", deployCommit: "aaa1111", model: "advanced" });
    Object.assign(sd.backlogItems.b, { status: "ready-for-testing", deployCommit: "bbb2222" });
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try {
      const before = { name: "Display Types" };
      const after = { name: "Display Types", reviewRequestedAt: ts(Date.now()) };
      await mod.notifyOnProjectReviewBatch({ params: { projectId: PID }, data: { before: { data: () => before }, after: { data: () => after } } });
    } finally { global.fetch = realFetch; }
    assert.strictEqual(stub.calls.length, 1);
    const text = stub.calls[0];
    assert.match(text, /\[id: a\].*\[Model: Advanced — review on Claude Opus only\]/);
    assert.match(text, /\[id: b\].*\[Model: Standard\]/);
    assert.ok(text.includes("reviewedByModel") && text.includes("model-unavailable: needs Claude Opus"));
  });

  // The advisor takes every send-back first (ugWwh1Mvgc0QqSA56lRn).
  await test("a triage request starts one session per ticket, on the card's own record; one that cannot start says so there", async () => {
    const sd = seed();
    const AT = "2026-12-23T01:00:00.000Z";
    const back = { status: "backlog", deployCommits: ["c1"], lastFailureReason: { at: AT, text: "docs: x", action: "review-kickback" }, triage: { id: AT, status: "requested", from: "review", requestedAt: AT } };
    Object.assign(sd.backlogItems.a, back);
    Object.assign(sd.backlogItems.b, back, { ownerEmail: "nobody@example.com" });
    Object.assign(sd.backlogItems.c, back, { triage: { ...back.triage, status: "done" } });
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const ask = async (before, after) => {
      const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
      try { await mod.notifyOnProjectTriage({ params: { projectId: PID }, data: { before: { data: () => before }, after: { data: () => after } } }); } finally { global.fetch = realFetch; }
      return stub.calls;
    };
    const after = { name: "Display Types", deployBranch: "deploy/x", triageRequestedAt: ts(5), triageScope: { itemIds: ["a", "b", "c", "gone"], requestedAt: ts(5) } };
    assert.deepStrictEqual(await ask(after, { ...after, name: "Renamed" }), [], "only a new request");
    const calls = await ask({ name: "Display Types" }, after);
    assert.strictEqual(calls.length, 1, "the open one with a Routine to run on");
    assert.ok(calls[0].startsWith('=== TRIAGE REQUEST for "Display Types" (projectId: proj1)') && calls[0].includes("Ticket a was sent back") && calls[0].includes("After 2026-12-23T01:10:00.000Z") && calls[0].includes("BOARD ACCESS"));
    assert.strictEqual(db.__state.backlogItems.a.triage.fire.sessionId, "session_1");
    assert.strictEqual(db.__state.backlogItems.a.triage.status, "requested", "the rest of the record is kept");
    assert.match(db.__state.backlogItems.b.triage.fire.error, /nobody@example\.com/, "never on someone else's account");
    assert.ok(!db.__state.backlogItems.c.triage.fire);
  });

  // The fact check before testing (a1url1yfUzDeQ2TIRPyZ).
  await test("a fact check starts a session of its own per ticket, recorded on the card, and its answer starts the automation at once", async () => {
    const sd = seed();
    const fc = require("../functions/fact-check");
    const claims = [{ statement: "Kevel lets you build your own platform.", urls: ["https://www.kevel.com/a"] }];
    const open = { factClaims: claims, factCheck: { id: "2026-12-23T01:00:00.000Z", status: "requested", tries: 1, pending: fc.claimsOf({ factClaims: claims }).map((c) => c.hash), pages: [{ url: "https://www.kevel.com/a", outcome: "read", reason: "", doc: "0" }] } };
    Object.assign(sd.backlogItems.a, open);
    Object.assign(sd.backlogItems.b, open, { factCheckResult: { checkId: open.factCheck.id } });
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, { ...secrets, GH_DISPATCH_TOKEN: "gh" });
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    const after = { name: "PH Website", factCheckRequestedAt: ts(5), factCheckScope: { itemIds: ["a", "b"], requestedAt: ts(5) } };
    const ask = (b) => mod.notifyOnProjectFactCheck({ params: { projectId: PID }, data: { before: { data: () => b }, after: { data: () => after } } });
    try { await ask(after); assert.strictEqual(stub.calls.length, 0); await ask({}); } finally { global.fetch = realFetch; }
    assert.strictEqual(stub.calls.length, 1, "the one with no answer yet");
    for (const w of ["=== FACT CHECK REQUEST for", claims[0].statement, "https://www.kevel.com/a (read: factSources/0)", "BOARD ACCESS"]) assert.ok(stub.calls[0].includes(w), w);
    assert.deepStrictEqual([db.__state.backlogItems.a.factCheck.fire.sessionId, db.__state.backlogItems.a.factCheck.status], ["session_1", "requested"]);
    let dispatched = 0;
    global.fetch = async (url) => { if (/api\.github\.com.*dispatches/.test(url)) dispatched++; return { ok: true, status: 204, json: async () => ({}), text: async () => "" }; };
    const write = (b, a) => mod.onBacklogItemReadyForAutomation({ params: { itemId: "a" }, data: { before: { data: () => b }, after: { data: () => a } } });
    const answered = { ...open, factCheckResult: { checkId: open.factCheck.id } };
    try { await write(open, answered); await write(answered, { ...answered, title: "t" }); await write(open, { ...open, factCheckResult: { checkId: "older" } }); } finally { global.fetch = realFetch; }
    assert.strictEqual(dispatched, 1);
  });

  await test("a Deploy session that stops with an error starts the automation, which takes a refused ticket off", async () => {
    const mod = loadIndex(makeFakeDb(seed()), { ...secrets, GH_DISPATCH_TOKEN: "gh" });
    let dispatched = 0;
    const realFetch = global.fetch;
    global.fetch = async (url) => { if (/api\.github\.com.*dispatches/.test(url)) dispatched++; return { ok: true, status: 204, json: async () => ({}), text: async () => "" }; };
    const write = (b, a) => mod.onProjectReadyForAutomation({ params: { projectId: PID }, data: { before: { data: () => b }, after: { data: () => a } } });
    const at = (status, more) => ({ deployRoutine: { status, sessionId: "s", ...more } });
    try { await write(at("in-progress"), at("error")); await write(at("error"), at("error", { x: 1 })); await write(at("in-progress"), at("done")); await write(at("in-progress"), at("error", { sessionId: null })); } finally { global.fetch = realFetch; }
    assert.strictEqual(dispatched, 1);
  });

  await test("a source page request is answered once, on its own document", async () => {
    const mod = loadIndex(makeFakeDb(seed()), secrets);
    const sets = [];
    const event = (data) => ({ params: { readId: "r1" }, data: { after: { data: () => data, ref: { set: async (d, o) => sets.push([d, o]) } } } });
    await mod.onSourceReadRequested(event({ url: "https://evil.example/" }));
    assert.deepStrictEqual([sets.length, sets[0][0].result.outcome, sets[0][1]], [1, "refused", { merge: true }]);
    await mod.onSourceReadRequested(event({ url: "https://evil.example/", result: { outcome: "refused" } }));
    assert.strictEqual(sets.length, 1);
  });

  await test("the advisor's decision, and a session that could not start, each start the automation at once", async () => {
    const mod = loadIndex(makeFakeDb(seed()), { ...secrets, GH_DISPATCH_TOKEN: "gh" });
    const open = { triage: { id: "x", status: "requested" } }, answered = { ...open, triageDecision: { triageId: "x", route: "rebuild" } };
    const writes = async (before, after) => {
      let n = 0; const realFetch = global.fetch;
      global.fetch = async (url) => { if (/api\.github\.com.*dispatches/.test(url)) n++; return { ok: true, status: 204, json: async () => ({}), text: async () => "" }; };
      try { await mod.onBacklogItemReadyForAutomation({ params: { itemId: "a" }, data: { before: { data: () => before }, after: { data: () => after } } }); } finally { global.fetch = realFetch; }
      return n;
    };
    assert.strictEqual(await writes(open, answered), 1);
    assert.strictEqual(await writes(answered, { ...answered, title: "t" }), 0, "once");
    assert.strictEqual(await writes(open, { triage: { ...open.triage, fire: { error: "429" } } }), 1);
    assert.strictEqual(await writes({}, { triage: { id: "x", status: "done" }, triageDecision: { triageId: "x" } }), 0, "too late to matter");
  });

  await test("a rebuild's fire carries the advisor's fix note, and a review after a documents correction covers only that", async () => {
    const sd = seed();
    sd.backlogItems.a.fixNote = { file: "a/b.js", wrong: "it sorts by name", right: "it sorts by date", test: "sort.test.js" };
    Object.assign(sd.backlogItems.b, { status: "ready-for-testing", deployCommit: "ddd", deployCommits: ["ccc", "ddd"], triage: { docsCommit: "ddd" } });
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try {
      await click(db, mod, { notifyItemIds: ["a", "c"] });
      await mod.notifyOnProjectReviewBatch({ params: { projectId: PID }, data: { before: { data: () => ({}) }, after: { data: () => ({ name: "Display Types", reviewRequestedAt: ts(Date.now()) }) } } });
    } finally { global.fetch = realFetch; }
    const a = stub.calls.find((x) => x.includes("(ticket a)")), c = stub.calls.find((x) => x.includes("(ticket c)"));
    for (const want of ["=== FIX NOTE", "File: a/b.js", "What is wrong: it sorts by name", "What right looks like: it sorts by date", "Test that proves it: sort.test.js"]) assert.ok(a.includes(want), want);
    assert.ok(!c.includes("FIX NOTE"));
    assert.match(stub.calls.find((x) => x.startsWith("=== REVIEW REQUEST")), /Review only the documents correction in ddd\. The code commit before it \(ccc\)/);
  });

  await test("test steps: the build's fire asks for results and a tighter step, and the review lists what the build could not run first", async () => {
    const desc = (steps) => `## Outcome\nThe list sorts by date for everyone who opens it.\n\n## Test steps\n${steps}\n\n## Dependencies\nNone\n\n## Spec reference\nNone`;
    const sd = seed();
    sd.backlogItems.a.desc = desc("1. check it works");
    Object.assign(sd.backlogItems.b, { status: "ready-for-testing", deployCommit: "ddd", buildAttemptId: "b1", desc: desc("1. Open it: newest is first.\n2. Open it on an iPad: newest is first."),
      stepResults: { attemptId: "b1", steps: [{ step: 1, result: "passed", evidence: "ran sort.test.js, newest first" }, { step: 2, result: "not-run", reason: "it needs a real iPad" }] } });
    const db = makeFakeDb(sd);
    const mod = loadIndex(db, secrets);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try {
      await click(db, mod, { notifyItemIds: ["a"] });
      await mod.notifyOnProjectReviewBatch({ params: { projectId: PID }, data: { before: { data: () => ({}) }, after: { data: () => ({ name: "Display Types", reviewRequestedAt: ts(Date.now()) }) } } });
    } finally { global.fetch = realFetch; }
    const a = stub.calls.find((x) => x.includes("(ticket a)"));
    assert.match(a, /Tighten step 1, which nobody could fail as written: "check it works"/);
    const card = db.__state.backlogItems.a;
    assert.strictEqual(card.lastFire.stepResults, true, "so its patch is held to them");
    assert.ok(a.includes(`stepResults in the same PATCH as patchFiles: {attemptId: "${card.buildAttemptId}"`));
    const review = stub.calls.find((x) => x.startsWith("=== REVIEW REQUEST"));
    assert.ok(review.indexOf("Step 2 (it needs a real iPad)") > 0 && review.indexOf("Step 2 (it needs a real iPad)") < review.indexOf("Passed by the build: step 1."), review);
    const { lastFireRecord } = mod.__test;
    assert.strictEqual(lastFireRecord({ result: { sessionId: "s", buildAttemptId: "x" }, prior: { stepResults: true } }).stepResults, false, "never inherited: a weekly run is asked for none");
    assert.ok(!("stepResults" in lastFireRecord({ result: { error: "x", status: 500 }, prior: {} })), "a fire that did not start leaves the current attempt's");
  });

  for (const [post, line] of [["The week 2 post.", " Do not use Fable."], ["The week 2 post.", " Do not use Fable for this ticket or its review."], ["The week 2 post, shown when we launch", "\nDo not use Fable."], ["The week 2 post", "\nDo not use Fable\nCaptions must be burnt in."]]) await test(`a video ticket that says ${JSON.stringify(post + line)} is held with one comment and not fired until it is edited`, async () => {
    const s = seed(), OWN = `## Outcome\n${post}${line}\n\n## Test steps\n1. Watch it.`;
    s.backlogItems.b = { ...s.backlogItems.b, title: "Week 2 LinkedIn video", desc: OWN, notes: [], dependsOnItemIds: [] };
    s.backlogItems.c = { ...s.backlogItems.c, desc: "## Outcome\nMake the menu animations quicker. Do not use Fable.", model: "advanced", modelAuto: false };
    const db = makeFakeDb(s), mod = loadIndex(db, secrets), realFetch = global.fetch, stub = fireStub();
    global.fetch = stub;
    try {
      await click(db, mod, { notifyItemIds: ["a", "b", "c"] });
      const card = () => db.__state.backlogItems.b;
      const said = () => db.__writes.filter((w) => JSON.stringify(w).includes("says not to use Fable. Which is right")).length;
      assert.strictEqual(stub.calls.length, 2, "the other two start");
      assert.ok(!card().lastFire && card().blocked.setBy === "model-pick");
      assert.strictEqual(db.__state.backlogItems.c.lastFire.model, "advanced");
      assert.strictEqual(said(), 1);
      await click(db, mod, { notifyItemIds: ["b"] });
      assert.strictEqual(db.__state.projects[PID].notifyRoutine.errorMessage, "Every selected ticket needs an edit before it can build — its card says what to change");
      card().blocked = null; // cleared, with nothing changed
      await click(db, mod, { notifyItemIds: ["b"] });
      assert.deepStrictEqual([stub.calls.length, said(), !!card().blocked], [2, 1, true], "held again, no second comment");
      // An edit that ends it takes the flag off; the next click starts it on Fable.
      const tx = { runTransaction: (fn) => fn({ get: async () => ({ exists: true, data: () => card() }), update: (r, u) => Object.assign(card(), u) }) };
      const edited = () => { const then = { ...card() }; return { data: { before: { data: () => ({}) }, after: { data: () => then, ref: {} } } }; };
      const lift = (event) => mod.__test.liftModelHold(event, tx);
      assert.strictEqual(await lift(edited()), null);
      card().desc = OWN.replace(line, "");
      const late = edited(), held = card().blocked;
      card().blocked = { reason: "needs-decision", setBy: "ph-ticket-intake" };
      assert.strictEqual(await lift(late), null, "a flag intake set on the same edit stays");
      card().blocked = held;
      await lift(edited());
      assert.strictEqual(card().blocked, null);
      await click(db, mod, { notifyItemIds: ["b"] });
      assert.deepStrictEqual([stub.calls.length, card().lastFire.model], [3, "fable"]);
    } finally { global.fetch = realFetch; }
  });

  await test("a card that cannot be written does not stop the rest of the click", async () => {
    const s = seed();
    s.backlogItems.b = { ...s.backlogItems.b, title: "Week 2 LinkedIn video", desc: "## Outcome\nThe post. Do not use Fable.", notes: [], dependsOnItemIds: [] };
    const db = makeFakeDb(s), realFetch = global.fetch, stub = fireStub(), real = db.collection;
    db.collection = (name) => { const col = real(name); return { ...col, doc: (id) => { const d = col.doc(id); return name === "backlogItems" && id === "b" ? { ...d, set: async () => { throw new Error("write refused"); } } : d; } }; };
    const mod = loadIndex(db, secrets);
    global.fetch = stub;
    try {
      await click(db, mod, { notifyItemIds: ["a", "b"] });
      assert.deepStrictEqual([stub.calls.length, stub.calls[0].includes("(ticket a)")], [1, true], "a starts; b is still not fired");
    } finally { global.fetch = realFetch; }
  });

  await test("modelGuardRefusal: an Advanced patch is never refused (21 Dec 2026); a note says which model built it", async () => {
    const m = require("../functions/model-requirement.js");
    assert.strictEqual(m.modelGuardRefusal({ title: "plain" }), null, "Standard (unset) is never refused");
    assert.strictEqual(m.modelGuardRefusal({ model: "standard", builtByModel: "claude-sonnet-5-5" }), null);
    assert.strictEqual(m.modelGuardRefusal({ model: "advanced", builtByModel: "claude-opus-5-5" }), null);
    assert.strictEqual(m.modelGuardRefusal({ model: "advanced", builtByModel: "Claude Opus 5.5" }), null);
    for (const builtByModel of ["claude-sonnet-5-5", "claude-haiku-5-5", "", undefined]) {
      assert.strictEqual(m.modelGuardRefusal({ model: "advanced", builtByModel }), null, `lands: ${builtByModel}`);
      assert.match(m.advancedFallbackNote({ model: "advanced", builtByModel }), /not Claude Opus/);
    }
    assert.strictEqual(m.normaliseModelRequirement("advanced"), "advanced");
    for (const v of [undefined, null, "", "opus", "standard"]) assert.strictEqual(m.normaliseModelRequirement(v), "standard");
  });

  await test("run-backlog-automation.js applies the model guard before anything lands", async () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../scripts/run-backlog-automation.js"), "utf8");
    const body = src.slice(src.indexOf("async function processApplyPatch("));
    const guard = body.indexOf("modelGuardRefusal(item)");
    assert.ok(guard > 0, "processApplyPatch calls modelGuardRefusal");
    assert.ok(guard < body.indexOf("syncTrainWithMain") || body.indexOf("syncTrainWithMain") < 0, "before the train is touched");
    assert.ok(guard < body.indexOf("workflowPathsIn(item.patchFiles)"), "before any git work");
    const after = body.slice(guard, guard + 900);
    assert.match(after, /patchReady: false[\s\S]*queueBuildRequest/, "clears patchReady and queues it for Fable again");
    assert.ok(!/blocked:/.test(after), "never flags the card");
    assert.match(body.slice(guard, guard + 1400), /advancedFallbackNote\(item\)/, "an Advanced patch on another model lands with a note");
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
