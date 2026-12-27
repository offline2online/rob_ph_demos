// The automation's half of code ownership (2WFBsUXFivYcDuOvTRXA): the REAL
// run-backlog-automation.js against a throwaway git remote, a fake `gh` and an
// in-memory Firestore. A build that strays is stopped and re-filed; a release
// writes what it created or touched into the record; the other open trains take
// it when it lands; the record is published to the board.
// No network, no credentials.   node test/ownership-automation.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ownership-automation-"));
const ghLog = path.join(root, "gh.log");
fs.mkdirSync(path.join(root, "bin"));
fs.writeFileSync(path.join(root, "bin", "gh"), `#!/usr/bin/env node
const a = process.argv.slice(2);
require("fs").appendFileSync(${JSON.stringify(ghLog)}, a.join(" ") + "\\n");
process.stdout.write(a[0] === "pr" && a[1] === "view" ? '{"mergeCommit":null,"files":[]}' : a.includes("--json") ? "[]" : "");
`, { mode: 0o755 });
process.env.PATH = `${path.join(root, "bin")}:${process.env.PATH}`;
const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
process.env.GOOGLE_APPLICATION_CREDENTIALS = path.join(root, "sa.json");
fs.writeFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));

// ── Firestore ──────────────────────────────────────────────────────────────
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
global.fetch = async (url, opts = {}) => {
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  const body = opts.body ? JSON.parse(opts.body) : null;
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
      for (const t of w.updateTransforms || (w.transform && w.transform.fieldTransforms) || []) if (t.appendMissingElements) d[t.fieldPath] = { arrayValue: { values: [...((d[t.fieldPath] && d[t.fieldPath].arrayValue.values) || []), ...t.appendMissingElements.values] } };
    }
    return reply(200, { writeResults: [{}] });
  }
  const [name, query = ""] = url.split("/documents/")[1].split("?");
  if (opts.method === "POST") {
    const id = new URLSearchParams(query).get("documentId") || `new${docs.size}`;
    if (docs.has(`${name}/${id}`)) return reply(409);
    docs.set(`${name}/${id}`, body.fields); return reply(200, { name: `x/documents/${name}/${id}` });
  }
  if (opts.method === "PATCH") {
    if (!docs.has(name)) docs.set(name, {});
    for (const p of [...new URLSearchParams(query)].filter(([k]) => k === "updateMask.fieldPaths").map(([, v]) => v)) put(docs.get(name), p, at(body.fields, p));
    return reply(200);
  }
  if (opts.method === "DELETE") return reply(docs.delete(name) ? 200 : 404);
  return docs.has(name) ? reply(200, { fields: docs.get(name) }) : reply(404);
};
const { OWNERS, ID } = require("./code-owners-fixture"); // before anything that loads ownership.js
const auto = require("../scripts/run-backlog-automation.js");
const o = require("../functions/ownership");
const lib = require("../scripts/code-owners-lib");
const steps = auto.ownershipSteps;
const enc = (x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, auto.tv(v)]));
const doc = (name) => (docs.has(name) ? auto.fdoc(docs.get(name)) : null);
const set = (name, fields) => { if (!docs.has(name)) docs.set(name, {}); for (const [k, v] of Object.entries(enc(fields))) put(docs.get(name), k, v); };
const card = (id) => ({ id, ...doc(`backlogItems/${id}`) });

