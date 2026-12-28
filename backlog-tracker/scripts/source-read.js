#!/usr/bin/env node
"use strict";
// Reads vendor pages for a session whose own network settings refuse them
// (functions/source-pages.js; MCP.md → "Reading a source page"). It asks through
// Firestore, which every cloud session reaches, and the server reads the page.
//
//   BOARD_TOKEN="$IDTOKEN" node backlog-tracker/scripts/source-read.js <url> [<url> …]
//     prints one JSON object per address: {url, outcome, status, finalUrl, title, text, reason}
//   … --check    leaves out the text: does each address exist, and can it be read?
//
// BOARD_TOKEN is the board automation user's ID token (ROUTINE_INSTRUCTIONS.md →
// "Board access"). Exit 0 only when every page was read: a page nobody read
// supports nothing.
const crypto = require("crypto");
const BASE = "https://firestore.googleapis.com/v1/projects/backlog-tracker-e4ed2/databases/(default)/documents/sourceReads";
const WAIT_MS = 90 * 1000;
const EVERY_MS = 2000;

async function readThroughBoard(url, { token, fetch: call = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)), waitMs = WAIT_MS } = {}) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const id = crypto.randomBytes(12).toString("hex");
  const asked = await call(`${BASE}?documentId=${id}`, { method: "POST", headers, body: JSON.stringify({ fields: { url: { stringValue: url } } }) });
  if (!asked.ok) throw new Error(`the board refused the request (${asked.status}): ${(await asked.text()).slice(0, 300)}`);
  try {
    for (let waited = 0; waited < waitMs; waited += EVERY_MS) {
      await wait(EVERY_MS);
      const res = await call(`${BASE}/${id}`, { headers });
      if (!res.ok) continue;
      const result = ((await res.json()).fields || {}).result;
      if (!result) continue;
      const f = result.mapValue.fields;
      const value = (k) => (f[k] ? f[k].stringValue ?? Number(f[k].integerValue ?? 0) : "");
      return Object.fromEntries(["url", "outcome", "status", "finalUrl", "title", "text", "reason"].map((k) => [k, value(k)]));
    }
    return { url, outcome: "unread", status: 0, finalUrl: "", title: "", text: "", reason: "the board did not answer in time" };
  } finally {
    await call(`${BASE}/${id}`, { method: "DELETE", headers }).catch(() => {});
  }
}

async function main(argv) {
  const urls = argv.filter((a) => !a.startsWith("--"));
  const token = process.env.BOARD_TOKEN;
  if (!urls.length || !token) {
    console.error('usage: BOARD_TOKEN="$IDTOKEN" node backlog-tracker/scripts/source-read.js [--check] <url> [<url> …]');
    return 2;
  }
  let all = true;
  for (const url of urls) {
    const { text, ...page } = await readThroughBoard(url, { token });
    if (page.outcome !== "read") all = false;
    console.log(JSON.stringify(argv.includes("--check") ? page : { ...page, text }));
  }
  return all ? 0 : 1;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => { console.error(err.message); process.exitCode = 1; });
module.exports = { readThroughBoard };
