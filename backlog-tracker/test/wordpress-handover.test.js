// The PH Website hand-over waits on the WordPress step (Deploy flow step 3d)
// — 0gJKMWVdgC90SQz86rCG, 14 Dec 2026. Drives the REAL
// reconcileDeployRequests over an in-memory Firestore:
//   - a PH Website click with no Deploy session notes each train ticket with
//     a WordPress side ("WordPress side NOT applied: no Deploy session ran…")
//     and then hands the train over, so the code still ships;
//   - a session still beating in step 3d holds the train; at the 2-hour cap it
//     is handed over and the note names the last ticket applied;
//   - another project's train hands over exactly as before, with no note.
// The ticket diffs come from a stubbed changedPathsOf. No network or credentials.
//
// Run with:  node test/wordpress-handover.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wp-handover-"));
const keyFile = path.join(dir, "sa.json");
const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
fs.writeFileSync(keyFile, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFile;

const DOCS = "projects/backlog-tracker-e4ed2/databases/(default)/documents";
const docs = new Map();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
global.fetch = async (url, o = {}) => {
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  if (url.endsWith(":runQuery")) {
    const q = JSON.parse(o.body).structuredQuery;
    const coll = q.from[0].collectionId;
    return reply(200, [...docs].filter(([n]) => n.includes(`/${coll}/`)).map(([name, fields]) => ({ document: { name, fields } })));
  }
  if (url.endsWith(":commit")) {
    for (const w of JSON.parse(o.body).writes) {
      const name = w.update ? w.update.name : w.transform.document;
      const doc = docs.get(name);
      if (!doc) return reply(404, {});
      if (w.update) for (const k of w.updateMask.fieldPaths) doc[k] = w.update.fields[k];
      for (const ft of (w.updateTransforms || w.transform.fieldTransforms || [])) {
        const have = (doc[ft.fieldPath] && doc[ft.fieldPath].arrayValue.values) || [];
        if (ft.removeAllFromArray) doc[ft.fieldPath] = { arrayValue: { values: have.filter((h) => !ft.removeAllFromArray.values.some((v) => same(v, h))) } };
        else doc[ft.fieldPath] = { arrayValue: { values: [...have, ...ft.appendMissingElements.values.filter((v) => !have.some((h) => same(v, h)))] } };
      }
    }
    return reply(200, { writeResults: [{}] });
  }
  const rel = url.startsWith(`https://firestore.googleapis.com/v1/${DOCS}/`) ? url.slice(`https://firestore.googleapis.com/v1/${DOCS}/`.length).split("?")[0] : null;
  if (rel && /^(projects|backlogItems)\/[^/]+$/.test(rel)) {
    const name = `${DOCS}/${rel}`;
    if ((o.method || "GET") === "GET") return docs.has(name) ? reply(200, { name, fields: docs.get(name) }) : reply(404, {});
    if (o.method === "PATCH") {
      const doc = docs.get(name) || {};
      const fields = JSON.parse(o.body).fields || {};
      const mask = [...url.matchAll(/updateMask\.fieldPaths=([^&]+)/g)].map((m) => decodeURIComponent(m[1]));
      for (const k of mask) { if (k in fields) doc[k] = fields[k]; else delete doc[k]; }
      docs.set(name, doc);
      return reply(200, { name, fields: doc });
    }
  }
  return reply(200, {});
};
const auto = require("../scripts/run-backlog-automation.js");

const MIN = 60 * 1000;
const NOW = Date.parse("2026-12-14T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const enc = (v) => auto.tv(v);
function reset(project, cards) {
  docs.clear();
  docs.set(`${DOCS}/projects/P1`, Object.fromEntries(Object.entries({ name: "PH Website", deployBranch: "deploy/ph-website", trainLocked: true, trainStatus: "idle", trainReady: false, ...project }).map(([k, v]) => [k, enc(v)])));
  for (const c of cards) {
    const { id, ...rest } = c;
    docs.set(`${DOCS}/backlogItems/${id}`, Object.fromEntries(Object.entries({ projectId: "P1", status: "ready-to-publish", ...rest }).map(([k, v]) => [k, enc(v)])));
  }
}
const card = (id) => auto.fdoc(docs.get(`${DOCS}/backlogItems/${id}`));
const project = () => auto.fdoc(docs.get(`${DOCS}/projects/P1`));
const notesOf = (id) => (card(id).notes || []).map((n) => n.text);

// The train: a snippet change, an Elementor-only change (named in its notes),
// a test-only change, and a ticket whose diff git could not read.
const CARDS = [
  { id: "snip", title: "Tour copy", deployCommit: "a".repeat(40) },
  { id: "elem", title: "Hero spacing", deployCommit: "b".repeat(40), notes: [{ author: "claude", text: "Deploy recipe: Elementor edit on the home page hero", at: iso(NOW - 99 * MIN) }] },
  { id: "test", title: "Tidy the tour test", desc: "Test-only change", deployCommit: "c".repeat(40) },
  { id: "unknown", title: "Footer year", deployCommit: "d".repeat(40) },
];
const PATHS = {
  snip: ["ph-website/snippets/ph-tour/tour.php"],
  elem: ["ph-website/README.md"],
  test: ["ph-website/tests/tour.test.mjs"],
  unknown: null,
};
const changedPathsOf = (item) => PATHS[item.id];

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push([name, err]); console.log(`  FAIL ${name}`); }
}

