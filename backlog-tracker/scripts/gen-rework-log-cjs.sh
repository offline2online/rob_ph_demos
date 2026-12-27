#!/bin/sh
# Regenerates functions/rework-log.js (CommonJS) from public/js/rework-log.js.
# test/rework-log.test.mjs fails when the two drift.
cd "$(dirname "$0")/.." || exit 1
{
  echo '"use strict";'
  echo '// GENERATED from public/js/rework-log.js by scripts/gen-rework-log-cjs.sh — edit that file, then run this script.'
  sed 's/^export //' public/js/rework-log.js
  echo
  echo 'module.exports = { CAUSES, CAUSE_KEYS, NOT_RECORDED, ROUTES, ACTIONS, CATEGORY_CAUSES, causeKey, causeLabel, causeCounts, worstCause, causeAt, buildsOf, reworkMinutesOf, formatMinutes, buildsText, outcomeText, routeText, WEEK_DAYS, weeklyRework };'
} > functions/rework-log.js
