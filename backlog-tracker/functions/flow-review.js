"use strict";
// The weekly flow review (ticket ZLGjnoYj8TVAQkIzn6Qz, 27 Dec 2026): a recurring scheduled
// task of this project, so the measures are acted on every week and not looked at once.
//
// It is an ordinary "task" series (scheduled-tasks-core.js), made once by the automation
// (scripts/run-backlog-automation.js → sweepFlowReviewSeries) under a fixed id, as the weekly
// visibility check is. From then on it is changed, paused and removed like any other task,
// in the Scheduled panel or over MCP; a removed one keeps its record, so it is never made
// again. How a run works: ROUTINE_INSTRUCTIONS.md → "The weekly flow review".
//
// Pure: no Firebase, no clock of its own. Tests: test/scheduled-tasks.test.js.
const core = require("./scheduled-tasks-core");

const SERIES_ID = `${core.ID_PREFIX}weekly-flow-review`;
const PROJECT_ID = "oTcLAbnhUUO2S7NkbsuV"; // Backlog Tracker & FAQs
const NAME = "Weekly flow review";
const FREQUENCY = { unit: "week", every: 1, weekday: "monday", time: "07:00" };
const INSTRUCTIONS = [
  "Every ticket is built in under 1 hour, from Ready for Dev to Ready for Testing, and the week's biggest causes of delay each have a ticket that fixes them.",
  "Follow ROUTINE_INSTRUCTIONS.md, section \"The weekly flow review\". In short:",
  "1. Read the last 7 days with `BOARD_API_KEY=<the board password> node backlog-tracker/scripts/flow-report.js` (the same figures as the board's Flow page and get_flow_metrics).",
  "2. Name the top three causes of delay: by the minutes they cost the tickets that missed the 1 hour target, then the slowest stage and the rework hours by cause. Read the tickets behind each one before saying why it happened.",
  "3. File one Backlog ticket in this project for each cause that has a fix and no open ticket for it yet. Give the figures it should move. When an open ticket covers it, comment there instead. When last week's fix has shipped, say whether its figure moved.",
  "4. Change no code in this run. Hand it over as finished with nothing to deploy, with the review in its test summary: the median and 90th percentile against last week, the top causes, and the tickets filed.",
].join("\n");

function series(now) {
  return {
    ...core.seriesFrom({ projectId: PROJECT_ID, name: NAME, instructions: INSTRUCTIONS, frequency: FREQUENCY, model: "standard", category: "Backend / Infrastructure", byEmail: null, now }),
    createdByEmail: "backlog-automation", createdVia: "automation",
  };
}

module.exports = { SERIES_ID, PROJECT_ID, NAME, FREQUENCY, INSTRUCTIONS, series };