// ── The repo and the board ─────────────────────────────────────────────────
const { BT, DSP, PHARM, RMI } = ID;
const TRIAGE = "backlog-tracker/functions/triage.js", ADMIN = "dsp-integration/app.js";
const BASE = {
  [TRIAGE]: "module.exports = 1;\n", [ADMIN]: "const a = 1;\nconst b = 2;\nconst c = 3;\n", "CLAUDE.md": "# Rules\n\nOne.\n",
  "backlog-tracker/public/js/version.js": 'export const APP_VERSION = "1.0.1";\n', "backlog-tracker/test/triage.test.js": "// test\n",
  "pharmacy-screen-promo-template/index.html": "<p>x</p>\n", "hello.html": "<p>hi</p>\n", "media-studio/README.md": "# Studio\n", "media-studio/server.js": "1;\n",
};
let work;
const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (subject, files) => {
  for (const [p, t] of Object.entries(files)) { const f = path.join(work, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }
  git("add", "-A"); git("commit", "-qm", subject);
  return git("rev-parse", "HEAD");
};
// A commit straight onto a branch on origin, from main's head or its own.
const onBranch = (branch, subject, files) => {
  git("fetch", "-q", "origin");
  const has = git("branch", "-r").includes(`origin/${branch}`);
  git("checkout", "-q", "-B", branch, has ? `origin/${branch}` : "origin/main");
  const sha = commit(subject, files);
  git("push", "-q", "origin", branch); git("checkout", "-q", "main");
  if (branch === "main") git("reset", "-q", "--hard", "origin/main");
  return sha;
};
const show = (branch, p) => { git("fetch", "-q", "origin"); try { return git("show", `origin/${branch}:${p}`); } catch { return null; } };
const tip = (branch) => { git("fetch", "-q", "origin"); return git("rev-parse", `origin/${branch}`); };
function setup({ record = true } = {}) {
  const dir = fs.mkdtempSync(path.join(root, "repo-"));
  const origin = path.join(dir, "origin.git"); work = path.join(dir, "work");
  fs.mkdirSync(origin); fs.mkdirSync(work);
  execFileSync("git", ["init", "--bare", "--quiet", "-b", "main", origin]);
  git("init", "-q", "-b", "main");
  const base = commit("base", { ...BASE, ...(record ? { [o.CODEOWNERS_PATH]: OWNERS, ...lib.generatedFiles(OWNERS) } : {}) });
  git("remote", "add", "origin", origin); git("push", "-q", "-u", "origin", "main");
  process.chdir(work);
  docs.clear(); fs.writeFileSync(ghLog, "");
  set(`projects/${BT}`, { name: "Backlog Tracker & FAQs", deployBranch: "deploy/bt" });
  set(`projects/${DSP}`, { name: "Display Types & DSP Integration", deployBranch: "deploy/dsp", repoFolder: "dsp-integration" });
  return base;
}
const DESC = "## Outcome\nThe admin page shows the triage result.\n\n## Test steps\n1. Open the admin page and look.\n\n## Dependencies\nNone\n\n## Spec reference\ndsp-integration/README.md";
const patched = (files, base, more = {}) => set("backlogItems/t1", {
  projectId: DSP, title: "Show triage", desc: DESC, type: "feature", category: "HQ Admin", status: "backlog", model: "advanced", builtByModel: "claude-opus-5-6", notes: [], testRound: 0,
  patchReady: true, patchBaseSha: base, patchFiles: Object.entries(files).map(([p, content]) => ({ path: p, content })), patchCommitMessage: "Show triage\n\nBacklog item: t1", ...more,
});
const quiet = async (fn) => { const { log, error } = console; const said = []; console.log = console.error = (...a) => said.push(a.join(" ")); try { return [await fn(), said.join("\n")]; } finally { console.log = log; console.error = error; } };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── The backstop ───────────────────────────────────────────────────────────
test("a build that strays lands nothing: the owner gets a ticket with the change, this one waits for it", async () => {
  const base = setup();
  const own = BASE[ADMIN].replace("b = 2", "b = 20");
  patched({ [ADMIN]: own, [TRIAGE]: "module.exports = 2;\n" }, base);
  await quiet(() => auto.processApplyPatch(card("t1")));
  assert.strictEqual(show("deploy/dsp", ADMIN), BASE[ADMIN].trim(), "nothing landed, its own part included");
  const t = card("t1"), id = o.partId("t1", BT, "build-1"), part = card(id);
  assert.deepStrictEqual([t.status, t.patchReady, t.blocked.reason, t.dependsOnItemIds], ["backlog", false, "waiting-on-dependency", [id]]);
  assert.match(t.blocked.note, /^Waiting for: Show triage \(Backlog Tracker & FAQs part\)\./);
  assert.match(t.desc, new RegExp(`Builds after ${id} .*changes ${TRIAGE}\\. This ticket must not change that file`));
  assert.match(t.notes.at(-1).text, /^Not built: it changes files Backlog Tracker & FAQs owns, now on a ticket there\.\nNext: /);
  assert.ok(t.notes.at(-1).text.length <= 160, String(t.notes.at(-1).text.length));
  assert.deepStrictEqual([part.projectId, part.status, part.requiredByItemIds, part.splitFrom.at], [BT, "backlog", ["t1"], "build"]);
  assert.match(part.desc, new RegExp(`backlogItems/${id}/pipeline/proposed`));
  // The change travels with it, and applies.
  const proposed = doc(`backlogItems/${id}/pipeline/proposed`);
  assert.deepStrictEqual(proposed.paths, [TRIAGE]);
  assert.ok(!proposed.diff.includes(ADMIN));
  git("checkout", "-q", "--detach", "origin/main");
  execFileSync("git", ["apply", "-"], { cwd: work, input: proposed.diff });
  assert.strictEqual(fs.readFileSync(path.join(work, TRIAGE), "utf8"), "module.exports = 2;\n");
});

test("moving another project's file into its own folder is stopped too, though git shows it as a rename", async () => {
  const base = setup();
  const moved = "dsp-integration/triage.js";
  patched({ [TRIAGE]: null, [moved]: BASE[TRIAGE] }, base);
  await quiet(() => auto.processApplyPatch(card("t1")));
  const t = card("t1"), id = o.partId("t1", BT, "build-1");
  assert.deepStrictEqual([t.status, t.patchReady, t.dependsOnItemIds], ["backlog", false, [id]], JSON.stringify(t.notes));
  assert.strictEqual(show("deploy/dsp", TRIAGE), BASE[TRIAGE].trim(), "the console's file is still there");
  assert.strictEqual(show("deploy/dsp", moved), null, "nothing landed");
  assert.deepStrictEqual(t.landedPaths, undefined);
  const proposed = doc(`backlogItems/${id}/pipeline/proposed`);
  assert.deepStrictEqual(proposed.paths, [TRIAGE]);
  git("checkout", "-q", "--detach", "origin/main");
  execFileSync("git", ["apply", "-"], { cwd: work, input: proposed.diff });
  assert.ok(!fs.existsSync(path.join(work, TRIAGE)), "the owner's part is the removal");
});

test("a move inside its own folder lands, with both sides among the paths it landed", async () => {
  const base = setup();
  patched({ [ADMIN]: null, "dsp-integration/admin.js": BASE[ADMIN] }, base);
  await quiet(() => auto.processApplyPatch(card("t1")));
  assert.strictEqual(card("t1").status, "ready-for-testing", JSON.stringify(card("t1").notes));
  assert.deepStrictEqual(card("t1").landedPaths, ["dsp-integration/admin.js", ADMIN]);
});

test("a stray binary file travels as a diff that applies", async () => {
  const image = "backlog-tracker/public/logo.png";
  setup();
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 0, 255, 254, 0, 7]);
  // A file git calls binary (it holds a NUL), staged on the train as a patch would leave it.
  fs.mkdirSync(path.dirname(path.join(work, image)), { recursive: true });
  fs.writeFileSync(path.join(work, image), bytes);
  git("add", "-A");
  set("backlogItems/t1", { projectId: DSP, title: "New logo", desc: DESC, type: "feature", status: "backlog", notes: [] });
  const project = { id: DSP, ...doc(`projects/${DSP}`) };
  const [stray] = await quiet(() => steps.strayIn(project, steps.stagedPaths()));
  assert.deepStrictEqual(stray.map((e) => e.paths), [[image]]);
  await quiet(() => steps.refile(card("t1"), project, stray, git("rev-parse", "HEAD")));
  const proposed = doc(`backlogItems/${o.partId("t1", BT, "build-1")}/pipeline/proposed`);
  git("reset", "-q", "--hard", "origin/main");
  assert.ok(!fs.existsSync(path.join(work, image)));
  execFileSync("git", ["apply", "-3", "-"], { cwd: work, input: proposed.diff });
  assert.ok(fs.readFileSync(path.join(work, image)).equals(bytes));
});

