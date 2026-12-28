// The Test steps of a ticket and the results its build records for them
// (public/js/step-results.js, step-results-view.js; ticket AgNn0g84LnDjT35oudKF).
// Pure, no browser. Run with:  node test/step-results.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import * as steps from "../public/js/step-results.js";
import { testStepsHTML } from "../public/js/step-results-view.js";

const require = createRequire(import.meta.url);
const cjsPath = new URL("../functions/step-results.js", import.meta.url);
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`  ok  ${name}`); }

const desc = (body) => `## Outcome\n1. Not a step\n\n## Test steps\n${body}\n\n## Dependencies\n1. Not a step either\n\n## Spec reference\nNone`;
const FIVE = desc([1, 2, 3, 4, 5].map((n) => `${n}. Send it ${n} times: the list shows ${n} rows.`).join("\n"));
const pass = (step) => ({ step, result: "passed", evidence: `ran it, saw ${step} rows` });
const ticket = (list, more = {}) => ({ desc: FIVE, buildAttemptId: "a1", patchAttemptId: "a1", lastFire: { buildAttemptId: "a1", stepResults: true }, stepResults: list && { attemptId: "a1", steps: list }, ...more });

test("the functions copy is the generated one", () => {
  const before = fs.readFileSync(cjsPath, "utf8");
  execFileSync("sh", [new URL("../scripts/gen-step-results-cjs.sh", import.meta.url).pathname]);
  assert.equal(fs.readFileSync(cjsPath, "utf8"), before, "run scripts/gen-step-results-cjs.sh");
  assert.deepEqual(Object.keys(require(cjsPath.pathname)).sort(), Object.keys(steps).sort());
});

test("steps are read from the Test steps section only, however they are numbered", () => {
  const read = (body) => steps.numberedSteps(desc(body)).map((s) => [s.step, s.text]);
  assert.deepEqual(steps.numberedSteps(FIVE).map((s) => s.step), [1, 2, 3, 4, 5]);
  assert.deepEqual(read("1. Open it.\n   1. a detail\n   more\n2) Close it."), [[1, "Open it. 1. a detail more"], [2, "Close it."]]);
  assert.deepEqual(read("1. One\n1. Two\n1. Three").map((s) => s[0]), [1, 2, 3], "Markdown numbers these itself");
  assert.deepEqual(read("1. Open it. 2. Click Version. Expect a sort."), [[1, "Open it."], [2, "Click Version. Expect a sort."]]);
  assert.deepEqual(read("Step 1: open it\n**2.** close it\n```\n3. printed, not a step\n```\n4. end").map((s) => s[0]), [1, 2, 4]);
  assert.deepEqual(read("Open it and look around."), []);
  assert.deepEqual([steps.numberedSteps(""), steps.numberedSteps(undefined)], [[], []]);
});

test("a step nobody could fail is named; one that says what is seen is not", () => {
  const weak = (text) => steps.weakSteps(desc(`1. ${text}`)).length === 1;
  for (const t of ["check it works", "Everything works as expected", "Open the page and check it looks right", "Open the page: it works.", "Verify the export button is working correctly"]) assert.ok(weak(t), t);
  for (const t of ["Open the menu: the list shows 3 rows.", "Click Save → the toast reads Saved", "Send it twice: the second one is refused.", "Open the ticket: each step shows its result; a step with no result yet says so."]) assert.ok(!weak(t), t);
  assert.ok(steps.coversAnEdgeCase(desc("1. Send it twice: the second one is refused.")));
  assert.ok(!steps.coversAnEdgeCase(desc("1. Open the menu: the list shows 3 rows.")));
});

test("a patch is refused naming the step: no result, failed, or a result that proves nothing", () => {
  const four = [1, 2, 3, 4].map(pass);
  const refusal = (item) => { const r = steps.stepResultsRefusal(item); return r && [r.cause, r.line]; };
  assert.deepEqual(refusal(ticket(four)), ["packaging-wrong", "Test step 5 has no result"]);
  const failed = steps.stepResultsRefusal(ticket([...four, { step: 5, result: "failed", evidence: "the list shows 4 rows" }]));
  assert.deepEqual([failed.cause, failed.line], ["code-wrong", "Test step 5 failed"]);
  assert.match(failed.why, /^Not built: test step 5 failed\. Step 5 \(Send it 5 times.*\): the list shows 4 rows\./);
  assert.equal(refusal(ticket([...four, pass(5)])), null);
  assert.equal(refusal(ticket([...four, { step: 5, result: "not-run", reason: "it needs a real iPad" }])), null);
  assert.deepEqual(refusal(ticket([...four, { step: 5, result: "passed" }])), ["packaging-wrong", "Test step 5 has no evidence"]);
  assert.deepEqual(refusal(ticket([...four, { step: 5, result: "passed", evidence: "ok" }])), ["packaging-wrong", "Test step 5 has no evidence"]);
  assert.deepEqual(refusal(ticket([...four, { step: 5, result: "not-run" }])), ["packaging-wrong", "Test step 5 has no reason for not being run"]);
  assert.deepEqual(refusal(ticket([...four, { step: 5, result: "probably", evidence: "it should be fine" }])), ["packaging-wrong", "Test step 5 has no result"]);
  assert.deepEqual(refusal(ticket([...four, pass(5), { step: 5, result: "failed", evidence: "it broke again" }])), ["code-wrong", "Test step 5 failed"], "the worse of two stands");
  assert.deepEqual(refusal(ticket([pass(1), { step: 2, result: "failed", evidence: "nothing was shown" }])), ["code-wrong", "Test step 2 failed; steps 3, 4 and 5 have no result"]);
  for (const none of [undefined, null, []]) assert.deepEqual(refusal(ticket(none)), ["packaging-wrong", "Test steps 1, 2, 3, 4 and 5 have no result"]);
  assert.deepEqual(refusal(ticket([1, 2, 3, 4, 5].map(pass), { stepResults: { attemptId: "old", steps: [1, 2, 3, 4, 5].map(pass) } })), ["packaging-wrong", "Test steps 1, 2, 3, 4 and 5 have no result"], "an earlier build's results prove nothing about this patch");
});

