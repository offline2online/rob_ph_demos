// One ticket's failed fact check never holds the release (a1url1yfUzDeQ2TIRPyZ):
// the REAL run-backlog-automation.js against a throwaway git remote, a fake `gh`
// and an in-memory Firestore. The ticket's Test steps 1, 2, 3 and 6: a refused
// ticket comes off and the rest deploys; one that others are built on stops the
// deploy by name; a statement or a source that fails is caught before Ready for
// Testing; the same refusal is not offered again. What a session writes
// (factCheckResult, deployRefusal) is written here by hand.
// No network, no credentials.   node test/fact-check-flow.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "fact-check-flow-"));
const ghLog = path.join(root, "gh.log");
fs.mkdirSync(path.join(root, "bin"));
fs.writeFileSync(path.join(root, "bin", "gh"), `#!/usr/bin/env node\nrequire("fs").appendFileSync(${JSON.stringify(ghLog)}, process.argv.slice(2).join(" ") + "\\n");\nif (process.argv[2] === "run" || process.argv[3] === "list") process.stdout.write("[]");\nif (process.argv[3] === "create") process.exit(1);\n`, { mode: 0o755 });
fs.writeFileSync(ghLog, "");
process.env.PATH = `${path.join(root, "bin")}:${process.env.PATH}`;
const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
process.env.GOOGLE_APPLICATION_CREDENTIALS = path.join(root, "sa.json");
fs.writeFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));

// ── Firestore: "collection/id" → encoded fields ────────────────────────────
const docs = new Map();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const at = (fields, p) => p.split(".").reduce((v, k) => { const f = v && (v.mapValue ? v.mapValue.fields : v); return f ? f[k] : undefined; }, fields);
function put(fields, p, value) {
  const keys = p.split("."), last = keys.pop();
  let to = fields;
  for (const k of keys) { to[k] = to[k] && to[k].mapValue ? to[k] : { mapValue: { fields: {} } }; to = to[k].mapValue.fields; }
  if (value === undefined) delete to[last]; else to[last] = value;
}
const matches = (fields, w) => {
  if (!w) return true;
  if (w.compositeFilter) return w.compositeFilter.filters.every((f) => matches(fields, f));
  const { field, op, value } = w.fieldFilter, v = at(fields, field.fieldPath);
  return op === "EQUAL" ? same(v, value) : op === "IN" ? value.arrayValue.values.some((x) => same(x, v)) : op === "ARRAY_CONTAINS" ? !!(v && v.arrayValue && (v.arrayValue.values || []).some((x) => same(x, value))) : false;
};
let writesFail = () => false; // (document name) => is Firestore refusing writes to it?
global.fetch = async (url, o = {}) => {
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  const body = o.body ? JSON.parse(o.body) : null;
  if (url.endsWith(":runQuery")) {
    const q = body.structuredQuery, c = q.from[0].collectionId;
    return reply(200, [...docs].filter(([n, f]) => n.split("/")[0] === c && n.split("/").length === 2 && matches(f, q.where)).map(([n, fields]) => ({ document: { name: `x/documents/${n}`, fields } })));
  }
  if (url.endsWith(":commit")) {
    if (body.writes.some((w) => writesFail((w.update ? w.update.name : w.transform.document).split("/documents/")[1]))) return reply(503);
    for (const w of body.writes) {
      const name = (w.update ? w.update.name : w.transform.document).split("/documents/")[1];
      if (!docs.has(name)) docs.set(name, {});
      const d = docs.get(name);
      if (w.update) for (const p of w.updateMask.fieldPaths) put(d, p, at(w.update.fields, p));
      for (const t of w.updateTransforms || (w.transform && w.transform.fieldTransforms) || []) {
        const have = (d[t.fieldPath] && d[t.fieldPath].arrayValue.values) || [];
        d[t.fieldPath] = { arrayValue: { values: t.removeAllFromArray ? have.filter((h) => !t.removeAllFromArray.values.some((v) => same(v, h))) : [...have, ...t.appendMissingElements.values.filter((v) => !have.some((h) => same(h, v)))] } };
      }
    }
    return reply(200, { writeResults: [{}] });
  }
  const [name, query = ""] = url.split("/documents/")[1].split("?");
  if (o.method === "PATCH") {
    if (writesFail(name)) return reply(503);
    if (!docs.has(name)) docs.set(name, {});
    const mask = [...new URLSearchParams(query)].filter(([k]) => k === "updateMask.fieldPaths").map(([, v]) => v);
    for (const p of mask.length ? mask : Object.keys(body.fields)) put(docs.get(name), p, at(body.fields, p));
    return reply(200);
  }
  if (o.method === "DELETE") return reply(docs.delete(name) ? 200 : 404);
  return docs.has(name) ? reply(200, { fields: docs.get(name) }) : reply(404);
};
const auto = require("../scripts/run-backlog-automation.js");
const factCheck = require("../functions/fact-check");
const cardState = require("../functions/card-state");
const enc = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, auto.tv(v)]));
const card = (id) => ({ id, ...auto.fdoc(docs.get(`backlogItems/${id}`)) });
const project = () => ({ id: PH, ...auto.fdoc(docs.get(`projects/${PH}`)) });
const write = (name, fields) => { for (const [k, v] of Object.entries(enc(fields))) put(docs.get(name), k, v); };
const notes = (id) => (card(id).notes || []).map((n) => n.text);
const ghCalls = () => fs.readFileSync(ghLog, "utf8").split("\n").filter(Boolean);