test("the rebuild strays again: a second ticket; a third time a person decides", async () => {
  const base = setup();
  const stray = { [TRIAGE]: "module.exports = 2;\n" };
  patched(stray, base);
  await quiet(() => auto.processApplyPatch(card("t1")));
  patched(stray, base, { ownershipStray: card("t1").ownershipStray });
  await quiet(() => auto.processApplyPatch(card("t1")));
  assert.ok(doc(`backlogItems/${o.partId("t1", BT, "build-2")}`));
  const before = docs.size;
  patched(stray, base, { ownershipStray: card("t1").ownershipStray });
  await quiet(() => auto.processApplyPatch(card("t1")));
  assert.strictEqual(card("t1").blocked.reason, "needs-decision");
  assert.match(card("t1").blocked.note, /triage\.js \(Backlog Tracker & FAQs\).*Should these paths be shared/);
  assert.ok([...docs.keys()].filter((k) => /^backlogItems\/[^/]+$/.test(k)).length === 3, `no third ticket (${before})`);
});

test("its own files, a shared file and another project's test land as before; what it touched is on the card", async () => {
  const base = setup();
  patched({ [ADMIN]: BASE[ADMIN].replace("b = 2", "b = 20"), "CLAUDE.md": "# Rules\n\nOne.\nTwo.\n", "backlog-tracker/test/triage.test.js": "// tests\n" }, base);
  await quiet(() => auto.processApplyPatch(card("t1")));
  const t = card("t1");
  assert.strictEqual(t.status, "ready-for-testing", JSON.stringify(t.notes));
  assert.deepStrictEqual(t.landedPaths, ["CLAUDE.md", "backlog-tracker/test/triage.test.js", ADMIN]);
  assert.deepStrictEqual(t.foreignPaths.map((e) => e.paths), [["backlog-tracker/test/triage.test.js"]], "said on the card, not refused");
  assert.match(show("deploy/dsp", "CLAUDE.md"), /Two\./);
});

