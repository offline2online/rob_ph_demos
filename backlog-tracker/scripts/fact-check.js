#!/usr/bin/env node
"use strict";
// Which of a ticket's statements still need a fact check (functions/fact-check.js;
// ROUTINE_INSTRUCTIONS.md → "The 'Notify Claude — Deploy' flow", step 2c).
//
//   node backlog-tracker/scripts/fact-check.js pending <card.json> [<claims.json>]
//
// <card.json> is the ticket as Firestore's REST API returns it, or as plain JSON.
// <claims.json>, optional, is the list as the release has it now: [{statement,
// urls}]. Without it, the list is that of what is on the release, never that of a
// new patch still waiting to land. Prints the statements nobody has passed in those words, as JSON. Exit 0
// when there is none, 1 when there is.
const fs = require("fs");
const { pendingClaims } = require("../functions/fact-check");

function plain(v) {
  if (!v || typeof v !== "object") return v;
  if ("mapValue" in v) return fields(v.mapValue.fields);
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(plain);
  if ("integerValue" in v) return Number(v.integerValue);
  return Object.values(v)[0];
}
const fields = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, plain(v)]));
const cardOf = (json) => (json && json.fields && json.name ? fields(json.fields) : json);

function main([cmd, cardFile, claimsFile]) {
  if (cmd !== "pending" || !cardFile) { console.error("usage: fact-check.js pending <card.json> [<claims.json>]"); return 2; }
  const card = cardOf(JSON.parse(fs.readFileSync(cardFile, "utf8")));
  if (claimsFile) card.factClaims = JSON.parse(fs.readFileSync(claimsFile, "utf8"));
  const pending = pendingClaims(card, { released: !claimsFile });
  console.log(JSON.stringify(pending, null, 2));
  return pending.length ? 1 : 0;
}
if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { cardOf, main };
