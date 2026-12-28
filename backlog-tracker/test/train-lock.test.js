// Unit tests for the shared, pure lock-recompute predicate
// (functions/train-lock.js) that fixes "Ready for Dev CTA stays hidden
// after all train tickets are deleted (stuck trainLocked)".
//
// This is deliberately the layer under test, not functions/index.js's
// Cloud Function trigger or app.js's isTrainLocked()/board rendering:
// train-lock.js has no Firebase SDK and no DOM, so it runs and asserts the
// same way here as it does inside the real trigger and the real sweep —
// no emulator, no stubbed SDK, no network. See train-lock-trigger.test.js
// for the same scenarios driven through the real Cloud Function handler.
//
// Run with:  node test/train-lock.test.js
"use strict";
const assert = require("assert");
const { isTrainRelevantItem, trainLockShouldClear, trainHandoverReason, DEPLOY_ROUTINE_ABANDONED_MS, DEPLOY_FIRE_GRACE_MS } = require("../functions/train-lock");

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failures.push([name, err]); console.log(`FAIL  ${name}\n      ${err && err.message}`); }
}

// ── isTrainRelevantItem ─────────────────────────────────────────────────

test("a ready-to-publish item with a commit occupies the train", () => {
  assert.strictEqual(isTrainRelevantItem({ status: "ready-to-publish", deployCommit: "abc123" }), true);
});

test("a ready-for-testing item with a commit occupies the train", () => {
  assert.strictEqual(isTrainRelevantItem({ status: "ready-for-testing", deployCommit: "abc123" }), true);
});

test("a ready-to-publish item with NO deployCommit does not occupy the train", () => {
  // Same reasoning as app.js's own trainItemsForProject(): a legacy,
  // pre-train approved item has a per-ticket PR instead, not a branch
  // commit — it's legacyDeployItemsForProject's problem, not the train's.
  assert.strictEqual(isTrainRelevantItem({ status: "ready-to-publish", deployCommit: null }), false);
});

test("a plain backlog item does not occupy the train", () => {
  assert.strictEqual(isTrainRelevantItem({ status: "backlog" }), false);
});

test("a published-live item does not occupy the train", () => {
  assert.strictEqual(isTrainRelevantItem({ status: "published-live", deployCommit: "abc123" }), false);
});

test("a card mid-revert (Failed testing written, not yet reverted off the branch) still occupies the train", () => {
  assert.strictEqual(isTrainRelevantItem({ status: "backlog", revertRequested: true, deployCommit: "abc123" }), true);
});

test("a card whose revert already completed (flag and commit both cleared) does not occupy the train", () => {
  assert.strictEqual(isTrainRelevantItem({ status: "backlog", revertRequested: false, deployCommit: null }), false);
});

test("a card whose revert is BLOCKED (revertRequested stays true) still occupies the train", () => {
  assert.strictEqual(isTrainRelevantItem({ status: "backlog", revertRequested: true, revertBlockedBy: ["other1"], deployCommit: "abc123" }), true);
});

test("null/undefined item is never relevant", () => {
  assert.strictEqual(isTrainRelevantItem(null), false);
  assert.strictEqual(isTrainRelevantItem(undefined), false);
});

// ── trainLockShouldClear ─────────────────────────────────────────────────

test("an unlocked project is never told to clear (nothing to clear)", () => {
  assert.strictEqual(trainLockShouldClear({ trainLocked: false }, []), false);
});

test("THE TICKET: all approved/testing tickets deleted -> Ready for Dev should come back", () => {
  // Exactly the reported state: a train that had tickets approved (which
  // locked it), left at a stale trainStatus "conflict" from before they
  // were removed, with an empty items list once every one of them was
  // deleted from the board.
  const project = { trainLocked: true, trainStatus: "conflict", trainNote: "stale note from before deletion" };
  assert.strictEqual(trainLockShouldClear(project, []), true);
});

test("still locked while an approved (ready-to-publish) ticket remains", () => {
  const project = { trainLocked: true, trainStatus: "idle" };
  const items = [{ projectId: "p1", status: "ready-to-publish", deployCommit: "sha1" }];
  assert.strictEqual(trainLockShouldClear(project, items), false);
});

