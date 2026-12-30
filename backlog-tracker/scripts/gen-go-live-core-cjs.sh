#!/bin/sh
# Regenerates functions/go-live-core.js (CommonJS) from public/js/go-live-core.js.
# test/go-live.test.js fails when the two drift.
cd "$(dirname "$0")/.." || exit 1
{
  echo '"use strict";'
  echo '// GENERATED from public/js/go-live-core.js by scripts/gen-go-live-core-cjs.sh — edit that file, then run this script.'
  sed 's/^export //' public/js/go-live-core.js
  echo
  printf 'module.exports = { %s };\n' "$(sed -nE 's/^export (const|function) ([A-Za-z_]+).*/\2/p' public/js/go-live-core.js | paste -sd, | sed 's/,/, /g')"
} > functions/go-live-core.js
