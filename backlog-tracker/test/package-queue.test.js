// Run with:  node test/package-queue.test.js
const assert = require("node:assert");
const { nextQueueStep, advancePackageQueue } = require("../functions/package-queue");

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack ? err.stack : err}`); }
}
const q = (...ps) => ps.map(([id, itemIds, status]) => ({ id, name: id, itemIds, status }));
const bl = (id, extra = {}) => ({ id, status: "backlog", ...extra });

(async () => {
  await test("starts only the first queued batch", () => {
    const r = nextQueueStep(q(["p1", ["a", "b"], "queued"], ["p2", ["c"], "queued"]), { a: bl("a"), b: bl("b"), c: bl("c") }, 1000);
    assert.deepStrictEqual(r.fire, ["a", "b"]);
    assert.deepStrictEqual(r.queue.map((p) => p.status), ["running", "queued"]);
  });

  await test("waits while a ticket is still building", () => {
    const queue = q(["p1", ["a", "b"], "running"]); queue[0].startedAt = 1000;
    const r = nextQueueStep(queue, { a: { id: "a", status: "ready-for-testing" }, b: bl("b", { patchReady: true }) }, 2000);
    assert.strictEqual(r.fire, null);
    assert.strictEqual(r.queue[0].status, "running");
  });

  await test("a landed batch completes and the next one starts", () => {
    const queue = q(["p1", ["a"], "running"], ["p2", ["c"], "queued"]); queue[0].startedAt = 1000;
    const r = nextQueueStep(queue, { a: { id: "a", status: "ready-for-testing" }, c: bl("c") }, 5000);
    assert.deepStrictEqual(r.queue.map((p) => p.status), ["done", "running"]);
    assert.deepStrictEqual(r.fire, ["c"]);
  });

  await test("build order: a ticket held for a dependency or queued behind a lane-mate neither stalls nor fails the batch", () => {
    const queue = q(["p1", ["a", "b", "c"], "running"], ["p2", ["d"], "queued"]); queue[0].startedAt = 1000;
    const r = nextQueueStep(queue, {
      a: { id: "a", status: "ready-for-testing" },
      b: bl("b", { blocked: { reason: "waiting-on-dependency", setBy: "build-order", note: "Waiting for: A." } }),
      c: bl("c", { queuedAfter: { itemId: "a", title: "A" } }),
      d: bl("d"),
    }, 5000);
    assert.deepStrictEqual(r.queue.map((p) => p.status), ["done", "running"]);
    assert.match(r.queue[0].note, /2 ticket\(s\) build later, in order/);
    assert.deepStrictEqual(r.fire, ["d"]);
  });

  await test("a queue mark nobody has clicked on (crossProject, not requested) defers nothing: the batch still waits", () => {
    const run = (more) => nextQueueStep(q(["p1", ["c"], "running"]).map((p) => ({ ...p, startedAt: 1000 })), { c: bl("c", { queuedAfter: { itemId: "z", title: "Z", crossProject: true, ...more } }) }, 5000).queue[0].status;
    assert.deepStrictEqual([run({}), run({ requested: null }), run({ requested: true })], ["running", "running", "done"]);
  });

  await test("a ticket given a time after its package was sent is left to its schedule, and once due with auto-build off to a person", () => {
    const at = "2026-12-29T01:00:00Z", t = Date.parse(at);
    const timed = bl("a", { scheduledBuildAt: at }), ready = (when) => bl("a", { scheduledRun: { state: "ready", at, settledAt: when } });
    const queue = (status) => q(["p1", ["a", "b"], status]).map((p) => ({ ...p, queuedAt: t, ...(status === "running" ? { startedAt: t } : {}) }));
    for (const a of [timed, ready("2026-12-29T01:05:00Z")]) {
      assert.deepStrictEqual(nextQueueStep(queue("queued"), { a, b: bl("b") }, t + 1000).fire, ["b"]);
      const r = nextQueueStep(queue("running"), { a, b: { id: "b", status: "ready-for-testing" } }, t + 1000);
      assert.deepStrictEqual([r.queue[0].status, r.queue[0].note], ["done", "1 ticket(s) have a scheduled time and were left to it"], "and the batch does not wait for it");
    }
    assert.deepStrictEqual((({ queue: [p], fire }) => [p.status, p.note, fire])(nextQueueStep(queue("queued"), { a: timed }, t + 1000)), ["done", "Left to its scheduled time", null]);
    // Sent by a person while it already waited for Ready for Dev: that is the click.
    assert.deepStrictEqual(nextQueueStep(queue("queued"), { a: ready("2026-12-29T00:55:00Z"), b: bl("b") }, t + 1000).fire, ["a", "b"]);
  });

  await test("a failing batch does not block the rest", () => {
    const queue = q(["p1", ["a"], "running"], ["p2", ["c"], "queued"], ["p3", ["d"], "queued"]); queue[0].startedAt = 1000;
    const r = nextQueueStep(queue, { a: bl("a", { buildSession: { status: "error" } }), c: bl("c"), d: bl("d") }, 5000);
    assert.deepStrictEqual(r.queue.map((p) => p.status), ["failed", "running", "queued"]);
    assert.deepStrictEqual(r.fire, ["c"]);
  });

  await test("an empty or deleted batch fails and is skipped", () => {
    const r = nextQueueStep(q(["p1", ["gone"], "queued"], ["p2", ["c"], "queued"]), { c: bl("c") }, 1000);
    assert.deepStrictEqual(r.queue.map((p) => p.status), ["failed", "running"]);
  });

  await test("a batch that never reports times out", () => {
    const queue = q(["p1", ["a"], "running"]); queue[0].startedAt = 0;
    const r = nextQueueStep(queue, { a: bl("a") }, 46 * 60 * 1000);
    assert.strictEqual(r.queue[0].status, "failed");
  });

  await test("advancePackageQueue writes the queue and the notify request together", async () => {
    const writes = [];
    const docs = { "projects/P": { packageQueue: q(["p1", ["a"], "queued"]), packageQueueRequestedByEmail: "x@y.z" }, "backlogItems/a": bl("a") };
    const db = { collection: (c) => ({ doc: (id) => ({
      get: async () => ({ exists: !!docs[`${c}/${id}`], data: () => docs[`${c}/${id}`] }),
      set: async (v) => { writes.push([`${c}/${id}`, v]); },
    }) }) };
    const FieldValue = { serverTimestamp: () => "TS" };
    await advancePackageQueue(db, FieldValue, "P", 1000);
    const proj = writes.find((w) => w[0] === "projects/P")[1];
    assert.deepStrictEqual(proj.notifyItemIds, ["a"]);
    assert.strictEqual(proj.notifyRequestedAt, "TS");
    assert.strictEqual(proj.notifyRequestedByEmail, "x@y.z");
    assert.deepStrictEqual(writes.find((w) => w[0] === "backlogItems/a")[1], { packageId: "p1" });
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
})();
