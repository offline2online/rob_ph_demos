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

// ── The rebuild (review of 24 Dec 2026) ─────────────────────────────────────
const P1 = fc.patchKey([{ path: "a.md", content: "one" }, { path: "b.md", content: null }]), P2 = fc.patchKey([{ path: "a.md", content: "two" }]);
const settle = (c, results, more) => Object.assign(c, fc.settledFields(c, fc.judge(c, answer(c, results, { unlisted: [], ...more }))));
const U = "Criteo sells sponsored products.";

test("a patch is known by what its files hold, in any order", () => {
  assert.strictEqual(fc.patchKey([{ path: "b.md", content: null }, { path: "a.md", content: "one" }]), P1);
  assert.notStrictEqual(P1, P2);
  assert.strictEqual(fc.patchKey([]), "");
});

test("a failed check stays open: an unlisted statement is cleared only as gone, or as a listed one that has passed", () => {
  const c = asked({}, { patch: P1 });
  settle(c, allPass(c), { unlisted: [U] });
  assert.deepStrictEqual([c.factCheck.status, c.factCheck.unlisted, fc.pendingClaims(c).length, fc.step(c, NOW, P1), fc.step(c, NOW)], ["failed", [U], 0, "request", "request"]);
  Object.assign(c, fc.requestFields(c, { now: NOW, patch: P2 }));
  assert.deepStrictEqual([c.factCheck.unlisted, c.factCheck.pending, fc.step(c, NOW, P2)], [[U], [], "wait"]);
  const text = fc.fireText(c, { projectId: PH, projectName: "PH Website" });
  for (const w of [U, fc.unlistedHash(U), "earlier (one per hash", "every listed statement passed earlier"]) assert.ok(text.includes(w), w);
  const judged = (earlier, more) => fc.judge(c, answer(c, [], { unlisted: [], earlier, ...more }));
  const of = (now, as) => [{ hash: fc.unlistedHash(U), now, as }];
  assert.match(judged([]).problem, /what became of this statement/);
  assert.deepStrictEqual(judged(of("gone")).failures, []);
  assert.deepStrictEqual(judged(of("listed", fc.claimHash(claims[0]))).unlisted, []);
  for (const e of [of("listed", "made-up"), of("listed"), of("open")]) assert.deepStrictEqual([judged(e).unlisted, judged(e).failures.length], [[U], 1]);
  assert.deepStrictEqual(judged(of("gone"), { unlisted: [U] }).unlisted, [U], "gone and still there is still there");
  assert.match(fc.judge(c, answer(c, [], { earlier: of("gone") })).problem, /which statements are missing/, "an answer that did not look is not used");
  settle(c, [], { earlier: of("gone") });
  assert.deepStrictEqual([c.factCheck.status, fc.step(c, NOW, P2), c.factCheck.passed.length], ["passed", "none", 2]);
});

test("a patch with other content is read again, and the same one, or the same change put back, is not", () => {
  const c = asked({}, { patch: P1 });
  settle(c, allPass(c));
  assert.deepStrictEqual([fc.step(c, NOW, P1), fc.step(c, NOW), fc.step(c, NOW, P2)], ["none", "none", "request"]);
  Object.assign(c, fc.requestFields(c, { now: NOW, patch: P2 }));
  assert.deepStrictEqual([c.factCheck.pending, fc.step(c, NOW, P2), fc.step(c, NOW, P1)], [[], "wait", "request"], "and a newer patch is not answered by the older one's check");
  assert.strictEqual(fc.step({ projectId: "other" }, NOW, P1), "none", "a ticket that never had one is not checked");
});

test("a list or a reason speaks only for the patch it came with", () => {
  const c = asked({}, { patch: P1 });
  settle(c, allPass(c));
  Object.assign(c, fc.spentFields(c, P1));
  assert.deepStrictEqual([c.factClaims, c.factCheck.list.patch, fc.claimsOf(c).length, fc.deployProblem(c)], [null, P1, 2, ""]);
  const own = (opts) => ({ ...c, ...fc.withOwnList(c, opts) });
  assert.match(fc.listProblem(own({ patch: P2 })), /factClaims/);
  assert.match(fc.listProblem(own({})), /factClaims/);
  assert.deepStrictEqual([fc.listProblem(own({ patch: P1 })), own({ reland: true }).factClaims.length], ["", 2]);
  assert.strictEqual(own({ patch: P2 }).factCheck.passed.length, 2, "the passes stay");
  const r = { projectId: PH, factCheckNotApplicable: "The ticket names no other company." };
  const spent = { ...r, ...fc.spentFields(r, P1) };
  assert.strictEqual(spent.factCheckNotApplicable, null);
  assert.deepStrictEqual([fc.listProblem({ ...spent, ...fc.withOwnList(spent, { patch: P1 }) }), /factClaims/.test(fc.listProblem({ ...spent, ...fc.withOwnList(spent, { patch: P2 }) }))], ["", true]);
  assert.deepStrictEqual(fc.spentFields({ projectId: "other" }, P1), {}, "nothing is written on a ticket without one");
});

test("a Deploy session's failure or unlisted statement refuses the ticket with that reason, whether or not the rest of its answer can be used", () => {
  const base = card(); base.factCheck = { id: "x", status: "passed", patch: P1, passed: fc.claimsOf(base).map((x) => ({ hash: x.hash })) };
  Object.assign(base, fc.spentFields(base, P1));
  const deploy = (r) => { const f = fc.deployCheckFields({ ...base, factCheckResult: { checkId: "deploy", model: "claude-opus-5-6", runId: "cse_deploy", results: [], ...r } }, NOW); return { ...base, ...f }; };
  const off = deploy({ unlisted: [U] });
  assert.deepStrictEqual([off.deployRefusal.status, off.deployRefusal.cause, off.deployRefusal.at.getTime(), off.factCheck.unlisted], ["open", "code-wrong", NOW, [U]]);
  assert.match(off.deployRefusal.reason, /^"Criteo sells sponsored products\.": the ticket publishes it but does not list it/);
  assert.match(fc.deployProblem({ ...off, deployRefusal: null }), /Criteo sells/, "and it is still held if that mark is lost");
  const fail = deploy({ unlisted: [], results: [{ hash: fc.claimHash(claims[1]), result: "fail", reason: "the page says audiovisual" }] });
  assert.strictEqual(fail.deployRefusal.reason, '"Engagis runs managed digital signage.": the page says audiovisual');
  assert.strictEqual(fail.factCheck.passed.length, 1, "its earlier pass is gone");
  assert.strictEqual(deploy({ unlisted: [U], model: "claude-sonnet-5-5" }).deployRefusal.status, "open");
  assert.strictEqual(deploy({ unlisted: [] }).deployRefusal, undefined);
  assert.deepStrictEqual([deploy({ unlisted: [], factClaims: null }).factCheck.status, fc.deployProblem(deploy({ unlisted: [] }))], ["passed", ""]);
});

console.log(failed ? `\n${failed} failed` : "\nfact-check: all passed");
process.exit(failed ? 1 : 0);
