// Send-back causes and the rework log (ticket 9ClIN7yjQo8UPfizcstf): the REAL
// public/js/rework-log.js, its CommonJS copy, functions/test-rounds.js, the
// board's views of them and run-backlog-automation.js's "what was done".
// Pure, plus one throwaway git repo. No network, no credentials.
// Run with:  node test/rework-log.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import * as esm from "../public/js/rework-log.js";
import { roundChipHTML, weeklyReworkHTML } from "../public/js/test-rounds-view.js";
import { rejectionSummaryHTML } from "../public/js/rejection-summary.js";
const require = createRequire(import.meta.url);
const cjs = require("../functions/rework-log.js");
const tr = require("../functions/test-rounds.js");
const auto = require("../scripts/run-backlog-automation.js");
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log(`  ok  ${name}`); };
const T0 = Date.UTC(2026, 11, 22, 10, 0);
const T = (min) => new Date(T0 + min * 60000);
const apply = (card, fields) => ({ ...card, ...(fields || {}) });
const fresh = () => ({ id: "c", status: "ready-for-testing", testRound: 1, buildCount: 1, sendBacks: [], sendBackCount: 0, countedSendBacks: 0 });
// What the automation does with a send-back written as lastFailureReason.
const sendBack = (card, reason) => {
  const next = { ...card, status: "backlog", rebuildAfterRevert: true, lastFailureReason: reason };
  return apply(next, tr.revertLoopPlan(next).fields);
};
const land = (card, min, action) => apply(card, { ...tr.arrivalFields(card, { at: T(min), action }), status: "ready-for-testing" });
const kickback = (min, extra) => ({ category: "Missing a case the ticket asked for", text: "docs: REQUIREMENTS.md not updated.", action: "review-kickback", at: T(min), ...extra });

test("the CommonJS copy is the ES module minus `export` (run scripts/gen-rework-log-cjs.sh)", () => {
  const a = read("../public/js/rework-log.js").replace(/^export /gm, "").trimEnd();
  const b = read("../functions/rework-log.js").split("\n").slice(2).join("\n").replace(/\nmodule\.exports = \{[^\n]*\};\n?$/, "").trimEnd();
  assert.equal(b, a);
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
});

test("seven causes, and every Failed testing category maps to one", () => {
  assert.equal(esm.CAUSES.length, 7);
  const list = (src, name) => [...new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(src)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const app = list(read("../public/js/app.js"), "FAILURE_REASON_CATEGORIES");
  assert.deepEqual(Object.keys(esm.CATEGORY_CAUSES), app);
  assert.deepEqual(list(read("../functions/mcp-server.js"), "FAILED_TESTING_CATEGORIES"), app);
  for (const c of app) assert.ok(esm.CAUSE_KEYS.includes(esm.CATEGORY_CAUSES[c]), c);
  // The dialogs fill the cause in from the category, except for "Other": the person says.
  assert.match(read("../public/js/app.js"), /const CAUSE_FOR = \{ \.\.\.CATEGORY_CAUSES, Other: "" \};/);
  const rules = /"cause", ""\) in \[([^\]]*)\]/.exec(read("../firestore.rules"))[1];
  assert.deepEqual([...rules.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort(), [...esm.CAUSE_KEYS].sort(), "the rules hold the same ones");
  assert.equal(esm.causeKey("Docs wrong"), "docs-wrong");
  assert.equal(esm.causeKey("something else"), null);
});

test("Test steps 1 and 2: a review for documents only is docs wrong; code and docs together is code wrong", () => {
  const docs = sendBack(fresh(), kickback(1, { cause: "docs-wrong" })).sendBacks[0];
  assert.deepEqual([docs.by, docs.cause, docs.category, docs.counted], ["review", "docs-wrong", "Docs wrong", true]);
  assert.doesNotMatch(rejectionSummaryHTML({ ...fresh(), sendBacks: [docs], sendBackCount: 1 }), /Missing a case/);
  const both = sendBack(fresh(), kickback(1, { cause: "docs-wrong", causes: ["docs-wrong", "code-wrong"] })).sendBacks[0];
  assert.equal(both.cause, "code-wrong");
});

