// A ticket that fails gets itself through, or asks a person — never strands
// (26 Oct 2026 review of 19–26 Oct: send-backs waited 26–38 minutes on a run
// on main that the train had already answered; one automatic rebuild was
// shared by every cause, so a ticket that had merely conflicted once was left
// "for a person" after a later test failure; a rebuild due while a release
// closed waited for a click; a duplicate session's late patch produced a false
// "Not built" and a needless rebuild). Pure helpers, plus the REAL
// ejectRedCulprits driven by a fake `gh` on PATH and an in-memory Firestore.
// No network or credentials.
//
// Run with:  node test/self-heal.test.js
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "self-heal-"));
const stateFile = path.join(dir, "state.json");
const logFile = path.join(dir, "gh.log");
fs.writeFileSync(logFile, "");
fs.mkdirSync(path.join(dir, "bin"));
fs.writeFileSync(path.join(dir, "bin", "gh"), `#!/usr/bin/env node
const fs = require("fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const a = process.argv.slice(2);
const j = a.join(" ");
fs.appendFileSync(${JSON.stringify(logFile)}, j + "\\n");
const out = (v) => process.stdout.write(typeof v === "string" ? v : JSON.stringify(v));
let m;
if (a[0] === "run" && a[1] === "rerun") out("");
else if (a[0] === "run" && a[1] === "view") out(st.failedLog || "");
else if (a[0] === "workflow" && a[1] === "run") out("");
else if (a[0] === "api" && a[1] === "-X") out("{}");
else if ((m = j.match(/compare\\/main\\.\\.\\.([0-9a-f]{40}) -q \\.merge_base_commit\\.sha/))) out((st.base || {})[m[1]] || "");
else if (/commits\\/main -q \\.sha/.test(j)) out(st.mainHead || "");
else if ((m = j.match(/compare\\/main\\.\\.\\.[^ ]+/))) out(st.commits);
else if ((m = j.match(/actions\\/workflows\\/([^/]+)\\/runs\\?head_sha=([0-9a-f]+)/))) out(((st.bySha[m[1]] || {})[m[2]]) || []);
else if ((m = j.match(/commits\\/([0-9a-f]+)/))) out(a.includes("[.files[].filename]") ? ((st.files || {})[m[1]] || ["backlog-tracker/x.js"]) : "");
else out("");
`, { mode: 0o755 });
process.env.PATH = `${path.join(dir, "bin")}:${process.env.PATH}`;

const keyFile = path.join(dir, "sa.json");
const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
fs.writeFileSync(keyFile, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFile;

const docs = new Map();
let projectFields = {};
const DOC = (id) => `projects/backlog-tracker-e4ed2/databases/(default)/documents/backlogItems/${id}`;
global.fetch = async (url, o = {}) => {
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  if (url.endsWith(":runQuery")) return reply(200, [...docs].map(([name, fields]) => ({ document: { name, fields } })));
  if (url.endsWith(":commit")) {
    for (const w of JSON.parse(o.body).writes) {
      const name = w.update ? w.update.name : w.transform.document;
      const d = docs.get(name);
      if (!d) return reply(404, {});
      if (w.update) for (const k of w.updateMask.fieldPaths) d[k] = w.update.fields[k];
      for (const ft of (w.updateTransforms || w.transform.fieldTransforms || [])) {
        const have = (d[ft.fieldPath] && d[ft.fieldPath].arrayValue.values) || [];
        d[ft.fieldPath] = { arrayValue: { values: (ft.removeAllFromArray ? have.filter((h) => !ft.removeAllFromArray.values.some((v) => JSON.stringify(v) === JSON.stringify(h))) : [...have, ...ft.appendMissingElements.values]) } };
      }
    }
    return reply(200, { writeResults: [{}] });
  }
  if (url.includes("/projects/") && !url.includes("/backlogItems/")) return reply(200, { fields: projectFields });
  if ((o.method || "GET") === "PATCH") {
    const d = docs.get(DOC(url.split("/backlogItems/")[1].split("?")[0]));
    for (const [k, v] of Object.entries(JSON.parse(o.body).fields)) d[k] = v;
    return reply(200);
  }
  return reply(200);
};
const auto = require("../scripts/run-backlog-automation.js");
const { selfHealPlan, MAX_AUTO_REBUILDS, latePatchFromDuplicateSession, deferredBuildOutcome, provenGreenMain } = auto;

const WF = "firestore-rules-test.yml";
const sha = (c) => c.repeat(40);
const A = sha("a"), B = sha("b"), C = sha("c"), M = sha("e"), X = sha("f");
const run_ = (id, headSha, attempt, status, conclusion) => ({ id, attempt, headSha, status, conclusion, url: `https://gh/run/${id}` });
const green = (id, s) => run_(id, s, 1, "completed", "success");
const redTwice = (id, s) => run_(id, s, 2, "completed", "failure");
const MERGE = (s) => ({ sha: s, message: "Merge remote-tracking branch 'origin/main' into deploy/x" });

function reset(cards, st, project = {}) {
  docs.clear();
  projectFields = Object.fromEntries(Object.entries(project).map(([k, v]) => [k, auto.tv(v)]));
  for (const c of cards) {
    const { id, ...rest } = c;
    docs.set(DOC(id), Object.fromEntries(Object.entries({ projectId: "P1", deployBranch: "deploy/x", ...rest }).map(([k, v]) => [k, auto.tv(v)])));
  }
  fs.writeFileSync(stateFile, JSON.stringify({ bySha: {}, commits: [], ...st }));
  fs.writeFileSync(logFile, "");
}
const card = (id) => auto.fdoc(docs.get(DOC(id)));
const notes = (id) => (card(id).notes || []).map((n) => n.text);
const ghCalls = () => fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean);
const runsFrom = () => (workflow, s) => (((JSON.parse(fs.readFileSync(stateFile, "utf8")).bySha[workflow]) || {})[s]) || [];

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.log(`FAIL  ${name}\n      ${err.stack}`); }
}

