// Drives the REAL functions/index.js Cloud Function
// (onBacklogItemTrainLockRecompute) end to end, not a reimplementation of
// its logic — the same "require the real file under stubbed Firebase
// SDKs" approach test/mcp-server.test.js already uses for mcp-server.js
// (test/mcp-stubs.js), just with its own smaller stub set here because
// index.js pulls in a few modules (firebase-functions/params,
// firebase-admin/app, google-auth-library) mcp-stubs.js doesn't need to
// know about.
//
// No emulator, no credentials, no network, no installed firebase-admin/
// firebase-functions packages required — this sandbox has neither, which
// is exactly why index.js has never had a test before this.
//
// Run with:  node test/train-lock-trigger.test.js
"use strict";
const assert = require("assert");
const path = require("path");
const Module = require("module");

// ── A tiny in-memory Firestore stand-in — only the surface index.js's new
// trigger actually calls: collection().doc().get()/.set(merge), and
// collection().where(field,"==",value).get() returning {docs:[{data()}]}.
function makeFakeDb(seed) {
  const state = { projects: {}, backlogItems: {}, releaseGroups: {} };
  for (const [col, docs] of Object.entries(seed || {})) {
    for (const [id, data] of Object.entries(docs)) state[col][id] = data;
  }
  function resolveValue(v) {
    if (v && v.__sentinel === "serverTimestamp") return new Date().toISOString();
    return v;
  }
  function docRef(collection, id) {
    return {
      async get() {
        const raw = state[collection][id];
        return { id, exists: raw !== undefined, data: () => raw };
      },
      async set(data, opts) {
        const existing = state[collection][id];
        const resolved = {};
        for (const [k, v] of Object.entries(data)) resolved[k] = resolveValue(v);
        state[collection][id] = (opts && opts.merge && existing) ? Object.assign({}, existing, resolved) : resolved;
      },
    };
  }
  function collectionRef(name) {
    state[name] = state[name] || {};
    return {
      doc: (id) => docRef(name, id),
      where(field, op, value) {
        if (op !== "==") throw new Error(`stub: unsupported operator ${op}`);
        return {
          async get() {
            const docs = Object.values(state[name]).filter((d) => d[field] === value).map((d) => ({ id: d.id, data: () => d }));
            return { docs };
          },
        };
      },
    };
  }
  return { collection: collectionRef, __state: state };
}

function installStubs(db) {
  const stubs = {
    "firebase-functions/v2/firestore": {
      onDocumentUpdated: (opts, handler) => handler,
      onDocumentWritten: (opts, handler) => handler,
    },
    "firebase-functions/params": { defineSecret: () => ({ value: () => "" }) },
    "firebase-functions/logger": { info() {}, warn() {}, error() {}, debug() {} },
    "firebase-admin/app": { initializeApp: () => ({}) },
    "firebase-admin/firestore": {
      getFirestore: () => db,
      FieldValue: {
        serverTimestamp: () => ({ __sentinel: "serverTimestamp" }),
        arrayUnion: (...items) => ({ __sentinel: "arrayUnion", items }),
      },
    },
    // Only pulled in because index.js's own final lines require
    // ./mcp-server, which needs this — never exercised by this test.
    "firebase-admin/auth": {
      getAuth: () => ({
        verifyIdToken: async () => { throw new Error("stub: not used by this test"); },
        getUserByEmail: async () => { throw new Error("stub: not used by this test"); },
        createUser: async () => ({}),
        setCustomUserClaims: async () => {},
      }),
    },
    "firebase-functions/v2/https": { onRequest: (opts, handler) => handler },
    "google-auth-library": { GoogleAuth: class GoogleAuthStub {} },
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  return { restore() { Module._load = originalLoad; } };
}

function loadIndexFresh(db) {
  const stub = installStubs(db);
  const indexPath = require.resolve("../functions/index.js");
  delete require.cache[indexPath];
  delete require.cache[require.resolve("../functions/mcp-server.js")];
  let mod;
  try {
    mod = require(indexPath);
  } finally {
    stub.restore();
  }
  return mod;
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failures.push([name, err]); console.log(`FAIL  ${name}\n      ${err && err.stack ? err.stack : err}`); }
}

function fakeEvent({ itemId, before, after }) {
  return {
    params: { itemId },
    data: {
      before: before === undefined ? undefined : { data: () => before },
      after: after === undefined ? undefined : { data: () => after },
    },
  };
}

