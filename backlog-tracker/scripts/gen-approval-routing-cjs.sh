#!/bin/sh
# Regenerates functions/approval-routing.js (CommonJS) from public/js/approval-routing.js.
# test/approval-routing.test.mjs fails when the two drift.
cd "$(dirname "$0")/.." || exit 1
{
  echo '"use strict";'
  echo '// GENERATED from public/js/approval-routing.js by scripts/gen-approval-routing-cjs.sh — edit that file, then run this script.'
  sed 's/^export //' public/js/approval-routing.js
  echo
  echo 'module.exports = { ROLE_FIELDS, ROLE_LABELS, normRoleEmail, projectRoles, routedRole, routedApprover, canApproveItem, deploymentOwnersOf, canDeployProject, ownDeployProjectsInGroup, routingFields, routingPatch, rolesChanged, membersWithRoles, routedLine };'
} > functions/approval-routing.js