(async () => {
  await test("selfHealPlan: rebuilds within the budget, waits for a closing release, then asks a person", async () => {
    const r = selfHealPlan({ autoRebuilds: 0 }, {}, "why");
    assert.strictEqual(r.action, "rebuild");
    assert.deepStrictEqual(r.fields, { autoRebuilds: 1 });
    // One conflict no longer uses up the budget a later test failure needs.
    assert.strictEqual(selfHealPlan({ autoRebuilds: 1 }, {}, "why").action, "rebuild");
    assert.strictEqual(selfHealPlan({ autoRebuilds: MAX_AUTO_REBUILDS - 1 }, {}, "why").action, "rebuild");
    const d = selfHealPlan({ autoRebuilds: 0 }, { trainLocked: true }, "why");
    assert.strictEqual(d.action, "defer");
    assert.deepStrictEqual(d.fields, { autoRebuilds: 1, buildAfterTrain: true });
    assert.match(d.sentence, /starts by itself as soon as that train has merged/);
    assert.strictEqual(selfHealPlan({ autoRebuilds: 0 }, { trainLocked: true }, "why", { ignoreLock: true }).action, "rebuild", "a ticket sent back off its train rebuilds now");
    const e = selfHealPlan({ autoRebuilds: MAX_AUTO_REBUILDS }, {}, "console tests failed: tools/list", { nowIso: "2026-10-26T01:00:00.000Z" });
    assert.strictEqual(e.action, "escalate");
    assert.deepStrictEqual(Object.keys(e.fields), ["blocked"]);
    assert.strictEqual(e.fields.blocked.reason, "waiting-on-input", "shows on the board with an Answer button");
    assert.match(e.fields.blocked.note, /^console tests failed: tools\/list/);
    assert.match(e.fields.blocked.note, /Answer button/);
    assert.strictEqual(e.fields.blocked.setAt, "2026-10-26T01:00:00.000Z");
    assert.strictEqual(selfHealPlan({ autoRebuilds: 0 }, null, "why").action, "escalate", "no project: nothing to rebuild onto");
    assert.ok(selfHealPlan({}, {}, "x".repeat(5000)).action === "rebuild");
    assert.ok(auto.escalationBlock("x".repeat(5000), 3).note.length < 1500, "the flag stays readable");
  });

  await test("autoAnswerPlan: an unanswered question takes the senior agent's answer, twice at most, never for a dependency wait", async () => {
    const now = Date.parse("2026-10-30T12:00:00Z");
    const old = "2026-10-30T11:40:00Z";
    const q = (extra = {}) => ({ status: "backlog", blocked: { reason: "waiting-on-input", note: "Which?", setAt: old, ...(extra.blocked || {}) }, ...extra, blocked: { reason: "waiting-on-input", note: "Which?", setAt: old, ...(extra.blocked || {}) } });
    const { autoAnswerPlan } = auto;
    const r = autoAnswerPlan(q({ blocked: { recommendation: "Use option B" } }), now);
    assert.strictEqual(r.answer, "Use option B");
    assert.match(r.text, /^Answer to the build's question \(taken automatically from the senior agent's recommendation, without waiting for a person\)/);
    assert.deepStrictEqual(r.fields, { autoAnswers: 1 });
    assert.match(autoAnswerPlan(q(), now).answer, /best option.*do not ask again/);
    // 14 Nov 2026: nothing waits on a person. A question is answered on the very next run.
    assert.ok(autoAnswerPlan(q({ blocked: { setAt: "2026-10-30T11:59:59Z" } }), now), "a question a second old is already answered");
    assert.strictEqual(autoAnswerPlan(q({ blocked: { setBy: "rob@example.com" } }), now), null, "a flag a person set is theirs: never answered for them");
    assert.ok(autoAnswerPlan(q({ blocked: { setBy: "claude" } }), now), "a build session's question is");
    assert.ok(autoAnswerPlan(q({ blocked: { setBy: "build-report" } }), now), "and a build that stopped without a patch");
    assert.ok(autoAnswerPlan(q({ autoAnswers: 1 }), now));
    // After two answers it goes to the senior model (16 Nov 2026), not to a person.
    const senior = autoAnswerPlan(q({ autoAnswers: 2 }), now);
    assert.ok(senior && senior.senior, "the third try is the senior model's, straight away");
    assert.strictEqual(senior.fields.autoRetries, 1);
    assert.deepStrictEqual([senior.fields.model, senior.fields.modelAuto, typeof senior.fields.modelEscalatedAt], ["advanced", false, "string"]);
    assert.match(senior.text, /^Passed to the senior model \(Advanced, Claude Opus\) to make the call, try 1,/);
    assert.match(senior.answer, /`options` is 2 or 3 short answers/);
    assert.deepStrictEqual(Object.keys(autoAnswerPlan(q({ autoAnswers: 2, model: "advanced" }), now).fields), ["autoRetries"], "an Advanced ticket is not raised again");
    // A Fable ticket (YLtR6cSO9U9fwLHf3uXY) is never raised to Advanced: it stays on Fable 5.2.
    const fableSenior = autoAnswerPlan(q({ autoAnswers: 2, model: "fable", blocked: { setBy: "claude" } }), now);
    assert.ok(fableSenior && fableSenior.senior, "a Fable ticket still gets its senior tries");
    assert.deepStrictEqual(Object.keys(fableSenior.fields), ["autoRetries"], "a Fable ticket's model is not rewritten to Advanced");
    assert.match(fableSenior.text, /^Passed to the senior model \(kept on Fable 5\.2, the ticket's required model\) to make the call, try 1,/);
    assert.doesNotMatch(fableSenior.text, /Opus/);
    assert.deepStrictEqual(Object.keys(autoAnswerPlan(q({ autoAnswers: 2, model: "fable", modelAuto: false }), now).fields), ["autoRetries"]);
    const setAt = Date.parse(q({}).blocked.setAt);
    assert.strictEqual(autoAnswerPlan(q({ autoAnswers: 2, autoRetries: 1 }), setAt + 10 * 60 * 1000), null, "its second try waits 30 minutes");
    assert.ok(autoAnswerPlan(q({ autoAnswers: 2, autoRetries: 1 }), setAt + 31 * 60 * 1000));
    // No question written: it goes back to the senior model to decide or write one, less often each time. Never to a person.
    const again = autoAnswerPlan(q({ autoAnswers: 2, autoRetries: 2 }), setAt + 61 * 60 * 1000);
    assert.match(again.answer, /decide it now, or write the question/);
    assert.strictEqual(autoAnswerPlan(q({ autoAnswers: 2, autoRetries: 40 }), setAt + 23 * 3600 * 1000), null);
    assert.ok(autoAnswerPlan(q({ autoAnswers: 2, autoRetries: 40 }), setAt + 24 * 3600 * 1000), "at most a day apart");
    // One specific question with answers to click, from the senior model: a person's now.
    const asked = { question: "CSV or XLSX?", options: [{ label: "CSV", recommended: true }, { label: "XLSX" }] };
    assert.strictEqual(autoAnswerPlan(q({ autoAnswers: 2, autoRetries: 1, blocked: asked }), setAt + 24 * 3600 * 1000), null, "asked, not retried");
    assert.ok(autoAnswerPlan(q({ blocked: asked }), now), "a question the senior model has not seen yet is not put to a person");
    assert.ok(autoAnswerPlan(q({ autoRetries: 1, autoAnswers: 2, blocked: { question: "Try again?", options: ["Yes"] } }), setAt + 24 * 3600 * 1000), "one option is no choice");
    // Rebuilds used up, sent back three times, past the 3-hour ceiling: the senior model at once.
    for (const kind of ["rebuilds-used", "sent-back", "ceiling"]) assert.ok(autoAnswerPlan(q({ blocked: { kind, setBy: "self-heal" }, dependsOnItemIds: ["x"] }), now).senior, kind);
    assert.strictEqual(autoAnswerPlan(q({ blocked: { kind: "sent-back" }, revertRequested: true }), now), null, "not while its commits are still coming off the train");
    // No setAt (22 Dec 2026): an incomplete question from a senior build was stuck for good.
    const undated = { setAt: undefined, setBy: "claude", question: "CSV?", options: ["CSV"] };
    assert.ok(autoAnswerPlan(q({ autoAnswers: 2, blocked: undated }), now).senior, "due");
    const stamped = autoAnswerPlan(q({ autoAnswers: 2, autoRetries: 1, blocked: undated }), now);
    assert.deepStrictEqual([stamped.stampOnly, stamped.fields.blocked.setAt], [true, new Date(now).toISOString()], "a repeat try is dated now, not fired every run");
    assert.ok(autoAnswerPlan(q({ autoAnswers: 2, autoRetries: 1, blocked: stamped.fields.blocked }), now + 31 * 60 * 1000).senior);
    assert.ok(autoAnswerPlan(q({ autoAnswers: 2, autoRetries: 1, blocked: undated, lastFire: { at: new Date(now).toISOString() }, buildSession: { reportedAt: "2026-01-01T00:00:00Z" } }), now).stampOnly, "an earlier session's report does not date it");
    assert.ok(autoAnswerPlan(q({ blocked: { setAt: undefined } }), now), "and so is an ordinary one");
    const told = { autoAnswers: 2, autoRetries: 1, blocked: undated, buildSession: { status: "done", reportedAt: new Date(now - 10 * 60 * 1000).toISOString() } };
    assert.strictEqual(autoAnswerPlan(q(told), now), null, "dated by the report of the session that wrote it, so the gap still holds");
    assert.ok(autoAnswerPlan(q(told), now + 21 * 60 * 1000).senior);
    assert.match(senior.answer, /setBy: "claude", setAt:/);
    assert.strictEqual(autoAnswerPlan(q({ dependsOnItemIds: ["x"] }), now), null, "a dependency wait is never auto-answered");
    assert.strictEqual(autoAnswerPlan(q({ blocked: { reason: "needs-decision" } }), now), null);
    assert.strictEqual(autoAnswerPlan({ status: "backlog" }, now), null);
  });

  await test("a flag from used-up rebuilds or the ceiling is worded as a statement, never a question", async () => {
    const setAt = "2026-11-14T08:00:00.000Z";
    for (const b of [auto.escalationBlock("console tests failed: tools/list", 3, setAt), auto.ceilingBlock("The build has been running for 3 hours.", setAt)]) {
      assert.doesNotMatch(b.note, /\?/);
      assert.match(b.note, /Nothing to answer/);
      assert.ok(auto.autoAnswerPlan({ status: "backlog", blocked: b }, Date.parse(setAt) + 1000).senior, "taken on at the next run");
    }
  });

  await test("latePatchFromDuplicateSession: only a patch written without the card's own landed commit", async () => {
    const is = (answer) => () => answer;
    const onTrain = { status: "ready-for-testing", deployCommit: A, patchBaseSha: B };
    assert.strictEqual(latePatchFromDuplicateSession(onTrain, is(false)), true, "base predates the card's commit: a duplicate");
    assert.strictEqual(latePatchFromDuplicateSession(onTrain, is(true)), false, "a re-patch read from the branch after it");
    assert.strictEqual(latePatchFromDuplicateSession(onTrain, is(null)), false, "git can't tell: land it as before");
    assert.strictEqual(latePatchFromDuplicateSession({ ...onTrain, status: "backlog" }, is(false)), false, "a sent-back card rebuilds normally");
    assert.strictEqual(latePatchFromDuplicateSession({ ...onTrain, patchBaseSha: undefined }, is(false)), false);
    assert.strictEqual(latePatchFromDuplicateSession({ ...onTrain, deployCommit: null }, is(false)), false);
    assert.strictEqual(latePatchFromDuplicateSession({ ...onTrain, patchBaseSha: A }, is(false)), false);
  });

  await test("deferredBuildOutcome: builds once the release has merged, never while it is closing or a question is open", async () => {
    const held = { status: "backlog", buildAfterTrain: true };
    assert.strictEqual(deferredBuildOutcome(held, { trainLocked: false }), "build");
    assert.strictEqual(deferredBuildOutcome(held, { trainLocked: true }), "wait");
    assert.strictEqual(deferredBuildOutcome({ ...held, blocked: { reason: "waiting-on-input" } }, {}), "wait");
    assert.strictEqual(deferredBuildOutcome({ ...held, status: "ready-for-testing" }, {}), "clear");
    // A built patch held for the next release: processApplyPatch lands it and clears the flag (deploy-queue.js).
    assert.strictEqual(deferredBuildOutcome({ ...held, patchReady: true }, {}), "wait");
    assert.strictEqual(deferredBuildOutcome({ ...held, patchReady: true }, null), "clear");
    assert.strictEqual(deferredBuildOutcome(held, null), "clear");
  });

  await test("provenGreenMain: the ticket before it passed on the same main, unless main was merged in between", async () => {
    const cards = [{ id: "c0", deployCommit: A }, { id: "c1", deployCommit: B }, { id: "c2", deployCommit: C }];
    const runs = { [A]: green(1, A), [B]: green(2, B), [C]: redTwice(3, C) };
    const plain = [{ sha: A, message: "Backlog item: c0" }, { sha: B, message: "Backlog item: c1" }, { sha: C, message: "Backlog item: c2" }];
    assert.strictEqual(provenGreenMain(plain, cards, runs, cards[2]).card.id, "c1", "the nearest green ticket");
    assert.strictEqual(provenGreenMain([plain[0], plain[1], MERGE(M), plain[2]], cards, runs, cards[2]), null, "main merged in just before the culprit landed: check main");
    assert.strictEqual(provenGreenMain([plain[0], MERGE(M), plain[1], plain[2]], cards, runs, cards[2]).card.id, "c1", "a merge before the green ticket is in both runs");
    assert.strictEqual(provenGreenMain(plain, cards, { [C]: redTwice(3, C) }, cards[2]), null, "nothing before it passed");
    assert.strictEqual(provenGreenMain(plain, cards, { [A]: redTwice(1, A), [B]: run_(2, B, 1, "in_progress", ""), [C]: redTwice(3, C) }, cards[2]), null);
    assert.strictEqual(provenGreenMain(plain, cards, runs, cards[0]), null, "the first ticket has nothing before it");
    assert.strictEqual(provenGreenMain(plain, cards, runs, { id: "zz", deployCommit: X }), null, "not on the train");
  });

  // 26 Oct 2026, 7dVoY12l: c0 green, c1 red twice on the same main. It waited
  // 26 minutes for a run on main that c0's run had already answered.
  const train = (c1 = {}, project = {}) => reset([
    { id: "c0", status: "ready-for-testing", deployCommit: A, deployCommits: [A], title: "Train self-healing" },
    { id: "c1", status: "ready-for-testing", deployCommit: B, deployCommits: [B], title: "fail_testing tool", trainTestReruns: [`${WF}@${B}:rerun:20`], ...c1 },
  ], {
    commits: [{ sha: A, message: "Backlog item: c0" }, { sha: B, message: "Backlog item: c1" }],
    base: { [A]: X, [B]: X }, mainHead: X,
    failedLog: "rules\tRun MCP client integration test\t2026-10-26T00:03:16.6488228Z FAIL  tools/list returns the whole surface\nrules\tRun MCP client integration test\t2026-10-26T00:03:16.6489221Z       Expected values to be strictly deep-equal:",
    bySha: { [WF]: { [A]: [green(10, A)], [B]: [redTwice(20, B)] } },
  }, project);

  await test("a ticket red on the same main as a green one is sent back at once: no run on main, revert and rebuild queued", async () => {
    train();
    const ejected = await auto.ejectRedCulprits(runsFrom());
    assert.deepStrictEqual(ejected, ["c1"], "reported so the revert runs in the same sweep");
    assert.ok(!ghCalls().some((c) => /workflow run .*train-base\//.test(c)), "no run dispatched on main");
    const c1 = card("c1");
    assert.strictEqual(c1.status, "backlog");
    assert.strictEqual(c1.revertRequested, true);
    assert.strictEqual(c1.rebuildAfterRevert, true);
    // Testing rounds: the send-back is recorded and counted; the loop count,
    // not autoRebuilds, governs a send-back's rebuild now.
    assert.ok(!Number(c1.autoRebuilds), "a send-back no longer spends autoRebuilds");
    assert.strictEqual(Number(c1.sendBackCount), 1);
    assert.strictEqual(Number(c1.countedSendBacks), 1);
    assert.strictEqual(c1.sendBacks[0].by, "tests");
    assert.match(c1.sendBacks[0].line, /tools\/list returns the whole surface/);
    assert.strictEqual(c1.sendBacks[0].cause, "code-wrong", "the same tests pass without this ticket");
    assert.strictEqual(c1.lastFailureReason.cause, "code-wrong");
    assert.strictEqual(c1.lastFailureReason.summary, "MCP client integration test: tools/list returns the whole surface — Expected values to be strictly deep-equal:");
    const note = notes("c1").pop();
    assert.match(note, /on the same main \(c0's run passed just before it\)/);
    assert.match(note, /The advisor looks at it first and picks the quickest safe fix/);
    assert.deepStrictEqual({ ...c1.lastFailureReason.run, attempt: Number(c1.lastFailureReason.run.attempt) }, { id: "20", workflow: WF, url: "https://gh/run/20", sha: B, attempt: 2 }, "the evidence for the advisor");
    assert.strictEqual(card("c0").status, "ready-for-testing", "the green ticket stays");
  });

  await test("a third send-back is no different: no question, no senior model, the advisor is asked (test/triage-flow.test.js)", async () => {
    const earlier = (n, line) => ({ at: `2026-10-25T0${n}:00:00.000Z`, by: "tests", who: "automation", category: "tests", line, counted: true });
    train({ autoRebuilds: MAX_AUTO_REBUILDS, sendBacks: [earlier(1, "first miss"), earlier(2, "second miss")], sendBackCount: 2, countedSendBacks: 2, testRound: 3 });
    assert.deepStrictEqual(await auto.ejectRedCulprits(runsFrom()), ["c1"]);
    const c1 = card("c1");
    assert.strictEqual(c1.status, "backlog");
    assert.strictEqual(c1.revertRequested, true, "still comes off the train");
    assert.strictEqual(c1.rebuildAfterRevert, true);
    assert.ok(!c1.blocked, "nothing for a person to answer");
    assert.strictEqual(Number(c1.countedSendBacks), 3);
    assert.match(notes("c1").pop(), /tools\/list returns the whole surface/);
  });

  await test("a flaky red that passes on re-run is recorded as a send-back that does not count", async () => {
    train();
    const st = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    st.bySha[WF][B] = [{ ...redTwice(20, B), run_attempt: 2, conclusion: "success", status: "completed" }];
    fs.writeFileSync(stateFile, JSON.stringify(st));
    await auto.ejectRedCulprits(runsFrom());
    const c1 = card("c1");
    assert.match(notes("c1").pop(), /^Passed on re-run/);
    assert.strictEqual(c1.status, "ready-for-testing", "nothing sent back");
    assert.strictEqual(Number(c1.sendBackCount), 1, "recorded");
    assert.strictEqual(c1.sendBacks.slice(-1)[0].counted, false);
    assert.strictEqual(c1.sendBacks.slice(-1)[0].category, "flaky");
    assert.deepStrictEqual([c1.sendBacks.slice(-1)[0].cause, c1.sendBacks.slice(-1)[0].action], ["unrelated-test", "carried-on"]);
    assert.ok(!Number(c1.countedSendBacks), "not counted");
  });

  await test("main merged in under the red ticket: main is still checked first", async () => {
    train();
    const st = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    st.commits = [{ sha: A, message: "Backlog item: c0" }, MERGE(M), { sha: B, message: "Backlog item: c1" }];
    fs.writeFileSync(stateFile, JSON.stringify(st));
    assert.deepStrictEqual(await auto.ejectRedCulprits(runsFrom()), []);
    assert.ok(ghCalls().some((c) => /workflow run firestore-rules-test\.yml .*train-base\//.test(c)), "the check on main is dispatched");
    assert.strictEqual(card("c1").status, "ready-for-testing");
  });

  await test("a ticket the workflow never runs for no longer hides a red ticket after it", async () => {
    reset([
      { id: "faq", status: "ready-for-testing", deployCommit: A, deployCommits: [A], title: "FAQ copy" },
      { id: "c0", status: "ready-for-testing", deployCommit: B, deployCommits: [B], title: "green" },
      { id: "c1", status: "ready-for-testing", deployCommit: C, deployCommits: [C], title: "red", trainTestReruns: [`${WF}@${C}:rerun:30`] },
    ], {
      commits: [{ sha: A, message: "Backlog item: faq" }, { sha: B, message: "Backlog item: c0" }, { sha: C, message: "Backlog item: c1" }],
      base: { [C]: X }, mainHead: X, failedLog: "",
      files: { [A]: ["faq/data/articles/1.json"] },
      bySha: { [WF]: { [B]: [green(20, B)], [C]: [redTwice(30, C)] } },
    });
    assert.deepStrictEqual(await auto.ejectRedCulprits(runsFrom()), ["c1"]);
    assert.strictEqual(card("faq").status, "ready-for-testing");
  });

  await test("a ticket whose run hasn't started still holds the tickets after it (it may be the cause)", async () => {
    reset([
      { id: "c0", status: "ready-for-testing", deployCommit: A, deployCommits: [A], title: "no run yet" },
      { id: "c1", status: "ready-for-testing", deployCommit: B, deployCommits: [B], title: "red", trainTestReruns: [`${WF}@${B}:rerun:20`] },
    ], {
      commits: [{ sha: A, message: "Backlog item: c0" }, { sha: B, message: "Backlog item: c1" }],
      base: { [B]: X }, mainHead: X, failedLog: "",
      files: { [A]: ["backlog-tracker/functions/index.js"] },
      bySha: { [WF]: { [B]: [redTwice(20, B)] } },
    });
    assert.deepStrictEqual(await auto.ejectRedCulprits(runsFrom()), []);
    assert.strictEqual(card("c1").status, "ready-for-testing");
  });

  // 26 Oct 2026, Retail Media Insights: B was ejected and reverted as E; C and
  // D only ever ran with B under them, and D's evidence (the run on E) is red.
  // C must be tested again without B before D is blamed.
  const D = sha("d"), E = sha("9"), S = sha("5");
  const rejudgeTrain = (bySha, c2 = {}) => reset([
    { id: "c0", status: "ready-for-testing", deployCommit: A, deployCommits: [A], title: "green" },
    { id: "c2", status: "ready-for-testing", deployCommit: C, deployCommits: [C], title: "stale", trainTestReruns: [`rejudge@${C.slice(0, 12)}:${B.slice(0, 7)}=${S}`], ...c2 },
    { id: "c3", status: "ready-for-testing", deployCommit: D, deployCommits: [D], title: "blamed before", trainTestReruns: [`${WF}@${E}:rerun:31`] },
  ], {
    commits: [{ sha: A, message: "Backlog item: c0" }, { sha: B, message: "Backlog item: cB" }, { sha: C, message: "Backlog item: c2" }, { sha: D, message: "Backlog item: c3" }, { sha: E, message: `Revert "x"\n\nThis reverts commit ${B}.` }],
    base: { [A]: X, [S]: X, [E]: X }, mainHead: X, failedLog: "",
    bySha: { [WF]: { [A]: [green(10, A)], [C]: [redTwice(30, C)], [D]: [redTwice(31, D)], [E]: [redTwice(32, E)], ...bySha } },
  });

  await test("a red run that also held an unjudged ticket blames nobody: that ticket is tested again without the reverted one", async () => {
    rejudgeTrain({});
    assert.deepStrictEqual(await auto.ejectRedCulprits(runsFrom()), [], "D is not sent back");
    assert.ok(ghCalls().some((c) => c === `workflow run ${WF} --repo offline2online/rob_ph_demos --ref train-rejudge/${C.slice(0, 12)}`), "C's re-test started on its own branch");
    assert.match(notes("c2").pop(), /Testing this ticket again without that change \(5555555\); no ticket is sent back until it reports/);
    assert.ok(card("c2").trainTestReruns.some((k) => k.startsWith(`${WF}@${S}:rejudge:`)));
    assert.strictEqual(card("c3").status, "ready-for-testing");
    // Started once: the next sweep, with no run on the re-test yet, starts nothing.
    fs.writeFileSync(logFile, "");
    const keys = card("c2").trainTestReruns;
    rejudgeTrain({}, { trainTestReruns: keys });
    assert.deepStrictEqual(await auto.ejectRedCulprits(runsFrom()), []);
    assert.ok(!ghCalls().some((c) => /workflow run/.test(c)), "not dispatched twice");
  });

  await test("the re-test fails twice: the unjudged ticket is the culprit, and its note says what it was tested without", async () => {
    rejudgeTrain({ [S]: [redTwice(40, S)] });
    assert.deepStrictEqual(await auto.ejectRedCulprits(runsFrom()), ["c2"]);
    assert.strictEqual(card("c3").status, "ready-for-testing", "the ticket above it stays");
    assert.match(card("c2").lastFailureReason.text, new RegExp(`own commit ${C.slice(0, 7)} \\(re-tested without the reverted ${B.slice(0, 7)}, which its earlier runs held\\)`));
    assert.match(card("c2").lastFailureReason.text, /c0's run passed just before it/);
  });

  await test("the re-test passes: the ticket above it is the culprit after all", async () => {
    rejudgeTrain({ [S]: [green(40, S)] });
    assert.deepStrictEqual(await auto.ejectRedCulprits(runsFrom()), ["c3"]);
    assert.strictEqual(card("c2").status, "ready-for-testing");
  });

  await test("a re-test that can't be built passes the ticket over as before, so the train never strands", async () => {
    rejudgeTrain({}, { trainTestReruns: [`rejudge@${C.slice(0, 12)}:${B.slice(0, 7)}=none`] });
    assert.deepStrictEqual(await auto.ejectRedCulprits(runsFrom()), ["c3"]);
  });

  await test("a card whose own run is red shows the pass of the newer run up the train that holds it", async () => {
    const RMI = "retail-media-insights-tests.yml";
    const setup = (head) => reset([
      { id: "c1", status: "ready-for-testing", deployCommit: B, deployCommits: [B], title: "own run red, fixed by c2" },
      { id: "c2", status: "ready-for-testing", deployCommit: C, deployCommits: [C], title: "fixes c1's tests" },
    ], {
      commits: [{ sha: B, message: "Backlog item: c1" }, { sha: C, message: "Backlog item: c2" }],
      files: { [B]: ["Retail-media-insights/frontend/revenue-deals.js"], [C]: ["Retail-media-insights/test/ui/smoke.test.js"] },
      bySha: { [RMI]: { [B]: [redTwice(50, B)], [C]: [head] } },
    });
    setup(green(51, C));
    await auto.recordCardTrainTests(runsFrom());
    assert.strictEqual(card("c1").trainTest.state, "passed");
    assert.strictEqual(card("c1").trainTest.workflows[0].runUrl, "https://gh/run/51", "links the run that passed");
    assert.strictEqual(card("c2").trainTest.state, "passed");
    // Another ticket lands and its run is going: the old red does not come back.
    fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, "utf8")),
      commits: [{ sha: B, message: "Backlog item: c1" }, { sha: C, message: "Backlog item: c2" }, { sha: X, message: "Backlog item: c3" }],
      bySha: { [RMI]: { [B]: [redTwice(50, B)], [C]: [green(51, C)], [X]: [run_(52, X, 1, "in_progress", "")] } } }));
    await auto.recordCardTrainTests(runsFrom());
    assert.strictEqual(card("c1").trainTest.state, "passed");
    setup(run_(51, C, 1, "in_progress", ""));
    await auto.recordCardTrainTests(runsFrom());
    assert.strictEqual(card("c1").trainTest.state, "failed", "nothing newer has passed yet");
  });

  await test("resolveRevertDocConflict: drops the reverted ticket's lines, keeps the later ones, refuses anything else", async () => {
    const hunk = (ours, theirs) => ["# Log", "<<<<<<< HEAD", ...ours, "=======", ...theirs, ">>>>>>> parent of 457b2b0 (x)", "tail"].join("\n");
    assert.strictEqual(auto.resolveRevertDocConflict(hunk(["- later ticket", "- reverted ticket"], []), ["- reverted ticket"]), "# Log\n- later ticket\ntail");
    assert.strictEqual(auto.resolveRevertDocConflict(hunk(["- later", "- reverted", "- older"], ["- older"]), ["- reverted"]), "# Log\n- later\n- older\ntail");
    assert.strictEqual(auto.resolveRevertDocConflict(hunk(["- later"], ["- something else"]), ["- reverted"]), null, "the revert side brings back text the current side lacks");
    assert.strictEqual(auto.resolveRevertDocConflict(hunk(["- later"], []), ["- reverted"]), null, "nothing of the reverted commit in the hunk");
    assert.strictEqual(auto.resolveRevertDocConflict("<<<<<<< HEAD\n- a\n=======\n", ["- a"]), null, "unterminated");
  });

  await test("a revert that collides only in REQUIREMENTS.md completes in a real repository; one in code does not", async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "revert-doc-"));
    const git = (...a) => require("child_process").execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); };
    git("init", "-q", "-b", "main");
    write("REQUIREMENTS.md", "# Changes\n- base\n"); write("app.js", "a\nb\nc\n");
    git("add", "-A"); git("commit", "-qm", "base");
    write("REQUIREMENTS.md", "# Changes\n- base\n- ticket one\n"); write("app.js", "a\nONE\nb\nc\n");
    git("commit", "-qam", "one"); const one = git("rev-parse", "HEAD");
    write("REQUIREMENTS.md", "# Changes\n- base\n- ticket one\n- ticket two\n"); write("app.js", "a\nONE\nb\nc\nTWO\n");
    git("commit", "-qam", "two");
    assert.throws(() => git("revert", "--no-edit", one));
    const cwd = process.cwd();
    process.chdir(repo);
    try {
      const r = auto.tryAutoResolveRevertConflict(git("diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean), one);
      assert.deepStrictEqual(r, { resolved: true, paths: ["REQUIREMENTS.md"] });
    } finally { process.chdir(cwd); }
    git("-c", "core.editor=true", "revert", "--continue");
    assert.strictEqual(fs.readFileSync(path.join(repo, "REQUIREMENTS.md"), "utf8"), "# Changes\n- base\n- ticket two\n");
    assert.strictEqual(fs.readFileSync(path.join(repo, "app.js"), "utf8"), "a\nb\nc\nTWO\n");
    // The same shape in code is a person's call.
    write("app.js", "a\nb\nTHREE\nc\nTWO\n"); git("commit", "-qam", "three"); const three = git("rev-parse", "HEAD");
    write("app.js", "a\nb\nTHREE\nFOUR\nc\nTWO\n"); git("commit", "-qam", "four");
    assert.throws(() => git("revert", "--no-edit", three));
    process.chdir(repo);
    try { assert.deepStrictEqual(auto.tryAutoResolveRevertConflict(["app.js"], three), { resolved: false }); } finally { process.chdir(cwd); }
  });

  await test("retestPlan: a workflow that never reached a result is started again up to three times, and its branch cleaned up after", async () => {
    const tt = (state) => ({ sha: A, workflows: [{ workflow: WF, label: "console tests", state }] });
    assert.deepStrictEqual(auto.retestPlan({ deployCommit: A }, tt("not-run")).start.map((w) => w.workflow), [WF]);
    const NOW = Date.parse("2026-12-30T00:00:00Z"), MIN = 60000;
    const plan = (key, state = "not-run") => { const p = auto.retestPlan({ deployCommit: A, trainTestReruns: [`${WF}@${A}:${key}`] }, tt(state), NOW); return Object.keys(p).filter((k) => p[k].length).join(); };
    assert.strictEqual(plan("retest"), "start", "one restart, from before restarts were counted");
    assert.strictEqual(plan(`retest:1:${NOW - 2 * MIN}`), "", "just started: GitHub may not list it yet");
    assert.strictEqual(plan(`retest:1:${NOW - 11 * MIN}`), "start");
    assert.strictEqual(plan(`retest:2:${NOW - 11 * MIN}`), "start");
    assert.strictEqual(plan(`retest:3:${NOW - 11 * MIN}`), "giveUp", "at most twice more");
    assert.strictEqual(plan("retest-spent"), "", "told once");
    assert.strictEqual(plan("retest-spent", "passed"), "cleanup", "a person's re-run passed after that");
    assert.strictEqual(plan("retest-spent:done", "passed"), "", "cleaned up once");
    assert.strictEqual(plan("retest-spent:done"), "", "and never told twice");
    assert.strictEqual(plan("retested"), "giveUp", "had a result and lost it: never silent");
    assert.strictEqual(plan(`retest:2:${NOW - 11 * MIN}`, "running"), "");
    assert.strictEqual(plan(`retest:2:${NOW - MIN}`, "failed"), "cleanup");
    assert.deepStrictEqual(auto.retestPlan({ deployCommit: A, trainTestReruns: [`${WF}@${A}:retest`] }, tt("passed")).cleanup.map((w) => w.workflow), [WF]);
    assert.deepStrictEqual(auto.retestPlan({ deployCommit: A }, tt("running")), { start: [], cleanup: [], giveUp: [] });
    assert.deepStrictEqual(auto.retestPlan({ deployCommit: B }, tt("not-run")), { start: [], cleanup: [], giveUp: [] }, "a record for another commit");
  });

  await test("retestUnrunWorkflows: starts the run on the card's own commit, notes it, then deletes the branch", async () => {
    reset([{ id: "c1", status: "ready-for-testing", deployCommit: A, deployCommits: [A], title: "cancelled run" }], {});
    const calls = [];
    const gh = (a) => { calls.push(a.join(" ")); return ""; };
    const c = card("c1"); c.id = "c1";
    await auto.retestUnrunWorkflows(c, { sha: A, workflows: [{ workflow: WF, label: "console tests", state: "not-run" }] }, gh);
    assert.ok(calls.some((x) => x.includes(`ref=refs/heads/train-retest/${A.slice(0, 12)}`) && x.includes(`sha=${A}`)), calls.join("\n"));
    assert.ok(calls.some((x) => x === `workflow run ${WF} --repo offline2online/rob_ph_demos --ref train-retest/${A.slice(0, 12)}`), calls.join("\n"));
    assert.match(card("c1").trainTestReruns.join(), new RegExp(`^${WF}@${A}:retest:1:\\d+$`));
    assert.strictEqual(card("c1").trainTest.state, "starting", "the card says so at once");
    assert.match(notes("c1").pop(), /never reached a result .* started again\. Nothing to do\./);
    calls.length = 0;
    const again = card("c1"); again.id = "c1";
    await auto.retestUnrunWorkflows(again, { sha: A, workflows: [{ workflow: WF, label: "console tests", state: "passed" }] }, gh);
    assert.deepStrictEqual(calls, [`api -X DELETE repos/offline2online/rob_ph_demos/git/refs/heads/train-retest/${A.slice(0, 12)}`]);
    assert.deepStrictEqual(card("c1").trainTestReruns, [`${WF}@${A}:retested`]);
  });

  await test("recordCardTrainTests: cancelled runs are restarted up to the limit, never beside a live run, then the card says once what to do", async () => {
    const NOW = Date.now(), MIN = 60000;
    let id = 1, dispatched = 0, clock = NOW;
    const realNow = Date.now;
    const runs = [{ id: 1, attempt: 1, headSha: A, status: "completed", conclusion: "cancelled", url: "https://gh/run/1", startedAt: new Date(NOW - 60 * MIN).toISOString() }];
    const deleted = [];
    const gh = (a) => { if (a.includes("DELETE")) deleted.push(a[a.length - 1].split("/heads/")[1]); if (a[0] === "workflow") { dispatched += 1; id += 1; runs.unshift({ id, attempt: 1, headSha: A, status: "in_progress", conclusion: null, url: `https://gh/run/${id}`, startedAt: new Date(clock).toISOString() }); } return ""; };
    reset([{ id: "c1", status: "ready-for-testing", deployCommit: A, deployCommits: [A], title: "cancelled run",
      trainTest: { sha: A, state: "running", since: new Date(NOW - 60 * MIN), workflows: [{ workflow: WF, label: "console tests", state: "running", runUrl: "https://gh/run/1", since: "x" }] } }], { commits: [{ sha: A, message: "t" }] });
    const sweep = async (min) => { clock = NOW + min * MIN; Date.now = () => clock; try { await auto.recordCardTrainTests(async () => runs.map((r) => ({ ...r })), async () => ["backlog-tracker/x.js"], gh); } finally { Date.now = realNow; } };
    await sweep(0);
    assert.strictEqual(dispatched, 1);
    assert.strictEqual(card("c1").trainTest.state, "starting");
    await sweep(2);
    assert.strictEqual(card("c1").trainTest.state, "running");
    // The restart is cancelled while the first run is going again: wait for it.
    runs[0] = { ...runs[0], status: "completed", conclusion: "cancelled" };
    runs[1] = { ...runs[1], status: "in_progress", conclusion: null, attempt: 2 };
    await sweep(20);
    assert.deepStrictEqual([dispatched, card("c1").trainTest.state], [1, "running"], "no further run beside a live one");
    // That one is cancelled too, and so is every restart after it.
    runs[1] = { ...runs[1], status: "completed", conclusion: "cancelled" };
    for (let min = 40; min <= 200; min += 20) { await sweep(min); runs[0] = { ...runs[0], status: "completed", conclusion: "cancelled" }; }
    assert.strictEqual(dispatched, 3, "the first restart and at most two more");
    assert.strictEqual(card("c1").trainTest.state, "not-run");
    const told = notes("c1").filter((n) => n.startsWith("Tests never finished"));
    assert.strictEqual(told.length, 1, "said once, however many sweeps follow");
    assert.ok(told[0].length <= 160 && told[0].split("\n").length === 2, "short enough to stay on the card as written");
    // Someone re-runs the first run and it passes: it counts, by itself.
    runs[runs.length - 1] = { ...runs[runs.length - 1], attempt: 3, conclusion: "success" };
    assert.deepStrictEqual(deleted, [], "kept while a person may still re-run it");
    await sweep(260);
    await sweep(280);
    assert.deepStrictEqual(deleted, [`train-retest/${A.slice(0, 12)}`], "deleted once there is a result, after giving up too");
    assert.strictEqual(notes("c1").filter((n) => n.startsWith("Tests never finished")).length, 1);
    assert.strictEqual(card("c1").trainTest.state, "passed");
    assert.strictEqual(card("c1").trainTest.workflows[0].runUrl, "https://gh/run/1");
  });

  await test("retestUnrunWorkflows starts nothing while a run is going on the commit", async () => {
    reset([{ id: "c1", status: "ready-for-testing", deployCommit: A, title: "t" }], {});
    const calls = [];
    const c = card("c1"); c.id = "c1";
    for (const status of ["queued", "in_progress", "pending"]) {
      await auto.retestUnrunWorkflows(c, { sha: A, workflows: [{ workflow: WF, label: "console tests", state: "not-run" }] }, (a) => { calls.push(a); return ""; }, { runsFor: async () => [{ headSha: A, status, conclusion: null }] });
    }
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(card("c1").trainTestReruns, undefined);
  });

  await test("readHeadRun: a pass on the restart's own branch counts for the train's head; a pass on another commit does not", async () => {
    const mk = (id, headSha, conclusion) => ({ id, databaseId: id, attempt: 1, headSha, status: "completed", conclusion, url: `u/${id}` });
    const gh = (list, onSha) => (a) => { if (a[0] === "run") return JSON.stringify(list); const m = /head_sha=(\w+)/.exec(a[1]); return JSON.stringify((onSha[m && m[1]]) || []); };
    assert.strictEqual(auto.readHeadRun(WF, "deploy/x", A, gh([mk(1, A, "cancelled")], { [A]: [mk(2, A, "success"), mk(1, A, "cancelled")] })).id, 2);
    assert.strictEqual(auto.readHeadRun(WF, "deploy/x", A, gh([mk(1, A, "cancelled"), mk(3, B, "success")], { [A]: [mk(1, A, "cancelled")], [B]: [mk(3, B, "success")] })).id, 1);
    const flakyGh = (a) => { if (a[0] === "run") return JSON.stringify([mk(1, A, "failure")]); throw new Error("HTTP 502"); };
    assert.strictEqual(auto.readHeadRun(WF, "deploy/x", A, flakyGh).id, 1, "unreadable: the branch's own list");
  });

  // Failed testing on a train where another ticket is already approved: the
  // release ships without it and its rebuild follows the merge, instead of a
  // fresh ticket landing on a train that is waiting to deploy.
  await test("a sent-back ticket is reverted, its doc-only conflict resolved, and rebuilt now, or after a closing release merges", async () => {
    const sh = (cwd, ...a) => require("child_process").execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const setup = () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "revert-rebuild-"));
      const origin = path.join(root, "origin.git"), work = path.join(root, "work");
      fs.mkdirSync(origin); sh(origin, "init", "--bare", "--quiet");
      fs.mkdirSync(work); sh(work, "init", "-q", "-b", "main");
      const write = (f, t) => fs.writeFileSync(path.join(work, f), t);
      write("REQUIREMENTS.md", "# Changes\n- base\n"); write("app.js", "a\n");
      sh(work, "add", "-A"); sh(work, "commit", "-qm", "base");
      sh(work, "remote", "add", "origin", origin); sh(work, "push", "-q", "-u", "origin", "main");
      sh(work, "checkout", "-q", "-b", "deploy/x");
      write("REQUIREMENTS.md", "# Changes\n- base\n- failed ticket\n"); write("app.js", "a\nfailed\n");
      sh(work, "commit", "-qam", "failed ticket\n\nBacklog item: f1"); const failedSha = sh(work, "rev-parse", "HEAD");
      write("REQUIREMENTS.md", "# Changes\n- base\n- failed ticket\n- good ticket\n"); write("other.js", "good\n");
      sh(work, "add", "-A"); sh(work, "commit", "-qm", "good ticket\n\nBacklog item: g1");
      sh(work, "push", "-q", "-u", "origin", "deploy/x"); sh(work, "checkout", "-q", "main");
      return { work, failedSha };
    };
    for (const locked of [false, true]) {
      const { work, failedSha } = setup();
      reset([{ id: "f1", status: "backlog", deployCommit: failedSha, deployCommits: [failedSha], revertRequested: true, rebuildAfterRevert: true, title: "failed" }], {}, { trainLocked: locked });
      const cwd = process.cwd();
      process.chdir(work);
      try {
        await auto.processRevertFromTrain(card("f1") && { id: "f1", ...card("f1") });
        await auto.flushBuildRequests();
      } finally { process.chdir(cwd); }
      const head = sh(work, "show", "origin/deploy/x:REQUIREMENTS.md");
      assert.strictEqual(head, "# Changes\n- base\n- good ticket", "reverted; the later ticket's line kept");
      assert.strictEqual(sh(work, "show", "origin/deploy/x:app.js"), "a");
      const f1 = card("f1");
      assert.strictEqual(f1.revertRequested, false);
      assert.strictEqual(f1.rebuildAfterRevert, false);
      if (locked) {
        assert.strictEqual(f1.buildAfterTrain, true, "waits for the release to merge");
        assert.ok(!f1.rebuildRequestedAt, "no build requested onto the closing train");
        assert.match(notes("f1").pop(), /ships without this ticket/);
      } else {
        assert.ok(!f1.buildAfterTrain);
        assert.ok(f1.rebuildRequestedAt, "rebuild requested straight away");
      }
    }
  });

  await test("gateRunFor: a duplicate run still going on the head doesn't hide a pass on the same commit; a later failure wins", async () => {
    const r = (headSha, status, conclusion) => ({ headSha, status, conclusion });
    assert.deepStrictEqual(auto.gateRunFor([r(A, "in_progress", ""), r(A, "completed", "success")], A), r(A, "completed", "success"));
    assert.deepStrictEqual(auto.gateRunFor([r(A, "in_progress", ""), r(A, "completed", "failure")], A), r(A, "in_progress", ""), "a red earlier run is not a verdict while a newer one runs");
    assert.deepStrictEqual(auto.gateRunFor([r(A, "completed", "failure"), r(A, "completed", "success")], A), r(A, "completed", "failure"), "the newest completed run decides");
    assert.deepStrictEqual(auto.gateRunFor([r(A, "in_progress", ""), r(B, "completed", "success")], A), r(A, "in_progress", ""), "a pass on another commit doesn't count");
    assert.deepStrictEqual(auto.gateRunFor([r(B, "completed", "success")], A), r(B, "completed", "success"), "older head: left to testedHeadOf as before");
    assert.deepStrictEqual(auto.gateRunFor([{ headSha: A, status: "completed", conclusion: "action_required" }, r(A, "completed", "success")], A), r(A, "completed", "success"));
    assert.strictEqual(auto.gateRunFor([], A), null);
  });

  // PglMzjEGriViQfHEnC4k (25 Dec 2026), Test step 1: a fix for the closing release is not held.
  await test("a fix for a ticket on the closing release builds now; without the mark, or naming one that is not on it, it waits as before", async () => {
    const onIt = [{ id: "a", status: "ready-to-publish", deployCommit: A }, { id: "gone", status: "backlog", deployCommit: null }];
    const held = { id: "f", status: "backlog", buildAfterTrain: true };
    const fix = (ids) => ({ ...held, releaseFix: { itemIds: ids, setBy: "claude", setAt: new Date() } });
    const locked = { id: "p", trainLocked: true };
    assert.strictEqual(deferredBuildOutcome(fix(["a"]), locked, onIt), "build", "what a Deploy session files starts with no click");
    assert.strictEqual(deferredBuildOutcome(held, locked, onIt), "wait");
    assert.strictEqual(deferredBuildOutcome(fix(["gone"]), locked, onIt), "wait", "checked when it is used");
    assert.strictEqual(deferredBuildOutcome(fix(["a"]), { ...locked, trainReady: true }, onIt), "wait", "never while the merge runs");
    assert.strictEqual(deferredBuildOutcome({ ...fix(["a"]), blocked: { reason: "waiting-on-input" } }, locked, onIt), "wait");
    assert.strictEqual(selfHealPlan(fix(["a"]), locked, "why", { ignoreLock: await auto.fixesRelease({}, locked) }).action, "defer");
    assert.strictEqual(selfHealPlan(fix(["a"]), locked, "why", { ignoreLock: true }).action, "rebuild");
  });

  if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
  console.log("\nself-heal: all passed");
})();
