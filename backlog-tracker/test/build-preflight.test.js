// Advisor pre-flight at the build trigger (ticket n32FIBVwZb5OyPXxHDdp,
// 21 Dec 2026): the model is picked before the fire, a session that never
// starts is re-routed, Fable work waits for Fable, and a model never parks a
// ticket. functions/build-preflight.js, the fire text, the model guard and
// the card's notice line.
// Run with:  node test/build-preflight.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const pf = require("../functions/build-preflight");
const mr = require("../functions/model-requirement");
const { silentBuildSession, FIRST_HEARTBEAT_MS } = require("../functions/notify-routine");
const { cardState, needsAttention } = require("../functions/card-state");

let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}
const MIN = 60 * 1000;
const NOW = Date.parse("2026-12-21T07:00:00.000Z");
const desc = (outcome) => `## Outcome\n${outcome}\n\n## Test steps\n1. Open it.\n\n## Dependencies\nNone.\n\n## Spec reference\nNone yet — new behaviour`;
const copy = { id: "copy", status: "backlog", title: "Fix the typo on the pricing page", desc: desc("Change 'recieve' to 'receive' in the pricing page copy."), category: "PH Website" };
const code = { id: "code", status: "backlog", title: "Rework the train lock", desc: desc("Change run-backlog-automation.js and train-lock.js so the lock clears after a revert."), category: "Backend / Infrastructure" };
const video = { id: "vid", status: "backlog", title: "LinkedIn video for week 2", desc: desc("Make a 30-second LinkedIn video for the endemic retail media post.") };

