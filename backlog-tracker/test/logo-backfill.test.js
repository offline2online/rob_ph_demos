// The logo backfill's report (scripts/logo-backfill.js): what a person reads
// after a dry run and a real one. The run itself is tested in lead-enrich.test.js.
"use strict";
const assert = require("assert");
const { reportLines, decode } = require("../scripts/logo-backfill");

const run = { apply: true, status: "done", report: { before: { unchecked: 2, missing: 1 }, after: { complete: 1, missing: 2 }, checked: 2, copied: 1, searched: 2,
  targets: [{ collection: "leads", id: "coles", name: "Coles Supermarkets", status: "complete", notes: [] }, { collection: "prospects", id: "hp", name: "High Co", status: "missing", notes: ["No square icon."] }] } };
const lines = reportLines(run);
assert.equal(lines[0], "Logo backfill (applied): done");
assert.equal(lines[1], "Before: complete 0, partial 0, missing 1, unchecked 2");
assert.equal(lines[2], "After:  complete 1, partial 0, missing 2, unchecked 0");
assert.match(lines[3], /Checked 2 records' existing logos; 1 logos copied into storage; searched for 2 companies\./);
assert.match(lines[4], /Targets .*: 2, of which 1 complete\./);
assert.deepEqual(lines.slice(5), ["  prospects/hp: missing — No square icon."], "names are left out unless asked for");
assert.ok(reportLines(run, { names: true }).includes("  Coles Supermarkets (leads/coles): complete"));
const dry = reportLines({ apply: false, status: "done", report: { targets: [{ collection: "leads", id: "x", status: "partial", wouldSearch: true, notes: [] }] } });
assert.match(dry[0], /dry run: nothing was changed/); assert.match(dry[3], /1 companies would be searched/);
assert.deepEqual(decode({ mapValue: { fields: { a: { integerValue: "2" }, b: { arrayValue: { values: [{ stringValue: "x" }] } } } } }), { a: 2, b: ["x"] });
console.log("logo-backfill: ok");
