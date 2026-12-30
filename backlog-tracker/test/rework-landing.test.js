// What a landing writes to the rework log (ticket 9ClIN7yjQo8UPfizcstf): the
// REAL processApplyPatch against a throwaway git repo and origin, a fake `gh`
// and an in-memory Firestore. A second arrivalFields spread in its card write
// once made every landing read "rebuilt"; only the write itself shows that.
// Plus the boardApi proxy, which bypasses the rules: it refuses a
// send-back without a cause too. No network or credentials.
//
// Run with:  node test/rework-landing.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");
const { execFileSync } = require("child_process");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rework-landing-"));
fs.mkdirSync(path.join(dir, "bin"));
fs.writeFileSync(path.join(dir, "bin", "gh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
process.env.PATH = `${path.join(dir, "bin")}:${process.env.PATH}`;
const keyFile = path.join(dir, "sa.json");
const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
fs.writeFileSync(keyFile, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFile;
for (const who of ["AUTHOR", "COMMITTER"]) { process.env[`GIT_${who}_NAME`] = "t"; process.env[`GIT_${who}_EMAIL`] = "t@example.com"; }

const auto = require("../scripts/run-backlog-automation.js");
const PROJECT = { name: "X", deployBranch: "deploy/x" };
const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const fields = (o) => auto.tv(o).mapValue.fields;
let card = {}; // what the card holds, as Firestore fields
let landings = []; // the writes that moved it to Ready for Testing
function write(f) { if (f.status && f.status.stringValue === "ready-for-testing") landings.push(f); Object.assign(card, f); }
async function firestore(url, o = {}) {
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  if (url.endsWith(":runQuery")) return reply(200, []);
  if (url.endsWith(":commit")) {
    for (const w of JSON.parse(o.body).writes) if (w.update && w.update.name.endsWith("/backlogItems/c1")) write(w.update.fields);
    return reply(200, { writeResults: [{}] });
  }
  if (/\/projects\/P1(\?|$)/.test(url)) return reply(200, { fields: fields(PROJECT) });
  if (o.method === "PATCH" && url.includes("/backlogItems/c1?")) write(JSON.parse(o.body).fields);
  return reply(200);
}

const work = path.join(dir, "work");
const git = (...a) => execFileSync("git", a, { cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const T0 = Date.now() - 60 * 60000; // sent back an hour ago
const T = (min) => new Date(T0 + min * 60000).toISOString();

// A ticket sent back once, handing over `content`: what its landing stored.
async function land(content, extra = {}) {
  const item = {
    title: "A ticket", desc: "x", type: "bug", projectId: "P1", status: "backlog", patchReady: true, notes: [],
    patchFiles: [{ path: "docs/a.txt", content }],
    testRound: 1, buildCount: 1, reworkMinutes: 0, sendBackCount: 1, countedSendBacks: 1,
    sendBacks: [{ at: T(0), by: "review", who: "ph-reviewer", category: "Code wrong", cause: "code-wrong", line: "x", counted: true }],
    ...extra,
  };
  card = fields(item);
  landings = [];
  await auto.processApplyPatch({ id: "c1", ...item });
  assert.strictEqual(landings.length, 1, "one landing write");
  const got = auto.fdoc(landings[0]);
  assert.strictEqual(got.sendBacks.length, 1);
  assert.strictEqual(got.sendBacks[0].minutes, 60, "from the send-back to landing again");
  assert.deepStrictEqual([got.testRound, got.buildCount, got.reworkMinutes], [2, 2, 60]);
  return got.sendBacks[0].action;
}

// functions/index.js under stubbed SDKs, as in train-lock-trigger.test.js.
function loadBoardApi() {
  const stubs = {
    "firebase-functions/v2/firestore": { onDocumentUpdated: (o, h) => h, onDocumentWritten: (o, h) => h },
    "firebase-functions/v2/https": { onRequest: (o, h) => h },
    "firebase-functions/params": { defineSecret: () => ({ value: () => "k" }) },
    "firebase-functions/logger": { info() {}, warn() {}, error() {}, debug() {} },
    "firebase-admin/app": { initializeApp: () => ({}) },
    "firebase-admin/firestore": { getFirestore: () => ({}), FieldValue: {} },
    "firebase-admin/auth": { getAuth: () => ({}) },
    "google-auth-library": { GoogleAuth: class { async getClient() { return { getAccessToken: async () => ({ token: "t" }) }; } } },
  };
  const load = Module._load;
  Module._load = function (request, ...rest) { return Object.prototype.hasOwnProperty.call(stubs, request) ? stubs[request] : load.call(this, request, ...rest); };
  try { return require("../functions/index.js").boardApi; } finally { Module._load = load; }
}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failed++; console.log(`FAIL  ${name}\n      ${err.stack}`); }
}

(async () => {
  const home = process.cwd();
  const realFetch = global.fetch;
  global.fetch = firestore;
  execFileSync("git", ["init", "--bare", "-q", "-b", "main", path.join(dir, "origin.git")]);
  execFileSync("git", ["init", "-q", "-b", "main", work]);
  git("remote", "add", "origin", path.join(dir, "origin.git"));
  fs.mkdirSync(path.join(work, "docs"));
  fs.writeFileSync(path.join(work, "docs/a.txt"), "one\n");
  git("add", "-A"); git("commit", "-qm", "initial"); git("push", "-q", "-u", "origin", "main");
  git("push", "-q", "origin", "main:deploy/x");
  process.chdir(work);

  await test("the landing write says rebuilt when a build session started since the send-back", async () => {
    assert.strictEqual(await land("one\ntwo\n", { lastFire: { at: T(5) } }), "rebuilt");
  });
  await test("the landing write says patched when none did", async () => {
    assert.strictEqual(await land("one\ntwo\nthree\n", { lastFire: { at: T(-5) } }), "patched");
  });
  await test("the landing write says resubmitted when the very same change is put back", async () => {
    git("fetch", "-q", "origin", "deploy/x"); git("checkout", "-q", "-B", "deploy/x", "origin/deploy/x");
    git("revert", "--no-edit", "HEAD"); git("push", "-q", "origin", "deploy/x");
    const revert = git("rev-parse", "HEAD");
    git("checkout", "-q", "main");
    assert.strictEqual(await land("one\ntwo\nthree\n", { lastFire: { at: T(5) }, revertedCommits: [revert] }), "resubmitted");
  });
  process.chdir(home);

  await test("boardApi refuses any send-back without a cause, naming them, and passes the rest on", async () => {
    const boardApi = loadBoardApi();
    const docs = "/v1/projects/backlog-tracker-e4ed2/databases/(default)/documents";
    const call = async (method, p, body) => {
      let sent = 0, status = 200, out;
      global.fetch = async () => { sent++; return reply(200); };
      const res = { status(s) { status = s; return res; }, set() { return res; }, json(b) { out = b; return res; }, send(b) { out = b; return res; } };
      await boardApi({ method, url: docs + p, body, get: (h) => (h === "x-board-key" ? "k" : "") }, res);
      return { sent, status, error: out && out.error };
    };
    const reason = (r) => ({ fields: fields({ lastFailureReason: r }) });
    const commit = (r) => ({ writes: [{ update: { name: `${docs.slice(4)}/backlogItems/c1`, ...reason(r) } }] });
    const { CAUSE_KEYS } = require("../functions/rework-log.js");
    for (const r of [{ action: "review-kickback", text: "x" }, { action: "review-kickback", cause: "bad" }, { action: "failed-testing" }, { text: "x" }]) {
      for (const [method, p, body] of [["PATCH", "/backlogItems/c1", reason(r)], ["POST", ":commit", commit(r)]]) {
        const got = await call(method, p, body);
        assert.deepStrictEqual([got.status, got.sent], [400, 0], `${method} ${JSON.stringify(r)}`);
        for (const c of CAUSE_KEYS) assert.ok(got.error.includes(c), c);
      }
    }
    const ok = { action: "review-kickback", cause: "docs-wrong" };
    for (const [method, p, body] of [["PATCH", "/backlogItems/c1", reason(ok)], ["POST", ":commit", commit(ok)], ["PATCH", "/backlogItems/c1", reason({ action: "failed-testing", cause: "ticket-unclear" })], ["PATCH", "/backlogItems/c1", reason(null)], ["GET", "/backlogItems/c1", undefined]]) {
      assert.deepStrictEqual(await call(method, p, body).then((g) => [g.status, g.sent]), [200, 1], `${method} ${p}`);
    }
    // Sent back with no reason at all: where the ticket is now decides.
    let was = "ready-for-testing", reads = [], sent = 0;
    const move = async (method, p, body) => {
      reads = []; sent = 0;
      let status = 200, error;
      global.fetch = async (url, o = {}) => {
        if (o.method) { sent++; return reply(200); }
        reads.push(String(url).split("/documents")[1]);
        return was === 404 || was === 500 ? reply(was) : reply(200, { fields: was ? { status: { stringValue: was } } : {} });
      };
      const res = { status(s) { status = s; return res; }, set() { return res; }, json(b) { error = b.error; return res; }, send() { return res; } };
      await boardApi({ method, url: docs + p, body, get: (h) => (h === "x-board-key" ? "k" : "") }, res);
      return { status, sent, reads, error };
    };
    const to = (status, more = {}) => ({ fields: fields({ status, revertRequested: true, ...more }) });
    const mask = (...f) => `/backlogItems/c1?${f.map((x) => `updateMask.fieldPaths=${x}`).join("&")}`;
    const viaCommit = (d, ...f) => ({ writes: [{ update: { name: `${docs.slice(4)}/backlogItems/c1`, ...d }, updateMask: { fieldPaths: f } }] });
    const cause = { lastFailureReason: { cause: "code-wrong", text: "x" } };
    for (was of ["ready-for-testing", "ready-to-publish"]) {
      for (const [method, p, body] of [
        ["PATCH", mask("status", "revertRequested"), to("backlog")],
        ["POST", ":commit", viaCommit(to("backlog"), "status", "revertRequested")],
        ["PATCH", mask("status"), { fields: {} }],
        ["PATCH", mask("status"), to("backlog", cause)], // the cause is not in the mask, so it is not written
      ]) {
        const got = await move(method, p, body);
        assert.deepStrictEqual([got.status, got.sent, got.reads], [400, 0, ["/backlogItems/c1?mask.fieldPaths=status"]], `${was} ${method} ${p}`);
        assert.match(got.error, /ticket-unclear/);
      }
      const named = await move("PATCH", mask("status", "lastFailureReason"), to("backlog", cause));
      assert.deepStrictEqual([named.status, named.sent, named.reads.length], [200, 1, 0], "with a cause it goes through, unread");
    }
    for (was of ["backlog", "published-live", 404]) assert.deepStrictEqual(await move("PATCH", mask("status"), to("backlog")).then((g) => [g.status, g.sent]), [200, 1], `from ${was} it is no send-back`);
    was = 500;
    assert.deepStrictEqual(await move("PATCH", mask("status"), to("backlog")).then((g) => [g.status, g.sent]), [502, 0], "not passed on when that could not be read");
    was = "ready-for-testing";
    for (const [p, body] of [[mask("status"), to("ready-to-publish")], [mask("testSummary"), to("backlog")], ["/backlogItems/c1/context/state", to("backlog")]]) {
      assert.deepStrictEqual(await move("PATCH", p, body).then((g) => [g.status, g.sent, g.reads.length]), [200, 1, 0], p);
    }
  });

  global.fetch = realFetch;
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`rework-landing: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();
