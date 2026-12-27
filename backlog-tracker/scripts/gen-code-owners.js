#!/usr/bin/env node
"use strict";
// Regenerates the files made from .github/CODEOWNERS: functions/code-owners.json,
// public/js/code-owners.js and OWNERSHIP.md. Run it after editing that file.
//   node backlog-tracker/scripts/gen-code-owners.js          write them
//   node backlog-tracker/scripts/gen-code-owners.js --check  exit 1 when one is out of step
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
// functions/ownership.js reads the JSON when it loads, so a missing one is started empty.
const json = path.join(root, "backlog-tracker/functions/code-owners.json");
if (!fs.existsSync(json)) fs.writeFileSync(json, '{"projects":[],"rules":[]}\n');
const { generatedFiles } = require("./code-owners-lib");

const files = generatedFiles(fs.readFileSync(path.join(root, ".github/CODEOWNERS"), "utf8"));
const read = (p) => { try { return fs.readFileSync(path.join(root, p), "utf8"); } catch { return null; } };
const stale = Object.keys(files).filter((p) => read(p) !== files[p]);
if (process.argv.includes("--check")) {
  if (stale.length) { console.error(`Out of step with .github/CODEOWNERS: ${stale.join(", ")}. Run node backlog-tracker/scripts/gen-code-owners.js`); process.exit(1); }
  console.log("In step with .github/CODEOWNERS.");
} else {
  for (const p of stale) fs.writeFileSync(path.join(root, p), files[p]);
  console.log(stale.length ? `Wrote ${stale.join(", ")}` : "Nothing to change.");
}
