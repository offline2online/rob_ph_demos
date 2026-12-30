// Tests the REAL public/js/follow-up.js — plain ESM, no Firebase, no DOM.
// Run with:  node test/follow-up.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FAILED_TESTING_CHOICES, DEFAULT_FAILED_TESTING_CHOICE, NO_REBUILD_CATEGORY, sendBackFields, followUpWrites } from "../public/js/follow-up.js";
import { parseIntake, missingSections } from "../public/js/ticket-intake.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const at = new Date("2026-10-19T10:00:00Z");

// The default is today's behaviour.
assert.equal(DEFAULT_FAILED_TESTING_CHOICE, FAILED_TESTING_CHOICES.SEND_BACK);

// Send back: exactly the write failTestingNow used to build inline.
const sb = sendBackFields({ category: "Other", cause: "ticket-unclear", text: "broken", at });
assert.equal(sb.status, "backlog");
assert.equal(sb.revertRequested, true);
// A failed ticket is rebuilt automatically once its commits are off the train...
assert.equal(sb.rebuildAfterRevert, true);
// ...unless the tester only wants it off the release.
assert.equal(sendBackFields({ category: NO_REBUILD_CATEGORY, text: "not this release", at }).rebuildAfterRevert, false);
assert.deepEqual(sb.lastFailureReason, { category: "Other", cause: "ticket-unclear", text: "broken", action: "failed-testing", at });
assert.deepEqual(sb.note, { author: "viewer", text: "Failed testing [Other]: broken", at });

// Follow-up.
const original = { id: "orig123", projectId: "p1", title: "Rename the booking page", category: "HQ Admin", status: "ready-for-testing", deployBranch: "deploy/x" };
const text = "Please can you also show approve and reject on hover";
const r = followUpWrites({ original, text, title: "Show approve and reject on hover", author: "a@b.example", at, newId: "new456" });
assert.equal(r.error, undefined);
const n = r.newItem;
assert.equal(n.status, "backlog");
assert.equal(n.projectId, "p1");
assert.equal(n.category, "HQ Admin");
assert.equal(n.followUpOf, "orig123");
assert.equal(n.type, "feature");
const parsed = parseIntake(n.desc).sections;
assert.equal(parsed.outcome, text);
assert.match(parsed.deps, /orig123/);
assert.match(parsed.deps, /Rename the booking page/);
assert.match(parsed.spec, /orig123/);
const missing = missingSections(n.desc).map((s) => s.key);
assert.ok(!missing.includes("deps") && !missing.includes("spec"));
assert.deepEqual(missing, ["test"]);

// Nothing pipeline-shaped, nothing that reverts.
const pipeline = ["patchFiles", "patchBranch", "patchReady", "mergeReady", "deployCommit", "deployCommits", "carriedByCommit", "carriedByItem",
  "mergeCommit", "mergedAt", "prNumber", "prUrl", "deployBranch", "testVersion", "reviewStatus", "reviewReason", "reviewedAt", "reviewedCommit",
  "patchBaseSha", "autoRebuilds", "rebuildRequestedAt", "lastFire", "patchPartCount", "revertRequested", "lastFailureReason", "previewUrl"];
for (const k of pipeline) assert.ok(!(k in n), `new item must not carry ${k}`);
assert.equal(n.notes.length, 1);
assert.equal(n.notes[0].author, "a@b.example");
assert.match(n.notes[0].text, /Follow-up of "Rename the booking page" \(orig123\)/);
assert.match(r.originalNote.text, /new456/);
assert.equal(r.originalNote.author, "a@b.example");
assert.deepEqual(Object.keys(r).sort(), ["newId", "newItem", "originalNote"]);

// Category falls back.
assert.equal(followUpWrites({ original: { ...original, category: undefined }, text, title: "t", at, newId: "x" }).newItem.category, "Uncategorised");

// Rules caps.
const big = followUpWrites({ original, text: "x".repeat(9000), title: "y".repeat(500), at, newId: "n" });
assert.ok(big.newItem.desc.length <= 10000);
assert.ok(big.newItem.title.length <= 200);
const huge = followUpWrites({ original, text: "x".repeat(20000), title: "t", at, newId: "n" });
assert.ok(huge.newItem.desc.length <= 10000);
assert.match(parseIntake(huge.newItem.desc).sections.spec, /orig123/);

// Errors, no writes.
for (const bad of [
  followUpWrites({ original, text: "   ", title: "t", at, newId: "n" }),
  followUpWrites({ original: { ...original, projectId: "" }, text, title: "t", at, newId: "n" }),
]) {
  assert.ok(bad.error);
  assert.equal(bad.newItem, undefined);
  assert.equal(bad.originalNote, undefined);
}

// app.js uses the module and no longer builds the note inline.
const app = fs.readFileSync(path.join(here, "..", "public", "js", "app.js"), "utf8");
assert.match(app, /import\s*\{[^}]*\bsendBackFields\b[^}]*\bfollowUpWrites\b[^}]*\}\s*from\s*"\.\/follow-up\.js"/);
assert.ok(!app.includes("Failed testing ["), "app.js must not build the send-back note inline");
// Testing rounds (hm84opFjizq3vekk0fC1): Failed testing still writes only
// its existing shape — the tester's email rides on lastFailureReason, and
// processRevertFromTrain turns it into a sendBacks entry (a browser can't
// write testRound / sendBacks / sendBackCount / countedSendBacks).
const withWho = sendBackFields({ category: "Other", text: "broken", at, who: "tester@example.com" });
assert.equal(withWho.lastFailureReason.who, "tester@example.com");
for (const f of ["testRound", "sendBacks", "sendBackCount", "countedSendBacks"]) assert.ok(!(f in withWho), `${f} is never a browser write`);
assert.ok(!("who" in sb.lastFailureReason), "no who when none given");
assert.match(app, /sendBackFields\(\{ category: result\.category, cause: result\.cause, text: trimmed, at, who:/, "the board passes the cause and the tester's email");
console.log("follow-up.test.mjs: ok");
