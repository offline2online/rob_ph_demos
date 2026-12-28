// The PH Website hand-over waits on the WordPress step (Deploy flow step 3d)
// — 0gJKMWVdgC90SQz86rCG, 14 Dec 2026. Drives the REAL
// reconcileDeployRequests over an in-memory Firestore:
//   - a PH Website click with no Deploy session flags each train ticket with
//     a WordPress side waiting-on-input ("WordPress side NOT applied: no
//     Deploy session ran…") and does NOT hand the train over, once the
//     automatic retries are used up (test/deploy-retry.test.js)
//     (JGOn4JkrP6FRwx8L93Q5, 14 Dec 2026: no desktop-prompt fallback);
//   - a session still beating in step 3d holds the train; at the 2-hour cap it
//     is refused and the note names the last ticket applied;
//   - processDeployTrain merges a PH Website train only when every ticket
//     with a WordPress side has a wordpressStep record for this click;
//   - a PH Website train with no WordPress-side ticket hands over as usual;
//   - another project's train hands over exactly as before, with no note;
//   - a click made while the pipeline is resuming the same release stays open
//     until its own Deploy session reports, and that report hands the release
//     over (23 Dec 2026).
// The ticket diffs come from a stubbed changedPathsOf. No network or credentials.
//
// Run with:  node test/wordpress-handover.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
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
      for (const k of mask) {
        // A dotted mask path (deployRoutine.status) sets one sub-field of a map, as Firestore does.
        const [top, sub] = k.split(".");
        if (sub) {
          const value = fields[top] && fields[top].mapValue && fields[top].mapValue.fields && fields[top].mapValue.fields[sub];
          const map = (doc[top] && doc[top].mapValue) ? doc[top] : (doc[top] = { mapValue: { fields: {} } });
          if (value) map.mapValue.fields[sub] = value; else delete map.mapValue.fields[sub];
        } else if (k in fields) doc[k] = fields[k]; else delete doc[k];
      }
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
  await test("no fire on a PH Website train: after 5 minutes each ticket with a WordPress side is flagged waiting-on-input and the train is NOT handed over", async () => {
    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: iso(NOW - 4 * MIN) }, CARDS);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    assert.notStrictEqual(project().trainReady, true, "still inside the 5-minute grace");
    assert.deepStrictEqual(notesOf("snip"), []);

    // Both automatic retries used (GLSHHTwOUCcuz7VshLUF; test/deploy-retry.test.js has the retries themselves).
    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: iso(NOW - 6 * MIN), deployRetry: { n: 2, lastAt: iso(NOW - 6 * MIN) } }, CARDS);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    const note = "WordPress side NOT applied: no Deploy session ran for this Deploy to Main click, so the train was not merged. Click Deploy to Main again to apply it.";
    assert.deepStrictEqual(notesOf("snip"), [note]);
    assert.ok(notesOf("elem").includes(note), "an Elementor edit named in the notes counts");
    assert.ok(notesOf("unknown").includes(note), "an unreadable diff fails open");
    assert.deepStrictEqual(notesOf("test"), [], "a test-only ticket has no WordPress side");
    for (const id of ["snip", "elem", "unknown"]) {
      assert.strictEqual(card(id).blocked.reason, "waiting-on-input", id);
      assert.strictEqual(card(id).blocked.kind, "wordpress-step", id);
      assert.strictEqual(card(id).blocked.note, note, id);
      assert.strictEqual(card(id).status, "ready-to-publish", `${id} stays Approved for Deployment`);
    }
    assert.strictEqual(card("test").blocked, undefined);
    assert.notStrictEqual(project().trainReady, true, "nothing merges without the WordPress side");
    assert.match(project().trainNote, /^Not merged: no Deploy Routine run was recorded/);
    assert.strictEqual(project().deployRefused.retry, true, "another click is what clears it, so it is still offered");
    assert.ok(project().deployRequestHandledAt, "the click is consumed, so the sweep does not repeat it");
    assert.ok(!/desktop prompt/i.test(JSON.stringify(docs.get(`${DOCS}/backlogItems/snip`))), "no desktop prompt anywhere on the card");
    // The next sweep leaves it alone.
    const before = JSON.stringify([...docs]);
    await auto.reconcileDeployRequests({ now: NOW + MIN, changedPathsOf });
    assert.strictEqual(JSON.stringify([...docs]), before);
  });

  await test("a code-only PH Website train (no ticket with a WordPress side) is handed over as usual, with no flag or note", async () => {
    const cards = [CARDS[2]];
    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: iso(NOW - 6 * MIN) }, cards);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    assert.strictEqual(project().trainReady, true, "nothing to wait for");
    assert.match(project().trainNote, /no ticket on this PH Website train has a WordPress side/);
    assert.ok(!/0 PH Website tickets/.test(project().trainNote));
    assert.strictEqual(card("test").blocked, undefined);
    assert.deepStrictEqual(notesOf("test"), []);
    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: iso(NOW - 125 * MIN),
      deployRoutine: { status: "in-progress", firedAt: iso(NOW - 121 * MIN), heartbeatAt: iso(NOW - 3 * MIN) } }, cards);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    assert.strictEqual(project().trainReady, true);
    assert.match(project().trainNote, /hard cap\) \(no ticket/, "the WordPress clause is dropped");
  });

  await test("a session beating in step 3d holds the train (heartbeat 10 min ago, fired 40 min ago)", async () => {
    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: iso(NOW - 41 * MIN),
      deployRoutine: { status: "in-progress", firedAt: iso(NOW - 40 * MIN), heartbeatAt: iso(NOW - 10 * MIN), lastAppliedItemId: "snip" } }, CARDS);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    assert.notStrictEqual(project().trainReady, true);
    assert.deepStrictEqual(notesOf("snip"), []);
  });

  await test("hard cap: fired over 2 hours ago with recent heartbeats is refused (not handed over), and the note names the last ticket applied", async () => {
    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: iso(NOW - 125 * MIN),
      deployRoutine: { status: "in-progress", firedAt: iso(NOW - 121 * MIN), heartbeatAt: iso(NOW - 3 * MIN), lastAppliedItemId: "snip" } }, CARDS);
    await auto.reconcileDeployRequests({ now: NOW, changedPathsOf });
    assert.notStrictEqual(project().trainReady, true);
    assert.match(project().trainNote, /^Not merged: .*hard cap/);
    const routine = project().deployRoutine;
    assert.strictEqual(routine.status, "error", "the Deploy to Main record stops spinning with the reason");
    assert.match(routine.errorMessage, /hard cap/);
    assert.ok(routine.firedAt, "firedAt is kept (sub-field write)");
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


  // ── processDeployTrain's WordPress gate (JGOn4JkrP6FRwx8L93Q5) ─────────
  const CLICK = iso(NOW - 30 * MIN);
  const appliedFor = (click) => ({ status: "applied", liveCheck: "passed", deployClickAt: new Date(Date.parse(click)), at: new Date(NOW - 5 * MIN), summary: "Snippet published; tour page shows the new copy" });

  await test("Deploy to Main on a PH Website train with no WordPress step recorded: not merged, tickets flagged waiting-on-input with the reason, still Approved", async () => {
    reset({ repoFolder: "ph-website", trainReady: true, deployNotifyRequestedAt: CLICK,
      deployRoutine: { status: "done", firedAt: iso(NOW - 29 * MIN), finishedAt: iso(NOW - 2 * MIN) } }, CARDS);
    await auto.processDeployTrain({ id: "P1", ...project() }, { changedPathsOf });
    assert.strictEqual(project().trainReady, false);
    assert.strictEqual(project().trainStatus, "idle");
    assert.match(project().trainNote, /^Not merged: the WordPress side is not recorded as applied/);
    assert.match(project().trainNote, /"Tour copy" \(no WordPress step was recorded for this deploy\)/);
    for (const id of ["snip", "elem", "unknown"]) {
      assert.strictEqual(card(id).status, "ready-to-publish", id);
      assert.strictEqual(card(id).blocked.reason, "waiting-on-input", id);
      assert.match(card(id).blocked.note, /^Not deployed: no WordPress step was recorded for this deploy/);
    }
    assert.strictEqual(card("test").blocked, undefined, "a test-only ticket is not gated");
    assert.strictEqual(project().deployRefused.retry, true, "no record for this click: clicking again is what clears it");
  });

  await test("an applied record from an EARLIER click does not let this one merge, and an unavailable MCP shows its exact error", async () => {
    const cards = CARDS.map((c) => ({ ...c }));
    cards[0].wordpressStep = appliedFor(iso(NOW - 3 * 24 * 60 * MIN));
    cards[1].wordpressStep = { status: "unavailable", error: "ph-wp-mcp: PH_WP_MCP_AUTH is not set in this session's environment", deployClickAt: new Date(Date.parse(CLICK)), at: new Date(NOW - MIN) };
    reset({ repoFolder: "ph-website", trainReady: true, deployNotifyRequestedAt: CLICK }, cards);
    await auto.processDeployTrain({ id: "P1", ...project() }, { changedPathsOf });
    assert.strictEqual(project().trainReady, false);
    assert.match(card("snip").blocked.note, /earlier Deploy to Main click/);
    assert.match(card("elem").blocked.note, /could not run: ph-wp-mcp: PH_WP_MCP_AUTH is not set/);
    // The same click would fail the same way: not offered until its flag is cleared (a1url1yfUzDeQ2TIRPyZ).
    const { deployWithheld } = require("../functions/card-state");
    const now = () => CARDS.map((c) => ({ ...card(c.id), id: c.id }));
    assert.match(deployWithheld(project(), now()).reason, /^Hero spacing: its WordPress step could not run/);
    assert.match(deployWithheld(project(), now()).action, /clear the flag on Hero spacing/);
    assert.strictEqual(deployWithheld(project(), now().map((c) => (c.id === "elem" ? { ...c, blocked: null } : c))), null);
  });

  await test("every WordPress-side ticket applied with live checks passed for this click: the gate passes and clears its earlier flags", async () => {
    const cards = CARDS.map((c) => ({ ...c, blocked: { reason: "waiting-on-input", kind: "wordpress-step", note: "Not deployed: …", setBy: "board-automation", setAt: iso(NOW - 20 * MIN) } }));
    for (const c of cards) c.wordpressStep = c.id === "test" ? undefined : appliedFor(CLICK);
    reset({ repoFolder: "ph-website", trainReady: true, deployNotifyRequestedAt: CLICK }, cards);
    const p = auto.fdoc(docs.get(`${DOCS}/projects/P1`));
    const onTrain = CARDS.map((c) => ({ ...card(c.id), id: c.id }));
    assert.strictEqual(await auto.wordpressGateAllowsMerge({ id: "P1", ...p }, onTrain, changedPathsOf), true);
    for (const c of CARDS) assert.strictEqual(card(c.id).blocked, null, `${c.id} flag cleared`);
  });

  await test("another project's train is never gated by the WordPress step", async () => {
    reset({ name: "Backlog Tracker & FAQs", repoFolder: "backlog-tracker", trainReady: true, deployNotifyRequestedAt: CLICK }, CARDS);
    const onTrain = CARDS.map((c) => ({ ...card(c.id), id: c.id }));
    assert.strictEqual(await auto.wordpressGateAllowsMerge({ id: "P1", ...project() }, onTrain, changedPathsOf), true);
    assert.strictEqual(card("snip").blocked, undefined);
  });

  // ── 23 Dec 2026: a click made while the release is resuming ─────────────
  // The real resume (resumeRedTrains → resumeConflictedTrain) needs a branch
  // that moved since the conflict, so it runs in a small repo of its own.
  const { execFileSync } = require("child_process");
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const origin = path.join(dir, "origin.git"), work = path.join(dir, "work");
  fs.mkdirSync(origin); fs.mkdirSync(work);
  git(origin, "init", "--bare", "--quiet");
  git(work, "init", "--quiet", "-b", "main");
  git(work, "commit", "--allow-empty", "--quiet", "-m", "base");
  git(work, "remote", "add", "origin", origin);
  git(work, "push", "--quiet", "origin", "main", "main:refs/heads/deploy/ph-website");

  const Z = (hms) => Date.parse(`2026-12-23T${hms}Z`);
  const FIRST = iso(Z("20:10:00.250"));
  // Firestore keeps microseconds, and the record copies the click exactly.
  const SECOND = "2026-12-23T21:02:52.123456Z";
  const set = (fields) => Object.assign(docs.get(`${DOCS}/projects/P1`), Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, enc(v)])));
  const stamped = () => Date.parse(project().deployRequestHandledAt);
  const recordFor = (click, ids) => { for (const id of ids) docs.get(`${DOCS}/backlogItems/${id}`).wordpressStep = enc({ status: "applied", liveCheck: "passed", deployClickAt: click, at: iso(Z("21:15:00")), summary: "ok" }); };
  const WP = ["snip", "elem", "unknown"];
  const read = () => ({ id: "P1", ...project() });
  // 21:02:48: the first click's deploy stopped on a conflict, now fixed.
  async function resumed() {
    reset({ repoFolder: "ph-website", trainStatus: "conflict", trainConflictAt: "old:old", deployNotifyRequestedAt: FIRST, deployRequestHandledAt: iso(Z("20:31:00")),
      deployRoutine: { status: "done", firedAt: iso(Z("20:10:03")), finishedAt: iso(Z("20:30:00")) } }, CARDS);
    recordFor(FIRST, WP);
    const cwd = process.cwd();
    process.chdir(work);
    try { await auto.resumeRedTrains(); } finally { process.chdir(cwd); }
    assert.strictEqual(project().trainReady, true, "resumed with no click");
    assert.strictEqual(project().trainStatus, "deploying");
  }
  const click = () => set({ deployNotifyRequestedAt: SECOND });
  const fired = () => set({ deployRoutine: { status: "in-progress", firedAt: iso(Z("21:02:55")), sessionUrl: "https://claude.ai/code/s2" } });
  // 21:16:47: the second click's session has applied everything and reports.
  async function sessionReportsAndReleaseGoesOn(sweepAt) {
    recordFor(SECOND, WP);
    set({ deployRoutine: { status: "done", firedAt: iso(Z("21:02:55")), finishedAt: iso(Z("21:16:47")), sessionUrl: "https://claude.ai/code/s2" } });
    assert.ok(require("../functions/train-lock").trainHandover(project(), Z("21:16:47")), "the report alone hands it over (onDeployRoutineSettled)");
    await auto.reconcileDeployRequests({ now: sweepAt, changedPathsOf });
    assert.strictEqual(project().trainReady, true, "handed over with no further click");
    assert.match(project().trainNote, /reported "done"/);
    // The next run finds this click's records and may merge, and uses it up.
    const onTrain = CARDS.map((c) => ({ ...card(c.id), id: c.id }));
    assert.strictEqual(await auto.wordpressGateAllowsMerge(read(), onTrain, changedPathsOf, sweepAt), true);
    assert.strictEqual(require("../functions/train-lock").consumedClickStamp(project(), sweepAt), iso(Date.parse(SECOND)));
  }
  function refusedQuietly() {
    assert.strictEqual(project().trainReady, false);
    assert.strictEqual(project().trainStatus, "idle");
    assert.match(project().trainNote, /^Not merged yet: .*No need to click\.$/);
    for (const id of WP) {
      assert.ok(!card(id).blocked, `${id} is not flagged: nobody has to do anything`);
      assert.deepStrictEqual(notesOf(id).filter((t) => /Not deployed/.test(t)), [], id);
    }
  }

  await test("23 Dec 2026 replayed, click before the run reads the project: the gate refusal leaves it open and its session's report hands the release over", async () => {
    await resumed();
    click(); fired();
    await auto.processDeployTrain(read(), { changedPathsOf, now: Z("21:02:56") });
    refusedQuietly();
    assert.strictEqual(project().deployRequestHandledAt, iso(Z("20:31:00")), "the click still with its own session is not consumed");
    // Every sweep until the report leaves it alone.
    await auto.reconcileDeployRequests({ now: Z("21:10:00"), changedPathsOf });
    assert.strictEqual(project().trainReady, false);
    await sessionReportsAndReleaseGoesOn(Z("21:17:00"));
  });

  await test("23 Dec 2026 replayed, the session not fired yet when the run starts: the click still stays open", async () => {
    await resumed();
    click();
    await auto.processDeployTrain(read(), { changedPathsOf, now: Z("21:02:54") });
    refusedQuietly();
    fired();
    await sessionReportsAndReleaseGoesOn(Z("21:17:00"));
  });

  await test("23 Dec 2026 replayed, click after the run read the project: only the earlier click is consumed", async () => {
    await resumed();
    set({ deployRequestHandledAt: null });
    const asRead = read();
    click(); fired();
    // Records from some other deploy, so the gate refuses for the first click.
    recordFor(iso(Z("09:00:00")), WP);
    await auto.processDeployTrain(asRead, { changedPathsOf, now: Z("21:02:56") });
    refusedQuietly();
    assert.strictEqual(project().deployRequestHandledAt, FIRST, "the click it read, stamped with its own time, not the clock");
    assert.strictEqual(project().deployNotifyRequestedAt, SECOND);
    await sessionReportsAndReleaseGoesOn(Z("21:17:00"));
  });

  await test("23 Dec 2026, the session reports while the resumed run still holds the train: the refusal leaves the click open and the next sweep hands over", async () => {
    await resumed();
    const asRead = read();
    click();
    const report = { status: "done", firedAt: iso(Z("21:02:55")), finishedAt: iso(Z("21:04:30")) };
    set({ deployRoutine: report });
    assert.strictEqual(require("../functions/train-lock").trainHandover(project(), Z("21:04:30")), null, "in flight: the report itself hands nothing over");
    recordFor(iso(Z("09:00:00")), WP); // what this run read of the tickets
    await auto.processDeployTrain(asRead, { changedPathsOf, now: Z("21:04:34") });
    refusedQuietly();
    await auto.reconcileDeployRequests({ now: Z("21:05:00"), changedPathsOf });
    assert.strictEqual(project().trainReady, true);
  });

  await test("that session reports an error, or dies: nothing merges and nothing waits for ever", async () => {
    await resumed();
    click(); fired();
    await auto.processDeployTrain(read(), { changedPathsOf, now: Z("21:02:56") });
    const refusedState = JSON.stringify([...docs]);
    set({ deployRoutine: { status: "error", firedAt: iso(Z("21:02:55")), finishedAt: iso(Z("21:16:47")), errorMessage: "a live check failed" } });
    await auto.reconcileDeployRequests({ now: Z("21:17:00"), changedPathsOf });
    assert.strictEqual(project().trainReady, false, "an error is never handed over");
    const asksForAClick = () => {
      assert.doesNotMatch(project().trainNote, /No need to click/);
      assert.match(project().trainNote, /^Not merged: .*Click Deploy to Main again/);
      assert.strictEqual(require("../functions/card-state").deployInFlight(project(), Z("21:28:00")), false, "the board takes a new click");
    };
    asksForAClick();
    // Only the waiting note is replaced.
    set({ trainNote: "Merge conflict in style.css" });
    await auto.reconcileDeployRequests({ now: Z("21:19:00"), changedPathsOf });
    assert.strictEqual(project().trainNote, "Merge conflict in style.css");
    // Never reports, and the two automatic retries are used: the 25-minute rule refuses it and flags the tickets, as before.
    docs.clear(); for (const [k, v] of JSON.parse(refusedState)) docs.set(k, v);
    set({ deployRetry: { n: 2, lastAt: SECOND } });
    await auto.reconcileDeployRequests({ now: Z("21:28:00"), changedPathsOf });
    assert.strictEqual(project().trainReady, false);
    assert.strictEqual(card("snip").blocked.kind, "wordpress-step");
    assert.strictEqual(stamped(), Date.parse(SECOND), "refused, so the click is consumed at its own time");
    asksForAClick();
  });

  await test("a click whose own session has reported is consumed by the run it armed: refused by the gate, it is never handed over again; a new click is", async () => {
    reset({ repoFolder: "ph-website", trainReady: true, deployNotifyRequestedAt: FIRST,
      deployRoutine: { status: "done", firedAt: iso(Z("20:10:03")), finishedAt: iso(Z("20:30:00")) } }, CARDS);
    await auto.processDeployTrain(read(), { changedPathsOf, now: Z("20:31:00") });
    assert.strictEqual(stamped(), Date.parse(FIRST));
    assert.strictEqual(card("snip").blocked.kind, "wordpress-step", "a real refusal flags the tickets");
    assert.match(project().trainNote, /Click Deploy to Main again/);
    const before = JSON.stringify([...docs]);
    await auto.reconcileDeployRequests({ now: Z("20:40:00"), changedPathsOf });
    await auto.reconcileDeployRequests({ now: Z("23:40:00"), changedPathsOf });
    assert.strictEqual(JSON.stringify([...docs]), before, "never handed over twice");
    // A new click after that refusal works.
    click(); fired();
    await sessionReportsAndReleaseGoesOn(Z("21:17:00"));
  });

  await test("a click made during the run is used up when the release ships, so its session's report cannot arm the next one", async () => {
    reset({ name: "Backlog Tracker & FAQs", repoFolder: "backlog-tracker", trainReady: true, deployNotifyRequestedAt: SECOND, deployRequestHandledAt: FIRST,
      deployRoutine: { status: "in-progress", firedAt: iso(Z("21:02:55")) } }, []); // everything on the train has shipped or gone
    await auto.processDeployTrain(read(), { now: Z("21:05:00") });
    assert.strictEqual(stamped(), Date.parse(SECOND));
    assert.strictEqual(project().trainReady, false);
    // A ticket is approved onto the next train; the old click's session reports.
    set({ trainLocked: true, deployRoutine: { status: "done", firedAt: iso(Z("21:02:55")), finishedAt: iso(Z("21:16:47")) } });
    await auto.reconcileDeployRequests({ now: Z("21:17:00"), changedPathsOf });
    assert.strictEqual(project().trainReady, false, "nobody clicked for that ticket");
  });

  await test("a click made while a silent session is being refused is not refused with it", async () => {
    reset({ repoFolder: "ph-website", deployNotifyRequestedAt: FIRST }, CARDS);
    // The click lands while the tickets' commits are being read.
    await auto.reconcileDeployRequests({ now: Z("20:16:00"), changedPathsOf: (item) => { click(); return PATHS[item.id]; } });
    assert.ok(!project().deployRequestHandledAt);
    assert.strictEqual(card("snip").blocked, undefined);
  });

  console.log(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length) {
    for (const [name, err] of failures) console.error(`--- ${name}\n${err && err.stack ? err.stack : err}\n`);
    process.exit(1);
  }
})();