(async () => {
  await test("index.js loads and exports onBacklogItemTrainLockRecompute", () => {
    const db = makeFakeDb();
    const mod = loadIndexFresh(db);
    assert.strictEqual(typeof mod.onBacklogItemTrainLockRecompute, "function");
  });

  await test("THE TICKET, end to end through the real trigger: deleting the last approved ticket clears trainLocked, trainStatus and trainNote", async () => {
    const db = makeFakeDb({
      projects: {
        p1: { name: "Backlog Tracker & FAQs", trainLocked: true, trainStatus: "conflict", trainNote: "stale note from before the tickets were deleted" },
      },
      backlogItems: {
        // Every other approved ticket on this train was already deleted —
        // this is the last one, and this event is its own deletion.
      },
    });
    const mod = loadIndexFresh(db);

    await mod.onBacklogItemTrainLockRecompute(fakeEvent({
      itemId: "lastItem",
      before: { projectId: "p1", status: "ready-to-publish", deployCommit: "sha1" },
      after: undefined, // deleteDoc()
    }));

    const project = db.__state.projects.p1;
    assert.strictEqual(project.trainLocked, false, "trainLocked should be cleared");
    assert.strictEqual(project.trainStatus, "idle", "the stale trainStatus should be reset");
    assert.strictEqual(project.trainNote, null, "the stale trainNote should be cleared");
  });

  await test("deleting one of TWO approved tickets leaves the lock in place", async () => {
    const db = makeFakeDb({
      projects: { p1: { trainLocked: true, trainStatus: "idle" } },
      backlogItems: {
        stillThere: { projectId: "p1", status: "ready-to-publish", deployCommit: "sha2" },
      },
    });
    const mod = loadIndexFresh(db);

    await mod.onBacklogItemTrainLockRecompute(fakeEvent({
      itemId: "deletedOne",
      before: { projectId: "p1", status: "ready-to-publish", deployCommit: "sha1" },
      after: undefined,
    }));

    assert.strictEqual(db.__state.projects.p1.trainLocked, true, "another approved ticket is still on the train");
  });

  await test("Failed testing (status -> backlog, revertRequested written) does NOT clear the lock until the revert actually completes", async () => {
    const db = makeFakeDb({ projects: { p1: { trainLocked: true, trainStatus: "idle" } }, backlogItems: {} });
    const mod = loadIndexFresh(db);

    // app.js's failTesting(): status backlog, revertRequested true, the
    // commit is still untouched until processRevertFromTrain runs.
    await mod.onBacklogItemTrainLockRecompute(fakeEvent({
      itemId: "rejected1",
      before: { projectId: "p1", status: "ready-for-testing", deployCommit: "sha1" },
      after: { projectId: "p1", status: "backlog", revertRequested: true, deployCommit: "sha1" },
    }));
    assert.strictEqual(db.__state.projects.p1.trainLocked, true, "still on the branch until the revert finishes");
  });

  await test("...and DOES clear once run-backlog-automation.js's processRevertFromTrain finishes the revert", async () => {
    const db = makeFakeDb({ projects: { p1: { trainLocked: true, trainStatus: "idle" } }, backlogItems: {} });
    const mod = loadIndexFresh(db);

    // processRevertFromTrain's own successful-revert write: revertRequested
    // and deployCommit both clear together.
    await mod.onBacklogItemTrainLockRecompute(fakeEvent({
      itemId: "rejected1",
      before: { projectId: "p1", status: "backlog", revertRequested: true, deployCommit: "sha1" },
      after: { projectId: "p1", status: "backlog", revertRequested: false, deployCommit: null },
    }));
    assert.strictEqual(db.__state.projects.p1.trainLocked, false);
  });

  await test("a write that never touches train-relevant fields is a no-op (no project read/write happens)", async () => {
    const db = makeFakeDb({ projects: { p1: { trainLocked: true, trainStatus: "idle" } }, backlogItems: {} });
    const mod = loadIndexFresh(db);

    // A plain title edit on a Backlog card, nowhere near the train.
    await mod.onBacklogItemTrainLockRecompute(fakeEvent({
      itemId: "unrelated1",
      before: { projectId: "p1", status: "backlog", title: "Old title" },
      after: { projectId: "p1", status: "backlog", title: "New title" },
    }));
    assert.strictEqual(db.__state.projects.p1.trainLocked, true, "an unrelated edit must never touch the lock");
  });

  await test("never unlocks a project that's mid-deploy, even if this write looks like the train just emptied", async () => {
    const db = makeFakeDb({ projects: { p1: { trainLocked: true, trainStatus: "deploying" } }, backlogItems: {} });
    const mod = loadIndexFresh(db);

    await mod.onBacklogItemTrainLockRecompute(fakeEvent({
      itemId: "item1",
      before: { projectId: "p1", status: "ready-to-publish", deployCommit: "sha1" },
      after: { projectId: "p1", status: "published-live", deployCommit: "sha1" },
    }));
    assert.strictEqual(db.__state.projects.p1.trainLocked, true, "finishTrain() itself owns clearing the lock once it's done");
  });

  // ── onDeployRoutineSettled: the pipeline takes the train when the Routine can't ──
  function projectEvent(before, after) {
    return {
      params: { projectId: "p1" },
      data: {
        before: before === undefined ? undefined : { data: () => before },
        after: after === undefined ? undefined : { data: () => after },
      },
    };
  }
  const clicked = { name: "Display Types & DSP Integration", trainLocked: true, trainStatus: "idle", trainReady: false, deployNotifyRequestedAt: "2026-09-25T23:14:54Z" };

  await test("4 Oct 2026, through the real trigger: a done report that overwrote deployRoutine (no firedAt) -> trainReady is set at once", async () => {
    const running = { ...clicked, deployRoutine: { status: "in-progress", firedAt: "2026-09-25T23:14:56Z", sessionUrl: "https://claude.ai/code/x" } };
    // What the Routine actually writes: the whole map, {status, finishedAt} — firedAt gone.
    const settled = { ...clicked, deployRoutine: { status: "done", finishedAt: "2026-09-25T23:16:40Z" } };
    const db = makeFakeDb({ projects: { p1: settled } });
    const mod = loadIndexFresh(db);
    assert.strictEqual(typeof mod.onDeployRoutineSettled, "function");
    await mod.onDeployRoutineSettled(projectEvent(running, settled));
    const project = db.__state.projects.p1;
    assert.strictEqual(project.trainReady, true, "the pipeline now owns the merge");
    assert.match(project.trainNote, /without the Routine's hand-over/);
    assert.match(project.trainNote, /reported "done"/);
  });

  await test("an error report is the Routine refusing the deploy: trainReady is NOT set", async () => {
    const running = { ...clicked, deployRoutine: { status: "in-progress", firedAt: "2026-09-25T23:14:56Z" } };
    const settled = { ...clicked, deployRoutine: { status: "error", firedAt: "2026-09-25T23:14:56Z", finishedAt: "2026-09-25T23:21:26Z", errorMessage: "commit for ticket X is not on the branch" } };
    const db = makeFakeDb({ projects: { p1: settled } });
    const mod = loadIndexFresh(db);
    await mod.onDeployRoutineSettled(projectEvent(running, settled));
    assert.notStrictEqual(db.__state.projects.p1.trainReady, true);
  });

  await test("an error report records what was refused, so the same train is not offered again; not for a session that never started, nor a refusal the pipeline recorded (a1url1yfUzDeQ2TIRPyZ)", async () => {
    const { deployWithheld } = require("../functions/card-state");
    const ticket = { id: "t1", projectId: "p1", title: "Alternatives", status: "ready-to-publish", deployCommit: "c1", blocked: { reason: "waiting-on-input" } };
    const settle = async (routine, more = {}, was = {}) => {
      const settled = { ...clicked, deployRoutine: { status: "error", sessionId: "s1", firedAt: "2026-09-25T23:14:56Z", errorMessage: "The hero check failed on 4 pages.", ...routine }, ...more };
      const db = makeFakeDb({ projects: { p1: settled }, backlogItems: { t1: ticket } });
      await loadIndexFresh(db).onDeployRoutineSettled(projectEvent({ ...clicked, deployRoutine: { status: "in-progress", sessionId: "s1", firedAt: "2026-09-25T23:14:56Z" }, ...was }, settled));
      return db.__state.projects.p1;
    };
    const p = await settle({});
    const held = deployWithheld(p, [ticket]);
    assert.strictEqual(held.reason, "The hero check failed on 4 pages.");
    assert.match(held.action, /clear the flag on Alternatives/);
    assert.strictEqual(deployWithheld(p, [{ ...ticket, blocked: null }]), null);
    assert.strictEqual(deployWithheld(await settle({ retry: true }), [ticket]), null, "the session said the cause was outside the tickets");
    assert.strictEqual((await settle({ sessionId: null })).deployRefused, undefined);
    const own = { key: "k", reason: "the pipeline's", retry: true };
    assert.deepStrictEqual((await settle({}, { deployRefused: own })).deployRefused, own);
  });

  await test("a report for a request the pipeline already consumed changes nothing", async () => {
    const handled = { ...clicked, deployRequestHandledAt: "2026-09-25T23:43:00Z", deployRoutine: { status: "error", firedAt: "2026-09-25T23:14:56Z" } };
    const db = makeFakeDb({ projects: { p1: handled } });
    const mod = loadIndexFresh(db);
    await mod.onDeployRoutineSettled(projectEvent({ ...handled, deployRoutine: { status: "in-progress", firedAt: "2026-09-25T23:14:56Z" } }, handled));
    assert.strictEqual(db.__state.projects.p1.trainReady, false);
  });

  await test("a project write that does not touch deployRoutine is ignored here, even if the sweep would act", async () => {
    const stale = { ...clicked, deployRoutine: { status: "error", firedAt: "2026-09-25T23:14:56Z" } };
    const db = makeFakeDb({ projects: { p1: stale } });
    const mod = loadIndexFresh(db);
    await mod.onDeployRoutineSettled(projectEvent({ ...stale, trainNote: "old" }, { ...stale, trainNote: "new" }));
    assert.strictEqual(db.__state.projects.p1.trainReady, false, "reconcileDeployRequests in the automation is the path for time-based cases");
  });

  await test("a Routine that is still running is left alone", async () => {
    const running = { ...clicked, deployRoutine: { status: "in-progress", firedAt: new Date().toISOString() } };
    const db = makeFakeDb({ projects: { p1: running } });
    const mod = loadIndexFresh(db);
    await mod.onDeployRoutineSettled(projectEvent({ ...clicked }, running));
    assert.strictEqual(db.__state.projects.p1.trainReady, false);
  });

  await test("23 Dec 2026, through the real trigger: the second click's report hands the release over although a resumed run was refused meanwhile", async () => {
    const second = { ...clicked, repoFolder: "ph-website", deployNotifyRequestedAt: "2026-12-23T21:02:52.123Z", deployRequestHandledAt: "2026-12-23T20:10:00.250Z",
      trainNote: "Not merged yet: …", deployRoutine: { status: "in-progress", firedAt: "2026-12-23T21:02:55Z" } };
    const settled = { ...second, deployRoutine: { status: "done", firedAt: "2026-12-23T21:02:55Z", finishedAt: "2026-12-23T21:16:47Z" } };
    const db = makeFakeDb({ projects: { p1: settled } });
    const mod = loadIndexFresh(db);
    await mod.onDeployRoutineSettled(projectEvent(second, settled));
    assert.strictEqual(db.__state.projects.p1.trainReady, true);
    // Consumed at its own time, the same report again changes nothing.
    const used = { ...settled, deployRequestHandledAt: settled.deployNotifyRequestedAt };
    const db2 = makeFakeDb({ projects: { p1: used } });
    const mod2 = loadIndexFresh(db2);
    await mod2.onDeployRoutineSettled(projectEvent({ ...used, deployRoutine: second.deployRoutine }, used));
    assert.strictEqual(db2.__state.projects.p1.trainReady, false);
  });

  await test("an open click is used up when its train is emptied outside a deploy run, on every member of a release group: the old session's report never arms the next ticket", async () => {
    const { trainHandover } = require("../functions/train-lock");
    const CLICK = "2026-12-23T21:02:52.123Z", FIRED = "2026-12-23T21:02:55Z";
    const open = { ...clicked, repoFolder: "backlog-tracker", releaseGroupId: "G", deployNotifyRequestedAt: CLICK, deployRequestHandledAt: "2026-12-23T20:10:00.250Z",
      deployRoutine: { status: "in-progress", firedAt: FIRED } };
    const G = { name: "Group", deployBranch: "deploy/group", projectIds: ["p1", "p2"] };
    const lastTicket = { projectId: "p1", status: "ready-to-publish", deployCommit: "sha1" };
    // Emptied by p1's last ticket: once with the open click on p1, once on p2.
    for (const [clickedOn, other] of [["p1", "p2"], ["p2", "p1"]]) {
      const db = makeFakeDb({ projects: { [clickedOn]: open, [other]: { name: "Other", releaseGroupId: "G", trainLocked: true, trainStatus: "idle", trainReady: false } }, releaseGroups: { G }, backlogItems: {} });
      const mod = loadIndexFresh(db);
      const p = () => db.__state.projects[clickedOn];
      await mod.onBacklogItemTrainLockRecompute(fakeEvent({ itemId: "t1", before: lastTicket, after: undefined }));
      for (const id of ["p1", "p2"]) assert.strictEqual(db.__state.projects[id].trainLocked, false, id);
      assert.strictEqual(p().deployRequestHandledAt, CLICK, `${clickedOn}: used up at the click's own time`);
      assert.strictEqual(db.__state.projects[other].deployRequestHandledAt, undefined, "no click, no stamp");
      // A new ticket is approved. The old click's session stays silent, then reports.
      Object.assign(db.__state.projects.p1, { trainLocked: true });
      db.__state.backlogItems.t2 = { ...lastTicket, deployCommit: "sha2" };
      assert.strictEqual(trainHandover(p(), Date.parse(FIRED) + 26 * 60 * 1000), null, "25 minutes pass");
      const before = p();
      const after = { ...before, deployRoutine: { status: "done", firedAt: FIRED, finishedAt: "2026-12-23T21:16:47Z" } };
      db.__state.projects[clickedOn] = after;
      await mod.onDeployRoutineSettled({ params: { projectId: clickedOn }, data: { before: { data: () => before }, after: { data: () => after } } });
      assert.strictEqual(p().trainReady, false, "nobody clicked for the new ticket");
    }
  });

  await test("an error report replaces the \"No need to click\" note it was waited for with one asking for a new click, and no other note", async () => {
    const { WAITING_FOR_SESSION_NOTE } = require("../functions/train-lock");
    const { deployInFlight } = require("../functions/card-state");
    const waiting = { ...clicked, repoFolder: "ph-website", releaseGroupId: "G", deployNotifyRequestedAt: "2026-12-23T21:02:52.123Z",
      trainNote: WAITING_FOR_SESSION_NOTE, deployRoutine: { status: "in-progress", firedAt: "2026-12-23T21:02:55Z" } };
    const settled = { ...waiting, deployRoutine: { status: "error", firedAt: "2026-12-23T21:02:55Z", finishedAt: "2026-12-23T21:16:47Z", errorMessage: "a live check failed" } };
    const run = async (now, other = { trainNote: WAITING_FOR_SESSION_NOTE }) => {
      const db = makeFakeDb({ projects: { p1: now, p2: { releaseGroupId: "G", ...other } }, releaseGroups: { G: { deployBranch: "deploy/ph-website", projectIds: ["p1", "p2"] } } });
      await loadIndexFresh(db).onDeployRoutineSettled(projectEvent(waiting, settled));
      return db.__state.projects;
    };
    let after = await run(settled);
    for (const id of ["p1", "p2"]) {
      assert.doesNotMatch(after[id].trainNote, /No need to click/, id);
      assert.match(after[id].trainNote, /^Not merged: .*Click Deploy to Main again\.$/, id);
    }
    assert.strictEqual(after.p1.trainReady, false);
    assert.strictEqual(deployInFlight(after.p1, Date.parse("2026-12-23T21:17:00Z")), false, "the board takes a new click");
    const conflict = "Merge conflict in style.css";
    after = await run({ ...settled, trainNote: conflict }, { trainNote: conflict });
    assert.deepStrictEqual([after.p1.trainNote, after.p2.trainNote], [conflict, conflict]);
    // Clicked again, or taken by the pipeline, before this ran: left alone.
    for (const change of [{ deployNotifyRequestedAt: "2026-12-23T21:16:48Z" }, { trainStatus: "deploying" }]) {
      after = await run({ ...settled, ...change });
      assert.strictEqual(after.p1.trainNote, WAITING_FOR_SESSION_NOTE);
    }
  });

  console.log(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length) {
    for (const [name, err] of failures) console.error(`--- ${name}\n${err && err.stack ? err.stack : err}\n`);
    process.exit(1);
  }
})();
