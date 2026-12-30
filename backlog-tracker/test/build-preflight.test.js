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

  // ── App code set to a model (YD2gilWYDJ3PZyUeayA6, 30 Dec 2026) ─────────
  const motion = { id: "m", status: "backlog", title: "Local promos: a free design", desc: desc("5. **Animation**: elements come on one after another, by making the whole sequence quicker.") };
  const adv = { ...motion, model: "advanced", modelAuto: false };
  const auto = { ...motion, model: "standard", modelAuto: true };
  const linkedIn = { id: "l", status: "backlog", title: "Week 2 LinkedIn video", desc: desc("The week 2 post, 30 seconds."), model: "standard", modelAuto: false };
  const barred = { ...linkedIn, desc: desc("The week 2 post, 30 seconds. Do not use Fable.") };

  await test("a set model wins over a bare word; Auto still goes to Fable; a named video always does", () => {
    const p = pf.preflightPlan(adv, { now: NOW });
    assert.deepStrictEqual([p.model, p.source, p.video], ["advanced", "person", false]);
    assert.strictEqual(pf.preflightPlan({ ...adv, model: "standard" }).model, "standard");
    for (const it of [auto, motion]) assert.deepStrictEqual([pf.preflightPlan(it).model, pf.preflightPlan(it).source], ["fable", "video-rule"]);
    const v = pf.preflightPlan(linkedIn);
    assert.deepStrictEqual([v.model, v.source, v.video, v.fallbackFrom], ["fable", "video-rule", true, null]);
  });

  await test("a ticket that says not to use Fable is never fired on it, on Auto or Advanced", () => {
    const text = desc("Make the menu animations quicker. Do not use Fable for the build, review or advice: use Claude Opus.");
    for (const model of [{ model: "advanced", modelAuto: false }, { model: "standard", modelAuto: true }, {}]) {
      const it = { ...motion, desc: text, ...model };
      assert.notStrictEqual(pf.preflightPlan(it).model, "fable");
      assert.strictEqual(pf.modelHoldPlan(it), null, "nothing to ask");
    }
    const says = (t) => pf.saysNoFable({ title: "T", desc: desc(t) });
    for (const t of ["Never build this on Fable.", "Don’t use Claude Fable.", "**Do not** use `claude-fable-5-2`.", "This must not be built on Fable.", "Use Opus, not Fable.", "No Fable.", "Build this without Fable.",
      "Do not use Fable for this ticket or its review.", "Do not use Fable for anything, including advice.", "Do not use Fable for this ticket, its review or advice.", "Do not use Fable for the review or for anything else on this ticket.",
      "Do not use Fable for the review, the build or advice.", "Do not use Fable as the advisor or for the build.", "Do not use Fable for the review and never build this on Fable.", "Do not use Fable, not even for review.",
      "Do not use the Fable model.", "Fable must not be used.", "Fable is not to be used for this ticket.", "Fable should not build this.", "Build on Opus, never Fable.", "Use Claude Opus instead of Fable.", "Please build this on Opus rather than Fable.",
      "This is not a Fable ticket.", "This isn't a Fable ticket.", "Keep this off Fable.", "Do not use Sonnet or Fable.", "No Fable, because it is slow.", "If the design is ready, do not use Fable."]) assert.ok(says(t), t);
    for (const t of ["Do not use anything but Fable.", "Do not use Opus, use Fable.", "If no Fable is free, wait.", "This cannot be made without Fable.", "No Fable 5.2 run was available.", "Not only Fable.",
      "Do not use Fable for the review.", "Do not use Fable as the advisor.", "A ticket that says \"Do not use Fable\" is held.", "A ticket saying not to use Fable is held.", "Always Fable 5.2, with no fallback.",
      "Do not use Fable for advice or review.", "Do not use Fable for advice; the build stays on Fable.", "Do not use Fable for the review, use Opus.", "Do not use Fable for the review of this ticket.", "Fable must not be used for the review.", "Use Opus instead of Fable for the review.",
      "Wait for Fable; no Fable, no build.", "Always Fable, with no Fable fallback to Opus.", "Do not use Fable's default captions.", "Do not use Fable footage from the old campaign.", "Stop showing the No Fable badge on cards.",
      "A build that cannot use Fable waits.", "If Fable cannot be used, wait.", "If you do not use Fable, the quality drops.", "Do not use Opus instead of Fable.", "The build ran on Opus instead of Fable.", "Use nothing but Fable.", "It must not run on anything but Fable.", "Never build a video without Fable."]) assert.ok(!says(t), t);
    assert.ok(!pf.saysNoFable({ title: "T", desc: "## Outcome\nx\n\n## Test steps\n1. Do not use Fable." }), "the Test steps are not read");
    for (const t of ["Make the menu animations quicker when it opens\nDo not use Fable.", "* Make the animations smoother when the menu opens\n* Do not use Fable", "• Make the animations smoother when the menu opens • Do not use Fable",
      "Make the animations smoother when the menu opens (do not use Fable).", "The menu fades when it opens - do not use Fable.", "Show the menu until it loads\nNever build this on Fable.", "This is app code that must not use Fable.",
      "When the menu opens, do not use Fable.", "Make it smoother when it opens\nBuild on Opus, never Fable.", "No Fable\nDon't change the footer.", "* Build on Opus, never Fable\n* The header must not move", "When it opens, use Opus instead of Fable.", "Do  not  use  Fable."]) assert.ok(says(t), t);
    assert.ok(!says("A ticket which can't use Fable is held."));
    assert.ok(pf.saysNoFable({ title: "Menu animation when the page opens", desc: "Do not use Fable." }), "the title is its own clause");
    const line = desc("Make the menu animations quicker when it opens\nDo not use Fable.");
    assert.strictEqual(pf.preflightPlan({ ...auto, desc: line }).model, "standard");
    assert.ok(pf.modelHoldPlan({ ...linkedIn, desc: line }));
  });

  // A plain order counts wherever it stands (sent back twice for one that did not):
  // every wording, after every kind of ordinary text.
  await test("an order not to use Fable is read after any earlier text", () => {
    const orders = ["Do not use Fable.", "Don’t use Claude Fable.", "Never build this on Fable.", "This must not be built on Fable.", "Do not use Sonnet or Fable.", "Do not use Fable for this ticket or its review.", "Do not use Fable for anything, including advice.",
      "Fable must not be used.", "Fable is not to be used for this ticket.", "Fable should not build this.", "Use Claude Opus instead of Fable.", "Please build this on Opus rather than Fable.", "Keep this off Fable.",
      "Build on Opus, never Fable.", "Use Opus, not Fable.", "No Fable.", "Build this without Fable.", "This is not a Fable ticket."];
    const when = "Make the menu animations quicker when it opens";
    const layouts = { nothing: ["T", ""], "full stop": ["T", `${when}. `], newline: ["T", `${when}\n`], "* bullet": ["T", `* ${when}\n* `], "• bullet": ["T", `• ${when} • `], bracket: ["T", `${when} (`], dash: ["T", `${when} - `], title: [when, ""] };
    const missed = [];
    for (const o of orders) for (const [name, [title, before]] of Object.entries(layouts)) if (!pf.saysNoFable({ title, desc: before + o })) missed.push(`${name}: ${o}`);
    assert.deepStrictEqual(missed, []);
  });

  // The same orders with no full stop, before every kind of next line (sent back a
  // third time: "Do not use Fable\nButtons keep their colour" was not read). The first
  // words come from the lists in the source, so a word added there is covered too.
  await test("an order at the end of its line is read whatever the next line starts with", () => {
    const src = fs.readFileSync(path.join(__dirname, "../functions/build-preflight.js"), "utf8");
    const words = (from) => { const at = src.indexOf(from); assert.ok(at > 0, from); return src.slice(at + 3, src.indexOf(")", at)).split("|").map((w) => w.replace(/\[(.)[^\]]*\]/g, "$1").replace(/\?/g, "")); };
    const listed = [...words("(?:default|"), ...words("(?:runs?|sessions?|models?|fallbacks?")];
    for (const w of ["buttons", "captions", "labels", "music", "styles", "runs", "reviews", "advisers", "is"]) assert.ok(listed.includes(w), w);
    const cap = (w) => w[0].toUpperCase() + w.slice(1);
    const next = [...listed.map((w) => `${cap(w)} stay as they are`), "Button colours stay", "Run the UI tests at 390px", "Review it at 390px", "Model captions stay", "No builds on Friday", "5.2 runs are listed", "For the review, use Opus", "For advice, ask Opus", "As the advisor, use Opus", "To review, use Opus", "Is it clear on a phone?", "Never move the header", "If it is slow, wait"];
    const orders = ["Do not use Fable", "Don’t use Claude Fable", "Do not use Fable 5.2", "Do not use `claude-fable-5-2`", "Do not use the Fable model", "Never build this on Fable", "This must not be built on Fable", "Do not use Sonnet or Fable", "Fable must not be used", "Fable should not build this", "Keep this off Fable",
      "Use Claude Opus instead of Fable", "Please build this on Opus rather than Fable", "Build on Opus, never Fable", "Use Opus, not Fable", "No Fable", "Build this without Fable"];
    const when = "Make the menu animations quicker when it opens";
    const befores = { nothing: () => "", newline: (nl) => when + nl, bracket: () => `${when} (at last) - ` };
    const layouts = { newline: ["\n", ""], "spaces, newline": ["  \n", ""], "* bullet": ["\n", "* "], "• bullet": ["\n", "• "], "- bullet": ["\n", "- "], numbered: ["\n", "2. "], "\\r\\n": ["\r\n", ""], "\\r\\n * bullet": ["\r\n", "* "], "\\r\\n\\r\\n": ["\r\n\r\n", ""], "blank line": ["\n\n", ""] };
    const missed = [];
    for (const o of orders) for (const [b, before] of Object.entries(befores)) for (const [l, [nl, mark]] of Object.entries(layouts)) for (const n of next) {
      const outcome = `${mark}${before(nl + mark)}${o}${nl}${mark}${n}`;
      const app = { ...auto, title: "Menu", desc: desc(`Make the menu animations quicker.${nl}${outcome}`) }, vid = { ...linkedIn, desc: desc(outcome) };
      if (pf.preflightPlan(app).model !== "standard" || !pf.modelHoldPlan(vid)) missed.push(`${b} / ${l}: ${o} / ${n}`);
    }
    assert.deepStrictEqual(missed.slice(0, 20), [], `${missed.length} missed`);
    // An order that runs on over the line end is still one.
    for (const t of ["Fable\nmust not be used.", "Fable 5.2\r\nshould not build this.", "Keep Fable\noff this ticket.", "Do not use\nFable."]) assert.ok(pf.modelHoldPlan({ ...linkedIn, desc: desc(t) }), t);
    // Accepted: a line broken exactly after the word reads as an order (one hold, never a video on another model).
    for (const t of ["No Fable\nrun was available.", "Do not use Fable\nfor the review.", "Wait for Fable; no Fable\nno build."]) assert.ok(pf.modelHoldPlan({ ...linkedIn, desc: desc(t) }), t);
    for (const t of ["If Fable cannot be used\nwait.", "Do not use Fable for the\nreview.", "Wait for Fable; no Fable,\nno build.", "Never build a video without Fable\nPost it."]) {
      const vid = { ...linkedIn, desc: desc(t) };
      assert.deepStrictEqual([pf.preflightPlan(vid).model, pf.modelHoldPlan(vid)], ["fable", null], t);
    }
  });

  await test("a whole-ticket order that also names the review is an order: never Fable, and a video is held", () => {
    for (const t of ["Do not use Fable for this ticket or its review.", "Do not use Fable for anything, including advice.", "Fable must not be used.", "Build on Opus, never Fable."]) {
      const app = { ...auto, desc: desc(`Make the menu animations quicker. ${t}`) }, vid = { ...linkedIn, desc: desc(`The week 2 post. ${t}`) };
      assert.deepStrictEqual([pf.preflightPlan(app).model, pf.modelHoldPlan(app)], ["standard", null], t);
      assert.ok(pf.modelHoldPlan(vid) && pf.preflightPlan(vid).model !== "fable", t);
    }
    for (const t of ["Do not use Fable for the review.", "Wait for Fable; no Fable, no build."]) {
      const vid = { ...linkedIn, desc: desc(`The week 2 post. ${t}`) };
      assert.deepStrictEqual([pf.preflightPlan(vid).model, pf.modelHoldPlan(vid)], ["fable", null], t);
    }
  });

  await test("a video ticket that says not to use Fable is held once, until it is edited", () => {
    const first = pf.modelHoldPlan(barred, NOW);
    assert.deepStrictEqual([first.fields.blocked.reason, first.fields.blocked.setBy], ["needs-decision", "model-pick"]);
    assert.ok(first.note.length <= 160 && first.note.split("\n").length === 2, first.note);
    const held = { ...barred, ...first.fields };
    assert.strictEqual(pf.modelHoldCleared(held), null, "stays while nothing changed");
    assert.strictEqual(pf.modelHoldPlan({ ...held, blocked: null }, NOW).note, null, "flagged again with no second comment");
    assert.strictEqual(pf.modelHoldPlan({ ...held, blocked: null, desc: held.desc.replace("Open it.", "Open the post.") }, NOW).note, null, "a Test step is not a change");
    assert.ok(pf.modelHoldPlan({ ...held, blocked: null, title: "Week 3 LinkedIn video" }, NOW).note, "edited and still at odds: said once more");
    const fable = { ...held, desc: linkedIn.desc }, opus = { ...held, title: "Week 2 post" };
    for (const it of [fable, opus]) assert.deepStrictEqual(pf.modelHoldCleared(it), { blocked: null });
    assert.deepStrictEqual([pf.preflightPlan(fable).model, pf.preflightPlan(opus).model], ["fable", "standard"]);
    assert.strictEqual(pf.modelHoldCleared({ ...opus, blocked: { reason: "needs-decision", setBy: "a@ph.example" } }), null, "a person's flag is theirs");
    const set = pf.modelHoldPlan({ ...copy, desc: desc("Fix the copy. Do not use Fable."), model: "fable", modelAuto: false }, NOW);
    assert.match(set.note, /is set to Fable/);
    assert.ok(set.note.length <= 160);
    assert.notStrictEqual(pf.preflightPlan(barred).model, "fable", "and never planned on Fable");
  });

  await test("an Opus patch for app code lands, also when its build was first fired on Fable; a named video's does not", () => {
    const by = { buildAttemptId: "a1", patchAttemptId: "a1", builtByModel: "claude-opus-5-5" };
    const fired = (model) => ({ ...by, lastFire: { buildAttemptId: "a1", model } });
    assert.strictEqual(mr.modelGuardRefusal({ ...adv, ...fired("advanced") }), null);
    assert.strictEqual(mr.modelGuardRefusal({ ...adv, ...fired("fable") }), null, "set to Advanced since");
    assert.strictEqual(mr.modelGuardRefusal({ ...barred, ...fired("fable") }), null, "says not to use Fable");
    assert.strictEqual(mr.modelGuardRefusal({ ...auto, ...fired("advanced") }), null, "judged by what was fired, not by words added since");
    assert.ok(mr.modelGuardRefusal({ ...auto, ...fired("fable") }).requeue, "Auto, fired on Fable: as before");
    assert.ok(mr.modelGuardRefusal({ ...linkedIn, ...fired("fable") }).requeue);
  });

  await test("a silent session on app code moves to the next best model, not to Fable's queue", () => {
    const on = (it, model) => ({ ...it, buildAttemptId: "a1", lastFire: { status: "started", sessionId: "s", at: new Date(NOW - 7 * MIN), buildAttemptId: "a1", model } });
    const r = pf.silenceReroute(on(adv, "advanced"), { kind: "no-first-heartbeat" }, NOW);
    assert.deepStrictEqual([r.action, r.model, r.notice], ["reroute", "standard", null]);
    const old = pf.silenceReroute(on(adv, "fable"), { kind: "no-first-heartbeat" }, NOW);
    assert.deepStrictEqual([old.action, old.model, old.fields], ["reroute", "advanced", { modelFallback: null }], "fired on Fable before: its own model");
    assert.strictEqual(pf.silenceReroute(on(auto, "fable"), { kind: "no-first-heartbeat" }, NOW).model, "fable");
    assert.strictEqual(pf.silenceReroute(on(linkedIn, "fable"), { kind: "no-first-heartbeat" }, NOW).action, "requeue");
    const none = { buildSession: { status: "error", errorMessage: "fable-unavailable", reportedAt: new Date(NOW) } };
    const w = pf.fableWaitPlan({ ...on(adv, "fable"), ...none }, NOW + 5 * MIN);
    assert.ok(w.due && !w.notice && !/Queued for Fable/.test(w.note) && w.note.length <= 160);
    assert.strictEqual(pf.fableWaitPlan({ ...on(barred, "fable"), ...none }, NOW + 5 * MIN), null, "a held ticket whose flag was cleared does not start again");
  });

  await test("a video ticket on Auto is not raised out of Fable; app code still is", () => {
    const rounds = { countedSendBacks: 2 };
    assert.strictEqual(mr.modelEscalation(auto, rounds), null);
    assert.strictEqual(mr.modelEscalation({ ...copy, model: "standard", modelAuto: true }, rounds).fields.model, "advanced");
    const raised = { ...adv, model: "standard" };
    assert.strictEqual(pf.preflightPlan({ ...raised, ...mr.modelEscalation(raised, rounds).fields }).model, "advanced");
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
    assert.match(auto, /"title", "desc", "model", "modelAuto"/, "the held starts read who chose the model");
    const sweep = auto.slice(auto.indexOf("async function sweepSilentBuildSessions"), auto.indexOf("async function sweepModelWaits"));
    assert.match(sweep, /buildPreflight\.silenceReroute/);
    assert.ok(!/buildNeverRanBlock\(text, new Date\(now\)\.toISOString\(\)\), notes, updatedAt[^}]*buildSessionRetries: 0/.test(sweep), "no never-ran park after a retry");
    assert.match(auto, /await sweepModelWaits\(\);/);
  });

  console.log(failures.length ? `\n${failures.length} failed` : `\n${passed} passed`);
  process.exit(failures.length ? 1 : 0);
})();
