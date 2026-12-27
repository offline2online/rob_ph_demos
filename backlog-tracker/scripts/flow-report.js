#!/usr/bin/env node
// Where tickets' time went, as JSON: the same figures as the board's Flow page and the
// MCP tool get_flow_metrics (functions/flow-metrics.js). Read-only. For a session with no
// MCP connector, the weekly flow review above all (ROUTINE_INSTRUCTIONS.md).
//
//   BOARD_API_KEY=… node backlog-tracker/scripts/flow-report.js                      # every project
//   BOARD_API_KEY=… node backlog-tracker/scripts/flow-report.js --project <id> --weeks 4
"use strict";
const flow = require("../functions/flow-metrics");

const API_KEY = "AIzaSyDzG5MzavLWyKU7NXfTPskuWbFYFlc5W3g";
const AUTOMATION_EMAIL = "board-automation@backlog-tracker-e4ed2.firebaseapp.com";
const BASE = "https://firestore.googleapis.com/v1/projects/backlog-tracker-e4ed2/databases/(default)/documents";
// What flow-metrics.js reads. The rest of a ticket (its description, its patch) is not fetched.
const FIELDS = ["title", "projectId", "status", "createdAt", "updatedAt", "archivedAt", "statusEnteredAt", "stages", "notes", "sendBacks", "countedSendBacks", "approvedAt", "mergedAt",
  "lastFire", "buildSession", "buildAttemptId", "preflight", "model", "modelEscalatedAt", "blocked", "queuedAfter", "usageLimit", "startNotice", "patchReady", "buildAfterTrain", "rebuildRequestedAt",
  "startRetryAt", "scheduledBuildAt", "revertRequested", "revertBlockedBy", "triage", "lastFailureReason", "deployCommit", "trainTest", "autoReview", "autoAnswers", "autoRetries", "reviewStatus", "reviewedCommit", "reviewedByModel", "factCheck", "dependsOnItemIds"];

function decode(v) {
  if (!v || typeof v !== "object") return null;
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, decode(x)]));
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(decode);
  if ("integerValue" in v) return Number(v.integerValue);
  const k = Object.keys(v)[0];
  return k === "nullValue" ? null : v[k];
}
function options(argv) {
  const value = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
  const weeks = value("weeks") === undefined ? flow.TREND_WEEKS : Number(value("weeks"));
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 12) throw new Error("--weeks is a whole number from 1 to 12");
  return { weeks, projectId: value("project") || null };
}
const query = (since) => ({ structuredQuery: {
  from: [{ collectionId: "backlogItems" }], select: { fields: FIELDS.map((fieldPath) => ({ fieldPath })) },
  where: { fieldFilter: { field: { fieldPath: "statusEnteredAt" }, op: "GREATER_THAN", value: { timestampValue: new Date(since).toISOString() } } },
} });

async function main() {
  const { weeks, projectId } = options(process.argv.slice(2));
  const password = process.env.BOARD_API_KEY;
  if (!password) { console.error("Set BOARD_API_KEY (the board automation password)."); process.exit(2); }
  const signIn = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: AUTOMATION_EMAIL, password, returnSecureToken: true }),
  })).json();
  if (!signIn.idToken) throw new Error("sign-in failed");
  const now = Date.now();
  const res = await fetch(`${BASE}:runQuery`, { method: "POST", headers: { Authorization: `Bearer ${signIn.idToken}`, "Content-Type": "application/json" }, body: JSON.stringify(query(now - weeks * flow.WEEK_MS)) });
  if (!res.ok) throw new Error(`the board could not be read (${res.status})`);
  const items = (await res.json()).filter((r) => r.document).map(({ document: d }) => ({ id: d.name.split("/").pop(), ...decode({ mapValue: { fields: d.fields } }) }));
  const mine = items.filter((i) => !projectId || i.projectId === projectId);
  process.stdout.write(`${JSON.stringify(flow.reportOut(flow.flowReport(mine, { now, weeks })), null, 2)}\n`);
}

module.exports = { FIELDS, decode, options, query };

if (require.main === module) main().catch((err) => { console.error(err.message); process.exit(1); });
