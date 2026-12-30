// Every re-run the automation starts is recorded on the card that owns the run,
// so a pass on re-run is never silent (FkMuViqe2fQqcKr7MmqU, finishing
// EzkqnlhTeSu1ma47qjXN / 00a68803). Drives the REAL ejectRedCulprits and
// reportTrainTestResults over several sweeps with a fake `gh` on PATH and an
// in-memory Firestore. No network or credentials.
//
// Run with:  node test/train-rerun-sweeps.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "train-rerun-sweeps-"));
const stateFile = path.join(dir, "state.json");
const logFile = path.join(dir, "reruns.log");
fs.writeFileSync(logFile, "");
fs.mkdirSync(path.join(dir, "bin"));
fs.writeFileSync(path.join(dir, "bin", "gh"), `#!/usr/bin/env node
const fs = require("fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const a = process.argv.slice(2);
const j = a.join(" ");
const out = (v) => process.stdout.write(typeof v === "string" ? v : JSON.stringify(v));
let m;
if (a[0] === "run" && a[1] === "rerun" && (st.refuse || []).includes(a[2])) { process.stderr.write("cannot be rerun"); process.exit(1); }
else if (a[0] === "run" && a[1] === "rerun") { fs.appendFileSync(${JSON.stringify(logFile)}, a[2] + "\\n"); out(""); }
else if (a[0] === "workflow") fs.appendFileSync(${JSON.stringify(logFile)}, "dispatched\\n");
else if ((m = j.match(/actions\\/runs\\/(\\d+)\\/attempts\\/(\\d+)/))) out((st.attempts || {})[m[1] + "/" + m[2]] || null);
else if (a[0] === "run" && a[1] === "list") { out(st.list[a[a.indexOf("--workflow") + 1]] || []); }
else if ((m = j.match(/branches\\/[^ ]+ /))) out(st.head);
else if ((m = j.match(/compare\\/main\\.\\.\\.[^ ]+/))) out(st.commits);
else if ((m = j.match(/compare\\/([0-9a-f]+)\\.\\.\\.([0-9a-f]+)/))) out(m[1] === m[2] ? { status: "identical", files: [] } : { status: "diverged", files: [] });
else if ((m = j.match(/actions\\/workflows\\/([^/]+)\\/runs\\?head_sha=([0-9a-f]+)/))) out(((st.bySha[m[1]] || {})[m[2]]) || []);
else if ((m = j.match(/commits\\/([0-9a-f]+)/))) out(a.includes("[.files[].filename]") ? ((st.files || {})[m[1]] || []) : "");
else out("");
`, { mode: 0o755 });
process.env.PATH = `${path.join(dir, "bin")}:${process.env.PATH}`;