test("a patch that edits the record lands with its generated copies in step, and one with a mistake does not", async () => {
  const base = setup();
  const more = { projectId: BT };
  patched({ [o.CODEOWNERS_PATH]: OWNERS.replace("/hello.html # unowned", `/hello.html @offline2online # project: ${BT} Backlog Tracker & FAQs`) }, base, more);
  await quiet(() => auto.processApplyPatch(card("t1")));
  assert.strictEqual(card("t1").status, "ready-for-testing", JSON.stringify(card("t1").notes));
  assert.match(show("deploy/bt", "backlog-tracker/functions/code-owners.json"), new RegExp(`"path":"hello\\.html","project":"${BT}"`));
  const base2 = setup();
  patched({ [o.CODEOWNERS_PATH]: `${OWNERS}/x/ @offline2online\n` }, base2, more);
  await quiet(() => auto.processApplyPatch(card("t1")));
  assert.match(card("t1").notes.at(-1).text, /^Not built: its ownership record has a mistake/);
  assert.notStrictEqual(card("t1").status, "ready-for-testing");
});

// ── What a release writes into the record ──────────────────────────────────
test("a release records its new files and what it shared, beside the version bump, and a second pass adds nothing", async () => {
  setup();
  onBranch("deploy/dsp", "ticket", { "new-tool/a.js": "1\n", "new-tool/b.js": "1\n", "loose.txt": "x\n", "media-studio/README.md": "# The studio\n", "backlog-tracker/test/triage.test.js": "// more\n" });
  git("checkout", "-q", "-B", "deploy/dsp", "origin/deploy/dsp");
  const project = { id: DSP, ...doc(`projects/${DSP}`) };
  const onTrain = [{ id: "t1", projectId: DSP, landedPaths: ["loose.txt"] }];
  const [out] = await quiet(() => steps.recordOnTrain(project, onTrain));
  assert.deepStrictEqual(out.assigned.map((a) => a.path).sort(), ["loose.txt", "media-studio/", "new-tool/"], "one changed file of a listed unowned folder: the whole folder");
  assert.deepStrictEqual(out.shared, [{ path: "backlog-tracker/test/triage.test.js", ownerId: BT, projectId: DSP }]);
  assert.deepStrictEqual(git("diff", "--name-only", "HEAD^", "HEAD").split("\n").sort(), [...o.RECORD_FILES].sort());
  const rule = lib.parseCodeOwners(fs.readFileSync(path.join(work, o.CODEOWNERS_PATH), "utf8")).rules.find((r) => r.path === "new-tool/");
  assert.strictEqual(rule.project, DSP);
  assert.strictEqual((await quiet(() => steps.recordOnTrain(project, onTrain)))[0], null);
  // The automation starts no suite for it. GitHub still runs the console's on the
  // release PR, because public/js/code-owners.js is under public/ (REQUIREMENTS.md).
  assert.deepStrictEqual(auto.trainTestsFor(o.GENERATED_FILES), []);
});