test("no writer can leave a send-back without a cause (ZLGjnoYj8TVAQkIzn6Qz)", () => {
  const recorded = (entry) => tr.recordSendBack(fresh(), { at: T(1), line: "x", ...entry }).sendBacks[0].cause;
  assert.equal(recorded({ by: "review" }), "code-wrong", "nothing said: the most serious");
  assert.equal(recorded({ by: "review", category: "Docs wrong" }), "docs-wrong", "its category names one");
  assert.equal(recorded({ by: "tests", category: "tests", summary: "board-docs.json is out of step" }), "docs-wrong", "read from the failing test");
  for (const category of ["flaky", "main is broken"]) assert.equal(recorded({ by: "tests", category }), "unrelated-test");
  assert.equal(recorded({ by: "automation", cause: "bad luck" }), "code-wrong", "off the list");
  assert.equal(sendBack(fresh(), kickback(1)).sendBacks[0].cause, "code-wrong");
  assert.equal(tr.refusedBuild({ id: "n", status: "backlog" }, { at: T(1), line: "x" }).sendBacks[0].cause, "code-wrong");
  // The two causes the old unrecorded ones needed: one counts, a fault of the board's own does not.
  assert.deepEqual([esm.causeCounts("ticket-unclear"), esm.causeCounts("pipeline-fault")], [true, false]);
});

test("a person's Failed testing takes its category's cause; the train's test takes what the failure names", () => {
  const p = sendBack(fresh(), { category: "Visual or layout issue", text: "Chip cut off.", action: "failed-testing", at: T(1) }).sendBacks[0];
  assert.deepEqual([p.cause, p.category], ["code-wrong", "Visual or layout issue"]);
  const off = sendBack(fresh(), { category: tr.NO_REBUILD_CATEGORY, text: "Next release.", action: "failed-testing", at: T(1) }).sendBacks[0];
  assert.deepEqual([off.cause, off.counted], ["ticket-conflict", false]);
  assert.equal(tr.testCause("MCP client: tools/list returns the whole surface"), "code-wrong");
  assert.equal(tr.testCause("operating docs: REQUIREMENTS.md names the new field"), "docs-wrong");
  assert.equal(tr.testCause("the CommonJS copy drifted (run scripts/gen-card-state-cjs.sh)"), "packaging-wrong");
});

test("Test step 3: unrelated test and conflict are recorded and never move the cap or the round", () => {
  let card = fresh();
  for (const [i, cause] of ["unrelated-test", "ticket-conflict", "unrelated-test", "ticket-conflict"].entries()) {
    card = apply(card, tr.recordSendBack(card, { at: T(i), by: "tests", category: "tests", summary: `t${i}`, cause }));
  }
  assert.equal(card.sendBackCount, 4);
  assert.equal(card.countedSendBacks, 0);
  assert.equal(tr.takesOver(card), false);
  assert.equal(tr.arrivalFields({ ...card, status: "backlog" }).testRound, 1);
  const src = read("../scripts/run-backlog-automation.js");
  for (const c of ["main is broken", "flaky"]) assert.match(src, new RegExp(`category: "${c}", line: .*cause: "unrelated-test", action: "carried-on"`));
});

test("Test step 5: rebuilt twice, the log has both causes, what was done, the minutes and the totals", () => {
  let card = sendBack(fresh(), kickback(10, { cause: "docs-wrong" }));
  card = land(card, 53);
  card = sendBack(card, { category: "Other", text: "Button dead.", action: "failed-testing", at: T(100) });
  assert.equal(card.sendBacks[1].action, undefined, "still out");
  assert.match(rejectionSummaryHTML(card), /not landed again yet/);
  card = land(card, 180, "patched");
  assert.deepEqual(card.sendBacks.map((s) => [s.cause, s.action, s.minutes]), [["docs-wrong", "rebuilt", 43], ["code-wrong", "patched", 80]]);
  assert.deepEqual([card.buildCount, card.reworkMinutes, card.testRound], [3, 123, 3]);
  const html = rejectionSummaryHTML(card);
  assert.match(html, /Docs wrong<\/b> · rebuilt, 43 min/);
  assert.match(html, /Code wrong<\/b> · patched, 1 h 20 min/);
  assert.match(html, /Built 3 times · 2 h 3 min of rework/);
  assert.equal(land(card, 200).reworkMinutes ?? card.reworkMinutes, 123, "landing again without a send-back adds none");
});

test("a build refused before it landed is a send-back and a build, and no minute is counted twice", () => {
  let card = sendBack(fresh(), kickback(0, { cause: "code-wrong" }));
  card = apply(card, tr.refusedBuild(card, { at: T(40), cause: "ticket-conflict", line: "Another change landed first in app.js" }));
  assert.deepEqual([card.buildCount, card.countedSendBacks, card.sendBackCount], [2, 1, 2]);
  card = land(card, 60);
  assert.deepEqual(card.sendBacks.map((s) => [s.cause, s.action, s.minutes]), [["code-wrong", "rebuilt", 40], ["ticket-conflict", "rebuilt", 20]]);
  assert.deepEqual([card.buildCount, card.reworkMinutes], [3, 60]);
  const first = tr.refusedBuild({ id: "n", status: "backlog" }, { at: T(1), cause: "docs-wrong", line: "x" });
  assert.equal(first.buildCount, 1, "a first build that never landed");
});

