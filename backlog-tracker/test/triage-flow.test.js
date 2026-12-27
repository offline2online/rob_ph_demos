// The advisor takes every send-back first (ugWwh1Mvgc0QqSA56lRn): the REAL
// run-backlog-automation.js against a throwaway git remote, a fake `gh` and an
// in-memory Firestore. One test per ticket Test step: the document fix, files
// from an older train, an unrelated test, the ticket's own test, a code fault,
// the second send-back, no answer in 10 minutes, and the rework log of each.
// What an advisor session writes (triageDecision) is written here by hand.
// No network, no credentials.   node test/triage-flow.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "triage-flow-"));
const ghState = path.join(root, "gh.json"), ghLog = path.join(root, "gh.log");
fs.mkdirSync(path.join(root, "bin"));
fs.writeFileSync(path.join(root, "bin", "gh"), `#!/usr/bin/env node
const fs = require("fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(ghState)}, "utf8"));
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(ghLog)}, a.join(" ") + "\\n");
const out = (v) => process.stdout.write(typeof v === "string" ? v : JSON.stringify(v));
let m;
if (a[0] === "run" && a[1] === "view") out((st.logs || {})[a[2]] || "");
else if (a[0] === "run" && a[1] === "list") out(st.failures || []);
else if ((m = /actions\\/runs\\/(\\d+)/.exec(a[1] || ""))) out((st.runs || {})[m[1]] || {});
else out("");
`, { mode: 0o755 });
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
  return op === "EQUAL" ? same(v, value) : op === "IN" ? value.arrayValue.values.some((x) => same(x, v)) : false;
};
let created = 0;
global.fetch = async (url, o = {}) => {
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  const body = o.body ? JSON.parse(o.body) : null;
  if (url.endsWith(":runQuery")) {
    const q = body.structuredQuery, c = q.from[0].collectionId;
    return reply(200, [...docs].filter(([n, f]) => n.split("/")[0] === c && n.split("/").length === 2 && matches(f, q.where)).map(([n, fields]) => ({ document: { name: `x/documents/${n}`, fields } })));
  }
  if (url.endsWith(":commit")) {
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
  if (o.method === "POST") { const id = `new${++created}`; docs.set(`${name}/${id}`, body.fields); return reply(200, { name: `x/documents/${name}/${id}` }); }
  if (o.method === "PATCH") {
    if (!docs.has(name)) docs.set(name, {});
    for (const p of [...new URLSearchParams(query)].filter(([k]) => k === "updateMask.fieldPaths").map(([, v]) => v)) put(docs.get(name), p, at(body.fields, p));
    return reply(200);
  }
  if (o.method === "DELETE") return reply(docs.delete(name) ? 200 : 404);
  return docs.has(name) ? reply(200, { fields: docs.get(name) }) : reply(404);
};
const auto = require("../scripts/run-backlog-automation.js");
const triage = require("../functions/triage");
const enc = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, auto.tv(v)]));
const doc = (name) => (docs.has(name) ? auto.fdoc(docs.get(name)) : null);
const card = (id = "t1") => ({ id, ...doc(`backlogItems/${id}`) });
const project = () => doc("projects/P1");
const write = (id, fields) => { for (const [k, v] of Object.entries(enc(fields))) put(docs.get(`backlogItems/${id}`), k, v); };
const history = (id = "t1") => [...docs].filter(([n]) => n.startsWith(`backlogItems/${id}/contextHistory/`)).map(([, f]) => auto.fdoc(f).text);
const ghCalls = () => fs.readFileSync(ghLog, "utf8").split("\n").filter(Boolean);

