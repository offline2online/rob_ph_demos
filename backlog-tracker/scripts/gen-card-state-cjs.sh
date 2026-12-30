#!/bin/sh
# Regenerates functions/card-state.js (CommonJS) from public/js/card-state.js.
# test/card-state.test.mjs fails when the two drift.
cd "$(dirname "$0")/.." || exit 1
{
  echo '"use strict";'
  echo '// GENERATED from public/js/card-state.js by scripts/gen-card-state-cjs.sh — edit that file, then run this script.'
  sed 's/^export //' public/js/card-state.js
  echo
  echo 'module.exports = { AUTO_ANSWER_LIMITS, SENIOR_FIRST_KINDS, selfAnswering, MODEL_HOLD_SETTER, isModelHold, isDependencyFlag, personQuestion, usageLimitTag, sydneyTime, WAITING_ON, AGE_THRESHOLDS, TRAIN_STUCK_THRESHOLDS, TRAIN_STUCK_LABELS, toMillis, ageLabel, statusEnteredMs, onTrain, cardState, deployGate, trainStuckReason, trainStuckPatch, trainState, needsAttention, gapAttention, ownerAttention, startAttention, waitingOnMe, statusEnteredPatch, deployRefusal, deployRunning, refusalLine, deployTrainKey, deployWithheld, deployRefusedAction, DEPLOY_ROUTINE_ABANDONED_MS, DEPLOY_FIRE_GRACE_MS, DEPLOY_ROUTINE_HARD_CAP_MS, ALREADY_DEPLOYING, deployClickPending, deployClickWillHandOver, trainInFlight, deployInFlight, FIX_ROUTE, releaseFixTargets, isReleaseFix, outstandingReleaseFixes, landedAction, passesTrainLock, releaseItemsOf, releaseContext };'
} > functions/card-state.js
