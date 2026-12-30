#!/bin/sh
# Regenerates functions/flow-metrics.js (CommonJS) from public/js/flow-metrics.js.
# Its imports become requires of the other generated copies. test/flow-metrics.test.mjs
# fails when the two drift.
cd "$(dirname "$0")/.." || exit 1
{
  echo '"use strict";'
  echo '// GENERATED from public/js/flow-metrics.js by scripts/gen-flow-metrics-cjs.sh — edit that file, then run this script.'
  sed -E -e 's|^import (\{.*\}) from "\./([a-z-]+)\.js";$|const \1 = require("./\2");|' -e 's/^export //' public/js/flow-metrics.js
  echo
  echo 'module.exports = { TARGET_MINUTES, FIRST_PASS_TARGETS, STAGES_KEPT, WEEK_MS, TREND_WEEKS, STAGES, STATE_STAGE, WAIT_LABELS, OPEN_STATUSES, flowStage, nextStages, stagesFromHistory, isComplex, flowOf, mergeSlices, sliceFlow, percentile, flowReport, flowSummary, reportOut, flowOut };'
} > functions/flow-metrics.js
