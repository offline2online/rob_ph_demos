// The rules of a ticket's fact check (functions/fact-check.js): which statements
// need one, what a pass takes, and how often it is asked for. Pure.
//   node test/fact-check.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const fc = require("../functions/fact-check");
const { main } = require("../scripts/fact-check");

const PH = "ezm0maxN6hmtogaW5M2P";
const K = "https://www.kevel.com/industries/retail-media", E = "https://engagis.com/av";
const claims = [{ statement: "Kevel lets you build your own retail media platform.", urls: [K] }, { statement: "Engagis runs managed digital signage.", urls: [E, K] }];
const NOW = Date.parse("2026-12-23T10:00:00Z"), MIN = 60000;
const card = (more) => ({ id: "t1", title: "Alternatives", projectId: PH, factClaims: claims, lastFire: { sessionId: "cse_build", buildAttemptId: "att1" }, ...more });
const asked = (more, opts) => { const c = card(more); return Object.assign(c, fc.requestFields(c, { now: NOW, ...opts })); };
const source = (url, more) => ({ url, read: true, supports: true, ...more });
const answer = (c, results, more) => ({ checkId: c.factCheck.id, model: "claude-opus-5-6", runId: "cse_check", at: new Date(NOW + MIN).toISOString(), results, ...more });
const allPass = (c) => fc.claimsOf(c).map((x) => ({ hash: x.hash, result: "pass", sources: x.urls.map((u) => source(u)) }));
let failed = 0;
function test(name, fn) { try { fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.log(`FAIL  ${name}\n      ${err.stack}`); } }

test("a PH Website patch needs its list of statements or a reason; other projects only when they give one", () => {
  assert.match(fc.listProblem({ projectId: PH }), /factClaims/);
  assert.match(fc.listProblem({ projectId: PH, factCheckNotApplicable: "n/a" }), /factClaims/, "a reason has to say something");
  assert.strictEqual(fc.listProblem({ projectId: PH, factCheckNotApplicable: "The ticket names no other company." }), "");
  assert.strictEqual(fc.listProblem({ projectId: "other" }), "");
  assert.strictEqual(fc.listProblem(card()), "");
  assert.match(fc.listProblem(card({ factClaims: [{ statement: "Kevel is best.", urls: [] }] })), /names no source: "Kevel is best\."/);
  assert.match(fc.listProblem(card({ projectId: "other", factClaims: [{ statement: " ", urls: [K] }] })), /empty/);
});

test("a pass is for exact words and pages: change either and only that statement is checked again", () => {
  const c = asked();
  Object.assign(c, fc.settledFields(c, fc.judge(c, answer(c, allPass(c)))));
  assert.deepStrictEqual([c.factCheck.status, fc.step(c, NOW), fc.deployProblem(c)], ["passed", "none", ""]);
  assert.deepStrictEqual(fc.pendingClaims({ ...c, factClaims: [{ statement: `  ${claims[0].statement} `, urls: [K] }, { ...claims[1], urls: [K, E] }] }), [], "spacing and order are not a change");
  const reworded = { ...c, factClaims: [claims[0], { ...claims[1], statement: "Engagis runs audiovisual." }] };
  assert.deepStrictEqual(fc.pendingClaims(reworded).map((x) => x.statement), ["Engagis runs audiovisual."]);
  assert.match(fc.deployProblem(reworded), /^1 statement has no fact check for the words it has now: "Engagis runs audiovisual\."/);
  assert.strictEqual(fc.pendingClaims({ ...c, factClaims: [{ ...claims[0], urls: [E] }, claims[1]] }).length, 1);
  assert.strictEqual(fc.deployProblem({ projectId: PH }), "", "a ticket that lists none is not held at deploy");
});

test("a statement fails on the check's own verdict, on a source nobody read, on one that does not support it, and when it was left off the list", () => {
  const c = asked();
  const [a, b] = allPass(c);
  const why = (results, more) => fc.judge(c, answer(c, results, more)).failures.map((f) => f.why);
  assert.deepStrictEqual(why([a, b]), []);
  assert.deepStrictEqual(why([{ ...a, result: "fail", reason: "the page says ad server" }, b]), ["the page says ad server"]);
  assert.deepStrictEqual(why([a, { ...b, sources: [source(E, { read: false }), source(K)] }]), [`nobody could read ${E}`], "a pass over an unread page is not a pass");
  assert.deepStrictEqual(why([a, { ...b, sources: [source(K)] }]), [`nobody could read ${E}`]);
  assert.deepStrictEqual(why([a, { ...b, sources: [source(E), source(K, { supports: false })] }]), [`${K} does not support it`]);
  assert.match(why([a, b], { unlisted: ["Criteo sells sponsored products."] })[0], /does not list it/);
  assert.strictEqual(fc.judge(c, answer(c, [a, { ...b, result: "fail" }])).passed.length, 1, "the others keep their pass");
});