(async () => {
  await test("Test step 1: a copy ticket is planned on Standard, with the reason", () => {
    const p = pf.preflightPlan(copy, { now: NOW });
    assert.strictEqual(p.model, "standard");
    assert.strictEqual(p.source, "pre-flight");
    assert.match(p.reason, /copy, content/);
    const note = pf.preflightNote(p);
    assert.match(note, /^\[pre-flight\] Model for this build: Standard\. Why: /);
  });

  await test("Test step 2: a complex code ticket with no model set is planned on Opus, with the reason", () => {
    const p = pf.preflightPlan(code, { now: NOW });
    assert.strictEqual(p.model, "advanced");
    assert.match(p.reason, /complex or multi-file code \(changes the release pipeline\)/);
  });

  await test("a person's choice is kept, but video work always goes to Fable", () => {
    assert.strictEqual(pf.preflightPlan({ ...code, model: "standard", modelAuto: false }).model, "standard");
    assert.strictEqual(pf.preflightPlan({ ...copy, model: "advanced", modelAuto: false }).source, "person");
    assert.strictEqual(pf.preflightPlan({ ...video, model: "advanced", modelAuto: false }).model, "fable");
    assert.strictEqual(pf.preflightPlan({ ...copy, model: "fable", modelAuto: false }).model, "fable", "Fable chosen by a person");
  });

  await test("Test step 4: video and animation work is detected from the description", () => {
    for (const t of ["LinkedIn video for the launch", "Animation video explaining queues", "A promotional campaign video", "Website video for the hero", "Create an animation of the checkout flow", "Storyboard and render the product video"]) {
      assert.ok(pf.isVideoWork({ title: t, desc: "" }), t);
    }
    for (const t of ["Fix the video upload field on tickets", "Attachments: accept .mp4 files", "Smooth the menu's CSS transition", "Add a video column to the export"]) {
      assert.ok(!pf.isVideoWork({ title: t, desc: "" }), t);
    }
    // The Test steps are not read: a tester "recording" a video is not video work.
    assert.ok(!pf.isVideoWork({ title: "Fix login", desc: "## Outcome\nFix the login.\n\n## Test steps\n1. Record a video of the login." }));
    const p = pf.preflightPlan(video);
    assert.strictEqual(p.model, "fable");
    assert.strictEqual(p.source, "video-rule");
    assert.match(pf.preflightNote(p), /stays queued for Fable/);
  });

  await test("Test step 3 and 5: a silent Advanced session is re-routed to Standard within minutes, never parked", () => {
    assert.strictEqual(FIRST_HEARTBEAT_MS, 6 * MIN, "a few minutes, not ten");
    const card = { ...code, model: "advanced", modelAuto: false, buildAttemptId: "a1", lastFire: { status: "started", sessionId: "s1", at: new Date(NOW - 7 * MIN), buildAttemptId: "a1", model: "advanced" } };
    const next = silentBuildSession(card, NOW, 1);
    assert.strictEqual(next.kind, "no-first-heartbeat");
    const r = pf.silenceReroute(card, next, NOW);
    assert.strictEqual(r.action, "reroute");
    assert.strictEqual(r.model, "standard");
    assert.match(r.note, /^Re-routed to Standard: the Advanced \(Opus\) build session sent no heartbeat/);
    assert.ok(!("blocked" in r.fields), "never a flag");
    // The next fire follows the fallback.
    const p = pf.preflightPlan({ ...card, ...r.fields }, { now: NOW + MIN });
    assert.strictEqual(p.model, "standard");
    assert.strictEqual(p.source, "fallback");
    assert.strictEqual(p.fallbackFrom, "advanced");
    // ...and the fallback lapses after 6 hours.
    assert.strictEqual(pf.preflightPlan({ ...card, ...r.fields }, { now: NOW + 7 * 60 * MIN }).model, "advanced");
  });

  await test("a silent Standard session goes to Opus; with both tried it keeps trying and says so once", () => {
    const card = { ...copy, lastFire: { status: "started", sessionId: "s1", at: new Date(NOW - 7 * MIN), buildAttemptId: "a1", model: "standard" }, buildAttemptId: "a1" };
    const r1 = pf.silenceReroute(card, { kind: "no-first-heartbeat" }, NOW);
    assert.strictEqual(r1.model, "advanced");
    const second = { ...card, ...r1.fields, lastFire: { ...card.lastFire, model: "advanced" } };
    const r2 = pf.silenceReroute(second, { kind: "no-first-heartbeat" }, NOW + 7 * MIN);
    assert.strictEqual(r2.action, "requeue");
    assert.strictEqual(r2.model, "standard", "back to the ticket's own pick");
    assert.strictEqual(r2.notice.kind, "no-model");
    assert.ok(!("blocked" in r2.fields));
    const third = { ...second, ...r2.fields, lastFire: { ...second.lastFire, model: "standard" } };
    const r3 = pf.silenceReroute(third, { kind: "no-first-heartbeat" }, NOW + 14 * MIN);
    assert.strictEqual(r3.model, "advanced", "the round starts again");
    const fourth = { ...third, ...r3.fields, lastFire: { ...third.lastFire, model: "advanced" } };
    const r4 = pf.silenceReroute(fourth, { kind: "no-first-heartbeat" }, NOW + 21 * MIN);
    assert.strictEqual(r4.notice, null, "exactly one notice while it waits");
    // Less often each round, at most an hour apart (22 Dec 2026).
    const gaps = [0, 1, 2, 3, 4, 9].map((noStartRounds) => { const r = pf.silenceReroute({ ...fourth, noStartRounds }, { kind: "no-first-heartbeat" }, NOW); return r.retryAt ? (r.retryAt.getTime() - NOW) / MIN : 0; });
    assert.deepStrictEqual(gaps, [0, 10, 20, 40, 60, 60]);
    assert.strictEqual(pf.silenceReroute({ ...fourth, noStartRounds: 4 }, { kind: "quiet" }, NOW).retryAt, null, "one that did start begins again at once");
    assert.match(r4.note, /Build not started/);
    assert.doesNotMatch(r4.note, /usage limit/i, "silence is never called a usage limit");
  });

  await test("Test step 4: a silent Fable session stays on Fable, with exactly one notice", () => {
    const card = { ...video, lastFire: { status: "started", sessionId: "s1", at: new Date(NOW - 7 * MIN), buildAttemptId: "a1", model: "fable" }, buildAttemptId: "a1" };
    const r = pf.silenceReroute(card, { kind: "no-first-heartbeat" }, NOW);
    assert.strictEqual(r.action, "requeue");
    assert.strictEqual(r.model, "fable");
    assert.strictEqual(r.notice.kind, "fable-wait");
    assert.ok(!r.fields.modelFallback, "never moves to another model");
    const again = pf.silenceReroute({ ...card, ...r.fields }, { kind: "no-first-heartbeat" }, NOW + 7 * MIN);
    assert.strictEqual(again.notice, null);
    assert.strictEqual(pf.preflightPlan({ ...card, ...r.fields }).model, "fable");
  });

  await test("a Fable build with no Fable is queued for Fable again after a few minutes, not flagged", () => {
    const card = { ...video, lastFire: { status: "started", at: new Date(NOW - 10 * MIN) }, buildSession: { status: "error", errorMessage: `${mr.FABLE_UNAVAILABLE_ERROR}: this session is claude-opus-5-5`, reportedAt: new Date(NOW - 2 * MIN) } };
    assert.deepStrictEqual(pf.fableWaitPlan(card, NOW), { due: false });
    const due = pf.fableWaitPlan(card, NOW + 2 * MIN);
    assert.strictEqual(due.due, true);
    assert.strictEqual(due.notice.kind, "fable-wait");
    assert.strictEqual(pf.fableWaitPlan({ ...card, buildSession: { ...card.buildSession, errorMessage: "tests failed" } }, NOW + 5 * MIN), null);
    assert.strictEqual(pf.fableWaitPlan({ ...card, lastFire: { status: "started", at: new Date(NOW) } }, NOW + 5 * MIN), null, "already fired again");
  });

  await test("the fire text: the pre-flight block, the picked model's requirement, no model-based skipping", () => {
    const adv = mr.modelRequirementBlock(code, pf.preflightPlan(code));
    assert.match(adv, /MODEL REQUIREMENT: ADVANCED/);
    assert.match(adv, /build it here on this session's own model\. Never skip it, never set blocked for it/);
    assert.ok(!adv.includes("do NOT build it on a weaker model"));
    const fab = mr.modelRequirementBlock(video, pf.preflightPlan(video));
    assert.match(fab, /MODEL REQUIREMENT: FABLE/, "video planned to Fable even with no model set");
    assert.match(fab, /do NOT set blocked/);
    assert.ok(fab.includes(`errorMessage starting "${mr.FABLE_UNAVAILABLE_ERROR}"`));
    const block = pf.preflightBlock(copy, pf.preflightPlan(copy));
    assert.match(block, /=== ADVISOR PRE-FLIGHT/);
    assert.match(block, /Never change the Outcome or the scope/);
    assert.match(block, /append ONE note to the ticket's reporter/);
    assert.match(block, /"\[pre-flight\]"/);
  });

  await test("Test step 6: an Outcome change is one note to the reporter and the build proceeds (fire text)", () => {
    const block = pf.preflightBlock(copy, pf.preflightPlan(copy));
    assert.match(block, /build on the Outcome as written/);
    assert.match(block, /never set blocked for it/);
  });

  await test("the guard: an Advanced patch built on another model lands with a note; a Fable patch is queued for Fable", () => {
    const adv = { model: "advanced", modelAuto: false, builtByModel: "claude-sonnet-5-5" };
    assert.strictEqual(mr.modelGuardRefusal(adv), null);
    assert.match(mr.advancedFallbackNote(adv), /^Built on claude-sonnet-5-5, not Claude Opus/);
    assert.strictEqual(mr.advancedFallbackNote({ ...adv, builtByModel: "claude-opus-5-5" }), null);
    const fired = { buildAttemptId: "a1", lastFire: { buildAttemptId: "a1", model: "fable" } };
    const r = mr.modelGuardRefusal({ ...fired, model: "standard", modelAuto: true, builtByModel: "claude-opus-5-5" });
    assert.ok(r && r.requeue && !r.blocked, "fired on Fable: only a Fable lands, and nothing is flagged");
    assert.strictEqual(mr.modelGuardRefusal({ ...fired, builtByModel: "claude-fable-5-2" }), null);
  });

  await test("the notice shows on the card until a session beats, and waits on nobody", () => {
    const at = new Date(NOW - 3 * MIN).toISOString();
    const card = { id: "v", projectId: "p", status: "backlog", title: "LinkedIn video", startNotice: { kind: "fable-wait", text: "Waiting for a Fable 5.2 run…", at } };
    const s = cardState(card, { id: "p" }, NOW);
    assert.strictEqual(s.state, "start-notice");
    assert.strictEqual(s.line, "Waiting for a Fable 5.2 run · tried again by itself");
    assert.strictEqual(needsAttention([card], [{ id: "p", name: "P" }], NOW).length, 0, "a technical failure is not a person's (22 Dec 2026)");
    assert.strictEqual(needsAttention([card], [{ id: "p", name: "P" }], NOW + 25 * 60 * MIN).length, 1, "one that has not started for a day is listed");
    const beating = { ...card, buildAttemptId: "a1", lastFire: { status: "started", at: new Date(NOW - 2 * MIN).toISOString(), buildAttemptId: "a1" }, buildSession: { attemptId: "a1", heartbeatAt: new Date(NOW - MIN).toISOString(), phase: "reading" } };
    assert.notStrictEqual(cardState(beating, { id: "p" }, NOW).state, "start-notice");
    const none = cardState({ ...card, startNotice: { ...card.startNotice, kind: "no-model" } }, { id: "p" }, NOW);
    assert.strictEqual(none.line, "Build not started · tried again by itself");
  });

  await test("Test step 7: MCP descriptions, picker text, guide and Requirements describe the pre-flight, not model-based skipping", () => {
    const root = path.join(__dirname, "..");
    const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
    const mcp = read("functions/mcp-server.js");
    assert.ok(!/skipped and flagged/.test(mcp), "MCP descriptions");
    assert.match(mcp, /advisor pre-flight/);
    const html = read("public/index.html");
    assert.ok(!html.includes("Claude Opus only") && !html.includes("skipped and flagged"), "picker");
    assert.match(html, /advisor pre-flight picks the model/);
    const guide = read("MCP.md");
    assert.ok(!guide.includes("skipped and flagged"));
    assert.match(guide, /advisor pre-flight/);
    const req = read("REQUIREMENTS.md");
    assert.match(req, /### Advisor pre-flight at the build trigger \(21 Dec 2026\)/);
    assert.match(req, /No first heartbeat within 6\n  minutes/);
    assert.match(read("ROUTINE_INSTRUCTIONS.md"), /## Advisor pre-flight \(21 Dec 2026\)/);
  });

  await test("the fire wiring: index.js plans each ticket, routes and records the pick; the sweep re-routes", () => {
    const root = path.join(__dirname, "..");
    const idx = fs.readFileSync(path.join(root, "functions/index.js"), "utf8");
    assert.match(idx, /buildPreflight\.preflightPlan\(i\)/);
    assert.match(idx, /advancedRoutineFor\(\{ \.\.\.item, model \}/);
    assert.match(idx, /preflight: f\.preflight/);
    assert.match(idx, /No first heartbeat within 6 minutes/);
    const auto = fs.readFileSync(path.join(root, "scripts/run-backlog-automation.js"), "utf8");
    const sweep = auto.slice(auto.indexOf("async function sweepSilentBuildSessions"), auto.indexOf("async function sweepModelWaits"));
    assert.match(sweep, /buildPreflight\.silenceReroute/);
    assert.ok(!/buildNeverRanBlock\(text, new Date\(now\)\.toISOString\(\)\), notes, updatedAt[^}]*buildSessionRetries: 0/.test(sweep), "no never-ran park after a retry");
    assert.match(auto, /await sweepModelWaits\(\);/);
  });

  console.log(failures.length ? `\n${failures.length} failed` : `\n${passed} passed`);
  process.exit(failures.length ? 1 : 0);
})();