test("still locked while a ticket is still in Ready for Testing", () => {
  const project = { trainLocked: true, trainStatus: "idle" };
  const items = [{ projectId: "p1", status: "ready-for-testing", deployCommit: "sha1" }];
  assert.strictEqual(trainLockShouldClear(project, items), false);
});

test("still locked while a rejected ticket's revert hasn't finished (or is blocked)", () => {
  const project = { trainLocked: true, trainStatus: "idle" };
  const items = [{ projectId: "p1", status: "backlog", revertRequested: true, revertBlockedBy: ["x"], deployCommit: "sha1" }];
  assert.strictEqual(trainLockShouldClear(project, items), false);
});

test("clears once every ticket that was on the train has published-live, been deleted, or fully reverted", () => {
  const project = { trainLocked: true, trainStatus: "idle" };
  const items = [
    { projectId: "p1", status: "published-live", deployCommit: "sha1" },
    { projectId: "p1", status: "backlog" }, // an unrelated, never-built ticket
  ];
  assert.strictEqual(trainLockShouldClear(project, items), true);
});

test("never unlocks a project mid-deploy (trainStatus 'deploying'), even with no train-relevant items visible yet", () => {
  // Guards a real race: finishTrain() flips each item off the train
  // BEFORE it flips trainLocked false on the project itself, so a
  // recompute reacting to one of those intermediate item writes must not
  // race ahead of it.
  const project = { trainLocked: true, trainStatus: "deploying" };
  assert.strictEqual(trainLockShouldClear(project, []), false);
});

test("never unlocks a project awaiting a human merge, even with no train-relevant items visible yet", () => {
  const project = { trainLocked: true, trainStatus: "awaiting-human-merge" };
  assert.strictEqual(trainLockShouldClear(project, []), false);
});

test("items belonging to other projects are irrelevant to this project's decision", () => {
  // Callers are expected to pass only this project's own items (both real
  // call sites query backlogItems by projectId), but the predicate itself
  // doesn't filter — document that explicitly so a future caller passing
  // an unfiltered list fails loudly rather than silently trusting it.
  const project = { trainLocked: true, trainStatus: "idle" };
  const items = [{ projectId: "OTHER", status: "ready-to-publish", deployCommit: "sha1" }];
  // Passed as-is (not pre-filtered), this looks locked — proving the
  // caller's own responsibility to filter by projectId first.
  assert.strictEqual(trainLockShouldClear(project, items), false);
});

// ── trainHandoverReason: the pipeline sets trainReady when the Routine can't ──

const T0 = Date.parse("2026-09-25T23:14:54Z"); // the Deploy to Main click
const requested = { deployNotifyRequestedAt: "2026-09-25T23:14:54Z", trainLocked: true, trainStatus: "idle", trainReady: false };

test("an error report is the Routine refusing the deploy, so it is NOT handed over (4 Oct 2026: done is the hand-over, error blocks)", () => {
  const project = { ...requested, deployRoutine: { status: "error", firedAt: "2026-09-25T23:14:56Z", finishedAt: "2026-09-25T23:21:26Z", errorMessage: "commit for ticket X is not on the branch" } };
  assert.strictEqual(trainHandoverReason(project, T0 + 7 * 60 * 1000), null);
  assert.strictEqual(trainHandoverReason(project, T0 + 60 * 60 * 1000), null, "not even after the sweep's abandonment window");
});

test("a Routine that reported done without the flag (it may simply have been refused the write) is handed over too", () => {
  const project = { ...requested, deployRoutine: { status: "done", firedAt: "2026-09-25T23:14:56Z", finishedAt: "2026-09-25T23:21:26Z" } };
  assert.match(trainHandoverReason(project, T0 + 7 * 60 * 1000), /reported "done"/);
});

test("4 Oct 2026: a done report that overwrote deployRoutine (no firedAt left) still hands over AT ONCE, not after the grace period", () => {
  // What the Routine actually writes: a PATCH of the whole map, {status, finishedAt}.
  const project = { ...requested, deployRoutine: { status: "done", finishedAt: "2026-09-25T23:16:40Z" } };
  assert.match(trainHandoverReason(project, T0 + 2 * 60 * 1000), /reported "done"/);
});