// ── The other trains, when a release lands ─────────────────────────────────
const RED = "# Rules\n\nOne, from the release.\n";
function openTrains() {
  setup();
  set(`projects/${PHARM}`, { name: "Pharmacy Screen Promo Template", deployBranch: "deploy/pharmacy", repoFolder: "pharmacy-screen-promo-template" });
  set(`projects/${RMI}`, { name: "Retail Media Insights", deployBranch: "deploy/rmi", repoFolder: "Retail-media-insights", trainReady: true, trainStatus: "deploying" });
  set("projects/empty", { name: "Empty", deployBranch: "deploy/empty" });
  set("projects/never", { name: "Never built", deployBranch: "deploy/never" });
  onBranch("deploy/dsp", "dsp ticket", { [ADMIN]: BASE[ADMIN].replace("a = 1", "a = 10") });
  onBranch("deploy/pharmacy", "pharmacy ticket", { "CLAUDE.md": "# Rules\n\nOne, from pharmacy.\n" });
  onBranch("deploy/rmi", "rmi ticket", { "Retail-media-insights/a.js": "1\n" });
  git("push", "-q", "origin", "main:refs/heads/deploy/empty", "main:refs/heads/deploy/bt");
  return onBranch("main", "Merge the release", { "CLAUDE.md": RED, [TRIAGE]: "module.exports = 3;\n" });
}

test("a release lands: every open train takes it at once; a clash shows on its train; one that is deploying is left alone", async () => {
  const main = openTrains();
  const rmi = tip("deploy/rmi");
  const [, said] = await quiet(() => auto.finishTrain({ id: BT, ...doc(`projects/${BT}`) }, "deploy/bt", 9, [], { touchesBacklogTracker: false }));
  assert.match(show("deploy/dsp", TRIAGE), /= 3/, said);
  assert.match(show("deploy/dsp", ADMIN), /a = 10/, "its own ticket is still there");
  assert.strictEqual(git("log", "-1", "--format=%p", "origin/deploy/dsp").split(" ").length, 2, "a merge: the ticket's commit keeps its id");
  assert.strictEqual(tip("deploy/empty"), main, "nothing of its own: fast-forwarded");
  assert.strictEqual(tip("deploy/rmi"), rmi, "deploying");
  assert.strictEqual(show("deploy/never", "CLAUDE.md"), null, "no branch is made for it");
  const p = doc(`projects/${PHARM}`);
  assert.strictEqual(p.trainStatus, "conflict");
  assert.match(p.trainNote, /^deploy\/pharmacy has drifted from main: merging main into it conflicted on CLAUDE\.md/);
  assert.match(fs.readFileSync(ghLog, "utf8"), /workflow run e2e-quick\.yml .*--ref deploy\/dsp/, "its own suites run on the new head");
  assert.strictEqual(git("branch", "--show-current"), "main");
});

