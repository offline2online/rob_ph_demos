#!/usr/bin/env node
// The walkthrough brands asked for on 4 Dec 2026 (ticket uZLpuqwUUL1EsMjiglyQ;
// REQUIREMENTS.md → "Walkthrough brand logo"), set from a runner as part of that
// ticket's release:
//   • Yum! Brands (prospects/yumbrands, and its lead) -> KFC, its logos captured
//     to the Company logo standard from KFC's own site, then public sources;
//   • CP Group (prospects/cpgroup, and its lead) -> 7-Eleven, its logos copied
//     from the 7-Eleven lead once that record's logo set is complete (when it is
//     not, 7-Eleven's own logos are captured to the standard first);
//   • "KFC" / kfc.com and "CP All" / cpall.co.th added as alternative names and
//     email domains of the two groups (never "7-Eleven" for CP Group).
// A brand whose logos can't be found to the standard is left unset, and the
// report says so: no logo that fails the standard is stored.
//
// Queues a run in walkthroughBrandRuns/{runId}; the walkthroughBrandRunOnWrite
// function does the work where the image library and the logo storage are
// (functions/lead-enrich.js runBrandItem), and this script waits for its report.
// Dry by default: a dry run checks the candidates and reports, writing nothing.
//
//   BOARD_API_KEY=… node backlog-tracker/scripts/walkthrough-brands.js            # dry run
//   BOARD_API_KEY=… node backlog-tracker/scripts/walkthrough-brands.js --apply    # for real
//
// Prints, for each company, what was (or would be) set, every file it ended up
// with and where each came from. Exit 1 when the run fails, times out, or an
// item errors.
"use strict";
const { decode } = require("./logo-backfill");

const API_KEY = "AIzaSyDzG5MzavLWyKU7NXfTPskuWbFYFlc5W3g";
const AUTOMATION_EMAIL = "board-automation@backlog-tracker-e4ed2.firebaseapp.com";
const BASE = "https://firestore.googleapis.com/v1/projects/backlog-tracker-e4ed2/databases/(default)/documents";
const WAIT_MS = 20 * 60 * 1000;

// The two brands the account owner asked for (4 Dec 2026).
// `matching` adds alternative names and email domains (REQUIREMENTS.md → "Walkthrough
// logo lookup"), so a visitor from the brand still matches the group. Never "7-Eleven"
// for CP Group: 7-Eleven has its own records, and a visitor typing 7-Eleven matches those.
const ITEMS = [
  { collection: "prospects", id: "yumbrands", brand: { name: "KFC", website: "https://www.kfc.com" }, matching: { altNames: ["KFC"], emailDomains: ["kfc.com"] } },
  { collection: "prospects", id: "cpgroup", brand: { name: "7-Eleven", website: "https://www.7-eleven.com" }, copyFrom: { collection: "leads", id: "OUtX4F7DebLcK1m4jQ9X" }, matching: { altNames: ["CP All"], emailDomains: ["cpall.co.th"] } },
];

// A plain value as a Firestore REST value.
function encode(v) {
  if (v == null) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)])) } };
}

const RESULT = {
  set: "SET", "left-unset": "LEFT UNSET", error: "ERROR",
  "would-set": "would be set", "would-leave-unset": "would be LEFT UNSET",
};
// The report, as lines a person reads (pure: test/walkthrough-brand.test.js).
function reportLines(run) {
  const lines = [`Walkthrough brands ${run && run.apply ? "(applied)" : "(dry run: nothing was changed)"}: ${run ? run.status : "unknown"}`];
  for (const r of (run && Array.isArray(run.results) ? run.results : [])) {
    lines.push(`${r.company || `${r.collection}/${r.id}`} -> ${r.brand}: ${RESULT[r.result] || r.result}${r.status ? ` (logos ${r.status})` : ""}`);
    if (r.message) lines.push(`  ${r.message}`);
    if (r.matching) lines.push(`  Matching: ${r.matching.applied ? "added" : "would add"} alternative names [${(r.matching.altNames || []).join(", ")}], email domains [${(r.matching.emailDomains || []).join(", ")}]${(r.matching.altNames || []).length || (r.matching.emailDomains || []).length ? "" : " (already there)"}.`);
    if (r.source) lines.push(`  Source record: ${r.source.name} (${r.source.collection}/${r.source.id}), logos ${r.sourceStatusBefore || "?"} before${r.sourceStatus && r.sourceStatus !== r.sourceStatusBefore ? `, ${r.sourceStatus} after capturing them to the standard` : ""}.`);
    if (r.sourceCapture && r.sourceCapture.files) for (const [slot, f] of Object.entries(r.sourceCapture.files)) lines.push(`    ${r.source ? r.source.name : "source"} ${slot}: ${f.url ? `${f.url} (from ${f.source})` : `none (${f.why})`}`);
    if (r.files) for (const [slot, f] of Object.entries(r.files)) lines.push(`  ${slot}: ${f.url ? `${f.url} (from ${f.source})` : `none (${f.why})`}`);
  }
  if (run && run.error) lines.push(`Error: ${run.error}`);
  return lines;
}
const failed = (run) => !run || run.status !== "done" || (run.results || []).some((r) => r.result === "error");

async function main() {
  const apply = process.argv.slice(2).includes("--apply");
  const password = process.env.BOARD_API_KEY;
  if (!password) { console.error("BOARD_API_KEY is not set."); process.exit(1); }
  const sign = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: AUTOMATION_EMAIL, password, returnSecureToken: true }) });
  const token = (await sign.json()).idToken;
  if (!token) { console.error("Couldn't sign in as the board automation user."); process.exit(1); }
  const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const fields = { apply: encode(apply), status: encode("queued"), items: encode(ITEMS), requestedAt: { timestampValue: new Date().toISOString() }, requestedByEmail: encode(AUTOMATION_EMAIL) };
  const made = await fetch(`${BASE}/walkthroughBrandRuns`, { method: "POST", headers: auth, body: JSON.stringify({ fields }) });
  const doc = await made.json();
  if (!made.ok || !doc.name) { console.error(`Couldn't queue the run (HTTP ${made.status}): ${JSON.stringify(doc).slice(0, 300)}`); process.exit(1); }
  const id = doc.name.split("/").pop();
  console.log(`Queued walkthrough brands run ${id} (${apply ? "apply" : "dry run"}). Waiting for it to finish…`);
  const until = Date.now() + WAIT_MS;
  let run = null;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 10000));
    const g = await fetch(`${BASE}/walkthroughBrandRuns/${id}`, { headers: auth });
    if (!g.ok) continue;
    run = decode({ mapValue: { fields: (await g.json()).fields || {} } });
    if (run.status === "done" || run.status === "error") break;
  }
  if (!run || (run.status !== "done" && run.status !== "error")) { console.error(`Timed out waiting for walkthroughBrandRuns/${id} (last status: ${run ? run.status : "none"}).`); process.exit(1); }
  for (const line of reportLines(run)) console.log(line);
  process.exit(failed(run) ? 1 : 0);
}

if (require.main === module) main().catch((err) => { console.error(err && err.stack ? err.stack : err); process.exit(1); });
module.exports = { ITEMS, encode, reportLines, failed };