const PH = "ezm0maxN6hmtogaW5M2P"; // PH Website
let work;
const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (subject, id, files) => {
  for (const [p, t] of Object.entries(files)) { const f = path.join(work, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }
  git("add", "-A"); git("commit", "-qm", `${subject}${id ? `\n\nBacklog item: ${id}` : ""}`);
  return git("rev-parse", "HEAD");
};
const trainLog = () => { git("fetch", "-q", "origin"); return git("log", "--format=%s", "origin/main..origin/deploy/x").split("\n").filter(Boolean); };
const page = (n) => `ph-website/pages/${n}.md`;
const T0 = Date.parse("2026-12-23T05:00:00Z");
// main, and a train of approved tickets: [id, files, more fields], in order.
function release(tickets, fields = {}) {
  const dir = fs.mkdtempSync(path.join(root, "repo-")), origin = path.join(dir, "origin.git"); work = path.join(dir, "work");
  fs.mkdirSync(origin); fs.mkdirSync(work);
  execFileSync("git", ["init", "--bare", "--quiet", origin]);
  git("init", "-q", "-b", "main");
  const base = commit("base", null, { [page("shared")]: "one\ntwo\nthree\n", "README.md": "x\n", "backlog-tracker/public/js/version.js": 'export const APP_VERSION = "1.0.0";\n' });
  git("remote", "add", "origin", origin); git("push", "-q", "-u", "origin", "main"); git("checkout", "-q", "-b", "deploy/x");
  docs.clear();
  docs.set(`projects/${PH}`, enc({ name: "PH Website", deployBranch: "deploy/x", repoFolder: "ph-website", trainLocked: true, trainStatus: "idle", trainReady: false, deployNotifyRequestedAt: new Date(T0), deployNotifyRequestedByEmail: "owner@example.com", ...fields }));
  for (const [id, files, more = {}] of tickets) {
    const sha = commit(`Ticket ${id}`, id, files);
    docs.set(`backlogItems/${id}`, enc({ projectId: PH, type: "feature", title: `Ticket ${id}`, desc: "## Outcome\nA page.", status: "ready-to-publish", approvedAt: new Date(T0 - 60000), deployBranch: "deploy/x", deployCommit: sha, deployCommits: [sha], notes: [], testRound: 1, sendBacks: [], sendBackCount: 0, countedSendBacks: 0, ...more }));
  }
  git("push", "-q", "-u", "origin", "deploy/x"); git("checkout", "-q", "main");
  process.chdir(work);
  fs.writeFileSync(ghLog, "");
  return base;
}
const REASON = '"Kevel to build your own" is not on the page it names.';
// What a Deploy session leaves behind when it refuses a ticket: nothing applied, an "error" report.
const refuse = (id) => {
  write(`backlogItems/${id}`, { deployRefusal: { status: "open", reason: REASON, cause: "code-wrong", at: new Date(T0 + 1000) } });
  write(`projects/${PH}`, { deployRoutine: { status: "error", sessionId: "cse_deploy", firedAt: new Date(T0), finishedAt: new Date(T0 + 2000), errorMessage: `Ticket ${id}: ${REASON}` } });
};

let failed = 0;
async function test(name, fn) { try { await fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.log(`FAIL  ${name}\n      ${err.stack}`); } }

(async () => {
  await test("Test step 1: of three approved tickets, the refused one goes back with its reason and is queued to rebuild, and the other two are deployed with no new click", async () => {
    release([["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }], ["c", { [page("c")]: "c\n" }]]);
    refuse("b");
    await auto.sweepDeployRefusals();
    assert.deepStrictEqual(trainLog(), ['Revert "Ticket b"', "Ticket c", "Ticket b", "Ticket a"]);
    const b = card("b");
    assert.deepStrictEqual([b.status, b.revertRequested, b.deployCommit, b.deployRefusal], ["backlog", false, null, null]);
    assert.deepStrictEqual([b.lastFailureReason.text, b.lastFailureReason.action, b.lastFailureReason.cause], [REASON, "refused-at-deploy", "code-wrong"]);
    assert.deepStrictEqual([Number(b.sendBackCount), b.sendBacks[0].by, b.sendBacks[0].line], [1, "automation", REASON.replace(/\.$/, "")]);
    assert.strictEqual(b.buildAfterTrain, true, "the rebuild starts once this release has merged");
    assert.match(require("../functions/triage").fixNoteBlock(b), /refused at deploy[\s\S]*Kevel to build your own/, "and its fire text says what to put right");
    assert.ok(notes("b").some((t) => t.startsWith("Refused at deploy for its own content") && t.includes(REASON)));
    for (const id of ["a", "c"]) assert.strictEqual(card(id).status, "ready-to-publish");
    const p = project();
    assert.ok(new Date(p.deployNotifyRequestedAt) > new Date(T0), "the same click, for what is left");
    assert.deepStrictEqual([p.deployNotifyRequestedByEmail, p.deployNotifyRequestedVia, p.trainLocked, p.deployRefused], ["owner@example.com", "pipeline", true, null]);
    assert.match(p.trainNote, /"Ticket b" was refused at deploy and taken off this release .*The other 2 tickets are deploying without it\./);
    const asked = p.deployNotifyRequestedAt;
    await auto.sweepDeployRefusals();
    assert.strictEqual(project().deployNotifyRequestedAt, asked, "once");
    // The next Deploy session applies the two and reports done: the pipeline goes on to merge exactly those.
    for (const id of ["a", "c"]) write(`backlogItems/${id}`, { wordpressStep: { status: "applied", liveCheck: "passed", deployClickAt: new Date(asked) } });
    write(`projects/${PH}`, { trainReady: true });
    await auto.processDeployTrain(project(), { changedPathsOf: () => ["ph-website/pages/x.md"] }).catch((err) => assert.match(err.message, /pr create/)); // the stand-in GitHub ends it there
    const pr = ghCalls().find((l) => l.startsWith("pr create")) || "";
    const text = fs.readFileSync(ghLog, "utf8");
    assert.match(pr, /Deploy PH Website — 2 tickets/);
    assert.ok(text.includes("Backlog item: a") && text.includes("Backlog item: c") && !text.includes("Backlog item: b"));
  });

  await test("Test step 2: when an approved ticket is built on the refused one, nothing comes off, nothing deploys, and it is named; it carries on once that one is gone", async () => {
    for (const [why, tickets] of [
      [/"Ticket c" is built on it/, [["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }], ["c", { [page("c")]: "c\n" }, { dependsOnItemIds: ["b"] }]]],
      [/later work in "Ticket c" changes the same lines/, [["a", { [page("a")]: "a\n" }], ["b", { [page("shared")]: "one\nTWO\nthree\n" }], ["c", { [page("shared")]: "one\nTWO and more\nthree\n" }]]],
    ]) {
      release(tickets);
      refuse("b");
      await auto.sweepDeployRefusals();
      assert.deepStrictEqual(trainLog(), ["Ticket c", "Ticket b", "Ticket a"], "the branch is untouched");
      const p = project();
      assert.match(p.trainNote, why);
      assert.match(p.trainNote, /Nothing was deployed\. Next: Send "Ticket c" back too\. The rest then deploys by itself\./);
      assert.strictEqual(new Date(p.deployNotifyRequestedAt).getTime(), T0, "no new deploy");
      for (const id of ["a", "b", "c"]) assert.strictEqual(card(id).status, "ready-to-publish", id);
      assert.match(card("b").deployRefusal.stopped, why);
      const all = ["a", "b", "c"].map(card);
      const held = cardState.deployWithheld(p, all);
      assert.match(held.reason, why);
      assert.match(cardState.cardState(card("b"), p, T0 + 5000, { projectItems: all }).line, /^Deploy refused/);
      const before = JSON.stringify([...docs]);
      await auto.sweepDeployRefusals();
      assert.strictEqual(JSON.stringify([...docs]), before, "said once");
      // Sent back too (fail_testing takes an approved ticket): off first, then the refused one, then the rest deploys.
      write("backlogItems/c", { status: "backlog", revertRequested: true });
      await auto.sweepDeployRefusals();
      assert.strictEqual(card("b").status, "ready-to-publish", "waits for it to be off");
      await auto.processRevertFromTrain(card("c"));
      await auto.sweepDeployRefusals();
      assert.strictEqual(card("b").status, "backlog");
      assert.ok(new Date(project().deployNotifyRequestedAt) > new Date(T0));
      assert.strictEqual(git("show", `origin/deploy/x:${page("shared")}`), "one\ntwo\nthree");
      assert.strictEqual(card("a").status, "ready-to-publish");
    }
  });

  await test("a Deploy session still at work is left alone, and a ticket no longer approved loses its mark", async () => {
    release([["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }]]);
    refuse("b");
    write(`projects/${PH}`, { deployRoutine: { status: "in-progress", firedAt: new Date(Date.now() - 60000) } });
    await auto.sweepDeployRefusals();
    assert.strictEqual(card("b").status, "ready-to-publish");
    write("backlogItems/b", { status: "ready-for-testing" });
    await auto.sweepDeployRefusals();
    assert.strictEqual(card("b").deployRefusal, null);
  });

  const claims = [{ statement: "Kevel lets you build your own platform.", urls: ["https://www.kevel.com/a"] }, { statement: "Engagis runs managed signage.", urls: ["https://engagis.com/b"] }];
  const passedOf = (list) => ({ status: "passed", passed: factCheck.claimsOf({ factClaims: list }).map((c) => ({ hash: c.hash, model: "claude-opus-5-6", runId: "r1" })) });

  await test("a statement changed after it passed is refused at the merge, whatever the Deploy session reported; one that did not change is not checked again", async () => {
    release([["a", { [page("a")]: "a\n" }, { factClaims: claims, factCheck: passedOf(claims) }], ["b", { [page("b")]: "b\n" }, { factClaims: [{ ...claims[0], statement: "Kevel is free." }], factCheck: passedOf(claims) }]], { trainReady: true });
    await auto.processDeployTrain(project(), { changedPathsOf: () => ["ph-website/README.md"] });
    assert.strictEqual(card("a").status, "ready-to-publish");
    assert.deepStrictEqual([card("b").status, /"Kevel is free\."/.test(card("b").lastFailureReason.text)], ["backlog", true]);
    assert.strictEqual(project().trainReady, false);
    assert.ok(!ghCalls().some((l) => l.startsWith("pr ")), "nothing merged with it on board");
  });

  // ── Before Ready for Testing ─────────────────────────────────────────────
  function built(more = {}) {
    const base = release([["a", { [page("a")]: "a\n" }]], { trainLocked: false });
    docs.set("backlogItems/t", enc({ projectId: PH, type: "feature", title: "Alternatives", status: "backlog", desc: "## Outcome\nPages.\n\n## Test steps\n1. Open it.\n\n## Dependencies\nNone\n\n## Spec reference\nREADME", notes: [],
      patchReady: true, patchFiles: [{ path: page("t"), content: "Kevel\n" }], patchBaseSha: base, buildAttemptId: "att", patchAttemptId: "att", lastFire: { sessionId: "cse_build" }, builtByModel: "claude-opus-5-6",
      previewNotApplicable: "A text file only, nothing to preview.", factClaims: claims, ...more }));
  }
  const sites = {};
  auto.readSource.page = async (url) => ({ url, outcome: "read", status: 200, finalUrl: url, title: "T", text: "words", reason: "", ...sites[url] });
  const land = async () => { await auto.landPatch(card("t")); await auto.flushFactChecks(); await auto.flushBuildRequests(); };
  const answer = (over = {}, more = {}) => {
    const t = card("t");
    write("backlogItems/t", { factCheckResult: { checkId: t.factCheck.id, model: "claude-opus-5-6", runId: "cse_check", at: new Date(), unlisted: [], ...more,
      results: factCheck.claimsOf(t).filter((c) => t.factCheck.pending.includes(c.hash)).map((c) => ({ hash: c.hash, result: "pass", reason: "", sources: c.urls.map((url) => ({ url, read: true, supports: true })), ...over[c.statement] })) } });
  };
  const sources = () => [...docs.keys()].filter((n) => n.startsWith("backlogItems/t/factSources/"));

  await test("Test step 3: a built ticket waits for its check, and goes to testing only when another run has passed every statement", async () => {
    built();
    await land();
    let t = card("t");
    assert.deepStrictEqual([t.status, t.patchReady, t.factCheck.status, t.factCheck.pending.length], ["backlog", true, "requested", 2]);
    assert.deepStrictEqual(project().factCheckScope.itemIds, ["t"], "a session of its own is asked for");
    assert.strictEqual(sources().length, 2, "with the pages' words beside the card");
    assert.strictEqual(cardState.cardState(t, project(), Date.now()).line, "Built · its facts are being checked");
    assert.ok(!trainLog().includes("Alternatives"));
    const asked = project().factCheckRequestedAt;
    await land();
    assert.strictEqual(project().factCheckRequestedAt, asked, "asked once");
    answer({}, { runId: "cse_build" });
    await land();
    assert.strictEqual(card("t").status, "backlog", "the building run cannot pass its own words");
    assert.strictEqual(Number(card("t").factCheck.tries), 2);
    answer();
    await land();
    t = card("t");
    assert.deepStrictEqual([t.status, t.patchReady, t.factCheck.status, t.factCheck.passed.length], ["ready-for-testing", false, "passed", 2]);
    assert.strictEqual(factCheck.deployProblem(t), "", "so a deploy has nothing to check again");
    assert.deepStrictEqual(sources(), []);
  });

  await test("Test step 3: an unsupported statement, or a source nobody could read, never reaches Ready for Testing; the rebuild is told which, and only that one is checked again", async () => {
    for (const over of [{ result: "fail", reason: "the page says managed service, not signage" }, { sources: [{ url: "https://engagis.com/b", read: false, supports: true }] }]) {
      built();
      await land();
      answer({ [claims[1].statement]: over });
      await land();
      const t = card("t");
      assert.deepStrictEqual([t.status, t.patchReady, t.factCheck.status], ["backlog", false, "failed"]);
      assert.ok(!trainLog().includes("Alternatives"), "nothing landed");
      assert.ok(notes("t").some((n) => n.startsWith("Not built: the fact check, in a run of its own, did not pass 1 statement") && n.includes(claims[1].statement)));
      assert.ok(t.fixNote.evidence.includes(claims[1].statement));
      assert.ok(project().notifyItemIds.includes("t"), "it is rebuilt by itself");
      write("backlogItems/t", { patchReady: true, patchFiles: [{ path: page("t"), content: "Kevel\n" }], factClaims: [claims[0], { ...claims[1], statement: "Engagis runs a managed service." }] });
      await land();
      assert.strictEqual(card("t").factCheck.pending.length, 1, "Kevel's pass stands");
    }
  });

  await test("Test step 3: a source address that does not exist is refused at once, before any session is started", async () => {
    sites["https://engagis.com/b"] = { outcome: "missing", status: 404, reason: 'the site answers "not found" (404)' };
    built();
    await land();
    delete sites["https://engagis.com/b"];
    const t = card("t");
    assert.deepStrictEqual([t.patchReady, project().factCheckScope], [false, undefined]);
    assert.ok(notes("t").some((n) => n.includes('https://engagis.com/b: the site answers "not found" (404)')));
    assert.deepStrictEqual(sources(), []);
  });

  await test("a PH Website patch with no list and no reason is refused; with a reason it lands unchecked", async () => {
    built({ factClaims: [] });
    await land();
    assert.ok(!card("t").patchReady && notes("t").some((n) => n.startsWith("Not built: its statements about other companies cannot be checked")));
    built({ factClaims: null, factCheckNotApplicable: "It names no other company." });
    await land();
    assert.strictEqual(card("t").status, "ready-for-testing");
    // A change built before this gate and put back by the advisor is not asked for a list.
    built({ factClaims: null });
    const base = git("rev-parse", "main"); git("checkout", "-q", "-b", "old");
    const commitId = commit("Ticket t", "t", { [page("t")]: "Kevel\n" }); git("checkout", "-q", "main");
    write("backlogItems/t", { triage: { id: "x", status: "done", reland: { base, commit: commitId, exact: false } } });
    await land();
    assert.strictEqual(card("t").status, "ready-for-testing");
  });

  // ── The rebuild (review of 24 Dec 2026) ──────────────────────────────────
  // What a build session hands over: a patch, and the list or the reason it sends with it.
  const handOver = (text, fields = {}) => write("backlogItems/t", { patchReady: true, patchFiles: [{ path: page("t"), content: text }], ...fields });
  const landed = () => card("t").status === "ready-for-testing";
  const EXTRA = "Kevel is the cheapest.";

  await test("rebuild (a): a statement found missing from the list keeps the patch off the release until another run says it is listed and passed, or gone", async () => {
    // Refused for the unlisted statement alone; both listed ones pass.
    const refusedOnce = async () => {
      built();
      await land();
      answer({}, { unlisted: [EXTRA] });
      await land();
      const t = card("t");
      assert.deepStrictEqual([t.status, t.patchReady, t.factCheck.status, t.factCheck.passed.length, t.factCheck.unlisted], ["backlog", false, "failed", 2, [EXTRA]]);
      assert.ok(t.fixNote.evidence.includes(EXTRA), "the rebuild is told which");
    };
    const earlier = (more) => ({ earlier: [{ hash: factCheck.unlistedHash(EXTRA), ...more }] });

    // The same list again, the sentence still in the text: not landed, a new check is asked for.
    await refusedOnce();
    const asked = project().factCheckRequestedAt;
    handOver("Kevel\nKevel is the cheapest.\n", { factClaims: claims });
    await land();
    let t = card("t");
    assert.deepStrictEqual([landed(), t.patchReady, t.factCheck.status, t.factCheck.pending, t.factCheck.unlisted], [false, true, "requested", [], [EXTRA]]);
    assert.ok(new Date(project().factCheckRequestedAt) > new Date(asked), "a session is started for it");
    assert.ok(factCheck.fireText(t, { projectId: PH, projectName: "PH Website" }).includes(EXTRA), "which is told what to look for");
    // An answer that says nothing about it is asked again, one that says it is still there refuses it again.
    answer();
    await land();
    assert.deepStrictEqual([landed(), card("t").factCheck.status, Number(card("t").factCheck.tries)], [false, "requested", 2]);
    answer({}, { ...earlier({ now: "open" }), unlisted: [EXTRA] });
    await land();
    assert.deepStrictEqual([landed(), card("t").patchReady, card("t").factCheck.status, card("t").factCheck.unlisted], [false, false, "failed", [EXTRA]]);
    // The very same files with no list of their own do not get round it either.
    handOver("Kevel\nKevel is the cheapest.\n");
    await land();
    assert.deepStrictEqual([landed(), card("t").factCheck.status], [false, "requested"]);
    // Gone from the patch, and a run says so: it lands.
    handOver("Kevel\n", { factClaims: claims });
    await land();
    assert.strictEqual(landed(), false);
    answer({}, earlier({ now: "gone" }));
    await land();
    t = card("t");
    assert.deepStrictEqual([landed(), t.factCheck.status, t.factCheck.unlisted, t.factCheck.passed.length], [true, "passed", [], 2]);

    // Or it is listed now: it lands once it has passed under its own hash, and not before.
    await refusedOnce();
    const listed = [...claims, { statement: EXTRA, urls: ["https://www.kevel.com/price"] }];
    handOver("Kevel\nKevel is the cheapest.\n", { factClaims: listed });
    await land();
    assert.strictEqual(card("t").factCheck.pending.length, 1, "only the new one is judged");
    const as = factCheck.claimsOf({ factClaims: listed })[2].hash;
    answer({ [EXTRA]: { result: "fail", reason: "no page says it" } }, earlier({ now: "listed", as }));
    await land();
    assert.deepStrictEqual([landed(), card("t").factCheck.unlisted], [false, [EXTRA]]);
    handOver("Kevel\nKevel is the cheapest.\n", { factClaims: listed });
    await land();
    answer({}, earlier({ now: "listed", as }));
    await land();
    assert.deepStrictEqual([landed(), card("t").factCheck.status, card("t").factCheck.passed.length], [true, "passed", 3]);
  });

  await test("rebuild (b): an earlier build's list or reason never speaks for a later patch that sends neither", async () => {
    // Landed, sent back, rebuilt with new words and nothing said about them.
    const sentBack = async () => { write("backlogItems/t", { status: "backlog", revertRequested: true }); await auto.processRevertFromTrain(card("t")); };
    const refused = (why) => {
      const t = card("t");
      assert.deepStrictEqual([landed(), t.patchReady], [false, false], why);
      assert.ok(notes("t").some((n) => n.startsWith("Not built: its statements about other companies cannot be checked")), why);
    };
    built();
    await land(); answer(); await land();
    assert.ok(landed());
    const t = card("t");
    assert.strictEqual(factCheck.pendingClaims(t).length, 0);
    assert.strictEqual(factCheck.claimsOf(t).length, 2, "a deploy still finds the list of what is on the release");
    await sentBack();
    handOver("Kevel\nVistar is bankrupt.\n");
    await land();
    refused("after a send-back, the list");
    assert.strictEqual(card("t").factCheck.passed.length, 2, "what passed stays passed");

    // A reason, the same way.
    built({ factClaims: null, factCheckNotApplicable: "It names no other company." });
    await land();
    assert.ok(landed());
    await sentBack();
    handOver("Kevel\nVistar is bankrupt.\n");
    await land();
    refused("after a send-back, the reason");

    // And from a build that was refused, not landed.
    built();
    await land(); answer({ [claims[1].statement]: { result: "fail", reason: "not there" } }); await land();
    handOver("Kevel\nVistar is bankrupt.\n");
    await land();
    refused("after a refusal");

    // A second patch for a ticket still on the release.
    built();
    await land(); answer(); await land();
    write("backlogItems/t", { patchBaseSha: git("rev-parse", "origin/deploy/x") });
    handOver("Kevel\nVistar is bankrupt.\n");
    await land();
    assert.ok(!card("t").patchReady && notes("t").some((n) => n.startsWith("Not built: its statements")));
    assert.strictEqual(git("show", `origin/deploy/x:${page("t")}`), "Kevel");
  });

  await test("rebuild (c): the same list with other content is read again for statements off the list, with nothing that passed judged again; the same change put back is not", async () => {
    built();
    await land(); answer(); await land();
    const passed = card("t").factCheck.passed;
    write("backlogItems/t", { status: "backlog", revertRequested: true });
    await auto.processRevertFromTrain(card("t"));
    const asked = project().factCheckRequestedAt;
    handOver("Kevel\nVistar is bankrupt.\n", { factClaims: claims });
    await land();
    let t = card("t");
    assert.deepStrictEqual([landed(), t.patchReady, t.factCheck.status, t.factCheck.pending, sources().length], [false, true, "requested", [], 0]);
    assert.ok(new Date(project().factCheckRequestedAt) > new Date(asked));
    assert.deepStrictEqual(t.factCheck.passed, passed, "the passes are kept");
    assert.match(factCheck.fireText(t, { projectId: PH, projectName: "PH Website" }), /Look for statements about other companies that are not on the list/);
    answer({}, { unlisted: ["Vistar is bankrupt."] });
    await land();
    assert.deepStrictEqual([landed(), card("t").factCheck.status, card("t").factCheck.unlisted], [false, "failed", ["Vistar is bankrupt."]]);
    handOver("Kevel and more\n", { factClaims: claims });
    await land();
    answer({}, { earlier: [{ hash: factCheck.unlistedHash("Vistar is bankrupt."), now: "gone" }] });
    await land();
    t = card("t");
    assert.deepStrictEqual([landed(), t.factCheck.status, t.factCheck.passed], [true, "passed", passed]);

    // Sent back, and the advisor puts the same change back: no list, no new check.
    write("backlogItems/t", { status: "backlog", revertRequested: true });
    await auto.processRevertFromTrain(card("t"));
    const again = project().factCheckRequestedAt;
    const base = git("rev-parse", "main"); git("checkout", "-q", "-b", "again");
    const commitId = commit("Ticket t", "t", { [page("t")]: "Kevel and more\n" }); git("checkout", "-q", "main");
    write("backlogItems/t", { patchReady: true, triage: { id: "x", status: "done", reland: { base, commit: commitId, exact: false } } });
    await land();
    t = card("t");
    assert.deepStrictEqual([landed(), project().factCheckRequestedAt], [true, again]);
    assert.deepStrictEqual([factCheck.claimsOf(t).length, factCheck.deployProblem(t)], [2, ""], "and a deploy still knows its list");
  });

  // A ticket that landed with its list of statements, every one passed; and what a
  // Deploy session's own check wrote on ticket b.
  const onTrain = (id, more = {}) => [id, { [page(id)]: `${id}\n` }, { factCheck: { id: "c1", patch: "p1", ...passedOf(claims), list: { claims, patch: "p1" } }, ...more }];
  const deployResult = (result) => ({ factCheckResult: { checkId: "deploy", model: "claude-opus-5-6", runId: "cse_deploy", at: new Date(T0), ...result } });
  // An "error" report: nothing is handed over, so trainReady stays unset and nobody wrote deployRefusal.
  const stopped = (more = {}) => ({ trainReady: false, trainStatus: "idle", deployRoutine: { status: "error", sessionId: "cse_deploy", firedAt: new Date(T0), finishedAt: new Date(T0 + 2000), errorMessage: "Ticket b failed its check.", ...more } });

  await test("rebuild (d): a Deploy session's own check with a failure, or a statement off the list, refuses that ticket with those as the reason, and the others are merged", async () => {
    const first = factCheck.claimsOf({ factClaims: claims })[0];
    for (const [result, reason, exact] of [
      [{ results: [], unlisted: [EXTRA] }, /^"Kevel is the cheapest\.": the ticket publishes it but does not list it/, '"Kevel is the cheapest.": the ticket publishes it but does not list it, so it has no source'],
      [{ results: [{ hash: first.hash, result: "fail", reason: "the page now says ad server", sources: [] }], unlisted: [] }, /^"Kevel lets you build your own platform\.": the page now says ad server$/, '"Kevel lets you build your own platform.": the page now says ad server'],
    ]) for (const reported of ["done", "error"]) {
      release([onTrain("a"), onTrain("b", deployResult(result)), onTrain("c")], reported === "done" ? { trainReady: true } : stopped());
      if (reported === "done") await auto.processDeployTrain(project(), { changedPathsOf: () => ["ph-website/README.md"] });
      else {
        assert.ok(["a", "b", "c"].every((id) => !card(id).deployRefusal), "the session wrote no refusal");
        await auto.sweepDeployRefusals();
      }
      assert.ok(!ghCalls().some((l) => l.startsWith("pr ")), "nothing merged with it on board");
      const b = card("b");
      assert.strictEqual(b.status, "backlog", `reported ${reported}`);
      assert.match(b.lastFailureReason.text, reason);
      assert.strictEqual(b.lastFailureReason.text, exact);
      assert.deepStrictEqual([b.lastFailureReason.action, b.factCheck.status, b.factCheckResult], ["refused-at-deploy", "failed", null]);
      assert.deepStrictEqual(b.factCheck.unlisted, result.unlisted, "its rebuild has to answer for it");
      assert.deepStrictEqual([b.deployCommit, trainLog()[0]], [null, 'Revert "Ticket b"'], "its commit is off the release");
      const asked = project().deployNotifyRequestedAt;
      assert.ok(new Date(asked) > new Date(T0), "the rest is deployed with no new click");
      assert.strictEqual(project().deployNotifyRequestedVia, "pipeline");
      for (const id of ["a", "c"]) { assert.strictEqual(card(id).status, "ready-to-publish"); write(`backlogItems/${id}`, { wordpressStep: { status: "applied", liveCheck: "passed", deployClickAt: new Date(asked) } }); }
      write(`projects/${PH}`, { trainReady: true });
      await auto.processDeployTrain(project(), { changedPathsOf: () => ["ph-website/README.md"] }).catch((err) => assert.match(err.message, /pr create/));
      assert.match(ghCalls().find((l) => l.startsWith("pr create")) || "", /Deploy PH Website — 2 tickets/);
    }
  });

  await test("second rebuild (b): a check the Deploy session failed waits while that session is still working, and the next run is asked for", async () => {
    release([onTrain("a"), onTrain("b", deployResult({ results: [], unlisted: [EXTRA] }))], stopped({ status: "in-progress", finishedAt: null, firedAt: new Date(Date.now() - 40 * 60000), heartbeatAt: new Date(Date.now() - 60000) }));
    const before = JSON.stringify([...docs]);
    auto.followUpReasons.length = 0;
    await auto.sweepDeployRefusals();
    assert.strictEqual(JSON.stringify([...docs]), before, "nothing is taken off or written");
    assert.deepStrictEqual(trainLog(), ["Ticket b", "Ticket a"]);
    assert.deepStrictEqual([...auto.followUpReasons], ["b: refused at deploy, waiting for the Deploy session to stop"]);
    auto.followUpReasons.length = 0;
  });

  await test("second rebuild (c): a clean check by a Deploy session that stopped for another cause is settled, and nothing else happens; one on a ticket no longer approved is settled too", async () => {
    const clean = deployResult({ unlisted: [], results: factCheck.claimsOf({ factClaims: claims }).map((c) => ({ hash: c.hash, result: "pass", reason: "", sources: c.urls.map((url) => ({ url, read: true, supports: true })) })) });
    release([onTrain("a"), onTrain("b", clean)], stopped({ errorMessage: "The WordPress login failed." }));
    const was = project();
    await auto.sweepDeployRefusals();
    const b = card("b");
    assert.strictEqual(b.factCheckResult, null, "settled");
    assert.deepStrictEqual([b.factCheck.status, b.status, b.deployRefusal], ["passed", "ready-to-publish", undefined]);
    assert.deepStrictEqual(trainLog(), ["Ticket b", "Ticket a"], "no revert");
    assert.deepStrictEqual(project(), was, "no new deploy request, no note");
    // No longer approved: not found for ever, and what the check found stays on its record.
    release([onTrain("a"), onTrain("b", { status: "ready-for-testing", ...deployResult({ results: [], unlisted: [EXTRA] }) })], stopped());
    await auto.sweepDeployRefusals();
    assert.deepStrictEqual([card("b").factCheckResult, card("b").deployRefusal, card("b").factCheck.unlisted, card("b").status], [null, null, [EXTRA], "ready-for-testing"]);
    assert.deepStrictEqual(trainLog(), ["Ticket b", "Ticket a"]);
  });

  await test("second rebuild (d): a new patch waiting for its check says nothing about what is on the release", async () => {
    const next = [{ statement: "Vistar is bankrupt.", urls: ["https://www.vistarmedia.com/x"] }];
    const nextHash = factCheck.claimsOf({ factClaims: next })[0].hash;
    const waiting = { patchReady: true, factClaims: next, factCheck: { id: "c2", ...passedOf(claims), status: "requested", requestedAt: new Date(T0), tries: 1, pending: [nextHash], patch: "p2", list: { claims, patch: "p1" } } };
    release([onTrain("a", waiting), onTrain("b")], { trainReady: true });
    assert.strictEqual(factCheck.deployProblem(card("a")), "", "the released statements have all passed");
    assert.strictEqual(await auto.noTicketRefused(project(), [card("a"), card("b")]), true);
    assert.deepStrictEqual([card("a").status, card("a").deployRefusal], ["ready-to-publish", undefined]);
    assert.deepStrictEqual(factCheck.pendingClaims(card("a")).map((c) => c.hash), [nextHash], "the check before landing still judges the new patch");
    // What a Deploy session is told to check.
    const file = path.join(root, "card.json"), out = [], log = console.log;
    const pending = (...more) => { out.length = 0; console.log = (s) => out.push(s); try { return [require("../scripts/fact-check").main(["pending", file, ...more]), JSON.parse(out[0]).map((c) => c.statement)]; } finally { console.log = log; } };
    fs.writeFileSync(file, JSON.stringify({ name: "x/documents/backlogItems/a", fields: docs.get("backlogItems/a") }));
    assert.deepStrictEqual(pending(), [0, []], "nothing of the waiting patch");
    // The list as the release has it now, given by the session, is what counts.
    const now = path.join(root, "now.json"); fs.writeFileSync(now, JSON.stringify([claims[0], { ...claims[1], statement: "Engagis changed." }]));
    assert.deepStrictEqual(pending(now), [1, ["Engagis changed."]]);
    // A released statement with no pass is still found, by its own words.
    write("backlogItems/a", { factCheck: { ...waiting.factCheck, passed: waiting.factCheck.passed.slice(1) } });
    assert.match(factCheck.deployProblem(card("a")), /^1 statement has no fact check for the words it has now: "Kevel lets you build your own platform\."/);
    // A Deploy session's own check is of the release: it is read against that list, and the waiting patch keeps its own list and its check.
    write("backlogItems/a", { factCheck: waiting.factCheck });
    const settle = (result) => { const item = { ...card("a"), ...deployResult(result) }; return { ...item, ...factCheck.deployCheckFields(item) }; };
    const clean = settle({ results: [], unlisted: [] });
    assert.deepStrictEqual([clean.factCheckResult, clean.deployRefusal, clean.factClaims, clean.factCheck.list.claims, clean.factCheck.status, clean.factCheck.pending], [null, undefined, next, claims, "requested", [nextHash]]);
    const failed = settle({ results: [{ hash: factCheck.claimHash(claims[0]), result: "fail", reason: "the page now says ad server", sources: [] }], unlisted: [] });
    assert.deepStrictEqual([failed.deployRefusal.reason, failed.factClaims, failed.factCheck.list.claims, failed.factCheck.status], ['"Kevel lets you build your own platform.": the page now says ad server', next, claims, "failed"]);
  });

  await test("rebuild (e): a ticket refused after its WordPress side was applied says the website still shows it, on the card and the release, and is left for the next Deploy session to put back", async () => {
    const applied = (click = T0) => ({ wordpressStep: { status: "applied", liveCheck: "passed", deployClickAt: new Date(click), summary: "page 1" } });
    release([["a", { [page("a")]: "a\n" }, applied()], ["b", { [page("b")]: "b\n" }, { factClaims: claims, ...applied() }], ["c", { [page("c")]: "c\n" }, applied()]], { trainReady: true });
    await auto.processDeployTrain(project(), { changedPathsOf: () => ["ph-website/README.md"] });
    const b = card("b");
    assert.deepStrictEqual([b.status, b.wordpressStep.status, b.wordpressStep.summary], ["backlog", "restore", "page 1"]);
    const note = notes("b").find((n) => n.startsWith("Refused at deploy for its own content"));
    assert.match(note, /Its change is still on the website: .* The next Deploy session puts the page back from its snapshot first\./);
    const short = require("../functions/note-shorts").automationShort(note, { plain: (x) => x, clip: (x, n) => x.slice(0, n) });
    assert.match(JSON.stringify(short), /its change is still on the website/, "and so does the comment people see");
    assert.match(project().trainNote, /The website still shows the change of "Ticket b": the next Deploy session puts the page back from its snapshot first\./);
    assert.strictEqual(card("a").wordpressStep.status, "applied");

    // Refused before anything was applied, or live from an earlier release: nothing to put back.
    release([["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }, applied(T0 - 86400000)]]);
    refuse("b");
    await auto.sweepDeployRefusals();
    assert.deepStrictEqual([card("b").status, card("b").wordpressStep], ["backlog", null]);
    assert.ok(!/website still shows/.test(project().trainNote));

    // Another ticket is built on it, so it stays: the release says the website already has it.
    release([["b", { [page("b")]: "b\n" }, applied()], ["c", { [page("c")]: "c\n" }, { dependsOnItemIds: ["b"] }]]);
    refuse("b");
    await auto.sweepDeployRefusals();
    assert.match(project().trainNote, /Nothing was merged, but the website already shows the change of "Ticket b"\. Next: /);
  });

  await test("a release whose branch is gone is refused like any other: the reason, and not offered again", async () => {
    release([["a", { [page("a")]: "a\n" }]], { trainReady: true });
    git("push", "-q", "origin", "--delete", "deploy/x");
    await auto.processDeployTrain(project(), { changedPathsOf: () => ["README.md"] });
    const held = cardState.deployWithheld(project(), [card("a")]);
    assert.match(held.reason, /does not exist on GitHub/);
  });

  await test("a conflict with main at Deploy to Main gives the reason and asks nobody to click again", async () => {
    release([["a", { [page("shared")]: "one\nTWO\nthree\n" }]], { trainReady: true, trainLocked: true });
    commit("main moves", null, { [page("shared")]: "one\n2\nthree\n" }); git("push", "-q", "origin", "main");
    await auto.processDeployTrain(project(), { changedPathsOf: () => ["README.md"] });
    const p = project();
    assert.strictEqual(p.trainStatus, "conflict");
    assert.match(p.trainNote, /by hand\. The deploy then carries on by itself\./);
    assert.ok(!/click Deploy to Main again/.test(p.trainNote));
    assert.match(cardState.deployWithheld(p, [card("a")]).action, /merges main into deploy\/x/);
  });

  // ── A fix for the refused release (PglMzjEGriViQfHEnC4k, 25 Dec 2026) ─────
  // "Ticket c" is built on "Ticket b", so b cannot come off: the release of 24 Dec.
  const FIX = "Correct the statement";
  const stacked = () => {
    release([["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }], ["c", { [page("c")]: "c\n" }, { dependsOnItemIds: ["b"] }]]);
    refuse("b");
  };
  // What a Deploy session files with its refusal (ROUTINE_INSTRUCTIONS.md, step 2e).
  const fileFix = (more = {}) => docs.set("backlogItems/f", enc({ projectId: PH, type: "bug", title: FIX, status: "backlog", desc: "## Outcome\nThe line is right.\n\n## Test steps\n1. Open it.\n\n## Dependencies\nNone\n\n## Spec reference\nREADME", notes: [], buildAfterTrain: true, releaseFix: { itemIds: ["b"], setBy: "claude", setAt: new Date(T0 + 1500) }, ...more }));
  const build = (more = {}) => write("backlogItems/f", { patchReady: true, patchFiles: [{ path: page("b"), content: "b, corrected\n" }], patchBaseSha: git("rev-parse", "origin/deploy/x"), buildAttemptId: "att", patchAttemptId: "att", lastFire: { sessionId: "cse_build", status: "started", at: new Date() }, builtByModel: "claude-opus-5-6",
    previewNotApplicable: "A text file only, nothing to preview.", factCheckNotApplicable: "It takes the statement out and names no company.", ...more });
  const landFix = async () => { await auto.landPatch(card("f")); await auto.flushFactChecks(); };
  const short = (t) => assert.ok(t.length <= 160 && /\nNext: /.test(t) && t.split("\n").length === 2, `two short lines (${t.length}): ${t}`);

  await test("a refused ticket another one is built on: the note, the card and the header offer a fix for this release by name, beside sending the other back", async () => {
    stacked();
    await auto.sweepDeployRefusals();
    const p = project(), all = ["a", "b", "c"].map(card);
    assert.match(p.trainNote, /Send "Ticket c" back too\..* Or file a fix for this release/);
    assert.match(cardState.deployGate(p, all).line, /Send "Ticket c" back too\..* Or file a fix for this release/);
    assert.match(cardState.cardState(card("b"), p, T0 + 5000, { projectItems: all }).line, /file a fix for this release, or send the other ticket back too/);
  });

  await test("Test step 5: a fix the Deploy session files with its refusal starts its build with no click, and the ticket it names is not taken off", async () => {
    release([["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }]]); // nothing is built on b: without a fix it would come off
    refuse("b"); fileFix();
    await auto.sweepDeployRefusals();
    assert.deepStrictEqual(trainLog(), ["Ticket b", "Ticket a"], "nothing comes off");
    assert.deepStrictEqual([card("b").status, card("b").deployRefusal.status], ["ready-to-publish", "open"]);
    assert.match(project().trainNote, /"Ticket b" was refused at deploy\. It stays on this release because "Correct the statement" is marked as its fix/);
    assert.strictEqual(new Date(project().deployNotifyRequestedAt).getTime(), T0, "and nothing deploys without it");
    short(notes("b").at(-1));
    const before = JSON.stringify([...docs]);
    await auto.sweepDeployRefusals();
    assert.strictEqual(JSON.stringify([...docs]), before, "said once");
    await auto.sweepDeferredBuilds(); await auto.flushBuildRequests();
    assert.deepStrictEqual([project().notifyItemIds, card("f").buildAfterTrain], [["f"], false]);
    short(notes("f").at(-1));
    // Without the mark the same ticket waits for the release, as before.
    release([["a", { [page("a")]: "a\n" }]]); fileFix({ releaseFix: null });
    await auto.sweepDeferredBuilds(); await auto.flushBuildRequests();
    assert.deepStrictEqual([project().notifyItemIds, card("f").buildAfterTrain], [undefined, true]);
  });

  await test("another refused ticket no fix names still comes off, and the rest does not deploy without the fix", async () => {
    release([["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }], ["c", { [page("c")]: "c\n" }]]);
    refuse("b"); refuse("c"); fileFix();
    await auto.sweepDeployRefusals();
    assert.deepStrictEqual([card("c").status, card("b").status], ["backlog", "ready-to-publish"]);
    assert.strictEqual(card("c").buildAfterTrain, true, "held for the next release as before");
    assert.strictEqual(new Date(project().deployNotifyRequestedAt).getTime(), T0);
    assert.match(project().trainNote, /because "Correct the statement" is marked as its fix/);
  });

  await test("Test steps 2 and 3: the fix lands on the locked release, clears the refusal it names with one comment, leaves another ticket's flag, and the release waits for its approval", async () => {
    stacked();
    const flag = { reason: "waiting-on-input", kind: "wordpress-step", note: "Not applied.", setBy: "claude", setAt: new Date(T0 + 1000) };
    write("backlogItems/c", { blocked: flag }); write("backlogItems/b", { blocked: flag });
    fileFix({ buildAfterTrain: false }); build();
    // While the merge runs, and while a Deploy session is still looking at it, it is held with the note there was.
    for (const [busy, over] of [[{ trainReady: true }, { trainReady: false }], [{ deployRoutine: { status: "in-progress", firedAt: new Date(), heartbeatAt: new Date() } }, { deployRoutine: { status: "error", sessionId: "cse_deploy", firedAt: new Date(T0), finishedAt: new Date(T0 + 2000), errorMessage: "Ticket b: x" } }]]) {
      write(`projects/${PH}`, busy);
      await landFix();
      assert.deepStrictEqual([card("f").status, card("f").buildAfterTrain, card("f").patchReady], ["backlog", true, true], JSON.stringify(busy));
      assert.ok(notes("f").some((t) => t.startsWith("Built, and held for the next release")));
      write(`projects/${PH}`, over);
    }
    const said = notes("b").length;
    await landFix();
    const f = card("f"), b = card("b"), c = card("c"), p = project();
    assert.deepStrictEqual([f.status, f.releaseFix, f.releaseFixLanded.itemIds, f.buildAfterTrain], ["ready-for-testing", null, ["b"], false]);
    assert.strictEqual(trainLog()[0], FIX);
    assert.strictEqual(git("show", `origin/deploy/x:${page("b")}`), "b, corrected");
    assert.deepStrictEqual([b.status, b.blocked, b.deployRefusal], ["ready-to-publish", null, null]);
    assert.strictEqual(notes("b").length, said + 1);
    assert.match(notes("b").at(-1), /^Refusal cleared: "Correct the statement" fixes it, on this release\./); short(notes("b").at(-1));
    assert.strictEqual(c.blocked.note, "Not applied.", "a ticket it does not name keeps its flag");
    assert.match(p.trainNote, /waits for "Correct the statement" to be approved: it fixes "Ticket b"/);
    assert.strictEqual(p.trainLocked, true);
    // The flag nobody fixed taken off by hand: the release reads as locked, waiting for the fix.
    write("backlogItems/c", { blocked: null });
    const all = () => ["a", "b", "c", "f"].map(card);
    assert.strictEqual(cardState.trainStuckReason(p, all()), "locked-unapproved");
    assert.match(cardState.trainState(p, all(), Date.now()).line, /^Release locked · Correct the statement not approved yet/);
    // Test step 4: approve it, and Deploy to Main is offered; nothing else is approved again.
    write("backlogItems/f", { status: "ready-to-publish", approvedAt: new Date() });
    assert.strictEqual(cardState.deployWithheld(p, all()), null);
    assert.strictEqual(cardState.deployGate(p, all()), null);
    for (const id of ["a", "b", "c"]) assert.deepStrictEqual([card(id).status, new Date(card(id).approvedAt).getTime()], ["ready-to-publish", T0 - 60000]);
    assert.strictEqual(await auto.noTicketRefused(p, all()), true, "and the deploy refuses nothing");
  });

  await test("Test step 2: a patch without the mark, or naming a ticket that has left the release, is held as before", async () => {
    for (const releaseFix of [null, { itemIds: ["gone"], setBy: "claude", setAt: new Date() }]) {
      stacked(); fileFix({ buildAfterTrain: false, releaseFix }); build();
      await landFix();
      assert.deepStrictEqual([card("f").status, card("f").buildAfterTrain], ["backlog", true]);
      assert.deepStrictEqual(trainLog(), ["Ticket c", "Ticket b", "Ticket a"]);
      assert.strictEqual(card("b").deployRefusal.status, "open");
    }
  });

  await test("a statement that failed at deploy does not refuse the release again once its fix has landed; the ones that passed stay passed", async () => {
    release([["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }, { factCheck: { ...passedOf(claims), id: "x", patch: "p1", list: { claims, notApplicable: null, patch: "p1" } } }]]);
    write("backlogItems/b", { factCheckResult: { checkId: "deploy", model: "claude-opus-5-6", runId: "cse_deploy", at: new Date(), unlisted: [], results: [{ hash: factCheck.claimsOf({ factClaims: claims })[0].hash, result: "fail", reason: "the page does not say it" }] } });
    fileFix({ buildAfterTrain: false });
    await auto.sweepDeployRefusals();
    assert.strictEqual(card("b").deployRefusal.status, "open");
    assert.notStrictEqual(factCheck.deployProblem(card("b")), "");
    build(); await landFix();
    const b = card("b");
    assert.deepStrictEqual([b.deployRefusal, factCheck.deployProblem(b)], [null, ""]);
    assert.deepStrictEqual(factCheck.claimsOf(b, { released: true }).map((c) => c.statement), [claims[1].statement]);
    assert.deepStrictEqual([b.factCheck.corrected[0].statement, b.factCheck.corrected[0].by], [claims[0].statement, "f"], "kept, for the Deploy session to look for");
  });

  await test("a fix that is sent back is that release's fix again: its rebuild is not held by the release", async () => {
    stacked(); fileFix({ buildAfterTrain: false }); build(); await landFix();
    assert.strictEqual(card("f").status, "ready-for-testing");
    write("backlogItems/f", { status: "backlog", revertRequested: true, rebuildAfterRevert: true });
    await auto.processRevertFromTrain(card("f")); await auto.flushBuildRequests();
    const f = card("f");
    assert.deepStrictEqual([f.releaseFix.itemIds, f.releaseFixLanded, !!f.buildAfterTrain, project().notifyItemIds], [["b"], null, false, ["f"]]);
    // And the release waits for it, with b's refusal still cleared.
    const all = ["a", "b", "c", "f"].map(card);
    assert.strictEqual(card("b").deployRefusal, null);
    write(`projects/${PH}`, { deployRefused: null });
    assert.match(cardState.deployWithheld(project(), all).reason, /waits for "Correct the statement" to be built and approved/);
    assert.match(cardState.deployGate(project(), all).line, /"Correct the statement"/);
    write(`projects/${PH}`, { trainReady: true });
    await auto.processDeployTrain(project(), { changedPathsOf: () => ["ph-website/README.md"] });
    assert.ok(!ghCalls().some((l) => l.startsWith("pr create")), "nothing merges without it");
    assert.deepStrictEqual([project().trainReady, /because "Correct the statement" is marked as its fix/.test(project().trainNote)], [false, true]);
  });

  await test("once the release has merged nothing is a fix for it any more", async () => {
    release([["a", { [page("a")]: "a\n" }], ["f", { [page("f")]: "f\n" }, { releaseFixLanded: { itemIds: ["a"], at: new Date() } }]]);
    docs.set("backlogItems/late", enc({ projectId: PH, title: "Late", status: "backlog", notes: [], releaseFix: { itemIds: ["a"], setBy: "claude", setAt: new Date() } }));
    await auto.finishTrain(project(), "deploy/x", 7, [card("a"), card("f")], { touchesBacklogTracker: false });
    assert.deepStrictEqual([card("f").status, card("f").releaseFixLanded, card("late").releaseFix, project().trainLocked], ["published-live", null, null, false]);
  });

  // ── A fix that lands with no commit of its own, or behind a held patch ─────
  // (the review of the first build of PglMzjEGriViQfHEnC4k, 25 Dec 2026)
  const FIXC = "Correct the other statement";
  const readyFix = (id, title, names, files) => { fileFix({ title, releaseFix: { itemIds: names, setBy: "claude", setAt: new Date() }, buildAfterTrain: false }); if (id !== "f") { docs.set(`backlogItems/${id}`, docs.get("backlogItems/f")); docs.delete("backlogItems/f"); }
    write(`backlogItems/${id}`, { patchReady: true, patchFiles: files, patchBaseSha: git("rev-parse", "origin/deploy/x"), buildAttemptId: "att", patchAttemptId: "att", lastFire: { sessionId: "cse_build", status: "started", at: new Date() }, builtByModel: "claude-opus-5-6",
      previewNotApplicable: "A text file only, nothing to preview.", factCheckNotApplicable: "It takes the statement out and names no company." }); };
  const landNow = async (id) => { await auto.landPatch(card(id)); await auto.flushFactChecks(); };
  const cards = (...ids) => ids.map(card);
  const spent = (id, names) => { const f = card(id); assert.deepStrictEqual([f.status, f.releaseFix, f.releaseFixLanded && f.releaseFixLanded.itemIds, f.releaseFixLanded && f.releaseFixLanded.clearing, !!f.patchReady], ["ready-for-testing", null, names, undefined, false]); assert.ok(f.releaseFixLanded.at instanceof Date || Date.parse(f.releaseFixLanded.at)); };

  await test("a fix carried by another fix's commit clears the refusal it names, once, and nothing comes off afterwards", async () => {
    stacked(); refuse("c"); // c is built on b, and both are refused
    const fixC = { path: page("c"), content: "c, corrected\n" };
    fileFix(); docs.delete("backlogItems/f");
    readyFix("g", FIXC, ["c"], [fixC]);
    readyFix("f", FIX, ["b"], [{ path: page("b"), content: "b, corrected\n" }, fixC]);
    const before = notes("c").length;
    await landNow("f");
    assert.match(project().trainNote, /Not landed yet: "Correct the other statement"/);
    assert.deepStrictEqual([card("b").deployRefusal, card("c").deployRefusal.status], [null, "open"], "f does not name c");
    await landNow("g");
    const g = card("g");
    assert.deepStrictEqual([g.carriedByItem, g.carriedByCommit, g.deployCommit], ["f", card("f").deployCommit, card("f").deployCommit]);
    spent("f", ["b"]); spent("g", ["c"]);
    assert.strictEqual(card("c").deployRefusal, null);
    assert.deepStrictEqual(notes("c").slice(before).filter((t) => t.startsWith("Refusal cleared")), ['Refusal cleared: "Correct the other statement" fixes it, on this release.\nNext: approve that fix, then click Deploy to Main.']);
    assert.strictEqual(notes("c").length, before + 1); short(notes("c").at(-1));
    assert.match(project().trainNote, /^This release waits for "Correct the other statement" to be approved: it fixes "Ticket c"\./);
    assert.ok(!/Not landed yet/.test(project().trainNote));
    // Both approved: Deploy to Main is offered, and the next sweep takes nothing off.
    for (const id of ["f", "g"]) write(`backlogItems/${id}`, { status: "ready-to-publish", approvedAt: new Date() });
    assert.strictEqual(cardState.deployGate(project(), cards("a", "b", "c", "f", "g")), null);
    const state = JSON.stringify([...docs]);
    await auto.sweepDeployRefusals();
    assert.strictEqual(JSON.stringify([...docs]), state);
    assert.deepStrictEqual(trainLog(), [FIX, "Ticket c", "Ticket b", "Ticket a"]);
    assert.strictEqual(await auto.noTicketRefused(project(), cards("a", "b", "c", "f", "g")), true);
  });

  await test("a fix already on the train lands the same way: the refusal it names is cleared with one comment", async () => {
    // Its commit was pushed by hand and never stamped on the card.
    release([["b", { [page("b")]: "b\n" }]]); refuse("b");
    git("checkout", "-q", "deploy/x"); const sha = commit(FIX, "f", { [page("b")]: "b, corrected\n" }); git("push", "-q", "origin", "deploy/x"); git("checkout", "-q", "main");
    readyFix("f", FIX, ["b"], [{ path: page("b"), content: "b, corrected\n" }]);
    await landNow("f");
    assert.deepStrictEqual([card("f").deployCommits, card("f").carriedByCommit], [[sha], null]);
    spent("f", ["b"]);
    assert.deepStrictEqual([card("b").status, card("b").deployRefusal, notes("b").length], ["ready-to-publish", null, 1]);
    assert.match(notes("b")[0], /^Refusal cleared: "Correct the statement" fixes it/); short(notes("b")[0]);
    assert.match(project().trainNote, /^This release waits for "Correct the statement" to be approved: it fixes "Ticket b"\./);
    await auto.sweepDeployRefusals();
    assert.deepStrictEqual(trainLog(), [FIX, "Ticket b"]);
  });

  await test("a fix whose correction is already on main clears the refusal, says so, and Deploy to Main is offered at once", async () => {
    const onMain = [{ path: page("shared"), content: "one\ntwo\nthree\n" }];
    release([["b", { [page("b")]: "b\n" }]]); refuse("b");
    write(`projects/${PH}`, { deployRefused: { key: cardState.deployTrainKey([card("b")]), reason: "refused", action: "file a fix", at: new Date(T0 + 2000) } });
    assert.ok(cardState.deployWithheld(project(), [card("b")]), "withheld before");
    readyFix("f", FIX, ["b"], onMain);
    await landNow("f");
    assert.deepStrictEqual([card("f").noDeploymentRequired, card("f").deployCommit], [true, undefined]);
    spent("f", ["b"]);
    assert.deepStrictEqual([card("b").status, card("b").deployRefusal, notes("b")], ["ready-to-publish", null, ['Refusal cleared: "Correct the statement" found its correction already on main.\nNext: click Deploy to Main.']]);
    short(notes("b")[0]);
    assert.match(project().trainNote, /already on main, so that no longer refuses this release\. Next: click Deploy to Main\./);
    assert.strictEqual(cardState.deployWithheld(project(), cards("b")), null);
    assert.deepStrictEqual([cardState.deployGate(project(), cards("b", "f")), cardState.trainStuckReason(project(), cards("b", "f")), cardState.trainState(project(), cards("b", "f"), Date.now()).state], [null, null, "approved"]);
    await auto.sweepDeployRefusals();
    assert.deepStrictEqual(trainLog(), ["Ticket b"]);

    // Another ticket still refuses the release: it says so, and Deploy to Main stays away.
    release([["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }]]); refuse("a"); refuse("b");
    write(`projects/${PH}`, { deployRefused: { key: cardState.deployTrainKey(cards("a", "b")), reason: "refused", action: "file a fix", at: new Date(T0 + 2000) } });
    readyFix("f", FIX, ["b"], onMain);
    await landNow("f");
    assert.deepStrictEqual([card("a").deployRefusal.status, card("b").deployRefusal], ["open", null]);
    assert.match(project().trainNote, /Still refused: "Ticket a"\.$/);
    assert.ok(cardState.deployWithheld(project(), cards("a", "b")));
  });

  await test("a refusal that could not be cleared when its fix landed is cleared on the next run, and the ticket is never taken off for it", async () => {
    release([["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }]]); refuse("b");
    readyFix("f", FIX, ["b"], [{ path: page("b"), content: "b, corrected\n" }]);
    // Every write to b fails, as when Firestore is unavailable for a moment.
    writesFail = (name) => name === "backlogItems/b";
    try {
      await landNow("f");
      assert.deepStrictEqual([card("f").status, card("f").releaseFixLanded.clearing, card("b").deployRefusal.status, notes("b").length], ["ready-for-testing", true, "open", 0]);
      await auto.sweepDeployRefusals();
      assert.deepStrictEqual([card("b").status, trainLog()], ["ready-to-publish", [FIX, "Ticket b", "Ticket a"]], "still down: it waits, and b stays on");
    } finally { writesFail = () => false; }
    await auto.sweepDeployRefusals();
    spent("f", ["b"]);
    assert.deepStrictEqual([card("b").status, card("b").deployRefusal, notes("b").length], ["ready-to-publish", null, 1]);
    assert.match(project().trainNote, /waits for "Correct the statement" to be approved/);
    assert.deepStrictEqual(trainLog(), [FIX, "Ticket b", "Ticket a"]);
    // Nothing it names is on the release any more: only the mark goes, and what it named and when are kept.
    write("backlogItems/f", { releaseFixLanded: { itemIds: ["gone"], at: new Date(T0), clearing: true } });
    const said = project().trainNote;
    await auto.sweepDeployRefusals();
    spent("f", ["gone"]);
    assert.deepStrictEqual([new Date(card("f").releaseFixLanded.at).getTime(), project().trainNote], [T0, said]);
  });

  await test("sweepBuildQueue: a fix queued behind a patch held for the next release has its build requested; another ticket, or a fix behind a patch that is landing, waits", async () => {
    const setUp = (fix = {}, ahead = {}) => {
      release([["b", { [page("b")]: "b\n" }]]); refuse("b");
      docs.set("backlogItems/w1", enc({ projectId: PH, title: "Ahead", status: "backlog", notes: [], patchReady: true, buildAfterTrain: true, ...ahead }));
      fileFix({ buildAfterTrain: false, queuedAfter: { itemId: "w1", title: "Ahead", at: new Date() }, ...fix });
    };
    const run = async () => { await auto.sweepBuildQueue(); await auto.sweepDeferredBuilds(); await auto.flushBuildRequests(); return [project().notifyItemIds, card("f").queuedAfter && card("f").queuedAfter.itemId, !!card("f").buildAfterTrain]; };
    setUp();
    assert.deepStrictEqual(await run(), [["f"], null, false]);
    assert.deepStrictEqual(notes("f"), ['Queue: "Ahead" is held for the next release, so this fix goes ahead.\nNext: it builds now and lands on this release.']); short(notes("f")[0]);
    assert.strictEqual(card("w1").buildAfterTrain, true, "the patch ahead is still held");
    setUp({ releaseFix: null });
    assert.deepStrictEqual(await run(), [undefined, "w1", false], "not a fix");
    setUp({ releaseFix: { itemIds: ["gone"], setBy: "claude", setAt: new Date() } });
    assert.deepStrictEqual(await run(), [undefined, "w1", false], "names nothing on this release");
    setUp({}, { buildAfterTrain: false });
    assert.deepStrictEqual(await run(), [undefined, "w1", false], "that patch is landing");
    setUp(); write(`projects/${PH}`, { trainReady: true });
    assert.deepStrictEqual(await run(), [undefined, "w1", false], "the merge is running");
  });

  await test("a fix the automation starts while its release is closing is not told to wait for the merge, and a ticket only named by a fix is not called refused", async () => {
    const waits = /once|as soon as|has merged/;
    release([["b", { [page("b")]: "b\n" }], ["d", { [page("d")]: "d\n" }]]); refuse("b");
    const starts = async (more, sweep) => {
      docs.delete("backlogItems/f"); write(`projects/${PH}`, { notifyItemIds: null });
      fileFix({ buildAfterTrain: false, ...more });
      await sweep(); await auto.flushBuildRequests();
      assert.deepStrictEqual([project().notifyItemIds, !!card("f").buildAfterTrain], [["f"], false]);
      assert.ok(notes("f").length > 0); for (const t of notes("f")) assert.ok(!waits.test(t), t);
    };
    const dependency = { dependsOnItemIds: ["d"], blocked: { reason: "waiting-on-dependency", note: "Waiting for: Ticket d.", setBy: "build-order", setAt: new Date() } };
    await starts(dependency, () => auto.sweepDependencyWaits());
    await starts(dependency, () => auto.releaseDependents(new Map([[PH, { ids: new Set(["d"]), project: project() }]])));
    await starts({ blocked: { reason: "waiting-on-input", note: "Which?", recommendation: "The first.", setBy: "claude", setAt: new Date(T0) } }, () => auto.sweepAutoAnswers());
    // The fix itself is refused, and names d, which never was.
    release([["d", { [page("d")]: "d\n" }], ["e", { [page("e")]: "e\n" }, { releaseFixLanded: { itemIds: ["d"], at: new Date(T0) } }]]);
    refuse("e");
    await auto.sweepDeployRefusals();
    assert.deepStrictEqual(card("e").releaseFix.itemIds, ["d"]);
    assert.match(project().trainNote, /^Not merged: "Ticket d" still needs a correction\. It stays on this release because "Ticket e" is marked as its fix\./);
    assert.match(notes("d").at(-1), /^This ticket stays on the release: "Ticket e" fixes it\./); short(notes("d").at(-1));
  });

  // ── The release is held on the fix itself, not on the refusal it clears ────
  // (the second review of PglMzjEGriViQfHEnC4k, 25 Dec 2026)
  const ab = () => release([["a", { [page("a")]: "a\n" }], ["b", { [page("b")]: "b\n" }]]);
  const approve = (id) => write(`backlogItems/${id}`, { status: "ready-to-publish", approvedAt: new Date() });
  // An approved release whose Deploy session has reported, waiting for the train's tests.
  const arm = () => write(`projects/${PH}`, { trainReady: true, trainStatus: "deploying", trainHold: "tests-running", deployRefused: null, deployNotifyRequestedAt: new Date(), deployRoutine: { status: "done", firedAt: new Date(), finishedAt: new Date() } });
  // One pass of the armed deploy: did it reach `gh pr create`, and with which tickets?
  const deployPass = async () => {
    fs.writeFileSync(ghLog, "");
    await auto.processDeployTrain(project(), { changedPathsOf: () => ["ph-website/README.md"] }).catch((err) => assert.match(err.message, /pr create/)); // the stand-in GitHub ends it there
    const text = fs.readFileSync(ghLog, "utf8");
    return /pr create/.test(text) ? ["a", "b", "f", "g"].filter((id) => text.includes(`Backlog item: ${id}`)).join(",") : null;
  };
  // Failed testing (or an eject) on a landed fix, taken off the branch.
  const sendBack = async (id) => {
    write(`backlogItems/${id}`, { status: "backlog", revertRequested: true, rebuildAfterRevert: true, lastFailureReason: { category: "tests", cause: "code-wrong", text: "red", at: new Date() } });
    await auto.processRevertFromTrain(card(id)); await auto.flushBuildRequests();
  };
  const WAITS = 'This release waits for "Correct the statement" to be built and approved.';
  const branchB = () => { git("fetch", "-q", "origin"); return git("show", `origin/deploy/x:${page("b")}`); };

  await test("an armed deploy whose landed fix is sent back by the tests merges nothing and names the fix; rebuilt and approved, Deploy to Main is offered and goes on with all three", async () => {
    ab(); refuse("b"); fileFix({ buildAfterTrain: false }); await auto.sweepDeployRefusals();
    build(); await landFix(); approve("f"); arm();
    // What ejectRedCulprits writes, then the real send-back: the advisor is asked, and says nothing.
    write("backlogItems/f", { status: "backlog", revertRequested: true, rebuildAfterRevert: true, lastFailureReason: { category: "tests", summary: "red", text: "failed on its own commit", action: "failed-testing", at: new Date(), cause: "code-wrong", run: { id: "9", workflow: "firestore-rules-test.yml", url: "", sha: card("f").deployCommit, attempt: 2 }, wasApproved: true } });
    await auto.handleSendBack(card("f"));
    assert.deepStrictEqual([await deployPass(), project().trainReady], [null, true], "held, not refused, while the advisor decides");
    await auto.handleSendBack(card("f"), { now: Date.now() + 11 * 60000 });
    assert.deepStrictEqual([card("f").status, card("f").releaseFix.itemIds, card("f").releaseFixLanded, card("f").deployCommit], ["backlog", ["b"], null, null]);
    assert.deepStrictEqual([branchB(), card("b").deployRefusal], ["b", null], "b is uncorrected again, and nothing refuses it");
    const log = trainLog();
    assert.strictEqual(await deployPass(), null, "no pull request");
    let p = project();
    assert.deepStrictEqual([p.trainReady, p.trainStatus, p.trainHold, trainLog()], [false, "idle", null, log], "stopped, with no version bump");
    assert.match(p.trainNote, /^Not merged: "Ticket b" still needs a correction\. It stays on this release because "Correct the statement" is marked as its fix\. Next: When "Correct the statement" has landed, approve it and click Deploy to Main\.$/);
    assert.deepStrictEqual([card("b").status, card("b").deployRefusal], ["ready-to-publish", null], "one mechanism: the refusal does not come back");
    // The hold does not rest on what was recorded: armed again with nothing on record, it stops again.
    arm();
    assert.deepStrictEqual([await deployPass(), project().trainReady], [null, false]);
    await auto.sweepDeployRefusals();
    assert.strictEqual(card("b").status, "ready-to-publish", "and b is not taken off");
    // Its rebuild starts now that the deploy has stopped.
    await auto.sweepDeferredBuilds(); await auto.flushBuildRequests();
    assert.ok(project().notifyItemIds.includes("f"));
    build(); await landFix();
    assert.match(cardState.deployGate(project(), cards("a", "b", "f")).line, /appears when Correct the statement is approved/);
    approve("f");
    p = project();
    assert.deepStrictEqual([cardState.deployWithheld(p, cards("a", "b", "f")), cardState.deployGate(p, cards("a", "b", "f"))], [null, null]);
    for (const id of ["a", "b"]) assert.strictEqual(new Date(card(id).approvedAt).getTime(), T0 - 60000, "approved once");
    arm();
    assert.deepStrictEqual([await deployPass(), branchB()], ["a,b,f", "b, corrected"]);
  });

  await test("a wordpress-step refusal whose fix lands and is sent back in testing: Deploy to Main is withheld with nothing refused on record", async () => {
    ab(); write("backlogItems/b", { blocked: { reason: "waiting-on-input", kind: "wordpress-step", note: "Not applied: line wrong", setBy: "claude", setAt: new Date(T0 + 1000) } });
    fileFix({ buildAfterTrain: false }); build(); await landFix();
    assert.strictEqual(card("b").blocked, null);
    await sendBack("f");
    const all = cards("a", "b", "f");
    for (const deployRefused of [null, { key: "another train", reason: "x", at: new Date(T0) }]) {
      write(`projects/${PH}`, { deployRefused });
      assert.strictEqual(cardState.deployWithheld(project(), all).reason, WAITS);
      assert.match(cardState.deployGate(project(), all).line, /^Deploy to Main waits for "Correct the statement" to be built and approved\./);
    }
    arm();
    assert.strictEqual(await deployPass(), null);
  });

  await test("two fixes for one release, one approved and one still to come: Deploy to Main is not offered and an armed deploy stops, naming that one", async () => {
    ab(); refuse("b");
    readyFix("g", FIXC, ["a"], [{ path: page("a"), content: "a, corrected\n" }]);
    readyFix("f", FIX, ["b"], [{ path: page("b"), content: "b, corrected\n" }]);
    await landNow("f"); approve("f");
    const all = () => cards("a", "b", "f", "g");
    assert.match(cardState.deployWithheld(project(), all()).reason, /waits for "Correct the other statement" to be built/);
    assert.strictEqual(cardState.deployGate(project(), all()).kind, "fix");
    arm();
    assert.deepStrictEqual([await deployPass(), project().trainReady], [null, false]);
    assert.match(project().trainNote, /because "Correct the other statement" is marked as its fix/);
    await landNow("g"); approve("g");
    assert.strictEqual(cardState.deployGate(project(), all()), null);
    arm();
    assert.strictEqual(await deployPass(), "a,b,f,g");
  });

  await test("a fix carried by a ticket that is sent back leaves the release with it, and is that release's fix again", async () => {
    ab(); refuse("b");
    const files = [{ path: page("a"), content: "a, corrected\n" }];
    readyFix("g", FIXC, ["a"], files);
    readyFix("f", FIX, ["b"], [{ path: page("b"), content: "b, corrected\n" }, ...files]);
    await landNow("f"); await landNow("g");
    assert.strictEqual(card("g").carriedByItem, "f");
    await sendBack("f");
    assert.deepStrictEqual([card("g").status, card("g").releaseFix.itemIds, card("g").releaseFixLanded], ["backlog", ["a"], null]);
    build(); await landFix(); approve("f"); arm();
    assert.strictEqual(await deployPass(), null, "f is back, g is not");
    assert.match(project().trainNote, /because "Correct the other statement" is marked as its fix/);
  });

  for (const [how, again] of [["with a new commit", "b, corrected and tidied\n"], ["with no diff, already on the train", "b, corrected\n"]]) {
    await test(`a landed fix patched again in Ready for Testing (${how}) keeps what it fixes; sent back, it is that fix again and its build is requested`, async () => {
      ab(); refuse("b"); fileFix({ buildAfterTrain: false }); build(); await landFix();
      const first = card("f").releaseFixLanded, commits = trainLog().length;
      build({ patchFiles: [{ path: page("b"), content: again }] }); await landFix();
      assert.deepStrictEqual([card("f").status, card("f").patchReady, trainLog().length - commits], ["ready-for-testing", false, again === "b, corrected\n" ? 0 : 1]);
      assert.deepStrictEqual(card("f").releaseFixLanded, first, "the record is as it was");
      write(`projects/${PH}`, { notifyItemIds: null });
      await sendBack("f");
      const f = card("f");
      assert.deepStrictEqual([f.releaseFix.itemIds, f.releaseFixLanded, !!f.buildAfterTrain, project().notifyItemIds], [["b"], null, false, ["f"]]);
      assert.ok(!notes("f").some((t) => /as soon as that train has merged/.test(t)));
      assert.strictEqual(cardState.trainStuckReason(project(), cards("a", "b", "f")), null, "its build is in hand");

      // Landed while b could not be written: `clearing` outlives the second patch, which clears it.
      for (const down of [true, false]) {
        ab(); refuse("b"); fileFix({ buildAfterTrain: false }); build();
        writesFail = (name) => name === "backlogItems/b";
        try {
          await landFix();
          assert.strictEqual(card("f").releaseFixLanded.clearing, true);
          if (!down) writesFail = () => false;
          build({ patchFiles: [{ path: page("b"), content: again }] }); await landFix();
        } finally { writesFail = () => false; }
        const { itemIds, clearing } = card("f").releaseFixLanded;
        assert.deepStrictEqual([card("f").status, itemIds, clearing], ["ready-for-testing", ["b"], down ? true : undefined]);
        assert.strictEqual(card("b").deployRefusal ? card("b").deployRefusal.status : null, down ? "open" : null);
      }
      // None of what it named is on the release any more: the record goes.
      write("backlogItems/f", { releaseFixLanded: { itemIds: ["gone"], at: new Date(T0) } });
      build({ patchFiles: [{ path: page("b"), content: again }] }); await landFix();
      assert.deepStrictEqual([card("f").status, card("f").releaseFixLanded], ["ready-for-testing", null]);
    });
  }

  console.log(failed ? `\n${failed} failed` : "\nfact-check-flow: all passed");
  process.exit(failed ? 1 : 0);
})();
