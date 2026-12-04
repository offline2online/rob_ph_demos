#!/usr/bin/env node
// The Company logo standard's backfill (REQUIREMENTS.md → "Company logo
// standard"; ticket xNX4mjO3ARjxkPLwyDj0). Queues a run in
// logoBackfills/{runId}; the logoBackfillOnWrite function does the work, where
// the image library and the logo storage are (functions/lead-enrich.js
// backfillLogos), and this script waits for its report:
//   • every lead and TAM record's logos re-checked against the standard;
//   • a hotlinked logo (one on someone else's server) copied into the
//     console's storage when it passes; one that fails is dropped, its reason kept;
//   • each record's logo status set (complete, partial, missing);
//   • the logo-only pass (Find logos again) run for hot leads, leads at Demo or
//     later, and high-priority TAM records that are not complete.
// Dry by default: a dry run checks the existing files and changes nothing.
//
// Run it from the deploy session of the train that ships this (it has the
// board automation password) or anywhere BOARD_API_KEY is set:
//
//   BOARD_API_KEY=… node backlog-tracker/scripts/logo-backfill.js            # dry run: counts only
//   BOARD_API_KEY=… node backlog-tracker/scripts/logo-backfill.js --apply    # for real
//   … --names   also prints the target companies by name (keep it out of public logs)
//
// Prints the counts before and after by status, how many logos were checked,
// copied and searched for, and each target company that is still not complete
// with what it is missing and why. Exit 1 when the run fails or times out.
"use strict";

const API_KEY = "AIzaSyDzG5MzavLWyKU7NXfTPskuWbFYFlc5W3g";
const AUTOMATION_EMAIL = "board-automation@backlog-tracker-e4ed2.firebaseapp.com";
const BASE = "https://firestore.googleapis.com/v1/projects/backlog-tracker-e4ed2/databases/(default)/documents";
const WAIT_MS = 45 * 60 * 1000;

function decode(v) {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(decode);
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, decode(x)]));
  return null;
}

// The report, as lines a person reads (pure: test/logo-backfill.test.js).
function reportLines(run, { names = false } = {}) {
  const r = (run && run.report) || {};
  const counts = (m) => ["complete", "partial", "missing", "unchecked"].map((k) => `${k} ${(m && m[k]) || 0}`).join(", ");
  const lines = [
    `Logo backfill ${run && run.apply ? "(applied)" : "(dry run: nothing was changed)"}: ${run ? run.status : "unknown"}`,
    `Before: ${counts(r.before)}`,
    `After:  ${counts(r.after)}${run && run.apply ? "" : " (what a real run would leave before searching)"}`,
    `Checked ${r.checked || 0} records' existing logos; ${r.copied || 0} logos ${run && run.apply ? "copied into storage" : "would be copied"}; ${run && run.apply ? `searched for ${r.searched || 0} companies` : `${(r.targets || []).filter((t) => t.wouldSearch).length} companies would be searched`}.`,
  ];
  const targets = Array.isArray(r.targets) ? r.targets : [];
  const open = targets.filter((t) => t.status !== "complete");
  lines.push(`Targets (hot leads, leads at Demo or later, high-priority TAM records): ${targets.length}, of which ${targets.length - open.length} complete.`);
  for (const t of (names ? targets : open)) {
    const who = names ? `${t.name} (${t.collection}/${t.id})` : `${t.collection}/${t.id}`;
    lines.push(`  ${who}: ${t.status}${t.notes && t.notes.length ? ` — ${t.notes.join(" ")}` : ""}`);
  }
  if (run && run.error) lines.push(`Error: ${run.error}`);
  return lines;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply"), names = args.includes("--names");
  const password = process.env.BOARD_API_KEY;
  if (!password) { console.error("BOARD_API_KEY is not set."); process.exit(1); }
  const sign = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: AUTOMATION_EMAIL, password, returnSecureToken: true }) });
  const token = (await sign.json()).idToken;
  if (!token) { console.error("Couldn't sign in as the board automation user."); process.exit(1); }
  const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const made = await fetch(`${BASE}/logoBackfills`, { method: "POST", headers: auth, body: JSON.stringify({ fields: { apply: { booleanValue: apply }, status: { stringValue: "queued" }, requestedAt: { timestampValue: new Date().toISOString() }, requestedByEmail: { stringValue: AUTOMATION_EMAIL } } }) });
  const doc = await made.json();
  if (!made.ok || !doc.name) { console.error(`Couldn't queue the run (HTTP ${made.status}): ${JSON.stringify(doc).slice(0, 300)}`); process.exit(1); }
  const id = doc.name.split("/").pop();
  console.log(`Queued logo backfill ${id} (${apply ? "apply" : "dry run"}). Waiting for it to finish…`);
  const until = Date.now() + WAIT_MS;
  let run = null;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 15000));
    const g = await fetch(`${BASE}/logoBackfills/${id}`, { headers: auth });
    if (!g.ok) continue;
    run = decode({ mapValue: { fields: (await g.json()).fields || {} } });
    if (run.status === "done" || run.status === "error") break;
  }
  if (!run || (run.status !== "done" && run.status !== "error")) { console.error(`Timed out waiting for logoBackfills/${id} (last status: ${run ? run.status : "none"}).`); process.exit(1); }
  for (const line of reportLines(run, { names })) console.log(line);
  process.exit(run.status === "done" ? 0 : 1);
}

if (require.main === module) main().catch((err) => { console.error(err && err.stack ? err.stack : err); process.exit(1); });
module.exports = { reportLines, decode };