const keyFile = path.join(dir, "sa.json");
const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
fs.writeFileSync(keyFile, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFile;

// In-memory Firestore: backlogItems as encoded field maps.
const docs = new Map();
let project = {}; // the train's project, as encoded fields
global.fetch = async (url, o = {}) => {
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  if (url.endsWith(":runQuery")) {
    return reply(200, [...docs].filter(([n]) => n.includes("/backlogItems/")).map(([name, fields]) => ({ document: { name, fields } })));
  }
  if (url.endsWith(":commit")) {
    for (const w of JSON.parse(o.body).writes) {
      const name = w.update ? w.update.name : w.transform.document;
      const doc = docs.get(name);
      if (!doc) return reply(404, {});
      if (w.update) for (const k of w.updateMask.fieldPaths) doc[k] = w.update.fields[k];
      for (const ft of (w.updateTransforms || w.transform.fieldTransforms || [])) {
        const have = (doc[ft.fieldPath] && doc[ft.fieldPath].arrayValue.values) || [];
        doc[ft.fieldPath] = { arrayValue: { values: (ft.removeAllFromArray ? have.filter((h) => !ft.removeAllFromArray.values.some((v) => JSON.stringify(v) === JSON.stringify(h))) : [...have, ...ft.appendMissingElements.values]) } };
      }
    }
    return reply(200, { writeResults: [{}] });
  }
  if (url.includes("/projects/") && !url.includes("/backlogItems/")) {
    if (o.method === "PATCH") Object.assign(project, JSON.parse(o.body).fields);
    return reply(200, { fields: project });
  }
  if ((o.method || "GET") === "PATCH") {
    const name = `projects/backlog-tracker-e4ed2/databases/(default)/documents/backlogItems/${url.split("/backlogItems/")[1].split("?")[0]}`;
    const doc = docs.get(name);
    for (const [k, v] of Object.entries(JSON.parse(o.body).fields)) doc[k] = v;
    return reply(200);
  }
  return reply(200);
};
const auto = require("../scripts/run-backlog-automation.js");

const WF = "firestore-rules-test.yml";
const LABEL = "console tests";
const sha = (c) => c.repeat(40);
const A = sha("a"), B = sha("b"), G = sha("9");
const enc = (v) => auto.tv(v);
function reset(cards, st) {
  docs.clear();
  project = {};
  for (const c of cards) {
    const { id, ...rest } = c;
    docs.set(`projects/backlog-tracker-e4ed2/databases/(default)/documents/backlogItems/${id}`,
      Object.fromEntries(Object.entries({ projectId: "P1", deployBranch: "deploy/x", ...rest }).map(([k, v]) => [k, enc(v)])));
  }
  fs.writeFileSync(stateFile, JSON.stringify({ list: {}, bySha: {}, commits: [], head: "", ...st }));
  fs.writeFileSync(logFile, "");
}
const setState = (patch) => fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, "utf8")), ...patch }));
const card = (id) => auto.fdoc(docs.get(`projects/backlog-tracker-e4ed2/databases/(default)/documents/backlogItems/${id}`));
const noteTexts = (id) => (card(id).notes || []).map((n) => n.text);
const reruns = () => fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean);
const mkRun = (id, headSha, attempt, status, conclusion) => ({ id, attempt, headSha, status, conclusion, url: `https://gh/run/${id}` });
// One automation sweep, in main()'s order.
async function sweep() { await auto.ejectRedCulprits(); await auto.reportTrainTestResults(); }
// A run list for the branch and the same runs by sha, newest first.
function runs(...rs) {
  const bySha = {};
  for (const r of rs) (bySha[r.headSha] = bySha[r.headSha] || []).push(r);
  setState({ list: { [WF]: rs.map((r) => ({ ...r, databaseId: r.id })) }, bySha: { [WF]: bySha } });
}

// A failure whose automatic re-run was cancelled (withEarlierAttempts' shape).
const unconfirmed = (id, headSha, cancelledAttempt) => ({ ...mkRun(id, headSha, 1, "completed", "failure"), cancelledAttempt });

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`ok - ${name}`); } catch (err) { failed++; console.error(`not ok - ${name}\n${err.stack}`); }
}
const rerunNotes = (id) => noteTexts(id).filter((t) => t.includes("Re-running it once"));
const flakyNotes = (id) => noteTexts(id).filter((t) => t.startsWith("Passed on re-run"));

