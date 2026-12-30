// The short comment for each of the automation's own messages
// (functions/note-shorts.js, 9Gxdfdteegh4JzjnJ1La). The texts here are the
// real ones: the builders are called, and a message composed in place in
// run-backlog-automation.js is read from its source and evaluated, so a
// reworded message that loses its short form fails here, not on a card.
// No network, no credentials:  node test/note-shorts.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const ctx = require("../functions/ticket-context");
const { automationShort } = require("../functions/note-shorts");
const auto = require("../scripts/run-backlog-automation.js");
const F = (n) => require(`../functions/${n}`);
const [queue, preflight, order, requirement, routine, preview, schedule, rounds, lock, usage, weekly, owner, contract] =
  ["deploy-queue", "build-preflight", "build-order", "model-requirement", "notify-routine", "preview-links", "schedule-time", "test-rounds", "train-lock", "usage-limits", "weekly-visibility", "owner-firing", "contract-review"].map(F);
const triage = F("triage");
const heal = require("../scripts/kanban-e2e-heal");
const docsImpact = require("../scripts/docs-impact");

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.error(`FAIL  ${name}\n${err.stack}`); }
}
const AT = "2026-12-22T10:00:00.000Z";
const NOW = Date.parse(AT);
const SHA = "cf61da7f7e353ea2c21b1cfba5fc4a7b7bd9b0a3";
const URL = "https://github.com/x/y/actions/runs/51165740017";
const tools = { plain: (s) => s, clip: (s, n) => s.slice(0, n) };

