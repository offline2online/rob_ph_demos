// functions/triage.js: when a send-back goes to the advisor, which decisions
// are usable, whether two diffs are the same change, and which files a test can
// reach. Pure, plus this repository's own files for the reach. The whole flow,
// one test per ticket Test step, is test/triage-flow.test.js.
// No network, no credentials.   node test/triage.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const t = require("../functions/triage");
const rework = require("../functions/rework-log");

let failed = 0;
function test(name, fn) { try { fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.log(`FAIL  ${name}\n      ${err.stack}`); } }
const AT = "2026-12-23T01:00:00.000Z", NOW = Date.parse(AT), MIN = 60000;
const sent = (more = {}) => ({ id: "t1", status: "backlog", revertRequested: true, rebuildAfterRevert: true, deployBranch: "deploy/x", deployCommits: ["a".repeat(40)], lastFailureReason: { at: AT, action: "review-kickback", category: "Docs wrong", cause: "docs-wrong", text: "x" }, ...more });
const asked = (more = {}, triage = {}) => sent({ triage: { id: AT, status: "requested", from: "review", requestedAt: AT, takeOver: false, ...triage }, ...more });
const decided = (d, more, triage) => asked({ triageDecision: { triageId: AT, model: "claude-fable-5-2", ...d }, ...more }, triage);