(async () => {
  await test("(a) an approved card's own run: attempt 1 red, re-run, attempt 2 green — both notes and the key", async () => {
    reset([{ id: "c1", status: "ready-to-publish", deployCommit: A, deployCommits: [A] }],
      { head: A, commits: [{ sha: A, message: "Backlog item: c1" }] });
    runs(mkRun(100, A, 1, "completed", "failure"));
    await sweep();
    assert.deepStrictEqual(reruns(), ["100"]);
    assert.strictEqual(rerunNotes("c1").length, 1, noteTexts("c1").join("\n"));
    assert.ok(card("c1").trainTestReruns.includes(`${WF}@${A}:rerun:100`), JSON.stringify(card("c1").trainTestReruns));
    runs(mkRun(100, A, 2, "in_progress", ""));
    await sweep();
    assert.deepStrictEqual(reruns(), ["100"]);
    runs(mkRun(100, A, 2, "completed", "success"));
    await sweep();
    await sweep();
    assert.deepStrictEqual(reruns(), ["100"]);
    // One note per run (Flow 6/9): the re-run note became the flaky note.
    assert.strictEqual(rerunNotes("c1").length, 0, noteTexts("c1").join("\n"));
    assert.strictEqual(flakyNotes("c1").length, 1, noteTexts("c1").join("\n"));
    assert.strictEqual(noteTexts("c1").length, 1, noteTexts("c1").join("\n"));
    assert.ok(flakyNotes("c1")[0].includes(LABEL));
    assert.ok(card("c1").trainTestReruns.includes(`${WF}@${A}:flaky:100`));
    assert.strictEqual(card("c1").status, "ready-to-publish");
  });

  await test("(b) the same with an earlier card's run still in progress", async () => {
    reset([
      { id: "c1", status: "ready-for-testing", deployCommit: A, deployCommits: [A] },
      { id: "c2", status: "ready-to-publish", deployCommit: B, deployCommits: [B] },
    ], { head: B, commits: [{ sha: A, message: "Backlog item: c1" }, { sha: B, message: "Backlog item: c2" }] });
    runs(mkRun(200, B, 1, "completed", "failure"), mkRun(199, A, 1, "in_progress", ""));
    await sweep();
    assert.deepStrictEqual(reruns(), ["200"]);
    assert.strictEqual(rerunNotes("c2").length, 1, noteTexts("c2").join("\n"));
    assert.strictEqual(rerunNotes("c1").length, 0);
    runs(mkRun(200, B, 2, "completed", "success"), mkRun(199, A, 1, "in_progress", ""));
    await sweep();
    assert.strictEqual(flakyNotes("c2").length, 1, noteTexts("c2").join("\n"));
    assert.strictEqual(flakyNotes("c1").length, 0);
  });

  await test("a generated-only commit after a card counts as that card", async () => {
    reset([{ id: "c1", status: "ready-to-publish", deployCommit: A, deployCommits: [A] }],
      { head: G, commits: [{ sha: A, message: "Backlog item: c1" }, { sha: G, message: "Rebuild the hosted prototype" }],
        files: { [G]: ["dsp-integration/prototype/index.html"] } });
    runs(mkRun(300, G, 1, "completed", "failure"));
    await sweep();
    assert.deepStrictEqual(reruns(), ["300"]);
    assert.strictEqual(rerunNotes("c1").length, 1, noteTexts("c1").join("\n"));
    assert.ok(card("c1").trainTestReruns.includes(`${WF}@${G}:rerun:300`));
  });

  await test("(c) a failed run on an older sha that no longer speaks for the head is not re-run", async () => {
    reset([
      { id: "c1", status: "ready-to-publish", deployCommit: A, deployCommits: [A] },
      { id: "c2", status: "ready-for-testing", deployCommit: B, deployCommits: [B] },
    ], { head: B, commits: [{ sha: A, message: "Backlog item: c1" }, { sha: B, message: "Backlog item: c2" }] });
    // compare/A...B reports "diverged" in the fake: not generated-only, so the head moved on
    runs(mkRun(400, A, 1, "completed", "failure"));
    await sweep();
    assert.deepStrictEqual(reruns(), []);
    assert.strictEqual(rerunNotes("c1").length, 0);
  });

  await test("(d) a second run on the same sha that fails on attempt 1 is re-run once", async () => {
    reset([{ id: "c1", status: "ready-to-publish", deployCommit: A, deployCommits: [A] }],
      { head: A, commits: [{ sha: A, message: "Backlog item: c1" }] });
    runs(mkRun(500, A, 1, "completed", "failure"));
    await sweep();
    runs(mkRun(500, A, 2, "completed", "success"));
    await sweep();
    assert.deepStrictEqual(reruns(), ["500"]);
    // a separate run on the same sha, red on attempt 1
    runs(mkRun(501, A, 1, "completed", "failure"), mkRun(500, A, 2, "completed", "success"));
    await sweep();
    await sweep(); // lag: GitHub still shows attempt 1 — not re-run twice
    assert.deepStrictEqual(reruns(), ["500", "501"]);
    // One note per run (Flow 6/9): run 500's is now its flaky note, 501's is re-running.
    assert.strictEqual(rerunNotes("c1").length, 1, noteTexts("c1").join("\n"));
    assert.strictEqual(flakyNotes("c1").length, 1, noteTexts("c1").join("\n"));
    runs(mkRun(501, A, 2, "completed", "success"));
    await sweep();
    assert.strictEqual(flakyNotes("c1").length, 2, noteTexts("c1").join("\n"));
  });

  await test("an old-form :rerun key still counts, and still yields a flaky note", async () => {
    reset([{ id: "c1", status: "ready-to-publish", deployCommit: A, deployCommits: [A], trainTestReruns: [`${WF}@${A}:rerun`] }],
      { head: A, commits: [{ sha: A, message: "Backlog item: c1" }] });
    runs(mkRun(600, A, 1, "completed", "failure"));
    await sweep();
    assert.deepStrictEqual(reruns(), []);
    runs(mkRun(600, A, 2, "completed", "success"));
    await sweep();
    assert.strictEqual(flakyNotes("c1").length, 1);
    assert.ok(card("c1").trainTestReruns.includes(`${WF}@${A}:flaky`));
  });

  await test("a run no train card owns is re-run and says so", async () => {
    reset([{ id: "c1", status: "ready-for-testing", deployCommit: A, deployCommits: [A] }],
      { head: G, commits: [{ sha: A, message: "Backlog item: c1" }, { sha: G, message: "Merge branch 'main'" }] });
    runs(mkRun(700, G, 1, "completed", "failure"));
    await sweep();
    assert.deepStrictEqual(reruns(), ["700"]);
    assert.strictEqual(rerunNotes("c1").length, 0);
  });

  await test("a failure whose automatic re-run was cancelled is re-run again, not waited on for ever, and stands at the limit", async () => {
    const c = (keys) => reset([{ id: "c1", status: "ready-for-testing", deployCommit: A, deployCommits: [A], trainTestReruns: keys }],
      { head: A, commits: [{ sha: A, message: "Backlog item: c1" }] });
    c([`${WF}@${A}:rerun:801`]);
    runs(unconfirmed(801, A, 2));
    await sweep();
    assert.deepStrictEqual(reruns(), ["801"]);
    assert.ok(card("c1").trainTestReruns.includes(`${WF}@${A}:rerun:801:2`), JSON.stringify(card("c1").trainTestReruns));
    await sweep();
    assert.deepStrictEqual(reruns(), ["801"], "GitHub still shows attempt 2: wait");
    assert.strictEqual(card("c1").status, "ready-for-testing");
    c([`${WF}@${A}:rerun:802`, `${WF}@${A}:rerun:802:2`, `${WF}@${A}:rerun:802:3`]);
    runs(unconfirmed(802, A, 4));
    await sweep();
    assert.deepStrictEqual(reruns(), [], "three re-runs were cancelled: the failure stands");
  });

  await test("one run passed, a later one failed: its re-run reads running, cancelled it reads failed, and the gate's run agrees", async () => {
    reset([{ id: "c1", status: "ready-for-testing", deployCommit: A, deployCommits: [A],
      trainTest: { sha: A, state: "passed", since: "2026-12-29T20:00:00Z", workflows: [{ workflow: WF, label: LABEL, state: "passed", runUrl: "https://gh/run/900", since: "2026-12-29T20:00:00Z" }] } }],
      { head: A, commits: [{ sha: A, message: "Backlog item: c1" }], files: { [A]: ["backlog-tracker/x.js"] } });
    const at = (min) => new Date(Date.parse("2026-12-29T20:00:00Z") + min * 60000).toISOString();
    const pass = { ...mkRun(900, A, 1, "completed", "success"), startedAt: at(0) };
    const red = { ...mkRun(901, A, 1, "completed", "failure"), startedAt: at(30) };
    setState({ attempts: { "901/1": red } });
    const seen = async (second) => {
      runs(second, pass);
      await auto.recordCardTrainTests(); // a sweep's order: the chip, then the culprit scan and the branch readers
      await sweep();
      return [card("c1").trainTest.state, auto.trainRunVerdict(auto.readHeadRun(WF, "deploy/x", A)), reruns()];
    };
    assert.deepStrictEqual(await seen(red), ["failed", "rerun", ["901"]]);
    assert.deepStrictEqual(await seen({ ...red, attempt: 2, status: "in_progress", conclusion: null, startedAt: at(60) }), ["running", "running", ["901"]], "waited for, nothing started");
    assert.deepStrictEqual(await seen({ ...red, attempt: 2, conclusion: "cancelled", startedAt: at(60) }), ["failed", "rerun", ["901"]], "never passed");
    assert.ok(card("c1").trainTestReruns.includes(`${WF}@${A}:rerun:901:2`), "re-run again, within the limit");
    assert.deepStrictEqual((await seen({ ...red, attempt: 3, conclusion: "success", startedAt: at(90) })).slice(0, 2), ["passed", "passed"]);
  });

  // ── Every reader over one run list (sent back twice for readers that disagreed) ──
  const at = (min) => new Date(Date.parse("2026-12-29T20:00:00Z") + min * 60000).toISOString();
  const rec = (state, id, attempt = 1) => ({ sha: A, state, since: at(0), workflows: [{ workflow: WF, label: LABEL, state, runUrl: `https://gh/run/${id}`, since: at(0), attempt }] });
  // A run as GitHub shows it: only its newest attempt is listed, the ones before it are read one by one.
  const attemptsOf = (id, headSha, outcomes, from = 0) => {
    const all = outcomes.map((c, i) => ({ ...mkRun(id, headSha, i + 1, c ? "completed" : "in_progress", c), startedAt: at(from + i * 30) }));
    setState({ attempts: { ...JSON.parse(fs.readFileSync(stateFile, "utf8")).attempts, ...Object.fromEntries(all.map((r) => [`${id}/${r.attempt}`, r])) } });
    return all[all.length - 1];
  };
  // One whole run of the automation (a new process each time), then what each reader says.
  async function fullSweep(head = A) {
    if (auto.trainRunsRerunThisSweep) auto.trainRunsRerunThisSweep.clear();
    await auto.recordCardTrainTests();
    await sweep();
    const run = auto.readHeadRun(WF, "deploy/x", head);
    const gate = auto.trainTestGate([{ workflow: WF, label: LABEL, run, speaksForHead: run.headSha === head }]).state;
    const red = (auto.fdoc(project).trainTestsRed || {})["firestore-rules-test"];
    return { chip: card("c1").trainTest.state, gate, red: !!red };
  }
  const F = "failure", X = "cancelled";
  const KEPT = [`${WF}@${A}:rerun:801`, `${WF}@${A}:flaky:801`, `${WF}@${A}:triage:801:2`];
  const oneCard = (keys, trainTest = rec("failed", 801, 2)) => reset([{ id: "c1", status: "ready-for-testing", deployCommit: A, deployCommits: [A], trainTestReruns: keys, trainTest }],
    { head: A, commits: [{ sha: A, message: "Backlog item: c1" }], files: { [A]: ["backlog-tracker/x.js"] } });
  const toldWhatToDo = () => noteTexts("c1").filter((t) => /re-run was cancelled\.\nNext: /.test(t));
  const stays = () => { assert.strictEqual(card("c1").status, "ready-for-testing"); assert.ok(!card("c1").revertRequested, "not sent back"); };

  await test("a failure kept as an unrelated test: its cancelled re-run is re-run up to the limit, then one note, and it is never sent back", async () => {
    oneCard(KEPT);
    runs(attemptsOf(801, A, [F, F, null]));
    assert.deepStrictEqual(await fullSweep(), { chip: "running", gate: "pending", red: false });
    assert.deepStrictEqual([reruns(), card("c1").trainTestReruns], [[], KEPT], "waited for, nothing started");

    runs(attemptsOf(801, A, [F, F, X]));
    const seen = await fullSweep();
    assert.deepStrictEqual([seen.chip, seen.gate], ["failed", "red"]);
    assert.deepStrictEqual(reruns(), ["801"], "re-run in place, once");
    assert.ok(card("c1").trainTestReruns.includes(`${WF}@${A}:rerun:801:3`), JSON.stringify(card("c1").trainTestReruns));
    assert.ok(auto.rerunPending(card("c1")), "not a result to hand to a tester yet");
    await fullSweep();
    assert.deepStrictEqual(reruns(), ["801"], "GitHub still shows attempt 3: wait");

    runs(attemptsOf(801, A, [F, F, X, null]));
    assert.strictEqual((await fullSweep()).chip, "running");
    assert.deepStrictEqual(reruns(), ["801"]);

    runs(attemptsOf(801, A, [F, F, X, X]));
    for (let i = 0; i < 5; i++) {
      assert.deepStrictEqual(await fullSweep(), { chip: "failed", gate: "red", red: true });
      assert.strictEqual(toldWhatToDo().length, 1, noteTexts("c1").join("\n"));
    }
    assert.deepStrictEqual(reruns(), ["801"], "three re-runs in all");
    assert.deepStrictEqual(noteTexts("c1").filter((t) => /by itself/.test(t)), [], "nothing promises what will not happen");
    assert.ok(toldWhatToDo()[0].length <= 160, "stays on the card as written");
    assert.ok(!auto.rerunPending(card("c1")), "nothing more is coming");
    stays();

    const before = noteTexts("c1").length;
    runs(attemptsOf(801, A, [F, F, X, X, "success"])); // a person re-ran it
    assert.deepStrictEqual(await fullSweep(), { chip: "passed", gate: "green", red: false });
    await fullSweep();
    assert.strictEqual(noteTexts("c1").length, before, "no second note");
    stays();
  });

  await test("at the limit, a failure no finished re-run confirmed is held; one that failed twice and was not kept is sent back", async () => {
    oneCard([]);
    runs(attemptsOf(801, A, [F, X, X, X]));
    for (let i = 0; i < 3; i++) await fullSweep();
    assert.deepStrictEqual([reruns(), toldWhatToDo().length], [[], 1], noteTexts("c1").join("\n"));
    stays();
    oneCard([]);
    runs(attemptsOf(801, A, [F, F, X, X]));
    await fullSweep();
    assert.deepStrictEqual([card("c1").status, card("c1").revertRequested], ["backlog", true]);
  });

  await test("GitHub refuses the re-run of a kept failure: held and said once, and tried again", async () => {
    oneCard(KEPT);
    runs(attemptsOf(801, A, [F, F, X]));
    setState({ refuse: ["801"] });
    for (let i = 0; i < 3; i++) await fullSweep();
    assert.strictEqual(toldWhatToDo().length, 1, noteTexts("c1").join("\n"));
    stays();
    setState({ refuse: [] });
    await fullSweep();
    assert.deepStrictEqual(reruns(), ["801"]);
    runs(attemptsOf(801, A, [F, F, X, X]));
    for (let i = 0; i < 3; i++) await fullSweep();
    assert.deepStrictEqual([reruns(), toldWhatToDo().length], [["801"], 1], noteTexts("c1").join("\n"));
    stays();
  });

  await test("a cancelled re-run is not started again while another run is going on the commit", async () => {
    oneCard(KEPT);
    for (const status of ["in_progress", "queued", "pending"]) {
      runs({ ...mkRun(802, A, 1, status, null), startedAt: at(200) }, attemptsOf(801, A, [F, F, X]));
      assert.strictEqual((await fullSweep()).chip, "running");
    }
    assert.deepStrictEqual([reruns(), card("c1").trainTestReruns], [[], KEPT]);
  });

  const S = sha("5"), R = sha("7");
  const revertTrain = (above = []) => reset([
    { id: "c1", status: "ready-for-testing", deployCommit: A, deployCommits: [A], trainTest: rec("passed", 1) },
    ...above.map((sha_, i) => ({ id: `c${i + 2}`, status: "ready-for-testing", deployCommit: sha_, deployCommits: [sha_] })),
  ], { head: above.length ? above[above.length - 1] : R, files: Object.fromEntries([A, ...above].map((x) => [x, ["backlog-tracker/x.js"]])),
    commits: [{ sha: S, message: "Backlog item: s" }, { sha: A, message: "Backlog item: c1" }, { sha: R, message: `Revert "s"\n\nThis reverts commit ${S}.` },
      ...above.map((x, i) => ({ sha: x, message: `Backlog item: c${i + 2}` }))] });

  await test("a card that passed, then failed on the revert after it, reads failed for every reader", async () => {
    revertTrain();
    const pass = attemptsOf(1, A, ["success"]);
    runs(attemptsOf(2, R, [null], 60), pass);
    assert.deepStrictEqual(await fullSweep(R), { chip: "passed", gate: "pending", red: false });
    runs(attemptsOf(2, R, [F], 60), pass);
    const first = await fullSweep(R);
    assert.deepStrictEqual([first.chip, first.gate, reruns()], ["failed", "red", ["2"]], "the scan re-runs it, the card says why");
    assert.strictEqual(card("c1").trainTest.workflows[0].runUrl, "https://gh/run/2");
    runs(attemptsOf(2, R, [F, null], 60), pass);
    assert.deepStrictEqual([(await fullSweep(R)).chip, reruns()], ["running", ["2"]]);
    runs(attemptsOf(2, R, [F, F], 60), pass);
    assert.deepStrictEqual(await fullSweep(R), { chip: "failed", gate: "red", red: true });
    assert.strictEqual(card("c1").status, "backlog", "and the scan sends the same card back");
  });

  await test("a later pass further up the train keeps the card passed, for the scan too; once that change is reverted it does not", async () => {
    revertTrain([B]);
    runs(attemptsOf(3, B, ["success"], 90), attemptsOf(2, R, [F, F], 60), attemptsOf(1, A, ["success"]));
    assert.deepStrictEqual(await fullSweep(B), { chip: "passed", gate: "green", red: false });
    stays();
    // B's change, which had fixed it, is taken off: the red run speaks again.
    const st = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    const R2 = sha("8");
    docs.delete([...docs.keys()].find((k) => k.endsWith("/c2")));
    setState({ head: R2, commits: [...st.commits, { sha: R2, message: `Revert "c2"\n\nThis reverts commit ${B}.` }] });
    runs(attemptsOf(4, R2, [null], 120), attemptsOf(3, B, ["success"], 90), attemptsOf(2, R, [F, F], 60), attemptsOf(1, A, ["success"]));
    await fullSweep(R2);
    assert.deepStrictEqual([card("c1").trainTest.state, card("c1").status], ["failed", "backlog"]);
  });

  await test("a pass on a commit that is not the card's does not count", async () => {
    oneCard([], rec("running", 1));
    runs(attemptsOf(1, A, [X]), attemptsOf(2, sha("e"), ["success"], 60));
    assert.strictEqual((await fullSweep()).chip, "starting", "cancelled, so it is started again");
    assert.deepStrictEqual(reruns(), ["dispatched"]);
  });

  await test("only the revert's run was cancelled: the restart is on the revert's commit, not the card's stale one", async () => {
    revertTrain();
    docs.get([...docs.keys()][0]).trainTest = enc(rec("running", 2));
    runs(attemptsOf(2, R, [X], 60), attemptsOf(1, A, ["success"]));
    const calls = [];
    const gh = (a) => { calls.push(a.join(" ")); return ""; };
    const read = async (w, s_) => (JSON.parse(fs.readFileSync(stateFile, "utf8")).bySha[w] || {})[s_] || [];
    await auto.recordCardTrainTests(read, undefined, gh);
    assert.ok(calls.some((c) => c.includes(`ref=refs/heads/train-retest/${R.slice(0, 12)}`) && c.includes(`sha=${R}`)), calls.join("\n"));
    assert.ok(!calls.some((c) => c.includes(A)), "nothing started on a commit that cannot speak for the card");
    calls.length = 0;
    runs(attemptsOf(3, R, ["success"], 90), attemptsOf(2, R, [X], 60), attemptsOf(1, A, ["success"]));
    await auto.recordCardTrainTests(read, undefined, gh);
    assert.strictEqual(card("c1").trainTest.state, "passed");
    assert.ok(calls.some((c) => c.includes("DELETE") && c.includes(`train-retest/${R.slice(0, 12)}`)), "its branch is deleted");
  });

  await test("the other readers of a cancelled re-run: Staff Kanban loop, main's own check, flaky note", async () => {
    const r_ = (attempt, cancelledAttempt) => ({ ...mkRun(801, A, attempt, "completed", F), ...(cancelledAttempt ? { cancelledAttempt } : {}) });
    assert.deepStrictEqual([r_(2, 3), r_(1, 4), r_(2, 4), r_(2)].map(auto.healVerdict), ["running", "running", "failed", "failed"]);
    const onMain = (r) => auto.baseCheckAction({ workflow: WF, baseSha: A, baseRun: r, keys: [], nowMs: 0 }).act;
    assert.deepStrictEqual([r_(2, 3), r_(2, 4), r_(2)].map(onMain), ["rerun-base", "hold", "hold"]);
    const c = (...keys) => ({ deployCommit: A, trainTestReruns: keys.map((k) => `${WF}@${A}:${k}`) });
    const ok = mkRun(801, A, 4, "completed", "success");
    assert.strictEqual(auto.flakyPassKey(c("rerun:801:3"), WF, ok), `${WF}@${A}:flaky:801`);
    assert.strictEqual(auto.flakyPassKey(c("rerun:8011:3"), WF, ok), null, "another run");
    assert.deepStrictEqual([c("triage:801:2"), c("triage:8011:2"), c()].map((x) => auto.rerunsSpent(x, WF, r_(2, 4))), [true, false, false]);
    for (const t of auto.TRAIN_TEST_WORKFLOWS) {
      const [n] = auto.trainFailureNotes({ workflow: t.workflow, label: t.label, sha: A, url: "u", cards: [{ id: "c", deployCommit: A }], spent: true });
      assert.ok(n.text.length <= 160 && n.text.split("\n").length === 2, `${t.label}: ${n.text.length}`);
    }
  });

  await test("readHeadRun: under a generated-only head, a pass on the tested commit whose runs can't be read is still going", async () => {
    const row = { ...mkRun(1, A, 1, "completed", "success"), databaseId: 1 };
    const gh = (broken) => (a) => { if (a[0] === "run") return JSON.stringify([row]); if (a[1].includes(broken)) throw new Error("HTTP 502"); return JSON.stringify(a[1].includes(A) ? [row] : []); };
    assert.strictEqual(auto.trainRunVerdict(auto.readHeadRun(WF, "deploy/x", G, gh("none"))), "passed");
    assert.strictEqual(auto.trainRunVerdict(auto.readHeadRun(WF, "deploy/x", G, gh(A))), "running");
  });

  fs.rmSync(dir, { recursive: true, force: true });
  if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
  console.log("\nall passed");
})();
