// A ticket's Test steps with the result its build recorded for each, above the comments
// in both ticket dialogs (ticket AgNn0g84LnDjT35oudKF). The rules are step-results.js's;
// this only draws them. Plain ESM, no DOM, no Firebase: test/step-results.test.mjs.
import { stepStates } from "./step-results.js";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const LOOK = {
  passed: { icon: "check_circle", label: "Passed" },
  failed: { icon: "cancel", label: "Failed" },
  "not-run": { icon: "warning", label: "Not run by the build" },
  none: { icon: "schedule", label: "No result yet" },
};
// Before results were recorded, a ticket shipped with none: nothing is missing there.
const IN_PIPELINE = ["backlog", "ready-for-testing", "ready-to-publish"];

export function testStepsHTML(item) {
  if (!item || !(item.stepResults || IN_PIPELINE.includes(item.status || "backlog"))) return "";
  const steps = stepStates(item);
  if (!steps.length) return "";
  const count = (state) => steps.filter((s) => s.state === state).length;
  const tally = Object.keys(LOOK).filter(count).map((state) => `${count(state)} ${LOOK[state].label.toLowerCase()}`).join(", ");
  // A ticket being built again still shows what the build before found.
  const earlier = item.stepResults && item.buildAttemptId && item.stepResults.attemptId !== item.buildAttemptId ? " (the build before this one)" : "";
  return `<div class="flow-ticket step-results"><p class="step-results-head">${icon("checklist")}<span><b>Test steps</b> · ${esc(tally)}${earlier}</span></p>` +
    `<ol class="step-results-list" aria-label="Test steps and their results">${steps.map((s) => `<li data-state="${s.state}">${icon(LOOK[s.state].icon)}` +
      `<div>${s.step}. ${esc(s.text)}<div class="step-results-note"><b>${LOOK[s.state].label}</b>${s.note ? `: ${esc(s.note)}` : ""}</div></div></li>`).join("")}</ol></div>`;
}