test("carried on at once: a held or flaky red has no rework", () => {
  const card = apply(fresh(), tr.recordSendBack(fresh(), { at: T(5), by: "tests", category: "flaky", line: "x", counted: false, cause: "unrelated-test", action: "carried-on" }));
  assert.deepEqual([card.sendBacks[0].action, card.sendBacks[0].minutes], ["carried-on", 0]);
  assert.equal(card.sendBacks[0].endedAt, T(5).toISOString());
});

test("Test step 8: a send-back from before causes reads Not recorded, and gets no made-up time", () => {
  const old = (min) => ({ at: T(min).toISOString(), by: "review", who: "ph-reviewer", category: "Missing a case the ticket asked for", line: "docs", counted: true });
  const card = { ...fresh(), buildCount: undefined, testRound: 3, sendBackCount: 2, countedSendBacks: 2, sendBacks: [old(0), old(50)] };
  assert.match(roundChipHTML(card), /Latest cause: Not recorded/);
  assert.match(rejectionSummaryHTML(card), /Not recorded/);
  assert.match(rejectionSummaryHTML(card), /Built 3 times · No rework time recorded/);
  // Sent back again now: only the new one is timed. The old ones landed long ago.
  let next = sendBack(card, kickback(500, { cause: "code-wrong" }));
  next = land(next, 530);
  assert.deepEqual(next.sendBacks.map((s) => s.minutes), [undefined, undefined, 30]);
  assert.equal(next.reworkMinutes, 30);
  assert.equal(next.buildCount, 4);
  const notesOnly = { ...fresh(), buildCount: undefined, sendBacks: undefined, sendBackCount: undefined, notes: [{ author: "viewer", text: "Failed testing [Other]: Broken.", at: T(1).toISOString() }] };
  assert.match(rejectionSummaryHTML(notesOnly), /Not recorded/);
});

test("a ticket's very first send-back keeps its cause, whether its comment was read first or not", () => {
  // A person's Failed testing on a card that was never sent back: the note is already there, with the same time.
  const reason = { category: "Visual or layout issue", text: "Chip cut off.", action: "failed-testing", at: T(1) };
  const first = { id: "c", status: "ready-for-testing", testRound: 1, notes: [{ author: "viewer", text: "Failed testing [Visual or layout issue]: Chip cut off.", at: T(1).toISOString() }] };
  const card = sendBack(first, reason);
  assert.deepEqual(card.sendBacks.map((s) => [s.cause, s.counted]), [["code-wrong", true]]);
  assert.deepEqual([card.sendBackCount, card.countedSendBacks], [1, 1]);
  // Stored from its notes by another writer in between: still filled in, once.
  const stored = sendBack({ ...first, ...tr.backfillFields({ ...first, status: "backlog" }) }, reason);
  assert.deepEqual([stored.sendBacks.length, stored.sendBacks[0].cause], [1, "code-wrong"]);
  assert.deepEqual(tr.revertLoopPlan({ ...stored, lastFailureReason: reason }).fields, {}, "and not written again");
  assert.equal(land(card, 31).sendBacks[0].minutes, 30);
});

test("a send-back read from its comment takes its cause from the ticket, before the automation has stored it", () => {
  const reason = { category: "Other", cause: "ticket-unclear", text: "Say which list.", action: "failed-testing", at: T(5) };
  const note = (min, text) => ({ author: "viewer", text, at: T(min).toISOString() });
  const card = { id: "c", status: "backlog", notes: [note(1, "Failed testing [Other]: Broken."), note(5, "Failed testing [Other]: Say which list.")], lastFailureReason: reason };
  const now = T(10).getTime();
  const week = (c) => esm.weeklyRework([tr.loopState(c).sendBacks], now).byCause.filter((r) => r.sendBacks).map((r) => [r.cause, r.sendBacks]);
  assert.deepEqual(week({ ...card, notes: card.notes.slice(1) }), [["ticket-unclear", 1]], "no Not recorded");
  assert.deepEqual(week(card), [["ticket-unclear", 1], [null, 1]], "only the one of that moment: an older one's cause is not guessed");
  const html = weeklyReworkHTML([{ ...card, notes: card.notes.slice(1) }], now);
  assert.match(html, /Ticket unclear or changed<\/th><td>1 /);
  assert.doesNotMatch(html, /Not recorded/);
  assert.match(rejectionSummaryHTML(card), /Ticket unclear or changed[\s\S]*Not recorded/, "the ticket's own log, newest first");
  // One that does not count adds no round, on the board as in the automation.
  const uncounted = { ...card, status: "ready-for-testing", notes: card.notes.slice(1), lastFailureReason: { ...reason, cause: "pipeline-fault" } };
  assert.equal(tr.loopState(uncounted).testRound, 1);
  assert.equal(roundChipHTML(uncounted), "");
  // What is stored is the same either way.
  assert.deepEqual(tr.revertLoopPlan(card).fields.sendBacks.map((s) => s.cause), [undefined, "ticket-unclear"]);
});

