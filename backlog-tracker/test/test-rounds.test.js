// Testing rounds (ticket hm84opFjizq3vekk0fC1): the REAL functions/test-rounds.js
// — every send-back path appends to sendBacks and bumps sendBackCount, an
// arrival in Ready for Testing bumps testRound, a send-back that is not the
// ticket's fault adds no round, the advisor owns the ticket from the 2nd counted
// send-back on, and the notes backfill counts
// exactly what rejectionsOf (public/js/rejection-summary.js) counts. Plus
// scripts/backfill-test-rounds.js's plan. Pure: no network, no credentials.
//
// Run with:  node test/test-rounds.test.js
"use strict";
const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");
const tr = require("../functions/test-rounds");
const { plan: backfillPlan } = require("../scripts/backfill-test-rounds");

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`ok - ${name}`); } catch (err) { failed++; console.log(`not ok - ${name}\n${err.stack}`); }
}

const T = (min) => new Date(Date.UTC(2026, 10, 15, 10, min)).toISOString();
const person = (min, category = "Didn't work as described", text = "The chip is missing. More detail.") =>
  ({ at: T(min), by: "person", who: "tester@example.com", category, text });
const tests = (min) => ({ at: T(min), by: "tests", category: "tests", summary: "MCP client: tools/list returns the whole surface" });
const review = (min) => ({ at: T(min), by: "review", category: "Missing a case the ticket asked for", text: "docs: REQUIREMENTS.md not updated." });

// Applies fields to a card the way a Firestore write would.
const apply = (item, fields) => Object.assign({}, item, fields || {});