test("step: asked once per send-back, waited for ten minutes, then the usual rebuild", () => {
  assert.strictEqual(t.step(sent(), NOW), "request");
  assert.strictEqual(t.step(asked(), NOW + 9 * MIN), "wait");
  assert.strictEqual(t.step(asked(), NOW + 10 * MIN), "timeout");
  assert.strictEqual(t.step(decided({ route: "rebuild" }), NOW + 9 * MIN), "decided");
  assert.strictEqual(t.step(decided({ route: "rebuild" }), NOW + 21 * MIN), "timeout", "one that cannot be carried out does not hold it for ever");
  assert.strictEqual(t.step(decided({ triageId: "an older one" }), NOW), "wait", "an answer to an earlier send-back is not this one's");
  assert.strictEqual(t.step(asked({}, { fire: { error: "429" } }), NOW), "failed");
  assert.strictEqual(t.step(asked({}, { status: "done" }), NOW), "none");
  assert.strictEqual(t.step(asked({ lastFailureReason: { ...sent().lastFailureReason, at: "2026-12-24T01:00:00.000Z" } }, { status: "done" }), NOW), "request", "sent back again: asked again");
});
test("step: only a ticket on a train that would be rebuilt; the rest is handled as before", () => {
  for (const more of [{ status: "ready-for-testing" }, { revertRequested: false }, { rebuildAfterRevert: false }, { deployCommits: [] }, { deployBranch: null }, { lastFailureReason: null }]) assert.strictEqual(t.step(sent(more), NOW), "none", JSON.stringify(more));
  assert.strictEqual(t.step(null), "none");
  const held = asked({ revertRequested: false, rebuildAfterRevert: false, deployCommits: [] }, { from: "landing" });
  assert.strictEqual(t.step(held, NOW), "wait", "a patch that would not land");
  assert.strictEqual(t.step({ ...held, patchReady: true }, NOW), "moved-on");
  assert.strictEqual(t.step({ ...held, status: "archived" }, NOW), "moved-on");
});
test("every route is one the rework log can say, and every non-rebuild answers one cause; the rest are rebuilt", () => {
  for (const r of [...t.ROUTES, "fallback"]) assert.ok(rework.ROUTES[r], r);
  assert.deepStrictEqual([...Object.values(t.ROUTE_CAUSE), "code-wrong", "ticket-unclear", "pipeline-fault"].sort(), [...rework.CAUSE_KEYS].sort());
});
test("checkDecision: the advisor's own, complete, and never against a person", () => {
  const fix = { file: "a.js", wrong: "w", right: "r", test: "t" }, doc = [{ path: "a/B.md", find: "x", replace: "y" }], unrelated = { file: "x.test.js", name: "x" };
  const why = (...a) => t.checkDecision(decided(...a)).why;
  assert.deepStrictEqual(t.checkDecision(decided({ route: "docs-fix", docs: doc })), { ok: true, route: "docs-fix", cause: "docs-wrong" });
  assert.deepStrictEqual(t.checkDecision(decided({ route: "rebuild", cause: "docs-wrong", fix })), { ok: true, route: "rebuild", cause: "docs-wrong" });
  assert.match(why({ route: "rebuild", fix, model: "claude-opus-5-6" }), /not the advisor/);
  assert.match(why({ route: "carry-on" }), /no known route/);
  for (const k of Object.keys(fix)) assert.match(why({ route: "rebuild", fix: { ...fix, [k]: "" } }), /its fix note leaves out/, k);
  assert.match(why({ route: "rebuild", fix }, {}, { takeOver: true }), /leaves out the fix plan/);
  assert.ok(t.checkDecision(decided({ route: "rebuild", fix, plan: "p" }, {}, { takeOver: true })).ok);
  assert.match(why({ route: "docs-fix", docs: doc }, { lastFailureReason: { ...sent().lastFailureReason, causes: ["docs-wrong", "code-wrong"] } }), /fault in the code too/);
  assert.match(why({ route: "rerun-test", test: unrelated }, {}, { from: "person" }), /feedback is always acted on/);
  assert.match(why({ route: "rerun-test", test: unrelated }), /no failing test/);
  assert.match(why({ route: "rerun-test", test: { name: "x" } }, {}, { from: "tests" }), /did not name/);
  assert.match(why({ route: "docs-fix", docs: doc }, {}, { from: "landing" }), /not on the release yet/);
});
test("only Markdown files are documents, and a correction is found exactly once", () => {
  for (const p of ["README.md", "backlog-tracker/REQUIREMENTS.md", "a/b.mdx"]) assert.ok(t.isDocumentPath(p), p);
  for (const p of ["a.js", "a.md.js", "a.json", "../a.md", "/a.md", "a//b.md", "x/../a.md", ".git/a.md", "a\\b.md", "-a.md", null]) assert.ok(!t.isDocumentPath(p), String(p));
  const e = (find, replace) => ({ path: "a.md", find, replace });
  assert.strictEqual(t.applyDocEdits("one two", [e("one", "1"), e("two", "$&2")]).text, "1 $&2");
  assert.match(t.applyDocEdits("one one", [e("one", "1")]).problem, /more than once/);
  assert.match(t.applyDocEdits("one", [e("two", "1")]).problem, /is not there/);
  assert.match(t.docsProblem([e("one", "one")]), /changes nothing/);
  assert.match(t.docsProblem([]), /no document/);
});
test("the same change: added and removed lines, wherever they sit", () => {
  const diff = (at, add, del = [], p = "x.js") => `diff --git a/${p} b/${p}\nindex 1..2 100644\n--- a/${p}\n+++ b/${p}\n@@ -${at},${del.length} +${at},${add.length} @@ fn\n${[...del.map((l) => `-${l}`), ...add.map((l) => `+${l}`)].join("\n")}\n`;
  const a = t.lineChanges(diff(3, ["one", "++ b/evil", "-- a/evil"], ["-- old"]));
  assert.deepStrictEqual(a, { "x.js": { added: ["one", "++ b/evil", "-- a/evil"], removed: ["-- old"] } });
  assert.ok(t.sameChanges(a, t.lineChanges(diff(90, ["one", "++ b/evil", "-- a/evil"], ["-- old"]))));
  assert.ok(!t.sameChanges(a, t.lineChanges(diff(3, ["one"], ["-- old"]))));
  assert.ok(t.isPartOf(t.lineChanges(diff(3, ["one"])), a));
  assert.ok(!t.isPartOf(t.lineChanges(diff(3, ["one", "one"])), a), "twice is not once");
  assert.ok(!t.sameChanges(a, t.lineChanges(diff(3, a["x.js"].added, a["x.js"].removed, "y.js"))), "another file");
  assert.deepStrictEqual(Object.keys(t.lineChanges("diff --git a/n.js b/n.js\nnew file mode 100644\n--- /dev/null\n+++ b/n.js\n@@ -0,0 +1 @@\n+x\ndiff --git a/o.js b/o.js\ndeleted file mode 100644\n--- a/o.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n\\ No newline at end of file\n")), ["n.js", "o.js"]);
});
test("what a test can reach, on this repository: too much rather than too little", () => {
  const root = path.join(__dirname, "..", "..");
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").filter((p) => p && fs.existsSync(path.join(root, p)));
  const repo = { files, read: (p) => fs.readFileSync(path.join(root, p), "utf8") };
  const touches = (test, changed) => t.touchedByTest(`backlog-tracker/test/${test}`, [`backlog-tracker/${changed}`], repo);
  for (const [test, changed] of [
    ["triage.test.js", "functions/triage.js"], ["test-rounds.test.js", "functions/rework-log.js"], ["triage-flow.test.js", "scripts/triage-git.js"],
    ["rework-log.test.mjs", "public/js/rework-log.js"], ["ui/console-click.test.mjs", "public/js/card-state.js"], ["ui/console-click.test.mjs", "public/css/styles.css"],
    ["triage.test.js", "test/package-lock.json"],
  ]) assert.ok(touches(test, changed), `${test} reaches ${changed}`);
  for (const [test, changed] of [["rejection-summary.test.mjs", "functions/partner-central.js"], ["logo-standard.test.js", "public/js/card-state.js"]]) assert.strictEqual(touches(test, changed), null, `${test} does not reach ${changed}`);
});
test("a failed run's log: every case that failed, so one unrelated test never hides another", () => {
  const log = "job\tstep\t2026-12-23T00:40:00.0000000Z not ok 3 - the clock (12ms)\njob\tstep\t2026-12-23T00:40:00.0000000Z ok 4 - fine\njob\tstep\t2026-12-23T00:40:00.0000000Z \u001b[31mFAIL\u001b[0m  the menu\njob\tstep\t2026-12-23T00:40:00.0000000Z not ok 3 - the clock (15ms)";
  assert.deepStrictEqual(t.failingCases(log), ["the clock", "the menu"]);
  assert.match(t.onlyThisFailed(log, { file: "c.test.js", name: "The Clock" }).why, /something else failed in the same run: the menu/);
  assert.ok(t.onlyThisFailed(log.split("\n")[0], { file: "c.test.js", name: "the clock" }).ok);
  assert.match(t.onlyThisFailed("", { file: "c.test.js", name: "the clock" }).why, /does not show/);
});
test("the fire text: what was asked, the deadline, and only the routes this send-back can take; always under the endpoint's limit", () => {
  const text = (more, triage) => t.fireText(asked({ title: "Ticket", desc: "D", ...more }, triage), { projectId: "P1", projectName: "X", contextState: "S" });
  const review = text();
  assert.ok(review.startsWith('=== TRIAGE REQUEST for "X" (projectId: P1)'));
  assert.match(review, /After 2026-12-23T01:10:00\.000Z the ticket is reverted and rebuilt without you/);
  assert.ok(review.includes('"docs-fix"') && !review.includes('"rerun-test"') && !review.includes("YOU NOW OWN"));
  const landing = text({}, { from: "landing", why: "clash" });
  assert.ok(!landing.includes('"docs-fix"') && landing.includes('"reapply"') && landing.includes("clash"));
  assert.ok(text({}, { from: "tests" }).includes('"rerun-test"'));
  const said = (at) => ({ at, by: "person", line: "same", feedbackKey: "k", counted: true });
  assert.match(text({ sendBacks: [said("a"), said("b")], sendBackCount: 2 }), /the same words as before: the last fix missed it/);
  const huge = "é".repeat(200000);
  const big = t.fireText(asked({ title: "T", desc: huge.slice(0, 10000), lastFailureReason: { ...sent().lastFailureReason, text: huge } }), { projectId: "P1", projectName: "X", contextState: huge });
  assert.ok(Buffer.byteLength(big) < 62 * 1024, `${Buffer.byteLength(big)} bytes with every part at its limit`);
});
test("a build nobody sent back is told nothing, and a review of anything else is a whole review", () => {
  assert.strictEqual(t.fixNoteBlock({ id: "a" }), "");
  assert.strictEqual(t.reviewScopeLine({ deployCommit: "b" }), "");
  assert.strictEqual(t.reviewScopeLine({ deployCommit: "c", triage: { docsCommit: "b" } }), "", "built again since");
  assert.match(t.fixNoteBlock({ advisorOwned: { sendBacks: 2 } }), /There is no fix plan yet\. Before you change anything, have the advisor write one/);
});

console.log(failed ? `\n${failed} failed` : "\ntriage: all passed");
process.exit(failed ? 1 : 0);