test("...but a finished report from BEFORE this click still doesn't count for it", () => {
  const project = { ...requested, deployRoutine: { status: "done", finishedAt: "2026-09-25T22:00:00Z" } };
  assert.strictEqual(trainHandoverReason(project, T0 + 60 * 1000), null);
});

test("nothing to do while the Routine is still running and fresh", () => {
  const project = { ...requested, deployRoutine: { status: "in-progress", firedAt: "2026-09-25T23:14:56Z" } };
  assert.strictEqual(trainHandoverReason(project, T0 + 10 * 60 * 1000), null);
});

test("a Routine that never reports back is handed over once it is abandoned (25 minutes)", () => {
  const project = { ...requested, deployRoutine: { status: "in-progress", firedAt: "2026-09-25T23:14:56Z" } };
  assert.strictEqual(trainHandoverReason(project, T0 + DEPLOY_ROUTINE_ABANDONED_MS - 1000), null);
  assert.match(trainHandoverReason(project, T0 + DEPLOY_ROUTINE_ABANDONED_MS + 5000), /never reported back/);
});

test("a click with no Routine run recorded at all (no fire credentials) is handed over after a short grace period", () => {
  const project = { ...requested };
  assert.strictEqual(trainHandoverReason(project, T0 + DEPLOY_FIRE_GRACE_MS - 1000), null);
  assert.match(trainHandoverReason(project, T0 + DEPLOY_FIRE_GRACE_MS + 1000), /no Deploy Routine run was recorded/);
});

test("a stale Routine record from an EARLIER click does not count for this one", () => {
  const project = { ...requested, deployRoutine: { status: "error", firedAt: "2026-09-25T20:00:00Z", errorMessage: "old" } };
  // Fired before this click — treated as "no run for this click", so the grace period applies.
  assert.strictEqual(trainHandoverReason(project, T0 + 60 * 1000), null);
  assert.match(trainHandoverReason(project, T0 + DEPLOY_FIRE_GRACE_MS + 1000), /no Deploy Routine run was recorded/);
});

test("a request the pipeline already consumed (deployRequestHandledAt) is never handed over again — this is what stops a merge nobody clicked for", () => {
  const project = { ...requested, deployRequestHandledAt: "2026-09-25T23:43:00Z", deployRoutine: { status: "error", firedAt: "2026-09-25T23:14:56Z" } };
  assert.strictEqual(trainHandoverReason(project, T0 + 60 * 60 * 1000), null);
});

test("never hands over a train that is already ready, mid-deploy or awaiting a human merge", () => {
  const routine = { status: "error", firedAt: "2026-09-25T23:14:56Z" };
  assert.strictEqual(trainHandoverReason({ ...requested, trainReady: true, deployRoutine: routine }, T0 + 60000), null);
  assert.strictEqual(trainHandoverReason({ ...requested, trainStatus: "deploying", deployRoutine: routine }, T0 + 60000), null);
  assert.strictEqual(trainHandoverReason({ ...requested, trainStatus: "awaiting-human-merge", deployRoutine: routine }, T0 + 60000), null);
  assert.strictEqual(trainHandoverReason({ trainLocked: true, deployRoutine: routine }, T0 + 60000), null, "no click, no hand-over");
  assert.strictEqual(trainHandoverReason(null, T0), null);
});

test("a Routine's free text never reaches the board through the hand-over reason", () => {
  const project = { ...requested, deployRoutine: { status: "done", firedAt: "2026-09-25T23:14:56Z", errorMessage: "PATCH https://firestore.googleapis.com/v1/x?key=abc token AbCdEfGhIjKlMnOpQrStUvWxYz0123456789" } };
  const reason = trainHandoverReason(project, T0 + 60000);
  assert.ok(reason && !reason.includes("googleapis") && !reason.includes("AbCdEfGhIjKlMnOpQrStUvWxYz"));
});

