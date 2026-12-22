// Claude usage limits (ticket Faw9GxbibepaXQxZoidk, 22 Dec 2026): what counts
// as one, the hold and its tag, and the automatic restart. The pure rules, then
// the REAL sweep against an in-memory Firestore. The fire itself is driven in
// notify-fanout.test.js. No network or credentials.
//
// Run with:  node test/usage-limits.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "usage-limits-")), "sa.json");
const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
fs.writeFileSync(keyFile, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFile;

const items = new Map(); // id -> Firestore fields
let capFields = {};
let project = {};
let requests = [];       // notifyItemIds of each build request
const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const NAME = (id) => `projects/backlog-tracker-e4ed2/databases/(default)/documents/backlogItems/${id}`;
global.fetch = async (url, o = {}) => {
  const patch = o.method === "PATCH" ? JSON.parse(o.body).fields : null;
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  if (url.endsWith(":runQuery")) {
    const side = o.body.includes("buildSession.usageLimit.at");
    return reply(200, [...items].filter(([, f]) => (side ? f.buildSession && (f.buildSession.mapValue.fields || {}).usageLimit : f.status.stringValue === "backlog")).map(([id, fields]) => ({ document: { name: NAME(id), fields } })));
  }
  if (url.endsWith(":commit")) {
    for (const w of JSON.parse(o.body).writes) {
      const d = items.get((w.update ? w.update.name : w.transform.document).split("/").pop());
      if (w.update) for (const k of w.updateMask.fieldPaths) d[k] = w.update.fields[k];
      for (const ft of (w.updateTransforms || (w.transform && w.transform.fieldTransforms) || [])) {
        if (!ft.appendMissingElements) continue;
        d[ft.fieldPath] = { arrayValue: { values: [...((d[ft.fieldPath] && d[ft.fieldPath].arrayValue.values) || []), ...ft.appendMissingElements.values] } };
      }
    }
    return reply(200, { writeResults: [{}] });
  }
  if (url.includes("/systemStatus/usageLimits")) {
    if (!patch) return Object.keys(capFields).length ? reply(200, { fields: { caps: { mapValue: { fields: capFields } } } }) : reply(404);
    const id = url.match(/caps\.([A-Za-z0-9_]+)/)[1];
    const v = patch.caps.mapValue.fields[id];
    if (v) capFields[id] = v; else delete capFields[id];
    return reply(200);
  }
  if (url.includes("/projects/") && !url.includes("/backlogItems/")) {
    if (patch && patch.notifyItemIds) requests.push(patch.notifyItemIds.arrayValue.values.map((v) => v.stringValue));
    return reply(200, { fields: Object.fromEntries(Object.entries(project).map(([k, v]) => [k, auto.tv(v)])) });
  }
  const id = (url.split("/backlogItems/")[1] || "").split("?")[0];
  if (patch) { Object.assign(items.get(id), patch); return reply(200); }
  return items.has(id) ? reply(200, { fields: items.get(id) }) : reply(404);
};
const auto = require("../scripts/run-backlog-automation.js");
const ul = require("../functions/usage-limits.js");
const { preflightPlan } = require("../functions/build-preflight.js");
const { usageLimitTag, needsAttention, cardState } = require("../functions/card-state.js");

const NOW = Date.parse("2026-12-21T08:30:00Z"); // Mon 7:30 pm in Sydney
const EIGHT_PM = Date.parse("2026-12-21T09:00:00Z");
const MIN = 60 * 1000;
const at = (min) => new Date(NOW + min * MIN).toISOString();
const card = (id) => auto.fdoc(items.get(id));
function reset(cards, p = {}) {
  items.clear(); capFields = {}; requests = []; project = { name: "P", ...p };
  for (const { id, ...c } of cards) items.set(id, Object.fromEntries(Object.entries({ projectId: "P1", status: "backlog", title: id, ...c }).map(([k, v]) => [k, auto.tv(v)])));
}
const setCaps = (caps) => { capFields = Object.fromEntries(Object.entries(caps).map(([k, v]) => [k, auto.tv(v)])); };
const caps = () => auto.fdoc(capFields);
const set = (id, fields) => Object.assign(items.get(id), Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, auto.tv(v)])));
async function sweep(now) { requests = []; await auto.sweepUsageLimits(now); await auto.flushBuildRequests(); return requests.flat(); }
const code = { title: "Fix the export", desc: "## Outcome\nThe export has a header." };
const video = { title: "Launch video", desc: "## Outcome\nMake a promo video." };
const capAll = (resetsAt, over = {}) => ul.capsFrom({ models: ["all"], resetsAt, text: "Usage limit reached" }, { account: "shared", source: "fire", now: NOW, ...over });