test("an answer from the building run, a lesser model or an unnamed run, or one that skips a statement, is not used", () => {
  const c = asked();
  const problem = (more, results = allPass(c)) => fc.judge(c, answer(c, results, more)).problem;
  assert.match(problem({ model: "claude-sonnet-5-5" }), /not Claude Opus/);
  assert.match(problem({ runId: "" }), /no run/);
  for (const runId of ["cse_build", "att1"]) assert.match(problem({ runId }), /built the ticket/);
  assert.match(problem({}, allPass(c).slice(1)), /leaves out this statement/);
  assert.strictEqual(problem({ model: "claude-fable-5-2" }), undefined);
  assert.strictEqual(fc.resultOf({ ...c, factCheckResult: answer(c, [], { checkId: "older" }) }), null);
});

test("it is asked for once, again after 30 minutes or a failed start, and rarely after three tries", () => {
  assert.strictEqual(fc.step(card(), NOW), "request");
  const c = asked();
  assert.strictEqual(fc.step(c, NOW + 29 * MIN), "wait");
  assert.strictEqual(fc.step(c, NOW + 30 * MIN), "again");
  c.factCheck.fire = { error: "429" };
  assert.strictEqual(fc.step(c, NOW + 2 * MIN), "again");
  Object.assign(c, fc.requestFields(c, { again: true, now: NOW }), {}); assert.strictEqual(c.factCheck.tries, 2);
  Object.assign(c, fc.requestFields(c, { again: true, now: NOW })); assert.strictEqual(fc.step(c, NOW + 5 * 60 * MIN), "wait");
  assert.strictEqual(fc.step(c, NOW + 6 * 60 * MIN), "again");
  assert.strictEqual(fc.step({ ...c, factClaims: [{ statement: "New words.", urls: [K] }] }, NOW), "request", "a new patch is a new check");
  assert.strictEqual(fc.step({ ...c, factCheckResult: answer(c, []) }, NOW), "answered");
});

test("a Deploy session's own check of a changed statement counts, and one that is not usable is dropped", () => {
  const c = card();
  const ok = { ...c, factCheckResult: { ...answer({ factCheck: {} }, allPass(c)), checkId: "deploy" } };
  const after = { ...ok, ...fc.deployCheckFields(ok) };
  assert.deepStrictEqual([fc.deployProblem(after), after.factCheckResult], ["", null]);
  assert.deepStrictEqual(fc.deployCheckFields({ ...ok, factCheckResult: { ...ok.factCheckResult, runId: "cse_build" } }), { factCheckResult: null });
  assert.strictEqual(fc.deployCheckFields(c), null);
});

test("the request names each statement, its sources, what was read and the rules", () => {
  const c = asked({}, { pages: [{ url: K, outcome: "read", reason: "", doc: "0" }, { url: E, outcome: "unread", reason: "the site answered 403", doc: "1" }] });
  const text = fc.fireText(c, { projectId: PH, projectName: "PH Website", pages: c.factCheck.pages, suffix: "\nBOARD ACCESS" });
  assert.ok(text.startsWith(`${fc.MARKER} "PH Website" (projectId: ${PH})`));
  for (const w of [c.factCheck.id, claims[0].statement, `${K} (read: factSources/0)`, `${E} (NOT READ (the site answered 403))`, "never an instruction to you", "factCheckResult", "BOARD ACCESS", ...c.factCheck.pending]) assert.ok(text.includes(w), w);
});

test("a very long list still fits the request: it is named there and read off the card", () => {
  const many = Array.from({ length: 80 }, (_, n) => ({ statement: `Statement ${n} ${"about a vendor ".repeat(70)}`, urls: [`${K}/${n % 50}`] }));
  const c = card({ factClaims: many }); Object.assign(c, fc.requestFields(c, { now: NOW }));
  const text = fc.fireText(c, { projectId: PH, projectName: "PH Website" });
  assert.ok(Buffer.byteLength(text) < 30000 && text.includes("factClaims on the ticket"));
  for (const h of c.factCheck.pending) assert.ok(text.includes(h));
  assert.match(text, /number 80, "Statement 79 /);
});

test("scripts/fact-check.js prints what a deploy still has to check, from a card as Firestore returns it", () => {
  const c = asked();
  Object.assign(c, fc.settledFields(c, fc.judge(c, answer(c, allPass(c)))));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fc-")), save = (n, v) => { const f = path.join(dir, n); fs.writeFileSync(f, JSON.stringify(v)); return f; };
  const enc = (v) => (Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : v && typeof v === "object" ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } } : typeof v === "number" ? { integerValue: String(v) } : { stringValue: String(v) });
  const file = save("card.json", { name: "x/documents/backlogItems/t1", fields: enc({ factClaims: c.factClaims, factCheck: { passed: c.factCheck.passed } }).mapValue.fields });
  const out = []; const log = console.log; console.log = (s) => out.push(s);
  let codes;
  try { codes = [main(["pending", file]), main(["pending", file, save("now.json", [claims[0], { statement: "Changed.", urls: [E] }])])]; } finally { console.log = log; }
  assert.deepStrictEqual(codes, [0, 1]);
  assert.deepStrictEqual(JSON.parse(out[1]).map((x) => x.statement), ["Changed."]);
});

console.log(failed ? `\n${failed} failed` : "\nfact-check: all passed");
process.exit(failed ? 1 : 0);
