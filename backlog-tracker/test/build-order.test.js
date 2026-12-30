// Build order (ticket ZE8h8cfaezOb0eTsRjSH, 14 Nov 2026): dependencies are
// data, and one Ready for Dev click builds tickets in the right order.
//
// Why: a click fired every ticket at once from the same base. 104 tickets
// carry "Not built: since this patch was written … changed … in the same
// places" (siblings built in parallel collided), and dependants were sent
// before their dependency and wasted a session first. functions/build-order.js
// holds the rules; this drives them directly and through the real
// notifyOnProjectReadyForReview and intake triggers under stubbed Firebase SDKs
// (no emulator, credentials or network).
//
// Run with:  node test/build-order.test.js
"use strict";
const assert = require("assert");
require("./code-owners-fixture"); // before anything that loads functions/ownership.js
const Module = require("module");
process.env.FIRE_SPACING_MS = "0";

const bo = require("../functions/build-order");
const { dependencyIdsOf } = require("../scripts/run-backlog-automation.js");

let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}

const desc = ({ outcome = "Make the thing work properly for everyone who uses it.", deps = "None", spec = "None yet — new behaviour" } = {}) =>
  `## Outcome\n${outcome}\n\n## Test steps\n1. Open the board and check it works.\n\n## Dependencies\n${deps}\n\n## Spec reference\n${spec}`;
const t = (id, extra = {}) => ({ id, projectId: "p1", status: "backlog", type: "feature", title: `Ticket ${id}`, desc: desc(), ...extra });

// ── Minimal Firestore + Firebase stubs for the two triggers ─────────────────
const DELETE = { __delete: true };
function deepMerge(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === DELETE) delete out[k];
    else if (v && typeof v === "object" && v.constructor === Object && out[k] && typeof out[k] === "object" && out[k].constructor === Object) out[k] = deepMerge(out[k], v);
    else out[k] = v;
  }
  return out;
}
function makeFakeDb(seed) {
  const state = JSON.parse(JSON.stringify(seed));
  const writes = [];
  function docRef(collection, id) {
    return {
      id,
      async get() {
        const raw = state[collection] && state[collection][id];
        return { id, exists: raw !== undefined, data: () => raw };
      },
      async set(data, opts) {
        writes.push({ collection, id, data });
        state[collection] = state[collection] || {};
        state[collection][id] = opts && opts.merge ? deepMerge(state[collection][id] || {}, data) : data;
      },
      async update(data) {
        writes.push({ collection, id, data });
        state[collection][id] = deepMerge(state[collection][id] || {}, data);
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
        return { docs, forEach: (fn) => docs.forEach(fn) };
      },
    };
  }
  return {
    collection: (name) => ({ doc: (id) => docRef(name, id), where: (f, op, v) => query(name, [[f, op, v]]), get: () => query(name, []).get() }),
    runTransaction: (fn) => fn({ get: (ref) => ref.get(), set: (ref, data) => ref.set(data), update: (ref, data) => ref.update(data) }),
    getAll: (...refs) => Promise.all(refs.map((r) => r.get())),
    __state: state, __writes: writes, __ref: docRef,
  };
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
    for (const p of ["../functions/index.js"]) delete require.cache[require.resolve(p)];
    return require("../functions/index.js");
  } finally {
    Module._load = originalLoad;
  }
}
const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
function fireStub() {
  const calls = [];
  let n = 0;
  const fn = async (url, opts) => {
    calls.push(JSON.parse(opts.body).text);
    n++;
    return { ok: true, json: async () => ({ claude_code_session_id: `session_${n}` }) };
  };
  fn.calls = calls;
  fn.ids = () => calls.map((x) => /\(ticket (\w+)\)/.exec(x)[1]).sort();
  return fn;
}
async function click(mod, pid, itemIds) {
  const after = { name: "Backlog Tracker & FAQs", notifyRequestedAt: ts(Date.now()), ...(itemIds ? { notifyItemIds: itemIds } : {}) };
  await mod.notifyOnProjectReadyForReview({ params: { projectId: pid }, data: { before: { data: () => ({ name: after.name }) }, after: { data: () => after } } });
}
const SECRETS = { CLAUDE_ROUTINE_FIRE_URL: "https://api.anthropic.com/v1/fire", CLAUDE_ROUTINE_TOKEN: "tok" };