let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}

(async () => {
  await test("a refused fire is a usage limit only when it says so; a plain 429 or 5xx is not", () => {
    const L = (status, body, extra = {}) => ul.limitFromFire({ status, body, fired: "standard", now: NOW, ...extra });
    assert.strictEqual(L(429, '{"error":{"type":"rate_limit_error","message":"Too many requests"}}', { headers: { "retry-after": "1200" } }), null, "the hourly fire limit");
    assert.strictEqual(L(503, "overloaded"), null);
    assert.strictEqual(L(200, "usage limit"), null);
    assert.deepStrictEqual(L(429, "You've hit your weekly limit · resets 8pm (Australia/Sydney)"), { models: ["all"], resetsAt: EIGHT_PM, text: "You've hit your weekly limit · resets 8pm (Australia/Sydney)" });
    assert.deepStrictEqual(L(429, "You've reached your Opus limit", { fired: "advanced", headers: { "anthropic-ratelimit-unified-reset": String(EIGHT_PM / 1000) } }).models, ["advanced"]);
    assert.strictEqual(L(429, "USAGE_LIMIT_REACHED", { headers: { "retry-after": "1800" } }).resetsAt, EIGHT_PM);
    assert.strictEqual(L(429, "USAGE_LIMIT_REACHED").resetsAt, null, "no time given");
  });

  await test("the reset time is what Claude said, in any of its forms, and never guessed", () => {
    const R = (t) => ul.resetTimeFrom(t, NOW);
    for (const t of ["resets 2026-12-21T09:00:00Z", "resets 2026-12-21T20:00:00+11:00", `usage limit reached|${EIGHT_PM / 1000}`, "resets 09:00 UTC", "resets 9am UTC", "resets Dec 21, 8pm (Australia/Sydney)", "resets Monday 8:00 pm Sydney time", "resets at 8 pm Sydney time"]) assert.strictEqual(R(t), EIGHT_PM, t);
    assert.strictEqual(R("resets 7pm (Australia/Sydney)"), EIGHT_PM + 23 * 60 * MIN, "7 pm has gone: tomorrow");
    for (const t of ["resets 8pm", "resets soon", "resets 25:00 UTC", "resets 2027-12-21T09:00:00Z", "resets 8pm (Mars/Olympus)", ""]) assert.strictEqual(R(t), null, t);
    // Over the end of daylight saving (Sun 4 Apr 2027, 3 am): 8 pm is AEST.
    assert.strictEqual(ul.resetTimeFrom("resets Sunday 8pm (Australia/Sydney)", Date.parse("2027-04-03T05:00:00Z")), Date.parse("2027-04-04T10:00:00Z"));
  });

  await test("Test step 6: a session that died for another reason is never a usage limit", () => {
    const R = (errorMessage, over = {}) => ul.limitFromReport({ lastFire: { at: at(-30), model: "standard" }, buildSession: { status: "error", errorMessage, reportedAt: at(-1) }, ...over }, NOW);
    assert.strictEqual(R("npm test crashed"), null);
    assert.strictEqual(R("tests failed: the usage limit tag is missing"), null, "only mentions one");
    assert.strictEqual(R("fable-unavailable: this session is claude-opus-5-5"), null);
    assert.strictEqual(R(undefined), null);
    assert.strictEqual(R("usage-limit: all; resets unknown", { lastFire: { at: at(0) } }), null, "a report from before this fire");
    assert.deepStrictEqual(R("usage-limit: opus; resets 2026-12-21T09:00:00Z"), { models: ["advanced", "standard"], resetsAt: EIGHT_PM, text: "usage-limit: opus; resets 2026-12-21T09:00:00Z", at: NOW - MIN }, "the model named and the one it was fired on");
    assert.deepStrictEqual(R("fable-unavailable: usage limit, resets 09:00 UTC").models, ["fable"]);
    const silent = { id: "s", projectId: "P1", status: "backlog", buildAttemptId: "a", lastFire: { status: "started", sessionId: "s", at: at(-8), buildAttemptId: "a" }, startNotice: { kind: "no-model", text: "x", at: at(-1) } };
    assert.strictEqual(usageLimitTag(silent, NOW), null);
    assert.strictEqual(cardState(silent, {}, NOW).line, "Build not started · tried again by itself");
    assert.deepStrictEqual(needsAttention([silent], [], NOW), [], "and never a question");
  });

  await test("Test step 3: one model capped: a normal ticket builds on the other, a video ticket waits for Fable", () => {
    const one = (model) => ul.capsFrom({ models: [model], resetsAt: EIGHT_PM }, { account: "shared", source: "fire", now: NOW });
    const std = ul.gatePlan(code, preflightPlan(code), { caps: one("standard"), now: NOW });
    assert.deepStrictEqual([std.action, std.plan.model, std.plan.fallbackFrom], ["fire", "advanced", "standard"]);
    assert.match(std.plan.reason, /usage limit for Standard is reached/);
    assert.strictEqual(ul.gatePlan(code, preflightPlan(code), { caps: one("fable"), now: NOW }).plan.model, "standard", "a Fable limit does not touch it");
    const v = ul.gatePlan(video, preflightPlan(video), { caps: one("fable"), now: NOW });
    assert.strictEqual(v.action, "hold");
    assert.deepStrictEqual(v.hold.models, ["fable"]);
    assert.strictEqual(usageLimitTag({ status: "backlog", usageLimit: v.hold }, NOW).detail, "Restarts Mon 21 Dec, 8:00 pm Sydney time");
  });

  await test("Test step 1: every model capped: held until the soonest one comes back; another account's limit does not stop it", () => {
    const both = { ...ul.capsFrom({ models: ["standard"], resetsAt: EIGHT_PM + 60 * MIN }, { account: "shared", now: NOW }), ...ul.capsFrom({ models: ["advanced"], resetsAt: EIGHT_PM }, { account: "shared", now: NOW }) };
    const g = ul.gatePlan(code, preflightPlan(code), { caps: both, now: NOW });
    assert.strictEqual(g.action, "hold");
    assert.strictEqual(ul.ms(g.hold.resetsAt), EIGHT_PM);
    assert.match(ul.holdNote(g.hold, () => "8 pm"), /^Usage limit reached \(Standard and Advanced \(Opus\)\).*after 8 pm Sydney time.*nothing to answer\.$/);
    assert.strictEqual(ul.gatePlan(code, preflightPlan(code), { caps: both, accountFor: () => "member:a@example.com", now: NOW }).action, "fire");
    assert.strictEqual(ul.gatePlan(code, preflightPlan(code), { caps: both, now: EIGHT_PM + ul.RESET_GRACE_MS }).plan.model, "advanced", "lifted at its own time");
    assert.strictEqual(ul.accountKeyOf({ via: "owner", email: "A@example.com" }), ul.accountKeyOf({ via: "member", email: "a@example.com" }));
  });

  const hold = (resetsAt, over = {}) => ({ since: at(-60), models: ["standard", "advanced"], accounts: { standard: "shared", advanced: "shared" }, resetsAt, ...over });

  await test("Test steps 2 and 5: at the reset the tickets restart by themselves, in build order, three at a time", async () => {
    const age = (n) => at(-1000 + n);
    reset([
      { id: "t5", createdAt: age(5), usageLimit: hold(at(30)) }, { id: "t4", createdAt: age(4), usageLimit: hold(at(30)) },
      { id: "t1", createdAt: age(1), dependsOnItemIds: ["t3"], usageLimit: hold(at(30)) }, { id: "t2", createdAt: age(2), usageLimit: hold(at(30)) },
      { id: "t3", createdAt: age(3), usageLimit: hold(at(30)) },
    ]);
    setCaps(capAll(EIGHT_PM));
    assert.deepStrictEqual(await sweep(NOW), [], "still capped: nothing starts");
    assert.deepStrictEqual(await sweep(EIGHT_PM), [], "not on the very second");
    const T = EIGHT_PM + 3 * MIN;
    assert.deepStrictEqual(await sweep(T), ["t3", "t1", "t2"], "a dependency first, then the oldest; three");
    assert.deepStrictEqual(caps(), {}, "the limit is cleared");
    for (const id of ["t1", "t2", "t3", "t4"]) for (const f of ["neverRanRetries", "rebuildStartRetries", "buildSessionRetries", "autoRetries"]) assert.ok(!card(id)[f], `${id}: no ${f} used`);
    assert.deepStrictEqual(await sweep(T + 2 * MIN), [], "not asked for twice");
    // They start (the fire clears the tag) and beat: the other two wait.
    for (const id of ["t1", "t2", "t3"]) set(id, { usageLimit: null, buildAttemptId: id, lastFire: { status: "started", sessionId: id, at: new Date(T + MIN), buildAttemptId: id }, buildSession: { attemptId: id, heartbeatAt: new Date(T + 9 * MIN) } });
    assert.deepStrictEqual(await sweep(T + 12 * MIN), []);
    assert.strictEqual(usageLimitTag(card("t4"), T + 12 * MIN).title, "Usage limit lifted");
    set("t2", { status: "ready-for-testing" });
    assert.deepStrictEqual(await sweep(T + 13 * MIN), ["t4"], "a place is free: exactly one more");
  });

  await test("a reset while the release is closing: the restart waits for the train, without the tag", async () => {
    reset([{ id: "a", usageLimit: hold(at(-10)) }], { trainLocked: true });
    assert.deepStrictEqual(await sweep(NOW), []);
    assert.deepStrictEqual([card("a").usageLimit, card("a").buildAfterTrain], [null, true]);
  });

  await test("Test step 4: no reset time: one ticket tests it at growing intervals; the rest restart when it starts", async () => {
    reset([{ id: "a", createdAt: at(-100), usageLimit: hold(null) }, { id: "b", createdAt: at(-90), usageLimit: hold(null) }]);
    setCaps(capAll(null));
    const [capId] = Object.keys(caps());
    assert.deepStrictEqual(await sweep(NOW + 14 * MIN), []);
    assert.deepStrictEqual(await sweep(NOW + 15 * MIN), ["a"], "one ticket only");
    const probing = { ...card("a"), id: "a" };
    assert.strictEqual(ul.gatePlan(probing, preflightPlan(code), { caps: caps(), now: NOW + 16 * MIN }).action, "fire", "the gate lets the test through");
    assert.strictEqual(ul.gatePlan({ ...card("b"), id: "b" }, preflightPlan(code), { caps: caps(), now: NOW + 16 * MIN }).action, "hold", "and nothing else");
    // The fire is accepted and the session dies: silence, so still held.
    const fire = (min, id) => ({ buildAttemptId: id, lastFire: { status: "started", sessionId: id, at: at(min), buildAttemptId: id, model: "standard" } });
    set("a", fire(16, "p1"));
    assert.strictEqual(ul.gatePlan({ ...card("a"), id: "a" }, preflightPlan(code), { caps: caps(), now: NOW + 17 * MIN }).action, "hold", "the test is let through once");
    assert.deepStrictEqual(await sweep(NOW + 20 * MIN), []);
    assert.deepStrictEqual(await sweep(NOW + 25 * MIN), []);
    assert.deepStrictEqual([caps()[capId].probe, Number(caps()[capId].probes)], [null, 1]);
    assert.strictEqual(usageLimitTag(card("a"), NOW + 25 * MIN).title, "Usage limit reached", "the tag stays");
    assert.deepStrictEqual(await sweep(NOW + 54 * MIN), [], "30 minutes this time");
    assert.deepStrictEqual(await sweep(NOW + 55 * MIN), ["a"]);
    // This one beats: the limit has lifted.
    set("a", { ...fire(56, "p2"), buildSession: { attemptId: "p2", heartbeatAt: at(57) } });
    assert.strictEqual(usageLimitTag(card("a"), NOW + 58 * MIN), null, "its tag goes as the build starts");
    assert.deepStrictEqual(await sweep(NOW + 58 * MIN), ["b"]);
    assert.ok(caps()[capId].liftedAt, "remembered for an hour, but no longer in force");
    assert.strictEqual(ul.gatePlan(code, preflightPlan(code), { caps: caps(), now: NOW + 59 * MIN }).action, "fire");
    assert.strictEqual(card("a").usageLimit, null);
    assert.ok(!card("a").buildSessionRetries && !card("a").rebuildStartRetries, "no retries used");
  });

  await test("Test step 4: a test build that beats and then reports the limit has failed: 30 minutes next, the tag stays, nothing else restarts", async () => {
    reset([{ id: "a", createdAt: at(-100), usageLimit: hold(null) }, { id: "b", createdAt: at(-90), usageLimit: hold(null) }]);
    setCaps(capAll(null));
    const [capId] = Object.keys(caps());
    assert.deepStrictEqual(await sweep(NOW + 15 * MIN), ["a"]);
    set("a", { buildAttemptId: "p", lastFire: { status: "started", sessionId: "p", at: at(16), buildAttemptId: "p", model: "standard" }, buildSession: { attemptId: "p", heartbeatAt: at(17), status: "error", errorMessage: "usage-limit: all; resets unknown", reportedAt: at(18) } });
    assert.deepStrictEqual(await sweep(NOW + 19 * MIN), [], "the others stay stopped, and it is not fired again");
    assert.deepStrictEqual([Number(caps()[capId].probes), caps()[capId].probe, ul.ms(caps()[capId].nextProbeAt)], [1, null, NOW + 49 * MIN]);
    assert.strictEqual(usageLimitTag(card("a"), NOW + 20 * MIN).title, "Usage limit reached");
    assert.deepStrictEqual(await sweep(NOW + 48 * MIN), []);
    assert.deepStrictEqual(await sweep(NOW + 49 * MIN), ["a"], "tried again after 30");
  });

  await test("a held ticket given a time of its own is started by its schedule, not when the limit lifts", async () => {
    reset([{ id: "a", usageLimit: hold(at(-10)), scheduledBuildAt: at(600) }]);
    await sweep(NOW);
    assert.strictEqual(card("a").usageLimit, null);
    assert.ok(!card("a").usageRestartAt);
  });
  await test("Test step 4: a report that comes after the beat was read as lifted, or names another model, still counts as a failed test", async () => {
    const died = { status: "error", errorMessage: "usage-limit: all; resets unknown" };
    const fire = { buildAttemptId: "p", lastFire: { status: "started", sessionId: "p", at: at(16), buildAttemptId: "p", model: "standard" } };
    reset([{ id: "a", usageLimit: hold(null) }]);
    setCaps(capAll(null));
    const [capId] = Object.keys(caps());
    await sweep(NOW + 15 * MIN);
    set("a", { ...fire, buildSession: { attemptId: "p", heartbeatAt: at(17) } });
    await sweep(NOW + 18 * MIN);
    assert.ok(caps()[capId].liftedAt);
    set("a", { buildSession: { attemptId: "p", heartbeatAt: at(17), ...died, reportedAt: at(20) } });
    await sweep(NOW + 21 * MIN);
    assert.deepStrictEqual([Number(caps()[capId].probes), ul.ms(caps()[capId].nextProbeAt), caps()[capId].liftedAt], [1, NOW + 51 * MIN, undefined]);
    // The limit that seemed lifted held every model; the report names one.
    reset([{ id: "a", ...video, model: "fable", usageLimit: hold(null, { models: ["fable"], accounts: { fable: "shared" } }) }]);
    setCaps(capAll(null));
    await sweep(NOW + 15 * MIN);
    set("a", { ...fire, buildSession: { attemptId: "p", heartbeatAt: at(17) } });
    await sweep(NOW + 18 * MIN);
    assert.ok(caps()[capId].liftedAt);
    set("a", { buildSession: { attemptId: "p", heartbeatAt: at(17), ...died, errorMessage: "usage-limit: fable; resets unknown", reportedAt: at(20) } });
    await sweep(NOW + 21 * MIN);
    const fableCap = caps()[ul.capIdOf("shared", "fable")];
    assert.deepStrictEqual([Number(fableCap.probes), ul.ms(fableCap.nextProbeAt)], [1, NOW + 51 * MIN]);
    // Only a limit that was being tested carries over, and only on its own account.
    const one = (model, over = {}) => ({ [ul.capIdOf("shared", model)]: { account: "shared", model, probes: 2, ...over } });
    const next = (prior, models = ["all"], account = "shared") => Object.values(ul.capsFrom({ models, resetsAt: null }, { account, source: "fire", prior, now: NOW }))[0].probes;
    const lifted = { liftedAt: new Date(NOW - 5 * MIN) };
    assert.deepStrictEqual([next(one("fable", lifted)), next(one("fable")), next(one("fable", lifted), ["standard"]), next(one("all", lifted), ["all"], "member:x")], [3, 0, 0, 0]);
    // Forgotten after an hour: a new limit starts at 15 minutes.
    const old = { [capId]: { ...capAll(null)[capId], probes: 2, liftedAt: new Date(NOW - 61 * MIN) } };
    assert.strictEqual(capAll(null, { prior: old })[capId].probes, 0);
    // The probed cap holds every model; the report names one.
    reset([{ id: "a", usageLimit: hold(null) }]);
    setCaps(capAll(null));
    await sweep(NOW + 15 * MIN);
    set("a", { ...fire, buildSession: { attemptId: "p", heartbeatAt: at(17), ...died, errorMessage: "usage-limit: sonnet; resets unknown", reportedAt: at(18) } });
    assert.deepStrictEqual(await sweep(NOW + 19 * MIN), []);
    assert.deepStrictEqual([Number(caps()[capId].probes), caps()[capId].liftedAt], [1, undefined]);
  });

  await test("a ticket flagged meanwhile, or put back from the archive weeks later, loses the tag and is not built", async () => {
    reset([{ id: "a", usageLimit: hold(at(-10)), blocked: { reason: "waiting-on-input" } }, { id: "b", usageLimit: hold(at(-10), { since: at(-15 * 24 * 60) }) }]);
    assert.deepStrictEqual(await sweep(NOW), []);
    assert.deepStrictEqual([card("a").usageLimit, card("b").usageLimit], [null, null]);
  });

  await test("a session's own report records the limit and asks once more, so the fire can move or stop it", async () => {
    const reported = { status: "error", errorMessage: "usage-limit: opus; resets 2026-12-21T09:00:00Z", reportedAt: at(-1) };
    reset([{ id: "a", lastFire: { status: "started", at: at(-30), model: "advanced", account: "member:a@example.com" }, buildSession: reported }]);
    assert.deepStrictEqual(await sweep(NOW), ["a"]);
    assert.deepStrictEqual(Object.values(caps()).map((c) => [c.account, c.model, ul.ms(c.resetsAt)]), [["member:a@example.com", "advanced", EIGHT_PM]]);
    assert.deepStrictEqual(await sweep(NOW + 2 * MIN), [], "read once");
  });

  await test("a running build whose Fable advisor was refused records Fable's limit and builds on", async () => {
    reset([{ id: "a", status: "ready-for-testing", lastFire: { status: "started", at: at(-30), model: "advanced" }, buildSession: { status: "done", usageLimit: { model: "claude-fable-5-2", resetsAt: at(30), at: at(-5) } } }]);
    assert.deepStrictEqual(await sweep(NOW), []);
    assert.deepStrictEqual(Object.values(caps()).map((c) => c.model), ["fable"]);
    assert.strictEqual(ul.limitFromSideNote({ buildSession: { usageLimit: { model: "fable", at: at(-5) } } }, NOW), null, "no reset time: not taken");
  });

  await test("Build item 8: old self-heal, never-ran and sent-back flags are cleared and queued again, once each", async () => {
    const old = { reason: "waiting-on-input", setBy: "self-heal", note: "x", setAt: at(-600) };
    reset([
      { id: "ran", blocked: { ...old, kind: "never-ran" }, neverRanRetries: 12, dependsOnItemIds: ["zz"] },
      { id: "bare", blocked: old }, { id: "cap", blocked: { reason: "needs-decision", setBy: "test-rounds", setAt: at(-600) } },
      { id: "person", blocked: { ...old, setBy: "owner@example.com" } }, { id: "asked", blocked: { ...old, setBy: "claude" } },
      { id: "intake", blocked: { reason: "needs-decision", setBy: "ph-ticket-intake" } },
      { id: "newrule", blocked: { ...old, kind: "rebuilds-used" } },
    ]);
    requests = []; await auto.sweepOldFlags(NOW); await auto.flushBuildRequests();
    assert.deepStrictEqual(requests.flat().sort(), ["bare", "cap", "ran"]);
    assert.deepStrictEqual([card("ran").blocked, Number(card("ran").neverRanRetries), card("cap").model], [null, 0, "advanced"]);
    set("ran", { blocked: { ...old, kind: "never-ran" } });
    requests = []; await auto.sweepOldFlags(NOW + 5 * MIN); await auto.flushBuildRequests();
    assert.deepStrictEqual(requests, [], "once");
  });

  console.log(failures.length ? `\n${failures.length} failed` : `\n${passed} passed`);
  process.exit(failures.length ? 1 : 0);
})();