// ── The train ──────────────────────────────────────────────────────────────
// main: a console with a page, a server file, a spec and three tests.
// deploy/x: ticket t0 (a line in app.js and the spec), then ticket t1.
const WF = "firestore-rules-test.yml";
let work;
const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const file = (p, text) => { const f = path.join(work, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const commit = (subject, id, files) => {
  for (const [p, t] of Object.entries(files)) file(p, t);
  git("add", "-A"); git("commit", "-qm", `${subject}${id ? `\n\nBacklog item: ${id}` : ""}`);
  return git("rev-parse", "HEAD");
};
const APP = "backlog-tracker/public/js/app.js", SPEC = "backlog-tracker/REQUIREMENTS.md", SERVER = "backlog-tracker/functions/server.js";
const app = (...extra) => `${["const a = 1;", "const b = 2;", "const c = 3;", "const d = 4;", "const e = 5;", ...extra].join("\n")}\n`;
const onTrain = (p) => git("show", `origin/deploy/x:${p}`);
const trainLog = () => git("log", "--format=%s", "origin/main..origin/deploy/x").split("\n");
function repo({ t1 }) {
  const dir = fs.mkdtempSync(path.join(root, "repo-"));
  const origin = path.join(dir, "origin.git"); work = path.join(dir, "work");
  fs.mkdirSync(origin); fs.mkdirSync(work);
  execFileSync("git", ["init", "--bare", "--quiet", origin]);
  git("init", "-q", "-b", "main");
  const base = commit("base", null, {
    [APP]: app(), [SERVER]: "module.exports = 1;\n", [SPEC]: "# Spec\nThe list sorts by date.\nEnd.\n",
    "backlog-tracker/test/app.test.js": `const fs = require("fs");\nfs.readFileSync(require("path").join(__dirname, "..", "public", "js", "app.js"));\n`,
    "backlog-tracker/test/clock.test.js": `require("./helper");\n`, "backlog-tracker/test/helper.js": "module.exports = Date.now;\n",
  });
  git("remote", "add", "origin", origin); git("push", "-q", "-u", "origin", "main");
  git("checkout", "-q", "-b", "deploy/x");
  const t0 = commit("Ticket zero", "t0", { [APP]: app("const zero = 0;"), [SPEC]: "# Spec\nZero is shown.\nThe list sorts by date.\nEnd.\n" });
  const landed = t1 ? commit("Ticket one", "t1", t1) : null;
  git("push", "-q", "-u", "origin", "deploy/x"); git("checkout", "-q", "main");
  process.chdir(work);
  return { base, t0, landed };
}
const T0 = Date.parse("2026-12-23T01:00:00Z");
const MIN = 60000;
function board(t1, st = {}) {
  docs.clear();
  docs.set("projects/P1", enc({ name: "X", deployBranch: "deploy/x", repoFolder: "backlog-tracker" }));
  docs.set("backlogItems/t1", enc({ projectId: "P1", type: "feature", title: "Ticket one", desc: "## Outcome\nIt works.", model: "advanced", builtByModel: "claude-opus-5-5", testRound: 1, buildCount: 1, sendBacks: [], sendBackCount: 0, countedSendBacks: 0, notes: [], deployBranch: "deploy/x", ...t1 }));
  fs.writeFileSync(ghState, JSON.stringify(st)); fs.writeFileSync(ghLog, "");
}
const sentBack = (sha, reason, more = {}) => ({ status: "backlog", deployCommit: sha, deployCommits: [sha], revertRequested: true, rebuildAfterRevert: true, lastFailureReason: { at: new Date(T0), ...reason }, ...more });
const review = (cause, text) => ({ cause, causes: [cause], category: cause, text, action: "review-kickback" });
const tests = (run, summary) => ({ category: "tests", summary, text: `${summary} failed`, action: "failed-testing", cause: "code-wrong", run: { id: "900", workflow: WF, url: "https://gh/run/900", attempt: 2, ...run }, wasApproved: false });

// One automation run, in main()'s order, as of `min` minutes after the ask.
async function run(min = 0) {
  const Real = Date;
  global.Date = class extends Real {
    constructor(...a) { if (a.length) super(...a); else super(T0 + min * MIN); }
    static now() { return T0 + min * MIN; }
    static [Symbol.hasInstance](v) { return v instanceof Real; }
  };
  try {
    for (const [n, f] of [...docs]) if (/^backlogItems\/\w+$/.test(n) && at(f, "patchReady") && at(f, "patchReady").booleanValue) await auto.landPatch(card(n.split("/")[1]));
    for (const [n] of [...docs]) if (/^backlogItems\/\w+$/.test(n) && doc(n).revertRequested) await auto.handleSendBack(card(n.split("/")[1]));
    await auto.sweepHeldLandings();
    await auto.flushBuildRequests(); await auto.flushTriageRequests(new Date(Date.now())); await auto.requestAutoReviews();
  } finally { global.Date = Real; }
}
const decide = (id, d) => write(id, { triageDecision: { triageId: card(id).triage.id, model: "claude-fable-5-2", reason: "The advisor's full reasoning, for agents only.", decidedAt: new Date(), ...d } });
const rebuilt = () => ((project().notifyItemIds || []).includes("t1"));
const lastBack = (id = "t1") => card(id).sendBacks.slice(-1)[0];
// Step 8, for every case: the route and its minutes are in the log a person sees.
let logView;
const logShows = (route, minutes, words) => {
  assert.deepStrictEqual([lastBack().route, Number(lastBack().triageMinutes)], [route, minutes]);
  assert.match(logView(card()), words);
};
// One comment from the triage: two short lines, with the reasoning in the history.
function oneComment(words) {
  const mine = card().notes.filter((n) => String(n.key || "").startsWith("triage:"));
  assert.strictEqual(mine.length, 1, "one comment per triage");
  assert.ok(mine[0].text.length <= 160 && mine[0].text.split("\n").length <= 2, mine[0].text);
  assert.match(mine[0].text, words);
}

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.log(`FAIL  ${name}\n      ${err.stack}`); }
}

