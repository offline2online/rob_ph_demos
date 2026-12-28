"use strict";
// GENERATED from public/js/step-results.js by scripts/gen-step-results-cjs.sh — edit that file, then run this script.
// The numbered Test steps of a ticket and the result its build recorded for each
// (ticket AgNn0g84LnDjT35oudKF). A build proves every step itself before the ticket
// reaches Ready for Testing: the automation does not land a patch with a step that
// failed or has no result, and the review runs first what the build could not.
//
// backlogItems.stepResults, sent in the same PATCH as the patch:
//   { attemptId, steps: [{ step, result: "passed" | "failed" | "not-run", evidence?, reason? }] }
//
// Pure ESM, no DOM and no Firebase. functions/step-results.js is its generated CommonJS
// copy (scripts/gen-step-results-cjs.sh); test/step-results.test.mjs fails if they drift.

const MIN_WORDS_OF_PROOF = 3; // "passed: ok" proves nothing
const NOTE_MAX = 300;
const list = (v) => (Array.isArray(v) ? v : []);
const words = (s) => String(s || "").match(/[\p{L}\p{N}]+/gu) || [];
const oneLine = (s, max = NOTE_MAX) => { const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };

// ── The steps ─────────────────────────────────────────────────────────────
// The headings functions/intake.js structures a description into.
const HEADING = /^\s{0,3}#{1,6}\s*(outcome|test steps?|dependencies|spec(?:ification)? reference)\s*:?\s*$/i;
function testStepsText(desc) {
  const out = [];
  let inside = false;
  for (const line of String(desc || "").split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading) inside = /^test/i.test(heading[1]);
    else if (inside) out.push(line);
  }
  return out.join("\n").trim();
}