test("a train queued to deploy is left alone too", async () => {
  openTrains();
  set("settings/deployQueue", { entries: [{ projectId: DSP, projectName: "DSP" }] });
  const before = tip("deploy/dsp");
  const [out] = await quiet(() => steps.syncOpenTrains({ id: BT }, "deploy/bt"));
  assert.strictEqual(tip("deploy/dsp"), before);
  assert.strictEqual(out.find((x) => x.projectId === DSP).result, "left");
});

test("an approved deploy that stopped on a conflict keeps its place: it is its own retry's to settle", async () => {
  openTrains();
  set(`projects/${PHARM}`, { trainLocked: true, trainStatus: "conflict", trainConflictAt: "old", trainNote: "Merging main into deploy/pharmacy conflicted on CLAUDE.md, so nothing was merged" });
  const before = doc(`projects/${PHARM}`);
  await quiet(() => steps.syncOpenTrains({ id: BT }, "deploy/bt"));
  assert.deepStrictEqual(doc(`projects/${PHARM}`), before);
  await quiet(() => auto.resumeConflictedTrain({ id: PHARM, ...before }));
  assert.strictEqual(doc(`projects/${PHARM}`).trainReady, true, "someone did click Deploy to Main");
});

test("a clash found that way clears itself once someone merges main in, and never starts a deploy", async () => {
  openTrains();
  set(`projects/${PHARM}`, { trainLocked: true });
  await quiet(() => steps.syncOpenTrains({ id: BT }, "deploy/bt"));
  const pharm = () => ({ id: PHARM, ...doc(`projects/${PHARM}`) });
  await quiet(() => auto.resumeConflictedTrain(pharm()));
  assert.strictEqual(pharm().trainStatus, "conflict", "nothing moved, nothing tried");
  git("fetch", "-q", "origin"); git("checkout", "-q", "-B", "deploy/pharmacy", "origin/deploy/pharmacy");
  try { git("merge", "-q", "origin/main"); } catch { /* the conflict */ }
  commit("Merge main", { "CLAUDE.md": "# Rules\n\nOne, from both.\n" });
  git("push", "-q", "origin", "deploy/pharmacy"); git("checkout", "-q", "main");
  await quiet(() => auto.resumeConflictedTrain(pharm()));
  assert.deepStrictEqual([pharm().trainStatus, pharm().trainNote, !!pharm().trainReady], ["idle", null, false], "approved, but nobody clicked Deploy to Main");
});

test("two trains that both added to the record never conflict on it", async () => {
  setup();
  const add = (p, id, name) => { const text = lib.setRule(OWNERS, { path: p, project: id, shared: [] }, () => name); return { [p]: "x\n", [o.CODEOWNERS_PATH]: text, ...lib.generatedFiles(text) }; };
  onBranch("deploy/dsp", "dsp", add("one.txt", DSP, "Display Types & DSP Integration"));
  onBranch("main", "bt release", add("two.txt", BT, "Backlog Tracker & FAQs"));
  const [out, said] = await quiet(() => auto.syncTrainWithMain("deploy/dsp"));
  assert.strictEqual(out.kind, "merged", said);
  const text = `${show("deploy/dsp", o.CODEOWNERS_PATH)}\n`;
  const rules = lib.parseCodeOwners(text).rules;
  assert.deepStrictEqual(["one.txt", "two.txt"].map((p) => rules.find((r) => r.path === p).project), [DSP, BT]);
  for (const [p, content] of Object.entries(lib.generatedFiles(text))) assert.strictEqual(show("deploy/dsp", p), content.trim(), p);
});

