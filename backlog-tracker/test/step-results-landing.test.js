// A patch lands only with a result for every numbered Test step (ticket
// AgNn0g84LnDjT35oudKF): the REAL processApplyPatch against a throwaway git repo and
// origin, a fake `gh` and an in-memory Firestore, as in rework-landing.test.js.
// (The advisor putting the same change back, which has no results: triage-flow.test.js.)
// No network or credentials. Run with:  node test/step-results-landing.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");
const { execFileSync } = require("child_process");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "step-results-landing-"));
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
let said = ""; // the notes appended to it
let card = {}; // what the card holds, as Firestore fields
let landings = []; // the writes that moved it to Ready for Testing
function write(f) { if (f.status && f.status.stringValue === "ready-for-testing") landings.push(f); Object.assign(card, f); }
async function firestore(url, o = {}) {
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  if (url.endsWith(":runQuery")) return reply(200, []);
  if (url.endsWith(":commit")) {
    for (const w of JSON.parse(o.body).writes) if (w.update && w.update.name.endsWith("/backlogItems/c1")) write(w.update.fields);
    said += (o.body.match(/"text":\{"stringValue":"(?:[^"\\]|\\.)*"/g) || []).join("\n");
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

  const desc = "## Outcome\nThe list shows what was sent.\n\n## Test steps\n" + [1, 2, 3, 4, 5].map((n) => `${n}. Send it ${n} times: the list shows ${n} rows.`).join("\n") + "\n\n## Dependencies\nNone\n\n## Spec reference\nNone";
  const pass = (step) => ({ step, result: "passed", evidence: `ran it, saw ${step} rows` });
  const four = [1, 2, 3, 4].map(pass);
  let n = 0;
  // Hands a patch over and returns the card as it was left.
  async function handOver(steps, more = {}) {
    const item = {
      title: "A ticket", desc, type: "feature", projectId: "P1", status: "backlog", patchReady: true, notes: [],
      patchFiles: [{ path: "docs/a.txt", content: `patch ${++n}\n` }], buildAttemptId: "a1", patchAttemptId: "a1",
      lastFire: { at: T(5), buildAttemptId: "a1", stepResults: true }, stepResults: { attemptId: "a1", steps }, ...more,
    };
    card = fields(item);
    landings = [];
    said = "";
    await auto.processApplyPatch({ id: "c1", ...item });
    return { ...auto.fdoc(card), landed: landings.length === 1 };
  }

  await test("four results for five steps: it does not land, and the card says which step has none", async () => {
    const c = await handOver(four);
    assert.deepStrictEqual([c.landed, c.status, c.patchReady, c.autoRebuilds], [false, "backlog", false, 1]);
    assert.match(said, /Not built: test step 5 has no result\./);
    const [back] = c.sendBacks;
    assert.deepStrictEqual([back.cause, back.line, back.counted, back.by], ["packaging-wrong", "Test step 5 has no result", false, "automation"]);
  });
  await test("a failed fifth: it still does not land, and the cause is the code", async () => {
    const c = await handOver([...four, { step: 5, result: "failed", evidence: "the list shows 4 rows" }]);
    assert.deepStrictEqual([c.landed, c.patchReady, c.sendBacks[0].cause], [false, false, "code-wrong"]);
    assert.match(said, /test step 5 failed\..*the list shows 4 rows/s);
  });
  await test("a pass with evidence: it lands, and the results stay on the card", async () => {
    const c = await handOver([...four, pass(5)]);
    assert.deepStrictEqual([c.landed, c.status, c.stepResults.steps.length], [true, "ready-for-testing", 5]);
  });
  await test("one step not runnable here, with a reason: it lands", async () => {
    assert.ok((await handOver([...four, { step: 5, result: "not-run", reason: "it needs a real iPad" }])).landed);
    assert.ok(!(await handOver([...four, { step: 5, result: "not-run" }])).landed, "without a reason it does not");
  });
  await test("a build that started before results were asked for still lands", async () => {
    assert.ok((await handOver([], { stepResults: null, lastFire: { at: T(5), buildAttemptId: "a1" } })).landed);
  });
  await test("the last automatic rebuild used up: refused, and the senior model takes it", async () => {
    const c = await handOver(four, { autoRebuilds: 3 });
    assert.deepStrictEqual([c.landed, c.blocked.kind], [false, "rebuilds-used"]);
  });

  process.chdir(home);
  global.fetch = realFetch;
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`step-results-landing: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();