(async () => {
  await test("each send-back path appends to sendBacks and bumps sendBackCount", async () => {
    let card = { id: "c", status: "ready-for-testing", testRound: 1, sendBacks: [], sendBackCount: 0, countedSendBacks: 0 };
    for (const [i, e] of [person(1), tests(2), review(3)].entries()) {
      const f = tr.recordSendBack(card, e);
      assert.ok(f, "a new send-back is recorded");
      card = apply(card, f);
      assert.strictEqual(card.sendBackCount, i + 1);
      assert.strictEqual(card.sendBacks.length, i + 1);
      assert.strictEqual(card.countedSendBacks, i + 1);
    }
    assert.deepStrictEqual(card.sendBacks.map((s) => s.by), ["person", "tests", "review"], "newest last");
    assert.strictEqual(card.sendBacks[0].who, "tester@example.com");
    assert.strictEqual(card.sendBacks[0].line, "The chip is missing", "a person's first sentence");
    assert.strictEqual(card.sendBacks[1].line, "MCP client: tools/list returns the whole surface", "the failing test for the train");
    assert.strictEqual(tr.recordSendBack(card, person(1)), null, "the same send-back (same at) is never recorded twice");
  });

  await test("sendBacks keeps the last 30, sendBackCount counts every one", async () => {
    let card = { sendBacks: [], sendBackCount: 0, countedSendBacks: 0 };
    for (let i = 0; i < 33; i++) card = apply(card, tr.recordSendBack(card, person(i)));
    assert.strictEqual(card.sendBacks.length, tr.SEND_BACKS_KEPT);
    assert.strictEqual(card.sendBackCount, 33);
    assert.strictEqual(card.countedSendBacks, 33);
    assert.strictEqual(card.sendBacks[0].at, T(3), "the oldest are dropped");
  });

  await test("arrival in Ready for Testing: round 1, then +1 after each counted send-back", async () => {
    let card = { status: "backlog", sendBacks: [], sendBackCount: 0, countedSendBacks: 0 };
    assert.strictEqual(tr.arrivalFields(card).testRound, 1, "first arrival");
    card = apply(card, tr.arrivalFields(card));
    assert.strictEqual(tr.arrivalFields(card).testRound, 1, "a re-patch landing again without a send-back stays in its round");
    card = apply(card, tr.recordSendBack(card, person(1)));
    card = apply(card, tr.arrivalFields(card));
    assert.strictEqual(card.testRound, 2);
    card = apply(card, tr.recordSendBack(card, tests(2)));
    card = apply(card, tr.arrivalFields(card));
    assert.strictEqual(card.testRound, 3);
  });

  await test("uncounted send-backs add no round and no cap: off a release, a red main, a flaky pass", async () => {
    let card = { testRound: 1, sendBacks: [], sendBackCount: 0, countedSendBacks: 0 };
    card = apply(card, tr.recordSendBack(card, person(1, tr.NO_REBUILD_CATEGORY, "Hold it for the next release.")));
    card = apply(card, tr.recordSendBack(card, { at: T(2), by: "tests", category: "main is broken", line: "main is broken", counted: false }));
    card = apply(card, tr.recordSendBack(card, { at: T(3), by: "tests", category: "flaky", line: "passed when re-run", counted: false }));
    assert.strictEqual(card.sendBackCount, 3, "recorded");
    assert.strictEqual(card.countedSendBacks, 0, "not counted");
    assert.deepStrictEqual(card.sendBacks.map((s) => s.counted), [false, false, false]);
    assert.strictEqual(tr.arrivalFields(card).testRound, 1, "no new round");
  });

  await test("the advisor owns the ticket from the 2nd counted send-back on, whoever sent it back; an uncounted one never brings it nearer", async () => {
    let card = { status: "backlog", testRound: 1, sendBacks: [], sendBackCount: 0, countedSendBacks: 0 };
    const send = (n, reason) => {
      const p = tr.revertLoopPlan({ ...card, rebuildAfterRevert: true, lastFailureReason: { category: "Other", action: "failed-testing", at: T(n), who: "owner@example.com", ...reason } });
      card = apply(card, p.fields);
      return tr.takesOver(card);
    };
    assert.strictEqual(send(1, { category: "tests", summary: "chip", cause: "unrelated-test" }), false);
    assert.strictEqual(send(2, { category: tr.NO_REBUILD_CATEGORY, text: "Not this release." }), false);
    assert.strictEqual(send(3, { text: "Make it blue." }), false, "the first that counts");
    assert.strictEqual(send(4, { action: "review-kickback", cause: "docs-wrong", text: "docs: x" }), true, "the second");
    assert.strictEqual(send(5, { text: "Now the label." }), true, "and every one after it");
    assert.strictEqual(card.countedSendBacks, 3);
    assert.strictEqual(card.sendBacks.slice(-1)[0].feedbackKey, tr.sendBackEntry({ by: "person", text: "now the  LABEL" }).feedbackKey, "the same words are known again");
  });

  await test("a send-back already recorded by its writer (MCP, ejectRedCulprits) is not recorded again", async () => {
    let card = { status: "backlog", sendBacks: [], sendBackCount: 0, countedSendBacks: 0 };
    card = apply(card, tr.recordSendBack(card, tests(3)));
    const p = tr.revertLoopPlan({ ...card, rebuildAfterRevert: true, lastFailureReason: { category: "Didn't work as described", text: "x", action: "failed-testing", at: T(3) } });
    assert.deepStrictEqual(p.fields, {}, "nothing new to write");
    assert.strictEqual(p.latest.by, "tests");
  });

  await test("recordRoute: the advisor's route and minutes on the send-back; a cause that does not count takes the round back, except for a person", async () => {
    let card = { status: "backlog", testRound: 1, buildCount: 1, sendBacks: [], sendBackCount: 0, countedSendBacks: 0 };
    card = apply(card, tr.recordSendBack(card, { ...tests(1), cause: "code-wrong" }));
    card = apply(card, tr.recordRoute(card, { at: T(1), route: "rerun-test", triageMinutes: 3.4, cause: "unrelated-test" }));
    assert.deepStrictEqual([card.sendBacks[0].route, card.sendBacks[0].triageMinutes, card.sendBacks[0].cause, card.countedSendBacks], ["rerun-test", 3, "unrelated-test", 0]);
    card = apply(card, tr.arrivalFields(card, { at: T(9), action: "carried-on", built: false }));
    assert.deepStrictEqual([card.testRound, card.buildCount, card.sendBacks[0].action, card.sendBacks[0].minutes], [1, 1, "carried-on", 8], "no new round, no build");
    card = apply(card, tr.recordSendBack(card, { ...person(20), cause: "code-wrong" }));
    card = apply(card, tr.recordRoute(card, { at: T(20), route: "reapply", cause: "ticket-conflict" }));
    assert.deepStrictEqual([card.sendBacks[1].cause, card.sendBacks[1].counted, card.countedSendBacks], ["ticket-conflict", true, 1], "a person's feedback always counts");
    assert.strictEqual(tr.recordRoute(card, { at: T(99), route: "rebuild" }), null, "no such send-back");
    assert.strictEqual(tr.recordRoute(card, { at: T(20), route: "made-up" }), null, "no such route");
  });

  // Real notes (abridged) of a ticket sent back by the train, by a person,
  // held once for a red main, by MCP, and taken off a release.
  const notes = [
    { author: "claude", text: "Built it.", at: T(0) },
    { author: "backlog-automation", text: "Committed to the project's integration branch `deploy/x` as abc1234 (a.js).", at: T(1) },
    { author: "backlog-automation", text: "Sent back automatically (Failed testing [tests]): Why: console tests: tools/list\nconsole tests (x.yml) failed on this ticket's own commit.", at: T(2) },
    { author: "viewer", text: "Failed testing [Didn't work as described]: Nothing changed. Second sentence.", at: T(3) },
    { author: "backlog-automation", text: "Not sent back: main is broken, not this ticket. The console tests fail the same way on main without this ticket (abc1234: https://x): rules. It stays where it is.", at: T(4) },
    { author: "tester@example.com", text: "Failed testing [Missing a case the ticket asked for] (via MCP): The filter is missing.", at: T(5) },
    { author: "tester@example.com", text: `Failed testing [${tr.NO_REBUILD_CATEGORY}]: Not this release.`, at: T(6) },
    { author: "tester@example.com", text: "Ejected from train [Other]: Blocking the deploy.", at: T(7) },
  ];

  await test("backfill from notes gives the same send-backs as rejectionsOf", async () => {
    const { rejectionsOf } = await import(pathToFileURL(path.join(__dirname, "../public/js/rejection-summary.js")).href);
    const rej = rejectionsOf(notes);
    const all = tr.sendBacksFromNotes(notes);
    assert.strictEqual(all.length, rej.length, "one send-back per rejection");
    assert.deepStrictEqual(all.map((s) => s.at), rej.map((r) => r.at.toISOString()).reverse(), "the same notes, oldest first");
    assert.deepStrictEqual(all.map((s) => s.line), rej.map((r) => r.line).reverse(), "the same lines");
    assert.strictEqual(all.filter((s) => !s.counted).length, rej.filter((r) => r.kind === "held" || r.line.startsWith(`${tr.NO_REBUILD_CATEGORY}:`)).length, "held and off-a-release are the uncounted ones");
    const f = tr.backfillFields({ status: "ready-for-testing", notes });
    assert.strictEqual(f.sendBackCount, 6);
    assert.strictEqual(f.countedSendBacks, 4, "tests, person, MCP, eject — not the held one, not off-a-release");
    assert.strictEqual(f.testRound, 5, "on the board: round 1 + 4");
    assert.strictEqual(tr.backfillFields({ status: "backlog", notes }).testRound, 4, "in Backlog: the round it last ran in");
    assert.deepStrictEqual(tr.backfillFields({ status: "backlog", notes: [] }), { testRound: 0, sendBacks: [], sendBackCount: 0, countedSendBacks: 0 });
    assert.strictEqual(all[1].who, "a tester", "a viewer note");
    assert.strictEqual(all[3].who, "tester@example.com");
  });

  await test("a card without stored fields is read from its notes, and its first record stores them all", async () => {
    const card = { status: "ready-for-testing", notes };
    assert.strictEqual(tr.loopState(card).countedSendBacks, 4);
    const f = tr.recordSendBack(card, tests(30));
    assert.strictEqual(f.sendBackCount, 7);
    assert.strictEqual(f.countedSendBacks, 5);
    // The board's own Failed testing note is already on the card when the
    // automation records it: same at, so the notes are stored, not doubled.
    const again = tr.recordSendBack(card, person(3));
    assert.strictEqual(again.sendBackCount, 6);
  });

  await test("backfill-test-rounds.js plan: every non-archived ticket without the fields, never one that has them", async () => {
    const out = backfillPlan([
      { id: "a", status: "backlog", notes },
      { id: "b", status: "archived", notes },
      { id: "c", status: "ready-for-testing", notes, sendBackCount: 1, sendBacks: [] },
      { id: "d", status: "published-live", notes: [] },
    ]);
    assert.deepStrictEqual(out.map((o) => o.id), ["a", "d"]);
    assert.strictEqual(out[0].fields.countedSendBacks, 4);
    assert.strictEqual(out[1].fields.testRound, 1);
  });

  if (failed) { console.log(`\n${failed} test(s) failed`); process.exit(1); }
  console.log("\nall testing-rounds tests passed");
})();