// ── PH Website: the hand-over waits on the WordPress step (3d) heartbeat ──
// 0gJKMWVdgC90SQz86rCG (14 Dec 2026). Times are relative to a click at NOW - 45 min.
{
  const { trainHandover, wordpressHandoverNoteText, hasWordPressSide, DEPLOY_ROUTINE_HARD_CAP_MS, WORDPRESS_NOT_APPLIED_NO_FIRE } = require("../functions/train-lock");
  const MIN = 60 * 1000;
  const NOW = Date.parse("2026-12-14T12:00:00Z");
  const iso = (ms) => new Date(ms).toISOString();
  const phClick = (minsAgo, routine) => ({ deployNotifyRequestedAt: iso(NOW - minsAgo * MIN), trainLocked: true, trainStatus: "idle", trainReady: false, repoFolder: "ph-website", ...(routine ? { deployRoutine: routine } : {}) });

  test("PH Website: heartbeat 10 minutes ago, fired 40 minutes ago — NOT handed over", () => {
    const project = phClick(41, { status: "in-progress", firedAt: iso(NOW - 40 * MIN), heartbeatAt: iso(NOW - 10 * MIN), lastAppliedItemId: "t1" });
    assert.strictEqual(trainHandover(project, NOW), null);
    assert.strictEqual(trainHandoverReason(project, NOW), null);
  });

  test("PH Website: heartbeat 26 minutes ago — refused (not handed over), the WordPress step may be incomplete", () => {
    const project = phClick(41, { status: "in-progress", firedAt: iso(NOW - 40 * MIN), heartbeatAt: iso(NOW - 26 * MIN), lastAppliedItemId: "t1" });
    const h = trainHandover(project, NOW);
    assert.ok(h);
    assert.strictEqual(h.kind, "heartbeat-stale");
    assert.strictEqual(h.wordpressNote, "may-be-incomplete");
    assert.strictEqual(h.refuse, true, "a PH Website train is never handed over without its WordPress step");
    assert.match(h.reason, /stopped sending heartbeats/);
  });

  test("hard cap: fired over 2 hours ago with a recent heartbeat is refused, and the card note names the last ticket applied", () => {
    const project = phClick(125, { status: "in-progress", firedAt: iso(NOW - DEPLOY_ROUTINE_HARD_CAP_MS - MIN), heartbeatAt: iso(NOW - 2 * MIN), lastAppliedItemId: "tAbc123" });
    const h = trainHandover(project, NOW);
    assert.strictEqual(h.kind, "hard-cap");
    assert.strictEqual(h.lastAppliedItemId, "tAbc123");
    assert.strictEqual(h.refuse, true);
    const note = wordpressHandoverNoteText(h, [{ id: "tAbc123", title: "Blog layout tweak" }, { id: "other", title: "x" }]);
    assert.match(note, /^WordPress step may be incomplete/);
    assert.match(note, /Last ticket applied: "Blog layout tweak" \(tAbc123\)/);
    assert.match(note, /The train was not merged/);
    assert.ok(!/desktop prompt/i.test(note), "no desktop-prompt fallback (JGOn4JkrP6FRwx8L93Q5)");
    // Just under the cap, the same fresh heartbeat holds the train.
    const under = phClick(125, { status: "in-progress", firedAt: iso(NOW - DEPLOY_ROUTINE_HARD_CAP_MS + MIN), heartbeatAt: iso(NOW - 2 * MIN) });
    assert.strictEqual(trainHandover(under, NOW), null);
  });

  test("hard cap with no ticket applied yet says so, and a session's free-text id never reaches the note", () => {
    const h = trainHandover(phClick(125, { status: "in-progress", firedAt: iso(NOW - 121 * MIN), heartbeatAt: iso(NOW - MIN), lastAppliedItemId: "x y <script>" }), NOW);
    assert.strictEqual(h.lastAppliedItemId, null);
    assert.match(wordpressHandoverNoteText(h, []), /No ticket was recorded as applied/);
  });

  test("a heartbeat from an EARLIER run does not count for this one", () => {
    const project = phClick(41, { status: "in-progress", firedAt: iso(NOW - 40 * MIN), heartbeatAt: iso(NOW - 50 * MIN) });
    // Treated as no heartbeat: 40 minutes since the fire is past the 25-minute window.
    assert.strictEqual(trainHandover(project, NOW).kind, "abandoned");
  });

  test("no fire on a PH Website train: after 5 minutes it is refused with the NOT applied note", () => {
    assert.strictEqual(trainHandover(phClick(4), NOW), null);
    const h = trainHandover(phClick(6), NOW);
    assert.strictEqual(h.kind, "no-fire");
    assert.strictEqual(h.wordpressNote, "not-applied-no-fire");
    assert.strictEqual(h.refuse, true);
    assert.strictEqual(wordpressHandoverNoteText(h, []), WORDPRESS_NOT_APPLIED_NO_FIRE);
    assert.strictEqual(WORDPRESS_NOT_APPLIED_NO_FIRE, "WordPress side NOT applied: no Deploy session ran for this Deploy to Main click, so the train was not merged. Click Deploy to Main again to apply it.");
  });

  test("a PH Website session that never reached step 3d (no heartbeat) is refused at 25 minutes with a NOT applied note", () => {
    const h = trainHandover(phClick(27, { status: "in-progress", firedAt: iso(NOW - 26 * MIN) }), NOW);
    assert.strictEqual(h.kind, "abandoned");
    assert.strictEqual(h.refuse, true);
    assert.match(wordpressHandoverNoteText(h, []), /^WordPress side NOT applied: the Deploy session stopped reporting/);
  });

  test("a non-PH Website train with no heartbeat hands over at 25 minutes, unchanged, with no card note", () => {
    const other = (routine) => ({ ...phClick(30, routine), repoFolder: "backlog-tracker" });
    assert.strictEqual(trainHandover(other({ status: "in-progress", firedAt: iso(NOW - 24 * MIN) }), NOW), null);
    const h = trainHandover(other({ status: "in-progress", firedAt: iso(NOW - 26 * MIN) }), NOW);
    assert.strictEqual(h.kind, "abandoned");
    assert.strictEqual(h.wordpressNote, null);
    assert.strictEqual(h.refuse, false);
    assert.match(h.reason, /never reported back/);
    const noFire = trainHandover(other(null), NOW);
    assert.strictEqual(noFire.kind, "no-fire");
    assert.strictEqual(noFire.wordpressNote, null);
    assert.strictEqual(noFire.refuse, false);
  });

  test("a done or error report on a PH Website train behaves as before", () => {
    assert.strictEqual(trainHandover(phClick(30, { status: "done", firedAt: iso(NOW - 29 * MIN), finishedAt: iso(NOW - MIN), heartbeatAt: iso(NOW - 2 * MIN) }), NOW).wordpressNote, null);
    assert.strictEqual(trainHandover(phClick(130, { status: "error", firedAt: iso(NOW - 129 * MIN), heartbeatAt: iso(NOW - 100 * MIN) }), NOW), null);
  });

  test("hasWordPressSide: snippets in the diff, WordPress words in the text, or an unknown diff", () => {
    assert.strictEqual(hasWordPressSide({ title: "Tour copy" }, ["ph-website/snippets/ph-tour/tour.php"]), true);
    assert.strictEqual(hasWordPressSide({ title: "Tour copy", notes: [{ text: "Deploy recipe: update the Elementor hero" }] }, ["ph-website/README.md"]), true);
    assert.strictEqual(hasWordPressSide({ title: "Publish two blog posts" }, []), true);
    assert.strictEqual(hasWordPressSide({ title: "Fix a test" }, null), true, "unknown diff fails open");
    assert.strictEqual(hasWordPressSide({ title: "Tidy the tour test", desc: "Test-only change" }, ["ph-website/tests/tour.test.mjs"]), false);
  });
}