test("Test step 6: the Round chip's hover and tap start with the builds and the latest cause", () => {
  const card = land(sendBack(land(sendBack(fresh(), kickback(1, { cause: "code-wrong" })), 20), kickback(30, { cause: "docs-wrong" })), 60);
  assert.match(roundChipHTML(card), /title="Built 3 times\. Latest cause: Docs wrong\.\nRound 3\./);
  assert.match(roundChipHTML(card, { expanded: true }), /<p class="round-history-head">Built 3 times\. Latest cause: Docs wrong\.<\/p>/);
  assert.equal((roundChipHTML(card, { expanded: true }).match(/class="round-chip/g) || []).length, 1, "no second chip");
});

test("Test step 7: the weekly roll-up is the sum of the tickets' logs for the same 7 days", () => {
  const now = T(0).getTime() + 7 * 86400000 - 1; // T(0) is just inside
  const a = land(sendBack(land(sendBack(fresh(), kickback(1, { cause: "code-wrong" })), 31), kickback(40, { cause: "docs-wrong" })), 85);
  const b = sendBack(fresh(), { category: "Other", text: "x", action: "failed-testing", at: T(5) });
  const before = { ...fresh(), sendBackCount: 1, sendBacks: [{ at: T(-60).toISOString(), cause: "code-wrong", action: "rebuilt", minutes: 500, line: "x" }] };
  const old = { ...fresh(), sendBackCount: 1, sendBacks: [{ at: T(9).toISOString(), by: "person", line: "x" }] };
  const week = esm.weeklyRework([a, b, before, old].map((c) => c.sendBacks), now);
  const row = (k) => week.byCause.find((r) => r.cause === k);
  assert.deepEqual([row("code-wrong").sendBacks, row("code-wrong").minutes, row("code-wrong").open], [2, 30, 1]);
  assert.deepEqual([row("docs-wrong").sendBacks, row("docs-wrong").minutes], [1, 45]);
  assert.deepEqual([row(null).label, row(null).open], ["Not recorded", 0]);
  assert.equal(week.total.sendBacks, 4);
  assert.equal(week.total.minutes, [a, b, old].flatMap((c) => c.sendBacks).reduce((n, s) => n + (s.minutes || 0), 0));
  assert.deepEqual(cjs.weeklyRework([a.sendBacks], now), esm.weeklyRework([a.sendBacks], now), "MCP and the page give the same");
  assert.match(weeklyReworkHTML([a, b], now), /Code wrong<\/th><td>2 <span class="archive-row-desc">\(1 not landed again yet\)<\/span><\/td><td>0\.5 h/);
});

test("what was done: rebuilt by a session, patched by hand, resubmitted unchanged", () => {
  const card = sendBack(fresh(), kickback(0, { cause: "code-wrong" }));
  assert.equal(auto.reworkAction({ ...card, lastFire: { at: T(3) } }, false), "rebuilt");
  assert.equal(auto.reworkAction({ ...card, lastFire: { at: T(-3) } }, false), "patched");
  assert.equal(auto.reworkAction({ ...card, lastFire: { at: T(3) } }, true), "resubmitted");
  assert.equal(auto.reworkAction(fresh(), false), "rebuilt", "never sent back");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rework-"));
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (file, text) => { fs.writeFileSync(path.join(dir, file), text); git("add", "-A"); git("commit", "-qm", file); return git("rev-parse", "HEAD"); };
  const home = process.cwd();
  try {
    git("init", "-q");
    commit("a.txt", "one\n");
    git("revert", "--no-edit", commit("a.txt", "one\ntwo\n"));
    const revert = git("rev-parse", "HEAD");
    commit("b.txt", "another ticket\n");
    process.chdir(dir);
    assert.equal(auto.isSamePatchAsReverted({ revertedCommits: [revert] }, commit("a.txt", "one\ntwo\n")), true);
    assert.equal(auto.isSamePatchAsReverted({ revertedCommits: [revert] }, commit("a.txt", "one\ntwo\nthree\n")), false);
    assert.equal(auto.isSamePatchAsReverted({}, revert), false);
    assert.equal(auto.isSamePatchAsReverted({ revertedCommits: ["0".repeat(40)] }, revert), false);
  } finally { process.chdir(home); fs.rmSync(dir, { recursive: true, force: true }); }
});

console.log(`rework-log: ${passed} passed`);