const NUMBERED = /^(\s*)(?:\*\*)?(?:step\s+(\d{1,3})\s*[.):]|(\d{1,3})[.)])(?:\*\*)?\s+(\S.*)$/i;
// Dictated steps often share a line: "1. Open it. 2. Click Version."
function splitInline(number, text) {
  const out = [];
  let n = number, rest = text;
  for (;;) {
    const next = new RegExp(`[.;:!?)]\\s+${n + 1}[.)]\\s+(?=\\S)`).exec(rest);
    if (!next) break;
    out.push({ number: n, text: rest.slice(0, next.index + 1).trim() });
    rest = rest.slice(next.index + next[0].length);
    n += 1;
  }
  return [...out, { number: n, text: rest.trim() }];
}
// → [{ step, text }]. A line indented under a step, or inside a code block, belongs to
// that step. Steps all written "1." (Markdown numbers them itself) are counted.
function numberedSteps(desc) {
  const steps = [];
  let indent = null, fenced = false;
  for (const line of testStepsText(desc).split("\n")) {
    const fence = /^\s*(```|~~~)/.test(line);
    const m = !fenced && !fence && NUMBERED.exec(line);
    if (fence) fenced = !fenced;
    if (m && (indent === null || m[1].length <= indent)) {
      indent = m[1].length;
      steps.push(...splitInline(Number(m[2] || m[3]), m[4]));
    } else if (steps.length && line.trim()) steps[steps.length - 1].text += ` ${line.trim()}`;
  }
  const inOrder = steps.every((s, i) => i === 0 || s.number > steps[i - 1].number);
  return steps.map((s, i) => ({ step: inOrder ? s.number : i + 1, text: s.text }));
}

// ── Steps nobody could fail ───────────────────────────────────────────────
// "Check it works" passes whatever the build did. What is left of a step without such
// words has to say what is seen. Only ever a request to tighten, never a refusal.
const VAGUE = /\b(?:(?:is|are|looks?|works?|working|behaves?|functions?|functioning|still|all|everything)\s+)*(?:works?|working|okay|ok|fine|good|right|correct|correctly|properly|as expected|as intended|as it should|nicely|well)\b/gi;
const SEEN = /\b(?:is|are|isn't|aren't|has|have|no|not|nothing|never|none|only|still|says?|shows?|reads|lists|lands|opens|closes|appears?|returns|stays?|stops|starts|gives|asks|names|keeps|goes|moves|becomes|refuses|refused|rejects|rejected|fails|passes|exits|prints|disappears?|match(?:es)?|follows|validates|exists|loads|holds|stores|contains|includes|counts|fits|gone|hidden|visible|does|doesn't|cannot|can't|expect(?:ed)? \w+)\b/i;
function weakSteps(desc) {
  return numberedSteps(desc).filter(({ text }) => {
    const said = text.replace(VAGUE, " ");
    const after = said.split(/:\s|;\s|→|=>|->/).slice(1).join(" ");
    return words(said).length < 4 || !(SEEN.test(said) || words(after).length >= 3);
  });
}
const EDGE = /\b(?:refus\w*|reject\w*|empty|blank|missing|without|invalid|wrong|no|not|none|never|twice|again|repeat\w*|already|second time|fail\w*|error|denied|cannot|can't|doesn't|isn't|still|offline|expired|zero|limit)\b/i;
const coversAnEdgeCase = (desc) => numberedSteps(desc).some((s) => EDGE.test(s.text));

// ── The results ───────────────────────────────────────────────────────────
// Each numbered step with what the build recorded for it. `state` is passed, failed,
// not-run, or none; `unproven` is why a recorded result does not count. Of two results
// for one step the worse one stands.
const WORST_FIRST = ["failed", "not-run", "passed"];
function stepStates(item) {
  const recorded = list(item && item.stepResults && item.stepResults.steps).filter((r) => r && WORST_FIRST.includes(r.result));
  return numberedSteps(item && item.desc).map(({ step, text }) => {
    const r = recorded.filter((x) => Number(x.step) === step).sort((a, b) => WORST_FIRST.indexOf(a.result) - WORST_FIRST.indexOf(b.result))[0];
    if (!r) return { step, text, state: "none", note: "", unproven: "no result" };
    const note = oneLine(r.result === "not-run" ? r.reason || r.evidence : r.evidence || r.reason);
    const proven = words(note).length >= MIN_WORDS_OF_PROOF;
    const unproven = r.result === "failed" ? "failed" : proven ? "" : r.result === "passed" ? "no evidence" : "no reason";
    return { step, text, state: r.result, note, unproven };
  });
}
// Are the results on the card those of the build it is waiting on, or that landed?
const resultsAreCurrent = (item) => !!(item && item.stepResults && item.stepResults.attemptId && item.stepResults.attemptId === (item.patchAttemptId || item.buildAttemptId));

const named = (steps) => {
  const n = steps.map((s) => s.step);
  const shown = n.length > 6 ? [...n.slice(0, 5), `${n.length - 5} more`] : n;
  return `step${n.length === 1 ? "" : "s"} ${shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0]}`;
};
const has = (steps) => (steps.length === 1 ? "has" : "have");

// Why the automation must not land this patch, or null. Only a build whose fire asked
// for results is held to them (lastFire.stepResults, for the attempt the patch names):
// one that started before this shipped, or a weekly run, was never asked.
function stepResultsRefusal(item) {
  const fire = item && item.lastFire;
  const attempt = item && (item.patchAttemptId || item.buildAttemptId);
  if (!fire || fire.stepResults !== true || !attempt || fire.buildAttemptId !== attempt) return null;
  const states = stepStates(resultsAreCurrent(item) ? item : { desc: item.desc });
  const of = (unproven) => states.filter((s) => s.unproven === unproven);
  const failed = of("failed"), none = of("no result"), bare = of("no evidence"), unexplained = of("no reason");
  const parts = [
    failed.length && `${named(failed)} failed`,
    none.length && `${named(none)} ${has(none)} no result`,
    bare.length && `${named(bare)} ${has(bare)} no evidence`,
    unexplained.length && `${named(unexplained)} ${has(unexplained)} no reason for not being run`,
  ].filter(Boolean);
  if (!parts.length) return null;
  const line = `Test ${parts.join("; ")}`;
  return {
    cause: failed.length ? "code-wrong" : "packaging-wrong",
    line,
    why: `Not built: test ${parts.join("; ")}. ` +
      failed.map((s) => `Step ${s.step} (${oneLine(s.text, 160)}): ${s.note || "nothing was recorded about it"}. `).join("") +
      "A build runs every numbered Test step itself and hands over a result for each one (ROUTINE_INSTRUCTIONS.md → \"Prove every test step\").",
  };
}

// ── What the sessions are told ────────────────────────────────────────────
// In every default build fire: how to leave a result for each step, and which steps to
// tighten first.
function buildFireBlock(item, buildAttemptId) {
  if (!buildAttemptId) return "";
  const desc = item && item.desc;
  const steps = numberedSteps(desc), weak = weakSteps(desc);
  const asks = !steps.length
    ? ["This ticket has no numbered Test steps yet: write them (numbered 1, 2, 3 …) before you build."]
    : [
      ...weak.map((s) => `Tighten step ${s.step}, which nobody could fail as written: "${oneLine(s.text, 200)}".`),
      ...(coversAnEdgeCase(desc) ? [] : ["No step covers an edge case: add at least one."]),
    ];
  const before = item && item.stepResults ? stepStates(item).filter((s) => s.unproven) : [];
  return "\n\n=== PROVE EVERY TEST STEP ===\n" +
    "Most tickets that come back missed an edge case or failed a test step the build could have run (ROUTINE_INSTRUCTIONS.md → \"Prove every test step\").\n" +
    "- Before you build: each numbered step names what to do, the expected result and the edge case it covers (refused, empty, repeated, already done). The tightened steps go in the description with your patch.\n" +
    asks.map((a) => `- ${a}\n`).join("") +
    (before.length ? `- The last build did not prove ${named(before)}: ${before.slice(0, 5).map((s) => `${s.step}: ${s.note || s.unproven}`).join("; ")}.\n` : "") +
    `- Before you hand over: run every numbered step yourself and send stepResults in the same PATCH as patchFiles: {attemptId: "${buildAttemptId}", steps: [{step: <its number, counted from 1 when the ticket's numbers repeat>, result: "passed", evidence: <what you ran and what you saw>} or {step, result: "not-run", reason: <why it cannot be run in this sandbox>}]}, each text one line of at most ${NOTE_MAX} characters. A step that fails is yours to fix first. The patch does not land with a step that failed or has no result.\n` +
    "=== END PROVE EVERY TEST STEP ===";
}

// Under a ticket in a review request: what the build could not run comes first.
function reviewStepsLine(item) {
  const steps = numberedSteps(item && item.desc);
  if (!steps.length) return "\n   Test steps: none are numbered, so nothing was proven by the build. Test it against its Outcome.";
  const states = stepStates(resultsAreCurrent(item) ? item : { desc: item.desc });
  const open = states.filter((s) => s.state !== "passed" || s.unproven), passed = states.filter((s) => !open.includes(s));
  if (!passed.length) {
    return `\n   Test steps: nothing was proven by the build, so run every step (${steps.length}).` +
      open.filter((s) => s.note).map((s) => `\n   - Step ${s.step}, not run by the build (${s.note}): ${oneLine(s.text)}`).join("");
  }
  return (open.length ? `\n   Run these test steps first, the build could not:${open.map((s) => `\n   - Step ${s.step} (${s.note || s.unproven}): ${oneLine(s.text)}`).join("")}` : "") +
    `\n   Passed by the build: ${named(passed)}. Read the evidence first (stepResults on the ticket).`;
}

// For an agent reading the ticket over MCP.
const stepsOut = (item) => stepStates(item).map((s) => ({ step: s.step, text: s.text, result: s.state === "none" ? null : s.state, note: s.note || null }));

module.exports = { testStepsText, numberedSteps, weakSteps, coversAnEdgeCase, stepStates, resultsAreCurrent, stepResultsRefusal, buildFireBlock, reviewStepsLine, stepsOut };