// ── PH Website: a ticket is Deployed (Live) only after its WordPress step ──
// JGOn4JkrP6FRwx8L93Q5 (14 Dec 2026): wordpressStepGate fails closed and is
// bound to the Deploy to Main click.
{
  const { wordpressStepGate, wordpressStepProblem, wordpressGateNoteText } = require("../functions/train-lock");
  const CLICK = "2026-12-14T00:10:00.123456Z";
  const ph = { id: "P", repoFolder: "ph-website", deployNotifyRequestedAt: CLICK };
  const paths = { snip: ["ph-website/snippets/x/x.php"], test: ["ph-website/tests/tour.test.mjs"] };
  const changed = (i) => (i.id in paths ? paths[i.id] : null);
  const applied = { status: "applied", liveCheck: "passed", deployClickAt: CLICK, at: "2026-12-14T00:20:00Z" };

  test("gate: a WordPress-side ticket with no wordpressStep blocks the merge; a test-only one does not", () => {
    const out = wordpressStepGate(ph, [{ id: "snip", title: "Tour copy" }, { id: "test", title: "Tidy the tour test", desc: "Test-only change" }], changed);
    assert.deepStrictEqual(out.map((b) => b.id), ["snip"]);
    assert.match(out[0].problem, /no WordPress step was recorded/);
  });

  test("gate: applied with live checks passed for THIS click lets it merge", () => {
    assert.deepStrictEqual(wordpressStepGate(ph, [{ id: "snip", title: "Tour copy", wordpressStep: applied }], changed), []);
  });

  test("gate fails closed: another click's record, a failed live check, a reasonless not-needed, unavailable, malformed", () => {
    assert.match(wordpressStepProblem({ wordpressStep: { ...applied, deployClickAt: "2026-12-13T09:00:00Z" } }, CLICK), /earlier Deploy to Main click/);
    assert.match(wordpressStepProblem({ wordpressStep: { ...applied, liveCheck: "failed" } }, CLICK), /live check did not pass/);
    assert.match(wordpressStepProblem({ wordpressStep: { status: "not-needed", deployClickAt: CLICK } }, CLICK), /without a reason/);
    assert.strictEqual(wordpressStepProblem({ wordpressStep: { status: "not-needed", reason: "Only the tour test changed.", deployClickAt: CLICK } }, CLICK), null);
    assert.match(wordpressStepProblem({ wordpressStep: { status: "unavailable", error: "ph-wp-mcp: PH_WP_MCP_AUTH is not set", deployClickAt: CLICK } }, CLICK), /could not run: ph-wp-mcp: PH_WP_MCP_AUTH is not set/);
    assert.match(wordpressStepProblem({ wordpressStep: { status: "applied?", deployClickAt: CLICK } }, CLICK), /not valid/);
    assert.match(wordpressStepProblem({ wordpressStep: "applied" }, CLICK), /no WordPress step/);
    assert.match(wordpressStepProblem({ wordpressStep: applied }, null), /earlier Deploy to Main click/, "no click to bind to fails closed");
  });

  test("gate: an unreadable diff counts as a WordPress side (fail closed)", () => {
    assert.strictEqual(wordpressStepGate(ph, [{ id: "unknown", title: "Footer year" }], changed).length, 1);
  });

  test("gate: any other project's train is never gated", () => {
    assert.deepStrictEqual(wordpressStepGate({ ...ph, repoFolder: "backlog-tracker" }, [{ id: "snip", title: "Tour copy" }], changed), []);
  });

  test("gate note: a plain statement, no desktop prompt, no ticket ids", () => {
    const note = wordpressGateNoteText("no WordPress step was recorded for this deploy");
    assert.match(note, /^Not deployed: no WordPress step was recorded for this deploy, so the PH Website train was not merged/);
    assert.match(note, /personalisationhub\.com WordPress MCP/);
    assert.ok(!/desktop prompt|\?$/i.test(note));
  });
}