(async () => {
  await test("no fire on a PH Website train: after 5 minutes each ticket with a WordPress side gets the NOT applied note, then the train is handed over", async () => {
    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: iso(NOW - 4 * MIN) }, CARDS);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    assert.notStrictEqual(project().trainReady, true, "still inside the 5-minute grace");
    assert.deepStrictEqual(notesOf("snip"), []);

    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: iso(NOW - 6 * MIN) }, CARDS);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    const note = "WordPress side NOT applied: no Deploy session ran. Run the desktop prompt or redeploy.";
    assert.deepStrictEqual(notesOf("snip"), [note]);
    assert.ok(notesOf("elem").includes(note), "an Elementor edit named in the notes counts");
    assert.ok(notesOf("unknown").includes(note), "an unreadable diff fails open");
    assert.deepStrictEqual(notesOf("test"), [], "a test-only ticket has no WordPress side");
    assert.strictEqual(project().trainReady, true, "the code still ships");
    assert.match(project().trainNote, /no Deploy Routine run was recorded/);
  });

  await test("a session beating in step 3d holds the train (heartbeat 10 min ago, fired 40 min ago)", async () => {
    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: iso(NOW - 41 * MIN),
      deployRoutine: { status: "in-progress", firedAt: iso(NOW - 40 * MIN), heartbeatAt: iso(NOW - 10 * MIN), lastAppliedItemId: "snip" } }, CARDS);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    assert.notStrictEqual(project().trainReady, true);
    assert.deepStrictEqual(notesOf("snip"), []);
  });

  await test("hard cap: fired over 2 hours ago with recent heartbeats is handed over, and the note names the last ticket applied", async () => {
    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: iso(NOW - 125 * MIN),
      deployRoutine: { status: "in-progress", firedAt: iso(NOW - 121 * MIN), heartbeatAt: iso(NOW - 3 * MIN), lastAppliedItemId: "snip" } }, CARDS);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    assert.strictEqual(project().trainReady, true);
    assert.match(project().trainNote, /hard cap/);
    const note = notesOf("elem").pop();
    assert.match(note, /^WordPress step may be incomplete/);
    assert.match(note, /Last ticket applied: "Tour copy" \(snip\)/);
    assert.deepStrictEqual(notesOf("test"), []);
  });

  await test("another project's train with no heartbeat hands over at 25 minutes, unchanged, with no card note", async () => {
    const cards = CARDS.map((c) => ({ ...c }));
    reset({ name: "Backlog Tracker & FAQs", repoFolder: "backlog-tracker", deployBranch: "deploy/backlog-tracker-faqs", deployNotifyRequestedAt: iso(NOW - 27 * MIN),
      deployRoutine: { status: "in-progress", firedAt: iso(NOW - 24 * MIN) } }, cards);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    assert.notStrictEqual(project().trainReady, true, "24 minutes after the fire: not yet");
    reset({ name: "Backlog Tracker & FAQs", repoFolder: "backlog-tracker", deployBranch: "deploy/backlog-tracker-faqs", deployNotifyRequestedAt: iso(NOW - 27 * MIN),
      deployRoutine: { status: "in-progress", firedAt: iso(NOW - 26 * MIN) } }, cards);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    assert.strictEqual(project().trainReady, true);
    assert.match(project().trainNote, /never reported back/);
    for (const c of cards) assert.deepStrictEqual(notesOf(c.id).filter((t) => /WordPress/.test(t)), [], `${c.id} gets no WordPress note`);
  });

  console.log(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length) {
    for (const [name, err] of failures) console.error(`--- ${name}\n${err && err.stack ? err.stack : err}\n`);
    process.exit(1);
  }
})();