// ── The queue at intake ────────────────────────────────────────────────────
test("the ticket ahead lands: a mark nobody clicked on just goes; one sent to build is built", async () => {
  setup();
  set("backlogItems/ahead", { projectId: BT, title: "First", status: "ready-for-testing" });
  const mark = { itemId: "ahead", title: "First", crossProject: true, at: new Date() };
  set("backlogItems/idle", { projectId: DSP, title: "Idle", status: "backlog", notes: [], queuedAfter: mark });
  set("backlogItems/sent", { projectId: DSP, title: "Sent", status: "backlog", notes: [], queuedAfter: { ...mark, requested: true } });
  await quiet(async () => { await auto.sweepBuildQueue(); await auto.flushBuildRequests(); });
  assert.deepStrictEqual([card("idle").queuedAfter, card("sent").queuedAfter], [null, null]);
  assert.deepStrictEqual(card("idle").notes, [], "nobody asked for a build");
  assert.deepStrictEqual(doc(`projects/${DSP}`).notifyItemIds, ["sent"]);
});

// ── The board ──────────────────────────────────────────────────────────────
test("main moved: each project's owned paths, the Documentation page and the file list follow the file; unchanged, nothing is written", async () => {
  setup();
  set(`projects/${DSP}`, { ownedPaths: ["stale/"] });
  set("docCategories/sec-engineering-process", { name: "Engineering Process" });
  set("docArticles/x", { categoryId: "sec-engineering-process", order: 4 });
  await quiet(() => steps.publishWhenMainMoves());
  assert.deepStrictEqual(doc(`projects/${DSP}`).ownedPaths, ["dsp-integration/", ".github/workflows/dsp-"]);
  const page = doc("docArticles/ph-code-ownership");
  assert.strictEqual(page.bodyMd, lib.ownershipHtml(lib.parseCodeOwners(OWNERS)));
  assert.deepStrictEqual([page.categoryId, page.order, page.status, page.source.system, page.source.path], ["sec-engineering-process", 5, "published", "github", ".github/CODEOWNERS"]);
  const state = doc("systemStatus/ownership");
  assert.ok(state.files.split("\n").includes(TRIAGE));
  assert.deepStrictEqual(state.unowned, [{ path: "hello.html", files: 1 }, { path: "media-studio/", files: 2 }]);
  assert.ok(page.bodyMd.includes("Not owned yet (2)"));
  set("docArticles/ph-code-ownership", { categoryId: "moved-by-someone" });
  assert.strictEqual((await quiet(() => steps.publishWhenMainMoves()))[0], null, "same head");
  onBranch("main", "own it", (() => { const text = lib.setRule(OWNERS, { path: "hello.html", project: BT, shared: [] }, () => "Backlog Tracker & FAQs"); return { [o.CODEOWNERS_PATH]: text }; })());
  await quiet(() => steps.publishWhenMainMoves());
  assert.ok(doc("docArticles/ph-code-ownership").bodyMd.includes("Not owned yet (1)"));
  assert.strictEqual(doc("docArticles/ph-code-ownership").categoryId, "moved-by-someone", "where it was filed is a person's");
  assert.strictEqual(doc("systemStatus/ownership").unownedCount, 1);
  assert.ok(doc(`projects/${BT}`).ownedPaths.includes("hello.html"));
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.error(`FAIL  ${name}\n${err.stack}`); }
  }
  process.chdir(os.tmpdir());
  fs.rmSync(root, { recursive: true, force: true });
  console.log(failed ? `\n${failed} failed` : "\nall passed");
  process.exit(failed ? 1 : 0);
})();