// ── A click made while the release is already going (23 Dec 2026) ─────────
{
  const { trainHandover, consumedClickStamp, deployClickPending } = require("../functions/train-lock");
  const { deployInFlight, deployClickWillHandOver, ALREADY_DEPLOYING } = require("../functions/card-state");
  const MIN = 60 * 1000;
  const NOW = Date.parse("2026-12-23T21:02:56Z");
  const iso = (ms) => new Date(ms).toISOString();
  const CLICK = NOW - 4000;
  const open = { trainLocked: true, trainStatus: "idle", trainReady: false, deployNotifyRequestedAt: iso(CLICK) };
  const running = { status: "in-progress", firedAt: iso(CLICK + 3000) };

  test("the stamp is the click's own time, never the clock, whatever type the time is", () => {
    const done = { status: "done", firedAt: iso(CLICK + 3000), finishedAt: iso(NOW) };
    for (const at of [iso(CLICK), { toMillis: () => CLICK }, new Date(CLICK)]) {
      const stamp = consumedClickStamp({ ...open, trainReady: true, deployNotifyRequestedAt: at, deployRoutine: done }, NOW + 60 * MIN);
      assert.strictEqual(stamp, iso(CLICK));
      assert.strictEqual(trainHandover({ ...open, deployNotifyRequestedAt: at, deployRequestHandledAt: stamp, deployRoutine: done }, NOW + 60 * MIN), null, "consumed: never handed over twice");
      const later = { ...open, deployRequestHandledAt: stamp, deployNotifyRequestedAt: iso(CLICK + 1), deployRoutine: { ...done, firedAt: iso(CLICK + 3000) } };
      assert.ok(trainHandover(later, NOW), "a click one millisecond later is still open");
    }
  });

  test("a run does not consume a click whose own session has still to report; it does once that click is decided", () => {
    assert.strictEqual(consumedClickStamp(open, NOW), null, "not fired yet");
    assert.strictEqual(consumedClickStamp({ ...open, deployRoutine: running }, NOW), null, "running");
    assert.strictEqual(consumedClickStamp({ ...open, deployRoutine: { status: "done", firedAt: iso(CLICK - 60 * MIN), finishedAt: iso(CLICK - 30 * MIN) } }, NOW), null, "an earlier click's report is not this one's");
    for (const status of ["done", "error"]) assert.strictEqual(consumedClickStamp({ ...open, deployRoutine: { ...running, status, finishedAt: iso(NOW) } }, NOW), iso(CLICK), status);
    assert.strictEqual(consumedClickStamp(open, CLICK + 5 * MIN), iso(CLICK), "no session came");
    assert.strictEqual(consumedClickStamp({ ...open, deployRoutine: running }, NOW + 26 * MIN), iso(CLICK), "the session went silent");
    assert.strictEqual(consumedClickStamp({ ...open, deployRoutine: running }, NOW, { merged: true }), iso(CLICK), "the release shipped");
    assert.strictEqual(consumedClickStamp({}, NOW), null, "no click");
    assert.strictEqual(consumedClickStamp({ ...open, deployRequestHandledAt: iso(NOW) }, NOW + 60 * MIN), null, "never stamped back in time");
  });

  test("a click is pending exactly until trainHandover decides it, so it is never open for ever", () => {
    for (const repoFolder of ["ph-website", "backlog-tracker"]) {
      for (const beat of [null, 0, 10, 24, 40, 119]) {
        for (const routine of [null, running]) {
          for (let m = 0; m <= 180; m += 1) {
            if (beat !== null && beat > m) continue;
            const p = { ...open, repoFolder, deployRoutine: routine && { ...routine, ...(beat === null ? {} : { heartbeatAt: iso(CLICK + 3000 + beat * MIN) }) } };
            const now = CLICK + 3000 + m * MIN;
            assert.strictEqual(deployClickPending(p, now), trainHandover(p, now) === null, `${repoFolder} beat ${beat} at ${m} min, ${routine ? "running" : "no session"}`);
          }
        }
      }
    }
  });

  test("a second click is one made while the release is resuming, deploying, waiting for tests or a person, or with its session", () => {
    const handled = { ...open, deployRequestHandledAt: iso(CLICK) };
    for (const p of [
      { ...handled, trainReady: true, trainStatus: "deploying" }, // resumed
      { ...handled, trainStatus: "deploying", trainHold: "tests-running" },
      { ...handled, trainStatus: "awaiting-human-merge" },
      { ...handled, trainReady: true, trainStatus: "idle" }, // handed over
      { ...open, deployRoutine: running },
      { ...open, deployRoutine: { ...running, status: "done", finishedAt: iso(NOW) } },
    ]) assert.strictEqual(deployInFlight(p, NOW), true, JSON.stringify(p));
    assert.strictEqual(ALREADY_DEPLOYING, "Already deploying, no need to click.");
  });

  test("a new click after a refusal, a conflict, an error, a merge or no click at all is not a second one", () => {
    const done = { ...running, status: "done", finishedAt: iso(NOW) };
    for (const p of [
      {}, null, { trainLocked: true },
      { ...open, deployRequestHandledAt: iso(CLICK), deployRoutine: done }, // refused or merged
      { ...open, deployRequestHandledAt: iso(CLICK), trainStatus: "conflict", deployRoutine: done },
      { ...open, deployRoutine: { ...done, status: "error" } },
    ]) assert.strictEqual(deployInFlight(p, NOW + MIN), false, JSON.stringify(p));
    assert.strictEqual(deployClickWillHandOver({ ...open, deployRoutine: done }, NOW + 31 * MIN), false, "a report nobody picked up does not refuse clicks for ever");
  });
}

console.log(`\n${passed} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const [name, err] of failures) console.error(`--- ${name}\n${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
}
