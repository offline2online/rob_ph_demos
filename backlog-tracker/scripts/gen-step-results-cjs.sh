#!/bin/sh
# Regenerates functions/step-results.js (CommonJS) from public/js/step-results.js.
# test/step-results.test.mjs fails when the two drift.
cd "$(dirname "$0")/.." || exit 1
{
  echo '"use strict";'
  echo '// GENERATED from public/js/step-results.js by scripts/gen-step-results-cjs.sh — edit that file, then run this script.'
  sed -E -e 's/^export //' public/js/step-results.js
  echo
  echo 'module.exports = { testStepsText, numberedSteps, weakSteps, coversAnEdgeCase, stepStates, resultsAreCurrent, stepResultsRefusal, buildFireBlock, reviewStepsLine, stepsOut };'
} > functions/step-results.js
