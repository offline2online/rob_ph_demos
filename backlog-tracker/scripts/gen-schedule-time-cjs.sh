#!/bin/sh
# Regenerates functions/schedule-time.js (CommonJS) from public/js/schedule-time.js.
# test/schedule-time.test.mjs fails when the two drift.
cd "$(dirname "$0")/.." || exit 1
{
  echo '"use strict";'
  echo '// GENERATED from public/js/schedule-time.js by scripts/gen-schedule-time-cjs.sh — edit that file, then run this script.'
  sed 's/^export //' public/js/schedule-time.js
  echo
  echo 'module.exports = { SCHEDULE_TZ, SCHEDULE_TZ_LABEL, SCHEDULE_STALE_MS, SCHEDULE_MAX_AHEAD_MS, SERIES_TICKET_LEAD_MS, seriesTicketDue, toMs, sydneyOffsetMinutes, sydneyWallToInstant, parseScheduleInput, validateNewSchedule, toSydneyInputValue, sydneyIso, formatSydney, scheduleOwnerOk, BUILT_IN_SERIES, builtInSeries, builtInRun, autoBuildOn, seriesAutoBuild, ownAutoBuild, AUTO_BUILD_LABEL, autoBuildText, scheduleDuePlan, scheduleChipText, WEEKDAYS, FREQUENCY_WEEKS, FREQUENCY_UNITS, MONTH_DAY_MAX, DEFAULT_FREQUENCY, timeProblem, normaliseFrequency, frequencyText, seriesOften, sydneyDay, nextStart, scheduleWaiting, awaitsReadyForDev, notForAutomation, waitsForPerson, heldAnswer, heldAnswerText, outcomeLine, onceRun, seriesOf, scheduleRows, nextRunText, RUN_STATE_TEXT, runShown, badRun, OVERNIGHT, overnightProblem, nightEnd };'
} > functions/schedule-time.js