test("only a build that was asked for results is held to them", () => {
  assert.equal(steps.stepResultsRefusal(ticket(null, { lastFire: { buildAttemptId: "a1" } })), null, "started before this shipped");
  assert.equal(steps.stepResultsRefusal(ticket(null, { lastFire: { buildAttemptId: "a2", stepResults: true } })), null, "the fire of another attempt");
  assert.equal(steps.stepResultsRefusal(ticket(null, { lastFire: undefined })), null);
  assert.equal(steps.stepResultsRefusal(ticket(null, { desc: desc("Open it and look around.") })), null, "no numbered steps");
  assert.match(steps.stepResultsRefusal(ticket(null, { patchAttemptId: null })).line, /no result/, "leaving the attempt id out is no way round it");
});

test("the build's fire asks for a result per step, and for a loose step to be tightened", () => {
  const block = steps.buildFireBlock({ desc: desc("1. check it works\n2. Send it twice: the second one is refused.") }, "a1");
  assert.match(block, /Tighten step 1, which nobody could fail as written: "check it works"/);
  assert.ok(!block.includes("Tighten step 2") && !block.includes("No step covers an edge case"));
  assert.match(block, /attemptId: "a1"/);
  assert.match(steps.buildFireBlock({ desc: desc("Look around.") }, "a1"), /no numbered Test steps yet/);
  assert.match(steps.buildFireBlock({ desc: desc("1. Open the menu: the list shows 3 rows.") }, "a1"), /No step covers an edge case/);
  assert.match(steps.buildFireBlock(ticket([{ step: 1, result: "failed", evidence: "4 rows, not 1" }, ...[2, 3, 4, 5].map(pass)]), "a2"), /The last build did not prove step 1: 1: 4 rows, not 1/);
  assert.equal(steps.buildFireBlock({ desc: FIVE }, null), "");
});

test("a review reads what the build could not run first", () => {
  const line = steps.reviewStepsLine(ticket([pass(1), pass(2), { step: 3, result: "not-run", reason: "it needs a real iPad" }, pass(4), pass(5)]));
  assert.ok(line.indexOf("Step 3 (it needs a real iPad)") > 0 && line.indexOf("Step 3 (it needs a real iPad)") < line.indexOf("Passed by the build: steps 1, 2, 4 and 5"), line);
  assert.match(steps.reviewStepsLine(ticket([1, 2, 3, 4, 5].map(pass))), /^\n {3}Passed by the build: steps 1, 2, 3, 4 and 5/);
  assert.match(steps.reviewStepsLine(ticket([1, 2, 3, 4, 5].map((step) => ({ step, result: "not-run", reason: "no network access here" })))), /nothing was proven by the build, so run every step \(5\)/);
  assert.match(steps.reviewStepsLine(ticket(null)), /nothing was proven/);
  assert.match(steps.reviewStepsLine(ticket([1, 2, 3, 4, 5].map(pass), { patchAttemptId: null, buildAttemptId: "a2" })), /nothing was proven/, "results of another build");
  assert.match(steps.reviewStepsLine({ desc: "x" }), /none are numbered/);
});

test("the ticket shows each step's result, and says when there is none yet", () => {
  const html = testStepsHTML(ticket([pass(1), { step: 2, result: "not-run", reason: "needs <b>an iPad</b>" }, { step: 3, result: "failed", evidence: "shows 2 rows" }], { status: "ready-for-testing" }));
  assert.deepEqual([...html.matchAll(/data-state="([a-z-]+)"/g)].map((m) => m[1]), ["passed", "not-run", "failed", "none", "none"]);
  assert.match(html, /1 passed, 1 failed, 1 not run by the build, 2 no result yet/);
  assert.ok(html.includes("needs &lt;b&gt;an iPad"), "escaped");
  assert.match(testStepsHTML({ desc: FIVE, status: "backlog" }), /5 no result yet/);
  assert.equal(testStepsHTML({ desc: FIVE, status: "archived" }), "", "shipped before results were recorded");
  assert.equal(testStepsHTML({ desc: "x", status: "backlog" }), "");
  assert.equal(testStepsHTML(null), "");
  assert.match(testStepsHTML(ticket([pass(1)], { status: "backlog", buildAttemptId: "a2" })), /the build before this one/);
});

console.log(`step-results: ${passed} passed`);