// ── The messages composed in place ────────────────────────────────────────
// `file`'s expressions: every appendNote text and every `why`/`text`/`note`
// assigned for one. Evaluated with stand-ins for whatever they read: unknown
// names give a value that prints as "Xy", and `known` overrides them.
const SRC = fs.readFileSync(path.join(__dirname, "../scripts/run-backlog-automation.js"), "utf8");
// The expression from `i` up to a `,` `)` or `;` at its own level.
function expressionAt(src, i) {
  let depth = 0;
  const start = i;
  const skipString = (q) => {
    for (i++; src[i] !== q; i++) {
      if (src[i] === "\\") i++;
      else if (q === "`" && src[i] === "$" && src[i + 1] === "{") { i += 2; for (let d = 1; d; i++) { if ("`\"'".includes(src[i])) skipString(src[i]); else if (src[i] === "{") d++; else if (src[i] === "}") d--; } i--; }
    }
  };
  for (; i < src.length; i++) {
    const c = src[i];
    if ("`\"'".includes(c)) skipString(c);
    else if (c === "/" && src[i + 1] === "/") i = src.indexOf("\n", i);
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) { if (!depth) break; depth--; }
    else if ((c === "," || c === ";") && !depth) break;
  }
  return src.slice(start, i).trim();
}
const lineAt = (i) => SRC.slice(0, i).split("\n").length;
const appended = [...SRC.matchAll(/\bappendNote\((?!item, text, opts)/g)].map((m) => {
  const from = m.index + m[0].length;
  const target = expressionAt(SRC, from);
  return { line: lineAt(m.index), expr: expressionAt(SRC, SRC.indexOf(",", from + target.length) + 1) };
});
const assigned = [...SRC.matchAll(/\b(?:const why|(?:const |let )?text|note) = (?=[`"(\w])/g)].map((m) => ({ line: lineAt(m.index), expr: expressionAt(SRC, m.index + m[0].length) }));
function standIn(print) {
  return new Proxy(function f() {}, { get: (_, k) => (k === Symbol.toPrimitive || k === "toString" ? () => print : standIn(print)), apply: () => standIn(print), has: () => true });
}
const evaluate = (expr, known = {}) => String(new Function("scope", `with (scope) { return (${expr}); }`)(new Proxy(known, {
  has: (_, k) => typeof k === "string", get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : k === "Date" ? class extends Date { constructor() { super(AT); } } : k in globalThis ? globalThis[k] : standIn("Xy")),
})));
// The one in-place message that starts with `head`, in full.
function inPlace(head, known) {
  for (const { expr } of [...appended, ...assigned]) {
    if (!/[`"]/.test(expr)) continue;
    let t; try { t = evaluate(expr, known); } catch { continue; }
    if (t.startsWith(head)) return t;
  }
  throw new Error(`no message in run-backlog-automation.js starts with: ${head}`);
}

// What a comment made from `text` says, checked for the limit and the wording.
function short(text) {
  const t = ctx.shortText(text);
  const stored = ctx.shortenNote({ author: "backlog-automation", text, at: AT });
  // Only one inside the limit and in plain words is stored as written.
  if (stored) assert.strictEqual(stored.note.text, t);
  else assert.ok(text.length <= 160 && !/`|patchReady|revertRequested|mergeReady/.test(text), text);
  assert.ok(t.length <= 160 && t.split("\n").length === 2, `at most 160 characters, 2 lines (${t.length}): ${t}`);
  assert.match(t, /\nNext: .{8,}\.$/, `a whole next step: ${t}`);
  // A name or a reason may be cut; the sentence around it is always whole.
  assert.ok(!/…\n/.test(t) || /^(?:Sent back automatically|This week's check|Last night's check|This extra run)/.test(t), `cut short: ${t}`);
  assert.doesNotMatch(t, /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b|claude-|https?:|\.(?:js|yml|json|md)\b|patchReady|patchFiles|mergeReady|integration branch `|\btrain\b/, `plain words: ${t}`);
  assert.ok(!stored || !ctx.needsShortening(stored.note), "never shortened again");
  return t;
}
const all = (rows) => { for (const [text, ...want] of rows) { const t = short(text); for (const re of want) assert.match(t, re, `${re}: ${t}`); } };
const project = { id: "p", name: "PH Website", trainLocked: false };
const closing = { ...project, trainLocked: true };
const plan = (item, p) => auto.selfHealPlan(item, p, "why");

(async () => {
  await test("a failed live deploy says it failed, and someone re-runs it", () => {
    const run = (conclusion) => ({ workflow: "deploy-backlog-tracker.yml", conclusion, runUrl: URL });
    assert.strictEqual(short(auto.deployFailureNote([run("failure")])), "Merged, but the live deploy failed, so this is not live yet.\nNext: someone re-runs the deploy.");
    all([
      [auto.deployFailureNote([run("cancelled"), { ...run("not-dispatched"), runUrl: null }]), /deploy failed/, /not live/, /re-runs/],
      [auto.deployFailureNote([{ ...run("not-dispatched"), runUrl: null }]), /never started/, /not live/, /starts the deploy/],
      [auto.deployFailureNote([run("unknown")]), /no result/, /not be live/, /checks the deploy/],
    ]);
  });

  await test("two releases that conflict: the conflict is said alone, and before any warning beside it", () => {
    const entry = (projectName, conflict) => ({ projectId: projectName, projectName, paths: ["backlog-tracker/test/package.json", "backlog-tracker/REQUIREMENTS.md"], conflict, conflictPaths: conflict ? ["backlog-tracker/test/package.json"] : [] });
    const foreign = queue.foreignPathsNote([{ projectName: "Staff Kanban", paths: ["backlog-tracker/functions/kanban-agent.js"] }]);
    const conflict = "Conflicts with PH Website's release: the two do not merge.\nNext: someone merges one into the other before either is approved.";
    const alone = queue.sharedWithNote([entry("PH Website", true)]);
    assert.strictEqual(short(alone), conflict);
    assert.strictEqual(short(`${alone} ${foreign}`), conflict);
    assert.strictEqual(short(queue.sharedWithNote([entry("DSP", false), entry("PH Website", true)])), conflict);
    all([
      [queue.sharedWithNote([entry("PH Website", true), entry("Retail Media Insights and Display Types", true)]), /^Conflicts with PH Website and /, /before either is approved/],
      [queue.sharedWithNote([entry("DSP", false)]), /^DSP's release changes some of the same files/],
      [foreign, /belong to Staff Kanban/, /warning, not a refusal/],
      [`${queue.sharedWithNote([entry("DSP", false)])} ${foreign}`, /belong to Staff Kanban/],
    ]);
  });

  await test("a ticket that lands: ready to test, and a workflow change says a person has to merge it", () => {
    const known = { workflowPaths: [], unionedPaths: [], sha: SHA, deployBranch: "deploy/x", unionMergeNote: auto.unionMergeNote, contractReview: contract, item: {}, sync: { kind: "current" } };
    const landed = (more) => { const { expr } = appended.find((a) => a.expr.startsWith("`Committed to the project's integration branch")); return evaluate(expr, { syncNote: "", movedPaths: [], docsImpactWaivers: [], testsStarted: [], rebuildNote: () => "", changedPaths: ["a/b.js", "c/d.js"], ...known, ...more }); };
    assert.strictEqual(short(landed()), "Committed to the project's integration branch, ready to test.\nNext: it ships once every ticket in this release is approved.");
    assert.strictEqual(short(landed({ workflowPaths: [".github/workflows/a.yml"] })), "Committed to the project's integration branch, ready to test.\nNext: once approved, a person has to review and merge it on GitHub.");
    all([[landed({ syncNote: auto.unionMergeNote([{ path: "a/b.js", hunks: 2 }]) }), /the review checks the lines merged/]]);
  });

  await test("test results: what failed, on whose ticket, and what happens now", () => {
    const cards = [{ id: "own", title: "Sort the list", deployCommit: SHA }, { id: "other", title: "A quite long title for a ticket that sorts the list by the date it was made", deployCommit: "b".repeat(40) }];
    const notes = (o) => auto.trainFailureNotes({ workflow: "firestore-rules-test.yml", label: "console tests", sha: SHA, url: URL, cards, afterRerun: true, summary: "ui/a.test.mjs: x is not y", ...o });
    for (const { label } of auto.TRAIN_TEST_WORKFLOWS) {
      const labelled = [auto.rerunNote(label, SHA, URL), auto.flakyNote(label, SHA, URL), auto.baseCheckingNote(label, "abc1234", "def5678"), ...["b".repeat(40), SHA, "c".repeat(40)].flatMap((sha) => notes({ label, sha }).map((n) => n.text))];
      for (const t of labelled) assert.ok(short(t).includes(label), t);
    }
    const [own, by] = notes({});
    const nobody = notes({ sha: "c".repeat(40) })[0];
    assert.strictEqual(short(auto.rerunNote("console tests", SHA, URL, "test/a.test.js: 1 !== 2")), "The console tests failed on this ticket.\nNext: they run once more, in case it is a flaky test. Nothing to do yet.");
    all([
      [auto.rerunNote("DSP tests (e2e-quick)", SHA, URL), /DSP tests \(e2e-quick\) failed on this ticket/],
      [own.text, /console tests failed on this ticket/, /cannot deploy/, /sent back by itself/],
      [by.text, /failed on Sort the list, not on this ticket/, /nothing to do here/],
      [notes({ sha: "b".repeat(40) })[0].text, /failed on A quite long title/, /not on this ticket/],
      [nobody.text, /console tests failed, on no single ticket/, /fixes the branch or sends the cause back/],
      [auto.flakyNote("console tests", SHA, URL, "a.test.js: x"), /failed, then passed/, /check it before approving/],
      [auto.redSpellEndNote(AT, NOW + 7.5e6, "A ticket (with brackets) that went red for a while and has a very long title to be shown here"), /held for 2 h 5 min/, /pass again/],
      [auto.baseCheckingNote("console tests", SHA.slice(0, 7), "abc1234"), /failed on this ticket twice/, /run on main without it/],
      [auto.heldForMainNote("console tests", "abc1234", URL, "a.test.js: x"), /^Not sent back: main is broken, not this ticket\./, /someone fixes main/],
      [inPlace("The Xy never reached a result", {}), /never finished/, /started again/],
      [inPlace("Every Xy run on this ticket's commit", {}), /run again/],
      [inPlace("This ticket's Xy runs all held", { note: undefined }), /could not be tested again/, /judged together/],
      [inPlace("The test link has been rebuilding for over", {}), /may still show the previous build/, /checks the rebuild/],
      [heal.raisedNote({ caseId: "K-12", viewport: "phone", trainBranch: "deploy/x", sha: SHA, attempt: 1 }, "fix1"), /Staff Kanban test failed/, /fix ticket/],
      [heal.flagNote({ caseId: "K-12", viewport: "default", failure: "x" }, [{ id: "a", status: "backlog" }]), /still fails after \d+ automatic fixes/, /a person has to look/],
      [auto.autoApprovePlan({ status: "ready-for-testing", deployCommit: SHA, trainTest: { sha: SHA, state: "passed" } }, ["backlog-tracker/test/a.test.js"]).note, /Approved automatically/],
      [inPlace("Main is green again (Xy), but merging", { sync: { kind: "conflict" } }).replace(/\(Xy\)/, `(${SHA.slice(0, 7)})`), /conflicted/, /someone merges main in by hand/],
      [inPlace("Main is green again (Xy), but taking", {}), /failed/, /by hand/],
      [inPlace("Main is green again (Xy). Merged", {}), /now has the fix/, /tests run again/],
    ]);
  });

  await test("sent back by the tests: the reason and the head other code reads both stay, and who rebuilds it", async () => {
    const { rejectionsOf } = await import("../public/js/rejection-summary.js");
    const { expr } = appended.find((a) => a.expr.startsWith("`Sent back automatically"));
    const text = "console tests (firestore-rules-test.yml) failed on this ticket's own commit cf61da7 while everything before it on deploy/x passed: https://x/1 (it failed again when re-run)";
    const said = (o) => evaluate(expr, { summary: "The menu did not open on a tablet", text, wasApproved: false, plan: { action: "rebuild" }, triage, ...o });
    assert.strictEqual(short(said()), "Sent back automatically (Failed testing [tests]): Why: The menu did not open on a tablet\nNext: the advisor picks the quickest safe fix.");
    assert.match(short(said({ plan: { action: "escalate", sentence: plan({ autoRebuilds: 9 }, project).sentence } })), /Next: the senior model rebuilds it\.$/);
    assert.match(short(said({ summary: "" })), /The console tests failed\.\nNext/);
    for (const o of [{}, { summary: "a.test.js: the menu, which opens from the side of the page on a phone and from the top on a desktop, did not open at all on a tablet" }]) {
      const stored = short(said(o));
      assert.strictEqual(rejectionsOf([{ text: stored, at: AT }]).length, 1);
      assert.ok(rejectionsOf([{ text: stored, at: AT }])[0].line.length > 20, stored);
      assert.strictEqual(rounds.backfillFields({ notes: [{ author: "backlog-automation", text: stored, at: AT }] }).countedSendBacks, 1);
    }
    // The advisor's one comment on a send-back, with its reasoning (triage.js).
    for (const route of ["requested", ...triage.ROUTES, "fallback"]) for (const takeOver of [false, true]) for (const landing of [false, true]) {
      const plain = triage.noteText(route, { takeOver, landing });
      assert.ok(plain.length <= 160 && plain.split("\n").length === 2, `short as written (${plain.length}): ${plain}`);
      assert.strictEqual(short(triage.noteText(route, { takeOver, landing, why: `it reads \`a/b.js\` at ${SHA}`, reason: "Because the sentence is wrong. ".repeat(20) })), plain, "the reasoning goes to the history");
    }
    assert.match(short(requirement.modelEscalation({ countedSendBacks: 2 }).note), /Raised to Advanced/);
  });

  await test("not built: every refusal says so, why, and who moves it on", () => {
    const why = (head) => inPlace(head, {});
    const ends = [
      [plan({}, project).sentence, /Next: it is rebuilt by itself\.$/],
      [plan({}, closing).sentence, /Next: it is rebuilt by itself once this release has merged\.$/],
      [plan({ autoRebuilds: 9 }, project).sentence, /Next: the senior model rebuilds it\.$/],
      ["A rebuild against the current files was requested automatically; this card will say when it starts.", /Next: it is rebuilt by itself\.$/],
      [plan({ autoRebuilds: 1 }, project).sentence, /Next: it is rebuilt by itself\.$/],
    ];
    const whys = [
      [why("Not built: since this patch was written"), /^Not built: another change landed in the same places first\./],
      [why("Not built: this ticket's description still has"), /^Not built: .*description/],
      [why("Not built: this patch adds a migration"), /^Not built: .*migration number/],
      [preview.previewLinkRefusal({ projectId: preview.PH_WEBSITE_PROJECT_ID }).why, /^Not built: .*preview link/],
      [docsImpact.refusalNote({ rule: { require: ["docs/openapi.yaml"], why: "the spec is the contract" }, matched: ["src/a.js"] }), /^Not built: .*document that describes it/],
    ];
    for (const [w, re] of whys) for (const [end, next] of ends) all([[`${w} ${end}`, re, next]]);
    all([
      [`Not built: ${order.cycleBlock(["a", "b", "a"], (id) => `Ticket ${id}`).note}`, /^Not built: .*wait for each other/, /someone picks which builds first/],
      ...[[[], /^Not built: test steps 1 and 2 have no result\./], [[{ step: 1, result: "failed", evidence: "it showed nothing" }], /^Not built: test step 1 failed; step 2 has no result\./]].map(([steps, want]) =>
        [`${F("step-results").stepResultsRefusal({ desc: "## Test steps\n1. Open it: a list shows.\n2. Open it again: one list shows.", buildAttemptId: "a", lastFire: { buildAttemptId: "a", stepResults: true }, stepResults: { attemptId: "a", steps } }).why} ${plan({}, project).sentence}`, want, /it is rebuilt by itself/]),
      [inPlace("Not built yet:", {}), /^Not built yet: .*conflicts with main/, /someone merges main into it by hand/],
      [requirement.modelGuardRefusal({ model: "fable", builtByModel: "claude-opus-5-6" }).why, /^Not landed/, /queued for Fable/],
      [requirement.advancedFallbackNote({ model: "advanced", modelAuto: false, builtByModel: "claude-sonnet-5-5" }), /Claude Opus was not available/],
      [inPlace("Cannot be delivered by", {}), /^Not landed: .*workflow files/, /a person pushes it by hand/],
      [inPlace("Refused to push this workflow change", {}), /^Not landed/, /a person has to push it/],
      [inPlace("This item has no projectId", {}), /^Not landed: .*not in a project/, /someone moves it/],
      [inPlace("Refused to apply this patch", {}), /^Not landed: .*repo folder/, /someone sets it/],
      [queue.heldPatchNote({ ...closing }), /held for the next release/, /lands by itself/],
      [inPlace("A build session that had been superseded", {}), /was not used/],
      [inPlace("A second build session handed back", {}), /was discarded/, /Failed testing/],
      [inPlace("Gave up after", { attempts: 5, verb: "open a PR for", reason: "x".repeat(90) }), /^Gave up after 5 failed tries to land this ticket/, /a person has to look/],
      [inPlace("5 failed attempts to", { attempts: 5, giveUp: true, clearReadyOnGiveUp: false, verb: "take off the integration branch" }), /5 tries to take this ticket off the release failed/, /a person has to look/],
      [inPlace("Attempt 1 to", { attempts: 1, giveUp: false, verb: "merge the PR for", reason: "x".repeat(90) }), /A try to merge this ticket failed/, /tried again by itself/],
    ]);
    for (const what of ["Not built", "Not reviewed", "Not presented"]) {
      const out = owner.refuseUnboundOwners({ shared: [], byOwner: { "someone.with.a.long.name@ph.example": [{ id: "a" }] }, refused: [], skipped: [] }, () => false);
      all([[`${what}: ${out.refused[0].message}`, new RegExp(`^${what}: `), /the owner sets one up/]]);
    }
  });

  await test("coming off the release, and reverting what is live", () => {
    const gate = lock.wordpressGateNoteText;
    all([
      [inPlace("Taken off the train", { commits: [SHA], item: { rebuildAfterRevert: true }, reland: null }), /its change was reverted/, /rebuilt by itself/],
      [inPlace("Taken off the train", { commits: [SHA], item: { rebuildAfterRevert: true } }), /its change was reverted/, /the same change goes back on/],
      [inPlace("Taken off the train", { commits: [SHA], item: {}, reland: null }), /waits in Backlog until someone starts it/],
      [inPlace("Could not take this ticket off the train", { blockedBy: ["a"], blockerNames: ["a"] }), /^Could not take this off the release/, /deploy is held/, /someone sends the later tickets back/],
      [inPlace("Sent back to Backlog: this card's change rode", {}), /^Sent back to Backlog/, /until someone starts it/],
      [inPlace("Nothing of its own to revert", {}), /stays in the release/, /send that ticket back/],
      [inPlace("Nothing to revert off", {}), /no longer in the release/],
      [inPlace("Revert request cleared", {}), /^Not taken off/, /can be approved/],
      [inPlace("Could not revert automatically", {}), /^Could not undo/, /a person has to revert it by hand/],
      [inPlace("Could not push this revert", {}), /^Could not undo/, /a person has to revert it by hand/],
      [inPlace("Revert requested, but this card has no mergeCommit", {}), /^Nothing was undone/],
      [`Opened ${URL} ${inPlace("Opened Xy to revert", { workflowPaths: [] }).slice(10)}`, /undoes this ticket/, /tested and approved/],
      [`Opened ${URL} ${inPlace("Opened Xy to revert", { workflowPaths: ["a"] }).slice(10)}`, /a person has to merge it on GitHub/],
      [inPlace("PR #12 was closed without merging", { prNumber: 12 }), /^Not merged/, /a person has to/],
      [inPlace("Not merged by the pipeline", {}), /^Not merged/, /someone merges it on GitHub/],
      [inPlace("Xy was reset to main because no card", {}), /release was emptied/, /a person puts it back/],
      [lock.WORDPRESS_NOT_APPLIED_NO_FIRE, /^Not deployed: .*nothing was merged/, /someone clicks Deploy to Main/],
      [lock.WORDPRESS_NOT_APPLIED_NO_REPORT, /^Not deployed/, /someone clicks Deploy to Main/],
      [lock.wordpressHandoverNoteText({ wordpressNote: "may-be-incomplete", kind: "hard-cap" }, []), /^Not deployed: .*may be incomplete/, /someone clicks Deploy to Main/],
      [gate(lock.wordpressStepProblem({}, AT)), /^Not deployed: .*not recorded/, /someone clicks Deploy to Main/],
      [gate(lock.wordpressStepProblem({ wordpressStep: { status: "failed", error: "x", deployClickAt: AT } }, AT)), /^Not deployed: the WordPress step failed/],
      [gate(lock.wordpressStepProblem({ wordpressStep: { status: "applied", deployClickAt: AT } }, AT)), /^Not deployed: .*live check did not pass/],
    ]);
    const { expr } = appended.find((a) => a.expr.startsWith("`Shipped in the deployment train"));
    const shipped = (o) => evaluate(expr, { prNumber: 7, trainItems: [1], item: {}, mergeNote: "", faqSynced: false, deployRuns: [{}], followed: ["a.yml"], hostedDeploysMissed: [], ...o });
    all([
      [shipped(), /^Merged to main/, /live deploy is checked/],
      [shipped({ deployRuns: [] }), /no deploy to wait for/],
      [shipped({ hostedDeploysMissed: ["a.yml"] }), /could not be started/, /someone starts that deploy/],
    ]);
  });

  await test("a build that did not start, stopped, or waits: what happened and that it goes on by itself", () => {
    const fired = { status: "backlog", buildAttemptId: "a1", lastFire: { at: AT, sessionId: "s", sessionUrl: URL, model: "advanced", buildAttemptId: "a1" } };
    const silent = (kind, item = fired) => {
      const next = { action: "retry", kind, phase: kind === "quiet" ? "testing" : null, quietMs: 1.3e6 };
      return `${routine.silentBuildNote(item, next)} ${preflight.silenceReroute(item, next, NOW).note}`;
    };
    const tried = { ...fired, noStartRounds: 2, modelFallback: { from: "standard", to: "advanced", at: new Date(NOW), tried: ["standard"] } };
    const caps = [{ text: "limit", resetsAt: null }];
    all([
      [silent("quiet"), /stopped answering/, /next best model/],
      [silent("no-first-heartbeat"), /did not start/, /next best model/],
      [silent("legacy"), /never reported back/, /next best model/],
      [silent("no-first-heartbeat", tried), /did not start/, /tried again by itself in 20 minutes/],
      [silent("quiet", { ...fired, model: "fable", lastFire: { ...fired.lastFire, model: "fable" } }), /waits for Fable/],
      [silent("quiet", { ...fired, model: "advanced", lastFire: { ...fired.lastFire, model: "fable" } }), /stopped answering/, /starts again now/],
      [routine.silentBuildNote(fired, { action: "ceiling", kind: "ceiling", quietMs: 1e5 }), /3 hours/, /senior model takes it over/],
      [routine.silentBuildNote(fired, { action: "ceiling", kind: "ceiling", quietMs: 1e5, senior: true }), /3 hours/, /may still finish/],
      [routine.silentBuildNote(fired, { action: "escalate", kind: "quiet", quietMs: 1e6 }), /failed/],
      [routine.stalledNoteText(fired, {}), /not reported back for \d+ minutes/, /No click is needed/],
      [`${auto.rebuildNeverStartedNote({ rebuildRequestedAt: AT, lastFire: { error: "HTTP 429 from the fire endpoint" } }).replace(" It is tried again by itself; nothing to answer.", "")} ${preflight.silenceReroute({}, { kind: "legacy", atOnce: true }, NOW).note}`, /rebuild never started/, /starts again now/],
      [auto.autoAnswerPlan({ status: "backlog", autoAnswers: 9, blocked: { reason: "waiting-on-input", setBy: "claude", note: "x", setAt: AT } }, NOW + 1e9).text, /senior model/, /Nothing to answer/],
      [auto.autoAnswerPlan({ status: "backlog", blocked: { reason: "waiting-on-input", setBy: "claude", note: "x", recommendation: "Keep one list. ".repeat(9), setAt: AT } }, NOW + 1e9).text, /asked a question; the recommended answer was taken/],
      [auto.autoAnswerPlan({ status: "backlog", blocked: { reason: "waiting-on-input", setBy: "claude", note: "x", setAt: AT } }, NOW + 1e9).text, /the best option was taken/],
      [inPlace("The last build stopped without a patch, and a reply has been left on the card since (", {}), /taken as the answer/, /built now/],
      [inPlace("The last build stopped without a patch, and a reply has been left on the card since. This", {}), /once this release has merged/],
      [inPlace("The build stopped without packaging a patch", {}), /stopped unfinished/, /built again by itself/],
      [inPlace("This project's release is closing", {}), /ships without this ticket/, /rebuild starts by itself/],
      [inPlace("The \"model-unavailable\" flag", {}), /cleared/, /built again/],
      [inPlace("Released: ", { titles: ["A ticket title ".repeat(6)], deps: ["a"], locked: true }), /No longer blocked/, /once this release has merged/],
      [`${inPlace("Queue: ", { plan: { why: `"${"A ticket title ".repeat(8)}" has landed on the train` }, locked: false })}`, /turn in the queue/, /built now/],
      [usage.holdNote({ models: ["standard", "advanced"], resetsAt: new Date(NOW) }, schedule.formatSydney), /^Stopped: a Claude usage limit/, /restarts by itself after Tue 22 Dec 2026, 9:00 pm/],
      [usage.holdNote({ models: ["standard"], resetsAt: null }, schedule.formatSydney), /^Stopped/, /when the limit lifts/],
      [preflight.preflightNote(preflight.preflightPlan({ model: "advanced", modelAuto: false })), /^\[pre-flight\] Model for this build: Advanced \(Opus\)\.\nNext: it builds/],
      [preflight.preflightNote(preflight.preflightPlan({ model: "fable" })), /^\[pre-flight\] .*Fable/, /waits for Fable/],
      [contract.dependentNote({ upstreamTitle: "The board API gains a field that every client has to read", commit: SHA, summary: "docs/openapi.yaml (+3 -1)" }), /^Needs review: The board API/, /next build adapts/],
      [contract.upstreamNote([{ id: "a", title: "One" }], "docs/openapi.yaml (+3 -1)"), /1 other ticket relies on/],
    ]);
    const due = (item, p = {}, late = 1) => schedule.scheduleDuePlan({ status: "backlog", scheduledBuildAt: new Date(NOW), ...item }, p, NOW + late).reason;
    all([
      [due({}, {}, 9e8), /^Not started: .*24 hours/, /set a new time/],
      [due({ blocked: { reason: "waiting-on-input" } }), /ticket is blocked/, /once the block is cleared/],
      [due({}, { trainLocked: true }), /release is closing/, /starts by itself/],
    ]);
  });

  await test("the visibility check, weekly or daily: missed, stopped part-way, finished", () => {
    const due = (item, p = {}, late = 1) => schedule.scheduleDuePlan({ status: "backlog", scheduledBuildAt: new Date(NOW), ...item }, p, NOW + late).reason;
    const result = { checkedAny: false, surfaces: weekly.SURFACES.map((surface) => ({ surface, checked: 0, of: 12 })), missed: [], runDate: "2026-12-21" };
    const why = "the session stopped before the run was finished and did not come back within its day";
    all([
      [weekly.resultComment(result, [], [], why), /^This week's check was missed: the session stopped/, /the next check runs as planned/],
      [weekly.resultComment(result, [], [], why, false, [], true), /^Last night's check was missed: the session stopped/, /the next check runs as planned/],
      [weekly.resultComment(result, [], [], null, false, [], true), /^Nothing was checked last night/],
      [weekly.resultComment({ ...result, checkedAny: true }, [], [], null, false, [], true), /^Daily check of 2026-12-21 finished\./],
      [due({ weeklyCheck: { deadlineAt: new Date(NOW + 3600e3) } }, {}, 7200e3), /^Not started: it was still waiting when the night was over/],
      [weekly.resultComment(result, [], [], why, true), /^This extra run did not finish/],
      [weekly.resultComment(result, [], []), /^Nothing was checked this week/],
      [weekly.resultComment({ ...result, checkedAny: true }, [], []), /^Weekly check of 2026-12-21 finished\./],
    ]);
  });

  await test("queued behind another project's ticket: after its dependency, and when the line moves up", () => {
    const long = "A ticket title ".repeat(8).trim();
    all([
      [auto.stillQueuedNote({ title: long, projectName: "Display Types & DSP Integration" }), /^Its dependency is settled; still queued/, /builds by itself when that ticket has landed/],
      [`Still queued: "${long}" was archived, and "${long}" (PH Website) is ahead for the same files.\nNext: it builds by itself when that ticket has landed.`, /^Still queued: another ticket for the same files is ahead/, /builds by itself/],
    ]);
  });

  await test("every message the automation appends is short as written or has its short form", () => {
    // Builders covered by name above; one added here needs a row in
    // note-shorts.js and a line in this file.
    const BUILT = ["plan.text", "plan.note", "plan.reason", "text", "note", "reason", "n.text", "why", "escalation.note", "fallbackNote", "overlapText", "loopPlan.note", "modelRefusal.why",
      "deployQueue.heldPatchNote(project)", "contractReview.dependentNote(record)", "contractReview.upstreamNote(flagged, change.summary)", "kanbanHeal.raisedNote(rec, fixId)", "deployFailureNote(after)", "stalledNoteText(card, routine)",
      "redSpellEndNote(spell.since, Date.now(), spell.cause)", "stillQueuedNote(place.queuedAfter)"];
    assert.ok(appended.length > 80, `only ${appended.length} appendNote calls were read`);
    const missing = [];
    for (const { line: at, expr } of appended) {
      if (BUILT.includes(expr) || /^(?:rerunNote|flakyNote|baseCheckingNote|heldForMainNote)\(/.test(expr)) continue;
      if (/^`\$\{(?:why|what|previewRefusal\.why)\} /.test(expr)) continue; // a refusal and its plan, or a silent build
      const text = evaluate(expr);
      // Two characters stand in for each value: anything near the limit needs a row.
      if (!automationShort(text, tools) && text.length + 30 * (expr.match(/\$\{/g) || []).length > 160) missing.push(`line ${at} (${text.length}): ${text}`);
    }
    for (const { line: at, expr } of assigned) {
      if (!/^[`"(\w][^;]{60,}/.test(expr) || !/^[`"]|\? /.test(expr)) continue;
      let text; try { text = evaluate(expr); } catch { continue; }
      if (text.length > 160 && /^[A-Z]/.test(text) && !/^(?:Not merged|Train emptied|The deploy|This train|Merged into)/.test(text) && !automationShort(text, tools)) missing.push(`line ${at}: ${text}`);
    }
    assert.deepStrictEqual(missing, []);
  });

  console.log(failed ? `\n${failed} failed` : "\nall passed");
  process.exit(failed ? 1 : 0);
})();