(async () => {
  logView = (await import("../public/js/rejection-summary.js")).rejectionSummaryHTML;

  await test("a send-back is held first: nothing is reverted or rebuilt, the advisor is asked once, and the deploy stays closed", async () => {
    const { landed } = repo({ t1: { [APP]: app("const zero = 0;", "const one = 1;") } });
    board(sentBack(landed, review("docs-wrong", "docs: the spec says date, the code sorts by name.")));
    await run(0);
    const c = card();
    assert.deepStrictEqual([c.triage.status, c.triage.from, c.triage.takeOver], ["requested", "review", false]);
    assert.strictEqual(c.revertRequested, true);
    assert.strictEqual(require("../functions/train-lock").trainLockShouldClear([c]), false, "still holds the release");
    assert.deepStrictEqual(project().triageScope.itemIds, ["t1"]);
    assert.strictEqual(+new Date(project().triageScope.requestedAt), +new Date(project().triageRequestedAt));
    oneComment(/^Sent back\. The advisor is choosing the quickest safe fix\.\nNext: /);
    const asked = project().triageRequestedAt;
    await run(4);
    assert.strictEqual(+new Date(project().triageRequestedAt), +new Date(asked), "asked once");
    assert.deepStrictEqual(trainLog(), ["Ticket one", "Ticket zero"]);
    assert.ok(!rebuilt());
    // A Deploy to Main already under way waits too: the rejected commit is still on the branch.
    docs.set("backlogItems/t0", enc({ projectId: "P1", title: "Ticket zero", status: "ready-to-publish", deployBranch: "deploy/x", deployCommit: git("rev-parse", `${landed}^`) }));
    put(docs.get("projects/P1"), "trainReady", auto.tv(true));
    await auto.processDeployTrain({ id: "P1", ...project() });
    assert.strictEqual(project().trainReady, true, "held, not refused");
    assert.ok(!project().trainStatus && !ghCalls().some((l) => l.startsWith("pr ")), "nothing merged");
  });

  await test("Test step 1: one wrong sentence in a document: the code commit stays, a small docs commit lands, no build starts, only the correction is reviewed", async () => {
    const code = { [APP]: app("const zero = 0;", "const one = 1;") };
    const { landed } = repo({ t1: code });
    board(sentBack(landed, review("docs-wrong", "docs: the spec says date.")));
    await run(0);
    decide("t1", { route: "docs-fix", docs: [{ path: SPEC, find: "sorts by date", replace: "sorts by name" }] });
    await run(3);
    const c = card();
    const head = git("rev-parse", "origin/deploy/x");
    assert.deepStrictEqual(trainLog(), ["Correct the documents: Ticket one", "Ticket one", "Ticket zero"], "nothing reverted");
    assert.strictEqual(git("diff", "--name-only", landed, head), SPEC);
    assert.match(onTrain(SPEC), /Zero is shown\.\nThe list sorts by name\./);
    assert.deepStrictEqual([c.status, c.revertRequested, c.rebuildAfterRevert, c.deployCommit, c.deployCommits], ["ready-for-testing", false, false, head, [landed, head]]);
    assert.ok(!rebuilt() && !c.rebuildRequestedAt, "no build session");
    assert.strictEqual(Number(c.buildCount), 1, "not a build");
    assert.deepStrictEqual(project().reviewScope.itemIds, ["t1"], "the correction is reviewed");
    assert.match(triage.reviewScopeLine(c), new RegExp(`Review only the documents correction in ${head}`));
    assert.ok(ghCalls().some((l) => l.startsWith(`workflow run ${WF}`)), "and the release is tested again");
    oneComment(/documents only.*the code stays/);
    assert.ok(history().some((t) => t.includes("The advisor's full reasoning")), "the reasoning is in the context file");
    logShows("docs-fix", 3, /Docs wrong<\/b> · patched, 3 min<br>Advisor: document corrected, code kept, decided in 3 min/);
    await run(5);
    assert.strictEqual(git("rev-parse", "origin/deploy/x"), head, "done once");
  });

  await test("a documents correction that touches code, or text that is not there, is refused: the usual revert and rebuild runs", async () => {
    for (const docsEdit of [{ path: APP, find: "const one = 1;", replace: "const one = 2;" }, { path: SPEC, find: "no such words", replace: "x" }, { path: "backlog-tracker/link.md", find: "const", replace: "x" }]) {
      const { landed } = repo({ t1: { [APP]: app("const zero = 0;", "const one = 1;") } });
      if (docsEdit.path.endsWith("link.md")) {
        git("checkout", "-q", "deploy/x"); fs.symlinkSync("public/js/app.js", path.join(work, docsEdit.path));
        git("add", "-A"); git("commit", "-qm", "link"); git("push", "-q", "origin", "deploy/x"); git("checkout", "-q", "main");
      }
      board(sentBack(landed, review("docs-wrong", "docs: x")));
      await run(0);
      decide("t1", { route: "docs-fix", docs: [docsEdit] });
      await run(2);
      assert.ok(rebuilt(), docsEdit.path);
      assert.doesNotMatch(onTrain(APP), /one/, "its commit is off the train");
      assert.strictEqual(lastBack().route, "fallback");
      oneComment(/gave no decision that could be used/);
    }
  });

  // The files were read before t0 landed, so t1's landing took t0's work back out.
  const stale = { [APP]: `const one = 1;\n${app()}`, [SERVER]: "module.exports = 2;\n" };
  const change = (from, to) => { const l = triage.lineChanges(git("diff", "--no-renames", "-U0", from, to)); for (const v of Object.values(l)) { v.added.sort(); v.removed.sort(); } return l; };

  await test("Test step 2: files from an older train: the bad commit comes off and the reviewed change goes back on the current head, line for line, with no rebuild", async () => {
    const { base, t0, landed } = repo({ t1: stale });
    assert.doesNotMatch(onTrain(APP), /zero/, "the bad landing undid ticket zero");
    board(sentBack(landed, review("packaging-wrong", "It takes out ticket zero's line."), {
      // Nothing is built, so it lands with no result for its Test step (step-results.js).
      desc: "## Test steps\n1. Open it: the list shows one row.", buildAttemptId: "a1", lastFire: { at: new Date(T0), buildAttemptId: "a1", stepResults: true },
      patchFiles: Object.entries(stale).map(([p, content]) => ({ path: p, content })), patchBaseSha: t0 }));
    await run(0);
    decide("t1", { route: "repackage", baseSha: base });
    await run(4);
    const c = card();
    assert.strictEqual(c.status, "ready-for-testing", JSON.stringify(c.triage));
    assert.strictEqual(onTrain(APP), `const one = 1;\n${app("const zero = 0;")}`.trim(), "both tickets' lines");
    assert.deepStrictEqual(trainLog(), ["Ticket one", 'Revert "Ticket one"', "Ticket one", "Ticket zero"]);
    git("checkout", "-q", "-B", "reviewed", base);
    const reviewed = commit("what was reviewed", null, stale);
    git("checkout", "-q", "main");
    assert.deepStrictEqual(change(`${c.deployCommit}^`, c.deployCommit), change(base, reviewed), "identical added and removed lines");
    assert.ok(!rebuilt() && !c.rebuildRequestedAt);
    assert.strictEqual(Number(c.buildCount), 1, "not a build");
    assert.deepStrictEqual([c.triage.reland ?? null, c.patchReady], [null, false]);
    oneComment(/wrong files: the same change goes back in/);
    logShows("repackage", 4, /Packaging wrong<\/b> · resubmitted, 4 min<br>Advisor: same change put back from the right files, decided in 4 min/);
  });

  await test("wrong files that break nothing: the commit stays and only what was left out is added", async () => {
    const both = { [APP]: app("const zero = 0;", "const one = 1;"), [SERVER]: "module.exports = 2;\n" };
    const { t0, landed } = repo({ t1: { [APP]: both[APP] } });
    board(sentBack(landed, review("packaging-wrong", "server.js was left out."), { patchFiles: Object.entries(both).map(([p, content]) => ({ path: p, content })), patchBaseSha: t0 }));
    await run(0); decide("t1", { route: "repackage", baseSha: t0 }); await run(2);
    assert.deepStrictEqual(trainLog(), ["Ticket one", "Ticket one", "Ticket zero"], "nothing reverted");
    assert.strictEqual(git("diff", "--name-only", landed, "origin/deploy/x"), SERVER);
    assert.deepStrictEqual([card().status, card().deployCommits.length, card().revertRequested], ["ready-for-testing", 2, false]);
    assert.ok(!rebuilt());
  });

  await test("the automation checks it: the same files again, a commit of another ticket, or the same lines clashing all end in the usual rebuild", async () => {
    const files = Object.entries(stale).map(([p, content]) => ({ path: p, content }));
    const cases = [
      ["the same files again", ({ t0 }) => ({ baseSha: t0 }), {}],
      ["another ticket's commit", ({ base, t0 }) => ({ baseSha: base, commit: t0 }), {}],
      ["no base", () => ({ baseSha: "main" }), { patchBaseSha: null }],
      // Made on the base, both add a line at the end of the page's script.
      ["same lines clash", ({ base }) => ({ baseSha: base }), { patchFiles: [{ path: APP, content: app("const one = 1;") }, files[1]] }, /another ticket changed the same lines of .*app\.js/],
      // Ticket zero already put one of its lines there: what would land is not what was reviewed.
      ["not the same lines", ({ base }) => ({ baseSha: base }), { patchFiles: [{ path: APP, content: app("const zero = 0;") }, files[1]] }, /would not be the ones that were reviewed/],
    ];
    for (const [name, d, more, why] of cases) {
      const r = repo({ t1: stale });
      board(sentBack(r.landed, review("packaging-wrong", "x"), { patchFiles: files, patchBaseSha: r.t0, ...more }));
      await run(0); decide("t1", { route: "repackage", ...d(r) }); await run(2);
      const c = card();
      if (why) assert.match(c.fixNote.problem, why, name);
      assert.ok(rebuilt(), name);
      assert.strictEqual(lastBack().route, "fallback", name);
      assert.deepStrictEqual([c.status, c.patchReady ?? false], ["backlog", false], name);
      assert.ok(c.fixNote.problem, "the rebuild is told why");
    }
  });

  await test("a change that can never be put back, and has nothing else under way, is rebuilt rather than left waiting", async () => {
    for (const kept of [false, true]) {
      const { base, landed } = repo({ t1: { [APP]: app("const zero = 0;", "const one = 1;") } });
      const reland = { base, commit: "9".repeat(40), exact: true, kept };
      board({ ...sentBack(landed, review("packaging-wrong", "x")), revertRequested: false, rebuildAfterRevert: false, ...(kept ? {} : { deployCommits: [], deployCommit: null }), patchReady: true, patchAttempts: 4, triage: { id: new Date(T0).toISOString(), status: "done", from: "review", requestedAt: new Date(T0), takeOver: false, route: "repackage", reland } });
      await run(5);
      await run(6);
      assert.strictEqual(card().triage.reland ?? null, null);
      assert.ok(rebuilt(), `commit kept on the train: ${kept}`);
      assert.doesNotMatch(kept ? onTrain(APP) : "", /one/, "and it came off first");
    }
  });

  await test("a landing conflict is asked about before any rebuild; the right base puts it on, a real clash rebuilds it", async () => {
    for (const real of [false, true]) {
      const { base, t0 } = repo({});
      // Said to be read from the train as it is, but read from main: every line t0 touched looks changed.
      const mine = real ? app("const zero = 100;") : app("const zero = 0;").replace("a = 1", "a = 9");
      board({ status: "backlog", patchReady: true, patchFiles: [{ path: APP, content: mine }], patchBaseSha: base, buildSession: { status: "done", finishedAt: new Date(T0) } });
      if (!real) { git("checkout", "-q", "deploy/x"); commit("Ticket two", "t2", { [APP]: app("const zero = 0; // two").replace("a = 1", "a = 1") }); git("push", "-q", "origin", "deploy/x"); git("checkout", "-q", "main"); }
      await run(0);
      const c = card();
      assert.deepStrictEqual([c.patchReady, c.triage.status, c.triage.from, lastBack().cause], [false, "requested", "landing", "ticket-conflict"], `real clash: ${real}`);
      assert.ok(!rebuilt(), "no rebuild yet");
      oneComment(/^Another ticket changed the same lines first\./);
      decide("t1", { route: "reapply", ...(real ? {} : { baseSha: t0 }) });
      await run(5);
      if (real) {
        assert.ok(rebuilt());
        assert.strictEqual(lastBack().route, "fallback");
        assert.match(card().fixNote.problem, /changed the same lines of .*app\.js/);
      } else {
        assert.strictEqual(card().status, "ready-for-testing");
        assert.match(onTrain(APP), /a = 9;[^]*zero = 0; \/\/ two/);
        assert.ok(!rebuilt());
        logShows("reapply", 5, /Conflict with another ticket<\/b> · resubmitted, 5 min<br>Advisor: same change put back on the latest release, decided in 5 min/);
      }
    }
  });

  const CLOCK = { file: "backlog-tracker/test/clock.test.js", name: "the clock shows the hour" };
  const logOf = (...names) => names.map((n) => `offline\tRun tests\t2026-12-23T00:40:00.0000000Z FAIL  ${n}\noffline\tRun tests\t2026-12-23T00:40:00.0000000Z   Error: 1 !== 2`).join("\n");

  await test("Test step 3: an unrelated test fails at random: the ticket stays on the train, a bug is filed, the test runs again, and the deploy waits for it", async () => {
    const { t0, landed } = repo({ t1: { [SERVER]: "module.exports = 2;\n" } });
    const st = { logs: { 900: logOf(CLOCK.name), 800: logOf(CLOCK.name) }, failures: [{ databaseId: 900, headSha: landed, url: "https://gh/run/900" }, { databaseId: 800, headSha: t0, url: "https://gh/run/800" }] };
    board(sentBack(landed, { ...tests({ sha: landed }, CLOCK.name), wasApproved: true }), st);
    put(docs.get("projects/P1"), "trainTestsRed", auto.tv({ [WF]: { sha: landed } }));
    await run(0);
    decide("t1", { route: "rerun-test", test: CLOCK });
    await run(2);
    const c = card();
    assert.deepStrictEqual(trainLog(), ["Ticket one", "Ticket zero"], "still on the train");
    assert.deepStrictEqual([c.status, c.revertRequested, c.deployCommit], ["ready-to-publish", false, landed], "a person's approval stands: nothing changed");
    assert.ok(ghCalls().includes("run rerun 900 --repo offline2online/rob_ph_demos --failed"), "run again");
    const bug = card("new1");
    assert.deepStrictEqual([bug.type, bug.status, bug.title, bug.projectId], ["bug", "backlog", `Flaky test: ${CLOCK.name}`, auto.FLAKY_LEDGER_PROJECT_ID]);
    assert.match(bug.desc, /https:\/\/gh\/run\/900[^]*https:\/\/gh\/run\/800/);
    assert.strictEqual(doc("settings/flakyTests").cases[0].ticketId, "new1", "on the ledger, so a second bug is never filed");
    assert.ok(project().trainTestsRed[WF], "the deploy stays closed: only a green run clears it");
    assert.ok(!rebuilt());
    assert.strictEqual(Number(c.countedSendBacks), 0, "not the ticket's fault");
    oneComment(/^Not this ticket's fault: an unrelated test failed\. A bug was filed/);
    logShows("rerun-test", 2, /Unrelated test<\/b> · carried on, 2 min<br>Advisor: logged as a flaky test and run again, decided in 2 min/);

    // It fails again: believed once only.
    write("t1", { status: "backlog", revertRequested: true, rebuildAfterRevert: true, lastFailureReason: { ...tests({ sha: landed, attempt: 3 }, CLOCK.name), at: new Date(T0 + 30 * MIN) } });
    await run(30); decide("t1", { route: "rerun-test", test: CLOCK }); await run(31);
    assert.ok(rebuilt());
    assert.match(card().fixNote.problem, /already kept once/);
  });

  await test("Test step 4: a test failing because of the ticket's own code is not unrelated, whatever the advisor says", async () => {
    const mine = { file: "backlog-tracker/test/app.test.js", name: "the app starts" };
    const cases = [
      ["the test reads what the ticket changed", mine, { logs: { 900: logOf(mine.name), 800: logOf(mine.name) } }, /the test reads backlog-tracker\/public\/js\/app\.js, which this ticket changes/],
      ["it does not fail without the ticket", CLOCK, { logs: { 900: logOf(CLOCK.name) } }, /no run without this ticket shows the same test failing/],
      ["something else failed too", CLOCK, { logs: { 900: logOf(CLOCK.name, mine.name), 800: logOf(CLOCK.name) } }, /something else failed in the same run: the app starts/],
      ["it is not what failed", CLOCK, { logs: { 900: logOf(mine.name), 800: logOf(CLOCK.name) } }, /does not show that test failing/],
      ["the other run holds the ticket", CLOCK, { logs: { 900: logOf(CLOCK.name), 800: logOf(CLOCK.name) }, own: true }, /no run without this ticket/],
    ];
    for (const [name, test, st, why] of cases) {
      const { t0, landed } = repo({ t1: { [APP]: app("const zero = 0;", "const one = 1;") } });
      board(sentBack(landed, tests({ sha: landed }, test.name)), { ...st, failures: [{ databaseId: 800, headSha: st.own ? landed : t0, url: "u" }] });
      await run(0); decide("t1", { route: "rerun-test", test }); await run(2);
      assert.ok(rebuilt(), name);
      assert.match(card().fixNote.problem, why, name);
      assert.ok(!ghCalls().some((l) => l.startsWith("run rerun")), `${name}: not run again`);
      assert.ok(!docs.has(`backlogItems/new${created}`), `${name}: no bug`);
      assert.strictEqual(lastBack().route, "fallback");
    }
  });

  const FIX = { file: APP, wrong: "one is never shown", right: "one is shown under zero", test: "backlog-tracker/test/app.test.js: one is shown" };
  await test("Test step 5: a real code fault: one rebuild starts, with the file, the fault, what right looks like and the test in its brief", async () => {
    const { landed } = repo({ t1: { [APP]: app("const zero = 0;", "const one = 1;") } });
    board(sentBack(landed, review("code-wrong", "One is never shown.")));
    await run(0); decide("t1", { route: "rebuild", cause: "code-wrong", fix: FIX }); await run(5);
    assert.ok(rebuilt());
    assert.doesNotMatch(onTrain(APP), /one/);
    const brief = triage.fixNoteBlock(card());
    for (const want of [`File: ${FIX.file}`, `What is wrong: ${FIX.wrong}`, `What right looks like: ${FIX.right}`, `Test that proves it: ${FIX.test}`]) assert.ok(brief.includes(want), want);
    assert.match(fs.readFileSync(path.join(__dirname, "../functions/index.js"), "utf8"), /\$\{comments\}\$\{triage\.fixNoteBlock\(item\)\}/, "in every build fire");
    logShows("rebuild", 5, /Code wrong<\/b> · not landed again yet<br>Advisor: rebuilt once with a fix note, decided in 5 min/);
    const asked = +new Date(card().rebuildRequestedAt);
    await run(6);
    assert.strictEqual(+new Date(card().rebuildRequestedAt), asked, "one rebuild");
  });

  await test("a fix note with one of the four missing is not accepted as written; the rebuild gets what evidence there is and says so", async () => {
    const { landed } = repo({ t1: { [APP]: app("const zero = 0;", "const one = 1;") } });
    board(sentBack(landed, review("code-wrong", "One is never shown.")));
    await run(0); decide("t1", { route: "rebuild", fix: { ...FIX, test: " " } }); await run(1);
    assert.ok(rebuilt());
    const brief = triage.fixNoteBlock(card());
    assert.match(brief, /gave no complete fix note \(its fix note leaves out the test that proves it\), so work from the evidence/);
    assert.match(brief, /Evidence:\nOne is never shown\./);
    logShows("fallback", 1, /No usable advisor decision after 1 min: taken off and rebuilt as usual/);
  });

  await test("Test step 6: sent back twice: the advisor owns the ticket from the second, writes the plan, and no person is asked", async () => {
    const { landed } = repo({ t1: { [APP]: app("const zero = 0;", "const one = 1;") } });
    const earlier = { at: new Date(T0 - 90 * MIN).toISOString(), by: "review", who: "ph-reviewer", category: "Code wrong", cause: "code-wrong", line: "first miss", counted: true, action: "rebuilt", minutes: 20 };
    board(sentBack(landed, { category: "Other", text: "Still not shown.", action: "failed-testing", who: "t@example.com" }, { sendBacks: [earlier], sendBackCount: 1, countedSendBacks: 1, testRound: 2 }));
    await run(0);
    const c = card();
    assert.deepStrictEqual([c.triage.takeOver, Number(c.advisorOwned.sendBacks), Number(c.countedSendBacks)], [true, 2, 2]);
    oneComment(/the advisor now owns this ticket/);
    const ask = triage.fireText(c, { projectId: "P1", projectName: "X" });
    assert.match(ask, /YOU NOW OWN THIS TICKET \(2 counted send-backs\)/);
    assert.match(ask, /every point they made has to be acted on/);
    decide("t1", { route: "rebuild", fix: FIX, plan: "1. Render one.\n2. Run the test." });
    await run(3);
    assert.ok(rebuilt());
    assert.ok(!card().blocked, "nothing for a person to answer");
    const brief = triage.fixNoteBlock(card());
    assert.match(brief, /THE ADVISOR OWNS THIS TICKET[^]*directs this build until the ticket passes[^]*Follow the fix plan above/);
    assert.match(brief, /Fix plan:\n1\. Render one\./);
    assert.match(brief, /The advisor writes no code/);
    logShows("rebuild", 3, /Advisor: rebuilt once with a fix note, decided in 3 min/);
    // Without a plan the decision is incomplete, and the session is told to get one.
    board(sentBack(landed, review("code-wrong", "x"), { sendBacks: [earlier], sendBackCount: 1, countedSendBacks: 1 }));
    await run(0); decide("t1", { route: "rebuild", fix: FIX });
    assert.match(triage.checkDecision(card()).why, /the fix plan/);
  });

  await test("Test step 7: no answer: after 10 minutes the usual revert and rebuild runs; a late answer changes nothing", async () => {
    const { landed } = repo({ t1: { [APP]: app("const zero = 0;", "const one = 1;") } });
    board(sentBack(landed, review("docs-wrong", "docs: x")));
    await run(0); await run(9);
    assert.deepStrictEqual([trainLog().length, rebuilt()], [2, false], "still waiting");
    await run(10);
    assert.deepStrictEqual(trainLog(), ['Revert "Ticket one"', "Ticket one", "Ticket zero"]);
    assert.ok(rebuilt());
    logShows("fallback", 10, /No usable advisor decision after 10 min: taken off and rebuilt as usual/);
    decide("t1", { route: "docs-fix", docs: [{ path: SPEC, find: "sorts by date", replace: "x" }] });
    const head = git("rev-parse", "origin/deploy/x");
    await run(11);
    assert.strictEqual(git("rev-parse", "origin/deploy/x"), head);
  });

  await test("a session that could not start, a decision by another model, or one the advisor could not make: no waiting", async () => {
    for (const make of [
      () => write("t1", { triage: { ...card().triage, fire: { error: "status 429" } } }),
      () => decide("t1", { route: "docs-fix", model: "claude-sonnet-5-5", docs: [{ path: SPEC, find: "date", replace: "name" }] }),
      () => decide("t1", { route: "none" }),
    ]) {
      const { landed } = repo({ t1: { [APP]: app("const zero = 0;", "const one = 1;") } });
      board(sentBack(landed, review("docs-wrong", "docs: x")));
      await run(0); make(); await run(1);
      assert.ok(rebuilt());
      assert.strictEqual(lastBack().route, "fallback");
    }
  });

  await test("a person's feedback is acted on: 'unrelated test' and putting the same thing back are refused; a take-off without a rebuild is not asked about", async () => {
    const mine = { [APP]: app("const zero = 0;", "const one = 1;") };
    const person = { category: "Doesn't work as described", text: "One is missing.", action: "failed-testing", who: "t@example.com" };
    for (const d of [{ route: "rerun-test", test: CLOCK }, { route: "reapply" }]) {
      const { t0, landed } = repo({ t1: mine });
      board(sentBack(landed, person, { patchFiles: [{ path: APP, content: mine[APP] }], patchBaseSha: t0 }));
      await run(0); decide("t1", d); await run(1);
      assert.ok(rebuilt(), d.route);
      assert.strictEqual(lastBack().route, "fallback");
    }
    const { landed } = repo({ t1: mine });
    board(sentBack(landed, { ...person, category: "Blocking a release, not a rebuild" }, { rebuildAfterRevert: false }));
    await run(0);
    assert.ok(!card().triage && !card().revertRequested && !rebuilt(), "taken off at once, as before");
  });

  await test("main() hands every send-back to handleSendBack, and asks before it finishes", () => {
    const src = fs.readFileSync(path.join(__dirname, "../scripts/run-backlog-automation.js"), "utf8");
    const main = src.slice(src.indexOf("\nasync function main() {"));
    assert.ok(!/processRevertFromTrain\(/.test(main));
    assert.strictEqual((main.match(/await handleSendBack\(item\)/g) || []).length, 2);
    assert.ok(main.indexOf("await sweepHeldLandings()") > main.lastIndexOf("await handleSendBack(item)"));
    assert.ok(main.indexOf("await flushTriageRequests()") > main.indexOf("await sweepHeldLandings()"));
    assert.ok(main.lastIndexOf("dispatchFollowUpRun()") > main.indexOf("await flushTriageRequests()"), "the next run starts itself while the advisor decides");
  });

  process.chdir(os.tmpdir());
  fs.rmSync(root, { recursive: true, force: true });
  if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
  console.log("\ntriage-flow: all passed");
})();
