// A small code owners file of its own for tests of behaviour. The real
// .github/CODEOWNERS is rewritten by every release (scripts/ownership-automation.js
// → recordOnTrain), after the tests that release was judged by, so a test that
// names one of its lines goes red on main the day a release changes that line.
//
// Require this before functions/ownership.js, or anything that loads it: it
// answers for functions/code-owners.json, which those modules read.
"use strict";
const recordPath = require.resolve("../functions/code-owners.json");
if (require.cache[recordPath]) throw new Error("code-owners-fixture: load it before functions/ownership.js");
const record = { projects: [], rules: [] };
require.cache[recordPath] = { id: recordPath, filename: recordPath, loaded: true, exports: record };

const ID = { BT: "oTcLAbnhUUO2S7NkbsuV", SK: "New5VKTF2QBqT3T4YEla", PH: "ezm0maxN6hmtogaW5M2P", DSP: "mIPdOCAWevhrgD8g2tCZ", RMI: "EywksAFxCSfDRdsRvofM", PHARM: "ShSk2KdaKQCpHuVtCPjd" };
const NAME = { BT: "Backlog Tracker & FAQs", SK: "Staff Kanban", PH: "PH Website", DSP: "Display Types & DSP Integration", RMI: "Retail Media Insights", PHARM: "Pharmacy Screen Promo Template" };
const line = (path, who, shared = []) => `/${path} @offline2online # project: ${ID[who]} ${NAME[who]}${shared.length ? `; shared: ${shared.map((s) => ID[s] || s).sort().join(",")}` : ""}`;

const OWNERS = `${[
  "# A fixture: test/code-owners-fixture.js",
  "",
  line(".github/", "BT"), line("CLAUDE.md", "BT", ["all"]), line("backlog-tracker/", "BT"), line("shared/", "BT", ["all"]),
  line("backlog-tracker/README.md", "BT", ["SK", "PH"]), line("backlog-tracker/functions/index.js", "BT", ["SK", "PH"]),
  line("backlog-tracker/public/js/app.js", "BT", ["SK", "PH"]), line("backlog-tracker/public/js/version.js", "BT", ["all"]),
  "",
  line("kanban-staff-board/", "SK"), line("backlog-tracker/functions/kanban*", "SK"), line("backlog-tracker/public/css/kanban.css", "SK"), line("backlog-tracker/public/js/kanban/", "SK"),
  "",
  line("ph-website/", "PH"), line("ph-website/README.md", "PH", ["BT"]), line("backlog-tracker/test/ph-website.test.js", "PH"),
  "",
  line("dsp-integration/", "DSP"), line(".github/workflows/dsp-*", "DSP"),
  "",
  line("Retail-media-insights/", "RMI"), line("pharmacy-screen-promo-template/", "PHARM"),
  "",
  "# Not owned yet",
  "/hello.html # unowned", "/media-studio/ # unowned",
].join("\n")}\n`;

// The file format's own reader fills the record, once the modules can load.
Object.assign(record, require("../scripts/code-owners-lib").parseCodeOwners(OWNERS));

module.exports = { OWNERS, ID, NAME };