(async () => {
  // ── 1. Reading the Dependencies section ──────────────────────────────────
  await test("ticket ids and exact open-ticket titles in Dependencies are found; other text stays prose", async () => {
    const open = [
      { id: "aaaaaaaaaaaaaaaaaaa1", title: "Flow 1/9: train tests stop failing for reasons no ticket caused" },
      { id: "bbbbbbbbbbbbbbbbbbb2", title: "Roles page" },
      { id: "ccccccccccccccccccc3", title: "Something nobody mentions here at all" },
    ];
    const d = desc({ deps: 'None in code. Build after "Flow 1/9: train tests stop failing for reasons no ticket caused" has landed, and ZmEWDC40NYOiojehfPjk. The Roles page is unrelated; also internationalization work.' });
    const r = bo.findDependencyReferences(d, open, { selfId: "self000000000000000x" });
    assert.deepStrictEqual(r.ids, ["ZmEWDC40NYOiojehfPjk"], "a 20-character ticket id; a plain 20-letter word is not one");
    assert.deepStrictEqual(r.titleIds, ["aaaaaaaaaaaaaaaaaaa1"], "a quoted exact title resolves; a short unquoted title in prose does not");
    assert.deepStrictEqual(bo.findDependencyReferences(desc({ deps: "None" }), open), { ids: [], titleIds: [], section: "None" });
    assert.deepStrictEqual(bo.findDependencyReferences(desc({ deps: 'Needs "Roles page" first' }), open).titleIds, ["bbbbbbbbbbbbbbbbbbb2"], "a short title counts when quoted");
    assert.deepStrictEqual(bo.findDependencyReferences(desc({ deps: "self000000000000000x" }), open, { selfId: "self000000000000000x" }).ids, [], "never itself");
  });

  await test("intake replaces only what intake set; a list a build session or a person set is merged, never overwritten", async () => {
    assert.deepStrictEqual(bo.mergeDependsOn([], null, ["a"]), { ids: ["a"], source: "intake" });
    assert.deepStrictEqual(bo.mergeDependsOn(["a"], "intake", ["b"]), { ids: ["b"], source: "intake" }, "the description changed: intake's own list follows it");
    assert.deepStrictEqual(bo.mergeDependsOn(["a"], "intake", []), { ids: [], source: null });
    assert.deepStrictEqual(bo.mergeDependsOn(["x"], "build", ["b"]), { ids: ["x", "b"], source: "build" });
    assert.deepStrictEqual(bo.mergeDependsOn(["x"], "manual", []), { ids: ["x"], source: "manual" });
    assert.deepStrictEqual(bo.mergeDependsOn(["x"], undefined, ["x"]), { ids: ["x"], source: "build" }, "a legacy list (no source) was a build session's");
  });

  await test("a cycle is refused with the loop named", async () => {
    const graph = { A: ["B"], B: [], C: ["A"] };
    const titles = { A: "Alpha", B: "Bravo", C: "Charlie" };
    const ctx = { exists: (id) => id in graph, depsOf: (id) => graph[id] || [], titleOf: (id) => titles[id] };
    assert.deepStrictEqual(bo.validateDependsOn("B", ["C"], ctx).error, "That would make a loop: Bravo waits for Charlie waits for Alpha waits for Bravo. Remove one of them first.");
    assert.strictEqual(bo.validateDependsOn("B", ["A"], ctx).error, "That would make a loop: Bravo waits for Alpha waits for Bravo. Remove one of them first.");
    assert.deepStrictEqual(bo.validateDependsOn("C", ["B"], ctx), { ids: ["B"] });
    assert.ok(/No ticket with id Z/.test(bo.validateDependsOn("C", ["Z"], ctx).error));
    assert.ok(/itself/.test(bo.validateDependsOn("C", ["C"], ctx).error));
    assert.ok(/At most 20/.test(bo.validateDependsOn("C", Array.from({ length: 21 }, (_, n) => `d${n}`), ctx).error));
  });

  // ── 3. A click builds in order ───────────────────────────────────────────
  await test("A <- B <- C in one click fires A only; B and C are held for the ticket ahead of them", async () => {
    const A = t("A"), B = t("B", { dependsOnItemIds: ["A"] }), C = t("C", { dependsOnItemIds: ["B"] });
    const plan = bo.planBuildOrder([C, B, A]);
    assert.deepStrictEqual(plan.fire.map((x) => x.id), ["A"]);
    assert.deepStrictEqual(plan.held.map((h) => [h.item.id, h.waitingFor.map((w) => w.title)]), [["C", ["Ticket B"]], ["B", ["Ticket A"]]]);
    assert.ok(plan.held.every((h) => h.waitingFor.every((w) => w.inClick && w.building)), "both wait on tickets in the click");
    assert.deepStrictEqual(plan.notSent, [], "nothing missing from the click");
    const block = bo.heldBlock(plan.held[1].waitingFor, "2026-11-14T00:00:00Z");
    assert.strictEqual(block.reason, "waiting-on-dependency");
    assert.ok(block.note.startsWith("Waiting for: Ticket A."));
    assert.deepStrictEqual(dependencyIdsOf({ ...B, blocked: block }), ["A"], "the automation's release reads the held flag");
  });

  await test("B fires once A has landed (a dependency on the train, approved or live holds nothing)", async () => {
    for (const status of ["ready-for-testing", "ready-to-publish", "published-live"]) {
      const B = t("B", { dependsOnItemIds: ["A"] });
      const plan = bo.planBuildOrder([B], { depsById: { A: { id: "A", title: "Ticket A", status, deployCommit: "abc1234567890def" } } });
      assert.deepStrictEqual(plan.fire.map((x) => x.id), ["B"], status);
      assert.strictEqual(plan.summary, null);
    }
    const wait = bo.dependencyWaitPlan({ id: "B", dependsOnItemIds: ["A"], blocked: { reason: "waiting-on-dependency" } }, { A: { id: "A", status: "ready-for-testing", title: "Ticket A" } }, () => []);
    assert.strictEqual(wait.action, "release", "the sweep releases a held ticket when its dependency reaches Ready for Testing");
  });

  await test("a dependency outside the click that is still in Backlog holds the ticket, and the click says it was not sent", async () => {
    const B = t("B", { dependsOnItemIds: ["X"] });
    const C = t("C", { dependsOnItemIds: ["X"] });
    const plan = bo.planBuildOrder([B, C], { depsById: { X: { id: "X", title: "Roles page", status: "backlog" } } });
    assert.deepStrictEqual(plan.fire, []);
    assert.deepStrictEqual(plan.held.map((h) => h.item.id), ["B", "C"]);
    assert.deepStrictEqual(plan.notSent, [{ id: "X", title: "Roles page" }]);
    assert.strictEqual(plan.summary, '2 held: they need "Roles page", which was not sent.');
    const building = bo.planBuildOrder([B], { depsById: { X: { id: "X", title: "Roles page", status: "backlog" } }, building: [t("X", { title: "Roles page" })] });
    assert.deepStrictEqual(building.notSent, [], "a dependency an earlier click is building is not 'not sent'");
    assert.ok(/builds after "Roles page" reaches Ready for Testing/.test(building.summary), building.summary);
  });

  await test("a deleted or archived dependency holds nothing", async () => {
    const B = t("B", { dependsOnItemIds: ["gone", "old"] });
    const plan = bo.planBuildOrder([B], { depsById: { gone: null, old: { id: "old", status: "archived", title: "Old" } } });
    assert.deepStrictEqual(plan.fire.map((x) => x.id), ["B"]);
  });

  // ── 4. Lanes ─────────────────────────────────────────────────────────────
  await test("lanes: three of a lane build at once; the fourth and fifth queue behind the first and second", async () => {
    const A = t("A", { groomAreas: ["backlog-tracker/public"], createdAt: "2026-11-10T00:00:00Z" });
    const B = t("B", { groomAreas: ["backlog-tracker/public"], createdAt: "2026-11-09T00:00:00Z" });
    const C = t("C", { groomAreas: ["faq"] });
    const D = t("D", { desc: desc({ spec: "dsp-integration/apps/api/src/server.ts" }) });
    const plan = bo.planBuildOrder([A, B, C, D]);
    assert.strictEqual(bo.LANE_WIDTH, 3);
    assert.deepStrictEqual(plan.fire.map((x) => x.id), ["A", "B", "C", "D"], "two lane-mates fit in the lane's width");
    assert.deepStrictEqual(plan.queued, []);
    assert.strictEqual(plan.summary, null);
    // Five in one lane (the 16 Nov 2026 click: flaky-test tickets sharing a spec section).
    const mates = [5, 4, 3, 2, 1].map((n) => t(`L${n}`, { groomAreas: ["backlog-tracker/test"], createdAt: `2026-11-0${n}T00:00:00Z` }));
    const five = bo.planBuildOrder(mates);
    assert.deepStrictEqual(five.fire.map((x) => x.id).sort(), ["L1", "L2", "L3"], "the three oldest start");
    assert.deepStrictEqual(five.queued.map((q) => [q.item.id, q.after.id, q.after.title]), [["L4", "L1", "Ticket L1"], ["L5", "L2", "Ticket L2"]], "each waits for the ticket three places ahead");
    assert.strictEqual(five.summary, "3 started. 2 queued (same area, 3 at a time).");
    // Priority beats age for who waits.
    const four = mates.slice(1);
    const hi = bo.planBuildOrder(four.map((m) => (m.id === "L4" ? { ...m, priority: "high" } : m)));
    assert.deepStrictEqual([hi.fire.map((x) => x.id).sort(), hi.queued.map((q) => q.item.id)], [["L1", "L2", "L4"], ["L3"]]);
    const lo = bo.planBuildOrder(four.map((m) => (m.id === "L1" ? { ...m, priority: "low" } : m)));
    assert.deepStrictEqual(lo.queued.map((q) => [q.item.id, q.after.id]), [["L1", "L2"]]);
  });

  await test("lanes: same file path or same named function in Outcome/Spec reference chains; Test steps and docs do not", async () => {
    const A = t("A", { desc: desc({ spec: "backlog-tracker/functions/index.js (fireBuildSessionsPerItem)" }) });
    const B = t("B", { desc: desc({ outcome: "Change how fireBuildSessionsPerItem spaces its fires for every click." }) });
    const C = t("C", { desc: desc({ spec: "backlog-tracker/REQUIREMENTS.md and functions/index.js" }) });
    const D = t("D", { desc: desc({ spec: "backlog-tracker/REQUIREMENTS.md → \"The deployment train\"" }) });
    const E = t("E", { desc: desc({ spec: "backlog-tracker/REQUIREMENTS.md → \"The deployment train\" and README.md" }) });
    const F = t("F", { desc: desc({ spec: "backlog-tracker/README.md" }) });
    assert.ok(bo.laneKeysOf(A).includes("fn:fireBuildSessionsPerItem") && bo.laneKeysOf(A).includes("file:functions/index.js"));
    const plan = bo.planBuildOrder([A, B, C, D, E, F]);
    assert.deepStrictEqual(bo.lanesOf([A, B, C, D, E, F]).map((l) => l.map((x) => x.id)), [["A", "B", "C"], ["D", "E"], ["F"]]);
    assert.deepStrictEqual(plan.fire.map((x) => x.id), ["A", "B", "C", "D", "E", "F"], "every lane fits its width");
    assert.deepStrictEqual(plan.queued, []);
  });

  await test("lanes: a ticket sharing a lane with a build already running waits for that one too", async () => {
    const running = t("R", { groomAreas: ["faq"], title: "Running ticket" });
    const A = t("A", { groomAreas: ["faq"] });
    const one = bo.planBuildOrder([A], { building: [running] });
    assert.deepStrictEqual([one.fire.map((x) => x.id), one.queued], [["A"], []], "one running: there is room in the lane");
    const full = [running, t("R2", { groomAreas: ["faq"] }), t("R3", { groomAreas: ["faq"] })];
    const plan = bo.planBuildOrder([A], { building: full });
    assert.deepStrictEqual(plan.fire, []);
    assert.deepStrictEqual(plan.queued.map((q) => [q.item.id, q.after.title]), [["A", "Running ticket"]]);
  });

  await test("a queued ticket fires when its lane-mate lands or fails, and waits while it builds", async () => {
    const q = { id: "A", queuedAfter: { itemId: "B", title: "Ticket B", at: new Date(Date.now() - 60000).toISOString() } };
    const building = { id: "B", title: "Ticket B", status: "backlog", buildAttemptId: "n1", buildSession: { attemptId: "old", status: "error" } };
    assert.deepStrictEqual(bo.queueReleasePlan(q, building), { release: false }, "an old attempt's error is not this build's");
    assert.deepStrictEqual(bo.queueReleasePlan(q, { ...building, patchReady: true }), { release: false });
    assert.strictEqual(bo.queueReleasePlan(q, { ...building, status: "ready-for-testing" }).release, true, "landed");
    assert.strictEqual(bo.queueReleasePlan(q, { ...building, buildSession: { attemptId: "n1", status: "error" } }).release, true, "failed");
    assert.strictEqual(bo.queueReleasePlan(q, { ...building, buildSession: { attemptId: "n1", status: "done" } }).release, true, "finished without a patch");
    // Being rebuilt: the report on the card is from before its latest fire (16 Nov 2026: let go and re-queued every run for three hours).
    const refired = { ...building, buildAttemptId: null, lastFire: { status: "started", at: "2026-11-16T09:30:00Z" }, buildSession: { status: "done", reportedAt: "2026-11-16T09:26:00Z" } };
    assert.deepStrictEqual(bo.queueReleasePlan(q, refired), { release: false }, "the previous attempt's report does not finish the rebuild");
    assert.strictEqual(bo.queueReleasePlan(q, { ...refired, buildSession: { status: "done", reportedAt: "2026-11-16T10:40:00Z" } }).release, true, "the rebuild's own report does");
    assert.strictEqual(bo.queueReleasePlan(q, { ...building, blocked: { reason: "waiting-on-input" } }).release, true, "blocked");
    assert.strictEqual(bo.queueReleasePlan(q, { ...building, lastFire: { status: "failed" } }).release, true, "never started");
    assert.strictEqual(bo.queueReleasePlan(q, null).release, true, "deleted");
    assert.strictEqual(bo.queueReleasePlan(q, { ...building, status: "archived" }).release, true, "archived");
    const old = { ...q, queuedAfter: { ...q.queuedAfter, at: new Date(Date.now() - 4 * 3600000).toISOString() } };
    assert.strictEqual(bo.queueReleasePlan(old, building).release, true, "never waits forever");
  });

  await test("a fix for the closing release goes ahead of a patch held for the next one, however long it waited; nothing else does (PglMzjEGriViQfHEnC4k)", async () => {
    const held = { id: "B", title: "Ticket B", status: "backlog", patchReady: true, buildAfterTrain: true, lastFire: { status: "started", at: new Date(Date.now() - 50 * 3600000).toISOString() } };
    for (const hours of [1, 4, 48]) {
      const q = { id: "F", queuedAfter: { itemId: "B", title: "Ticket B", at: new Date(Date.now() - hours * 3600000).toISOString() } };
      const now = Date.now();
      assert.deepStrictEqual(bo.queueReleasePlan(q, held, now, { releaseFix: true }), { release: true, why: '"Ticket B" is held for the next release, so this fix goes ahead' }, `${hours} h`);
      assert.deepStrictEqual(bo.queueReleasePlan(q, held, now), { release: false }, `${hours} h: not a fix, and nobody said so`);
      assert.deepStrictEqual(bo.queueReleasePlan(q, held, now, { releaseFix: false }), { release: false }, `${hours} h: not a fix`);
      for (const buildAfterTrain of [false, undefined]) assert.deepStrictEqual(bo.queueReleasePlan(q, { ...held, buildAfterTrain }, now, { releaseFix: true }), { release: false }, `${hours} h: that patch is landing now, so the fix waits for it`);
    }
    const running = { id: "B", title: "Ticket B", status: "backlog", lastFire: { status: "started", at: new Date().toISOString() } };
    const q = { id: "F", queuedAfter: { itemId: "B", at: new Date().toISOString() } };
    assert.deepStrictEqual(bo.queueReleasePlan(q, running, Date.now(), { releaseFix: true }), { release: false }, "a build that is running keeps its place");
  });

  // ── 5. Deadlock check ────────────────────────────────────────────────────
  await test("deadlock: a dependency blocked on a person changes the waiter's flag text", async () => {
    const w = { id: "W", dependsOnItemIds: ["D"], blocked: { reason: "waiting-on-dependency", note: "Waiting for: Roles page." } };
    const plan = bo.dependencyWaitPlan(w, { D: { id: "D", status: "backlog", title: "Roles page", blocked: { reason: "needs-decision" } } }, () => []);
    assert.strictEqual(plan.action, "stuck");
    assert.strictEqual(plan.note, "Waiting for Roles page, which is blocked: it needs a decision. Settle that ticket and this one builds after it.");
    assert.deepStrictEqual(plan.stuckOn, { itemId: "D", title: "Roles page", reason: "needs-decision" });
    assert.strictEqual(bo.dependencyWaitPlan({ ...w, blocked: { ...w.blocked, note: plan.note, stuckOn: plan.stuckOn } }, { D: { id: "D", status: "backlog", title: "Roles page", blocked: { reason: "needs-decision" } } }, () => []).action, "wait", "written once");
    assert.strictEqual(bo.dependencyWaitPlan({ ...w, blocked: { ...w.blocked, stuckOn: plan.stuckOn } }, { D: { id: "D", status: "backlog", title: "Roles page" } }, () => []).action, "unstuck", "the person settled it");
  });

  await test("deadlock: an archived or deleted dependency releases the waiter with a note", async () => {
    const w = { id: "W", dependsOnItemIds: ["D", "E"], blocked: { reason: "waiting-on-dependency" } };
    const plan = bo.dependencyWaitPlan(w, { D: { id: "D", status: "archived", title: "Roles page" }, E: null }, () => []);
    assert.strictEqual(plan.action, "release");
    assert.strictEqual(plan.note, 'Released: "Roles page" (archived); E (deleted) will not land, so this ticket no longer waits for them.');
  });

  await test("deadlock: a loop a build session made is put to a person on the card", async () => {
    const graph = { A: ["B"], B: ["A"] };
    const plan = bo.dependencyWaitPlan({ id: "A", dependsOnItemIds: ["B"], blocked: { reason: "waiting-on-dependency" } }, { B: { id: "B", status: "backlog", title: "Bravo", blocked: { reason: "waiting-on-dependency" } } }, (id) => graph[id]);
    assert.deepStrictEqual(plan, { action: "cycle", path: ["A", "B", "A"] });
    const block = bo.cycleBlock(plan.path, (id) => ({ A: "Alpha", B: "Bravo" })[id]);
    assert.strictEqual(block.reason, "waiting-on-input");
    assert.ok(block.note.includes("Alpha waits for Bravo waits for Alpha") && block.note.endsWith("Answer on the card (Answer button)"));
    assert.strictEqual(dependencyIdsOf({ dependsOnItemIds: ["B"], blocked: block }), null, "the sweep never turns the question back into a wait");
  });

  // ── 6. Fire text ─────────────────────────────────────────────────────────
  await test("the fire names what the ticket builds on", async () => {
    const landed = bo.landedDependencies({ dependsOnItemIds: ["A", "X"] }, { A: { title: "Ticket A", status: "ready-for-testing", deployCommit: "0123456789abcdef0123" }, X: { title: "X", status: "backlog" } });
    assert.deepStrictEqual(landed, [{ id: "A", title: "Ticket A", status: "ready-for-testing", deployCommit: "0123456789abcdef0123" }]);
    const text = bo.builtOnBlock(landed);
    assert.ok(text.includes("Already landed and in your base") && text.includes("- A: Ticket A (ready-for-testing, commit 0123456789ab)"));
    assert.strictEqual(bo.builtOnBlock([]), "");
  });

  await test("the fire does not call a part on another project's train 'in your base' until that train ships", async () => {
    const deps = {
      A: { title: "Own", status: "ready-for-testing", projectId: "p1", deployCommit: "a".repeat(40) },
      B: { title: "Split part", status: "ready-for-testing", projectId: "p2", deployCommit: "b".repeat(40) },
      C: { title: "Shipped part", status: "published-live", projectId: "p2", deployCommit: "c".repeat(40) },
    };
    const item = { projectId: "p1", dependsOnItemIds: ["A", "B", "C"] };
    const text = bo.builtOnBlock(bo.landedDependencies(item, deps));
    const [base, elsewhere] = text.split("Landed on another project's release, so not in your base until that release ships");
    assert.ok(base.includes("Already landed and in your base") && base.includes("- A: Own") && base.includes("- C: Shipped part") && !base.includes("Split part"), text);
    assert.ok(elsewhere.includes("- B: Split part (ready-for-testing, commit bbbbbbbbbbbb)"), text);
    const alone = bo.builtOnBlock(bo.landedDependencies({ ...item, dependsOnItemIds: ["B"] }, deps));
    assert.ok(!/already landed and in your base/i.test(alone), alone);
    // A release group's projects share one train, so its commit is in the base.
    assert.ok(!bo.landedDependencies(item, deps, ["p1", "p2"]).some((d) => d.otherTrain));
  });

  // ── Through the real Ready for Dev trigger ───────────────────────────────
  await test("Ready for Dev with A and B (B after A): only A starts; B is held 'Waiting for: Ticket A'", async () => {
    const db = makeFakeDb({
      backlogItems: { A: t("A"), B: t("B", { dependsOnItemIds: ["A"], dependsOnSource: "intake" }) },
      projects: { p1: { name: "Backlog Tracker & FAQs" } },
    });
    const mod = loadIndex(db, SECRETS);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(mod, "p1", ["A", "B"]); } finally { global.fetch = realFetch; }
    assert.deepStrictEqual(stub.ids(), ["A"]);
    const B = db.__state.backlogItems.B;
    assert.strictEqual(B.blocked.reason, "waiting-on-dependency");
    assert.strictEqual(B.blocked.setBy, "build-order");
    assert.ok(B.blocked.note.startsWith("Waiting for: Ticket A."), B.blocked.note);
    const r = db.__state.projects.p1.notifyRoutine;
    assert.deepStrictEqual(r.sentItemIds, ["A"], "the board waits only for what fired");
    assert.deepStrictEqual(r.buildOrder.heldItemIds, ["B"]);
  });

  await test("Ready for Dev with a held ticket whose dependency was not sent says so on the project", async () => {
    const db = makeFakeDb({
      backlogItems: { X: t("X", { title: "Roles page" }), B: t("B", { dependsOnItemIds: ["X"] }), C: t("C", { dependsOnItemIds: ["X"] }) },
      projects: { p1: { name: "Backlog Tracker & FAQs" } },
    });
    const mod = loadIndex(db, SECRETS);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(mod, "p1", ["B", "C"]); } finally { global.fetch = realFetch; }
    assert.deepStrictEqual(stub.calls, []);
    const r = db.__state.projects.p1.notifyRoutine;
    assert.strictEqual(r.status, "error");
    assert.strictEqual(r.errorMessage, 'Nothing started. 2 held: they need "Roles page", which was not sent.');
  });

  await test("Ready for Dev: a same-lane ticket is queued, and a fired ticket's prompt names the dependency already landed", async () => {
    const db = makeFakeDb({
      backlogItems: {
        L: t("L", { title: "Landed one", status: "ready-for-testing", deployCommit: "feedfacefeedface0000" }),
        A: t("A", { groomAreas: ["faq"], dependsOnItemIds: ["L"], createdAt: "2026-11-01T00:00:00Z" }),
        B: t("B", { groomAreas: ["faq"], createdAt: "2026-11-02T00:00:00Z" }),
        C: t("C", { groomAreas: ["faq"], createdAt: "2026-11-03T00:00:00Z" }),
        D: t("D", { groomAreas: ["faq"], createdAt: "2026-11-04T00:00:00Z" }),
      },
      projects: { p1: { name: "Backlog Tracker & FAQs" } },
    });
    const mod = loadIndex(db, SECRETS);
    const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
    try { await click(mod, "p1", ["A", "B", "C", "D"]); } finally { global.fetch = realFetch; }
    assert.deepStrictEqual(stub.ids().sort(), ["A", "B", "C"], "three of the lane start");
    const forA = stub.calls.find((c) => c.includes("Already landed and in your base"));
    assert.ok(forA && forA.includes("- L: Landed one (ready-for-testing, commit feedfacefeed)"));
    const D = db.__state.backlogItems.D;
    assert.strictEqual(D.queuedAfter.itemId, "A");
    assert.ok(!D.blocked, "queued is not blocked: no Answer button");
  });

  await test("Ready for Dev: a ticket intake queued behind another project's waits for that one, then builds", async () => {
    const mark = { itemId: "Z", title: "Ticket Z", crossProject: true, projectId: "p2", projectName: "Other", paths: ["CLAUDE.md"], at: new Date(0) };
    const run = async (z) => {
      const db = makeFakeDb({ backlogItems: { A: t("A"), B: t("B", { queuedAfter: mark }), Z: t("Z", { projectId: "p2", ...z }) }, projects: { p1: { name: "Backlog Tracker & FAQs" } } });
      const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
      try { await click(loadIndex(db, SECRETS), "p1", ["A", "B"]); } finally { global.fetch = realFetch; }
      return { ids: stub.ids(), B: db.__state.backlogItems.B };
    };
    const waiting = await run({});
    assert.deepStrictEqual(waiting.ids, ["A"]);
    assert.deepStrictEqual([waiting.B.queuedAfter.itemId, waiting.B.queuedAfter.requested, waiting.B.blocked], ["Z", true, undefined]);
    const landed = await run({ status: "ready-for-testing" });
    assert.deepStrictEqual(landed.ids, ["A", "B"]);
    assert.strictEqual(landed.B.queuedAfter, null);
  });

  await test("Ready for Dev: a held ticket keeps its place behind another project's ticket; a same-area mark on it still goes", async () => {
    const mark = { itemId: "Z", title: "Ticket Z", crossProject: true, projectId: "p2", projectName: "Other", paths: ["CLAUDE.md"], at: new Date(0) };
    const run = async (queuedAfter, z = {}) => {
      const db = makeFakeDb({ backlogItems: { L: t("L"), A: t("A", { dependsOnItemIds: ["L"], queuedAfter }), Z: t("Z", { projectId: "p2", ...z }) }, projects: { p1: { name: "Backlog Tracker & FAQs" } } });
      const realFetch = global.fetch; const stub = fireStub(); global.fetch = stub;
      try { await click(loadIndex(db, SECRETS), "p1", ["A"]); } finally { global.fetch = realFetch; }
      return { ids: stub.ids(), A: db.__state.backlogItems.A };
    };
    const both = await run(mark);
    assert.deepStrictEqual([both.ids, both.A.blocked.reason], [[], "waiting-on-dependency"]);
    assert.deepStrictEqual([both.A.queuedAfter.itemId, both.A.queuedAfter.crossProject, both.A.queuedAfter.requested, both.A.queuedAfter.paths], ["Z", true, true, ["CLAUDE.md"]], "the click asked for the build");
    // The ticket ahead is stuck on a question: a held ticket is not waiting on the queue yet, so its place stays.
    const stuck = await run(mark, { blocked: { reason: "waiting-on-input" } });
    assert.strictEqual(stuck.A.queuedAfter.itemId, "Z");
    // It has landed: nothing to queue behind.
    const landed = await run(mark, { status: "ready-for-testing" });
    assert.deepStrictEqual([landed.ids, landed.A.blocked.reason, landed.A.queuedAfter], [[], "waiting-on-dependency", null]);
    // A same-area mark: the lane is worked out again at the next click.
    const lane = await run({ itemId: "Z", title: "Ticket Z", at: new Date(0) });
    assert.deepStrictEqual([lane.ids, lane.A.blocked.reason, lane.A.queuedAfter], [[], "waiting-on-dependency", null]);
    // The plan itself: held, with its place, and not queued as well.
    const A = t("A", { dependsOnItemIds: ["L"], queuedAfter: mark });
    const plan = bo.planBuildOrder([A], { depsById: { L: t("L") }, aheadById: { Z: t("Z", { projectId: "p2" }) } });
    assert.deepStrictEqual([plan.fire, plan.queued, plan.held.length, plan.held[0].cross.itemId, plan.held[0].cross.requested], [[], [], 1, "Z", true]);
    assert.strictEqual(bo.crossProjectPlace({ queuedAfter: { ...mark, requested: true } }, t("Z")).at, mark.at, "a second click does not move the time");
  });

  await test("a stored mark is whole: every field a mark can carry, null where it has none", () => {
    const at = new Date(0);
    const all = { itemId: "Z", title: "Z", at, crossProject: true, requested: true, projectId: "p2", projectName: "Other", paths: ["CLAUDE.md"] };
    assert.deepStrictEqual(bo.wholeMark(all), all);
    assert.deepStrictEqual(bo.wholeMark({ itemId: "A", title: "A", at }), { itemId: "A", title: "A", at, crossProject: null, requested: null, projectId: null, projectName: null, paths: null });
    assert.deepStrictEqual([bo.wholeMark(null), bo.wholeMark(undefined), bo.wholeMark({})], [null, null, null]);
    // A field intake adds to a mark and this list does not know would leak again.
    const made = require("../functions/ownership").crossProjectQueue({ id: "W", projectId: "p1", createdAt: new Date(2), paths: ["CLAUDE.md"] }, [t("Z", { projectId: "p2", createdAt: new Date(1), ownershipCheck: { paths: ["CLAUDE.md"] } })]);
    assert.strictEqual(made.itemId, "Z");
    assert.deepStrictEqual(Object.keys(made).filter((k) => !(k in bo.wholeMark(made))), []);
  });

  await test("intake: the trigger splits a ticket that needs another project's file, and never touches a structured one twice", async () => {
    const PH = "ezm0maxN6hmtogaW5M2P", BT = "oTcLAbnhUUO2S7NkbsuV";
    const db = makeFakeDb({ backlogItems: { W: t("W", { projectId: PH, desc: desc({ outcome: "The home page shows a new field from backlog-tracker/functions/triage.js." }) }) }, projects: { [PH]: { name: "PH Website", repoFolder: "ph-website" }, [BT]: { name: "Backlog Tracker & FAQs" } } });
    const mod = loadIndex(db, SECRETS);
    const event = () => ({ params: { itemId: "W" }, data: { after: { data: () => db.__state.backlogItems.W, ref: db.__ref("backlogItems", "W") } } });
    await mod.onBacklogItemDependencies(event());
    const [part] = db.__state.backlogItems.W.dependsOnItemIds;
    assert.deepStrictEqual([db.__state.backlogItems[part].projectId, db.__state.backlogItems[part].requiredByItemIds], [BT, ["W"]]);
    const n = db.__writes.length;
    await mod.onBacklogItemDependencies(event());
    assert.strictEqual(Object.keys(db.__state.backlogItems).length, 2);
    assert.strictEqual(db.__writes.slice(n).filter((w) => w.data.ownershipCheck).length, 0);
  });

  // ── Through the real intake trigger ──────────────────────────────────────
  async function intake(db, mod, id, before) {
    const ref = db.__ref("backlogItems", id);
    const after = db.__state.backlogItems[id];
    return mod.__test.runDependencyIntake({ params: { itemId: id }, data: { before: before ? { data: () => before } : undefined, after: { data: () => after, ref } } }, db);
  }

  await test("intake: B's Dependencies naming A's title stores dependsOnItemIds [A] with source intake", async () => {
    const db = makeFakeDb({ backlogItems: {
      AAAAAAAAAAAAAAAAAAA1: t("AAAAAAAAAAAAAAAAAAA1", { title: "Flow 1/9: train tests stop failing" }),
      Bbbbbbbbbbbbbbbbbbb2: t("Bbbbbbbbbbbbbbbbbbb2", { desc: desc({ deps: 'Build after "Flow 1/9: train tests stop failing" and after ZZZZZZZZZZZZZZZZZZZ9 (no such ticket).' }) }),
    } });
    const mod = loadIndex(db, SECRETS);
    const upd = await intake(db, mod, "Bbbbbbbbbbbbbbbbbbb2", null);
    assert.deepStrictEqual(upd, { dependsOnItemIds: ["AAAAAAAAAAAAAAAAAAA1"], dependsOnSource: "intake" }, "an id that names no ticket stays prose");
    // Idempotent: the trigger's own write changes nothing more.
    const before = { ...db.__state.backlogItems.Bbbbbbbbbbbbbbbbbbb2, dependsOnItemIds: undefined, dependsOnSource: undefined };
    assert.strictEqual(await intake(db, mod, "Bbbbbbbbbbbbbbbbbbb2", before), null);
  });

  await test("intake: a build session's list is merged, and a person's picker edit is marked manual", async () => {
    const db = makeFakeDb({ backlogItems: {
      A0000000000000000000: t("A0000000000000000000", { title: "Ticket A is the first one" }),
      B0000000000000000000: t("B0000000000000000000", { dependsOnItemIds: ["X0000000000000000000"], dependsOnSource: "build", desc: desc({ deps: "Ticket A is the first one" }) }),
      X0000000000000000000: t("X0000000000000000000"),
    } });
    const mod = loadIndex(db, SECRETS);
    const before = { ...db.__state.backlogItems.B0000000000000000000, desc: "old" };
    const upd = await intake(db, mod, "B0000000000000000000", before);
    assert.deepStrictEqual(upd, { dependsOnItemIds: ["X0000000000000000000", "A0000000000000000000"], dependsOnSource: "build" });
    // A person removes one in Edit item (desc unchanged): the list becomes theirs.
    const cur = db.__state.backlogItems.B0000000000000000000;
    db.__state.backlogItems.B0000000000000000000 = { ...cur, dependsOnItemIds: ["A0000000000000000000"], dependsOnSource: "intake" };
    const upd2 = await intake(db, mod, "B0000000000000000000", { ...cur, dependsOnSource: "intake" });
    assert.deepStrictEqual(upd2, { dependsOnSource: "manual" });
  });

  await test("intake: waiting for a ticket that was cut into slices is waiting for all of them, however it was asked for", async () => {
    const [H, S, W] = ["A0000000000000000000", "S0000000000000000000", "B0000000000000000000"];
    const sliceGroup = { id: H, itemIds: [H, S] };
    const db = makeFakeDb({ backlogItems: { [H]: t(H, { title: "Ticket A is the first one", sliceGroup }), [S]: t(S, { sliceGroup, desc: desc({ deps: `Builds after ${H}` }) }), [W]: t(W, { desc: desc({ deps: "Ticket A is the first one" }) }) } });
    const mod = loadIndex(db, SECRETS);
    assert.deepStrictEqual((await intake(db, mod, W)).dependsOnItemIds, [H, S]);
    const cur = db.__state.backlogItems[W];
    db.__state.backlogItems[W] = { ...cur, dependsOnItemIds: [H], dependsOnSource: "manual" };
    assert.deepStrictEqual((await intake(db, mod, W, { ...cur, dependsOnItemIds: [] })).dependsOnItemIds, [H, S], "picked by hand");
    assert.strictEqual(await intake(db, mod, W, { ...db.__state.backlogItems[W] }), null);
    assert.deepStrictEqual((await intake(db, mod, S)).dependsOnItemIds, [H], "a slice waits only for the one it needs");
  });

  await test("cross-board: a Staff Kanban ticket holds an agent ticket until it is Completed (yrjTyVBTfy09asCsoxqN)", async () => {
    assert.ok(bo.isKanbanKey("PH-343") && bo.isKanbanKey("ph-3") && !bo.isKanbanKey("A0000000000000000000"));
    const open = bo.kanbanDependency("PH-343", { title: "Rob's setup step", status: "in-progress" });
    assert.deepStrictEqual([open.status, open.title], ["backlog", "PH-343 Rob's setup step"]);
    assert.strictEqual(bo.kanbanDependency("PH-343", { status: "done", resolution: "completed" }).status, "published-live");
    assert.strictEqual(bo.kanbanDependency("PH-343", { status: "done", resolution: "withdrawn" }).status, "archived");
    const plan = bo.planBuildOrder([{ id: "W0000000000000000000", title: "W", dependsOnItemIds: ["PH-343"] }], { depsById: { "PH-343": open } });
    assert.strictEqual(plan.held.length, 1);
    assert.deepStrictEqual(plan.notSent, [], "a Kanban ticket is never 'not sent'");
    assert.match(plan.summary, /Completed on the Staff Kanban/);
    assert.match(bo.heldBlock(plan.held[0].waitingFor).note, /Completed on the Staff Kanban/);
    assert.strictEqual(bo.dependencyWaitPlan({ id: "W", dependsOnItemIds: ["PH-343"], blocked: { reason: "waiting-on-dependency" } }, { "PH-343": open }, () => []).action, "wait");
    assert.strictEqual(bo.dependencyWaitPlan({ id: "W", dependsOnItemIds: ["PH-343"], blocked: { reason: "waiting-on-dependency" } }, { "PH-343": bo.kanbanDependency("PH-343", { status: "done", resolution: "completed" }) }, () => []).action, "release");
    const reads = [];
    const got = await bo.readDependencies(["A0000000000000000000", "ph-343"], async (col, ids) => { reads.push([col, ids]); return ids.map(() => (col === "kanbanTasks" ? { title: "T", status: "backlog" } : { title: "A", status: "backlog" })); });
    assert.deepStrictEqual(reads, [["backlogItems", ["A0000000000000000000"]], ["kanbanTasks", ["PH-343"]]]);
    assert.strictEqual(got["ph-343"].board, "kanban");
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
})();
