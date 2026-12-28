// Which build/deploy CTA a project header shows in each pipeline phase
// (5 Oct 2026). "Deving…" belongs to Backlog → Ready for Testing only; it was
// showing — and spinning indefinitely — beside Deploy to Main on Display Types
// because notifyClaudeButtonHTML's in-progress branch never looked at the
// train phase, and an old notifyRoutine record stayed "in-progress" until its
// 20-minute timeout, which the board only noticed on its next Firestore write.
//
// Pulls the REAL functions out of public/js/app.js and runs them in a vm
// context with just the board state they read — no DOM, no Firebase.
//
// Run with:  node test/header-phase.test.mjs
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import * as releaseGroups from "../public/js/release-groups.js";
import { deployClickPending, deployWithheld, deployTrainKey } from "../public/js/card-state.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, "..", "public", "js", "app.js"), "utf8");

function extract(name) {
  const start = src.indexOf(`\nfunction ${name}(`);
  assert.ok(start >= 0, `app.js defines ${name}`);
  let i = src.indexOf("{", src.indexOf(")", start)), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}
function constant(name) {
  const m = src.match(new RegExp(`\\nconst ${name} = [^;]+;`));
  assert.ok(m, `app.js defines ${name}`);
  return m[0];
}

const code = [
  "NOTIFY_ROUTINE_STALE_MS", "NOTIFY_STILL_BUILDING_MS", "DEPLOY_ROUTINE_STALE_MS", "DEPLOY_HANDOVER_STALE_MS",
  "NOTIFY_OPTIMISTIC_STALE_MS", "DEPLOY_OPTIMISTIC_STALE_MS",
  "BUILD_HEARTBEAT_WARN_MS", "BUILD_HEARTBEAT_SILENT_MS", "BUILD_FIRST_HEARTBEAT_MS", "BUILD_CEILING_MS",
].map(constant).join("\n") + "\n" + [
  "buildHeartbeat", "buildHeartbeatLabel", "buildBeating", "buildHeartbeatSilent", "notifyRoutineStale",
  "tsMillis", "anyMillis", "perItemBuildFinished", "perItemRoutineFinished", "isTrainLocked", "isProjectFinalised",
  "projectInDeployPhase", "deployHandedOver", "stalledSentIds", "sentTicketStateLines", "notifyStalledChipHTML", "buildOrderNoticeHTML", "notifyClaudeButtonCore", "notifyClaudeButtonHTML",
  "groupedProject", "trainProjectIdsFor", "trainItemsForProject", "pendingTrainRevertsForProject", "legacyDeployItemsForProject", "deployNotifyButtonHTML",
].map(extract).join("\n") + "\nlet timedSpinnerShown = false;";

function board(project, cards) {
  const ctx = {
    GENERAL_PROJECT_ID: "general",
    items: cards, allItems: cards,
    deployClickPending,
    deployReadyCountForProject: (pid) => cards.filter((c) => c.projectId === pid && c.status === "ready-to-publish").length,
    // Release groups (release-groups.js): none here, so every project is its own train.
    projects: [project], releaseGroupsList: [],
    withReleaseGroup: releaseGroups.withReleaseGroup, trainProjectIdsOf: releaseGroups.trainProjectIdsOf, trainReadiness: releaseGroups.trainReadiness,
    notifyOptimisticClicks: {}, deployOptimisticClicks: {},
    escapeHTML: (s) => String(s), safeHttpUrl: (s) => s,
    backlogCountForProject: (pid) => cards.filter((c) => c.projectId === pid && c.status === "backlog").length,
    getSelectedSet: () => new Set(),
    isBuildableBacklogItem: (i) => i.status === "backlog" && !(i.blocked && i.blocked.reason) && !i.patchReady,
    waitingOnAnswerChipHTML: () => "",
    // Owner-only firing for agent tickets (public/js/owner-fire.js): none of
    // these cards is an agent ticket, so the owner gate never applies here.
    ticketOwner: (i) => (i && i.ownerEmail) || "",
    deployOwnerBlock: () => null,
    viewerFireState: () => ({ email: "", hasBinding: null }),
    ownerFireInfoHTML: () => "",
    deployWithheld,
    // Approval routing (5IrenAlxufZqgRYWz2Dn): the viewer here may deploy
    // (an admin) unless a case says otherwise.
    canDeployHere: () => true,
    normRoleEmail: (v) => (typeof v === "string" && v.includes("@") ? v.trim().toLowerCase() : null),
    ownDeployProjectsInGroup: (viewer, ps) => ps.filter((p) => p && viewer && p.deploymentOwnerEmail === viewer.email),
    approvalViewer: () => ({ email: "", isAdmin: false }),
    projectDocFor: (pid) => ({ id: pid }),
    Date,
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { html: () => ctx.notifyClaudeButtonHTML(project), deploy: () => ctx.deployNotifyButtonHTML(project), ctx };
}

const ts = (ms) => ({ toMillis: () => ms });
const now = Date.now();
const P = "p1";
let passed = 0; const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err && err.stack || err}`); }
}

test("a build in flight in the Backlog phase shows Deving…", () => {
  const cards = [{ id: "a", projectId: P, status: "backlog" }];
  const project = { id: P, notifyRoutine: { status: "in-progress", mode: "per-item", firedAt: ts(now - 60e3), sessionUrl: "https://claude.ai/code/s", sentItemIds: ["a"] } };
  assert.match(board(project, cards).html(), /Deving/);
});

test("a locked train (approved card) never shows Deving…, even with an in-progress record", () => {
  const cards = [{ id: "a", projectId: P, status: "ready-to-publish", deployCommit: "abc" }];
  const project = { id: P, trainLocked: true, notifyRoutine: { status: "in-progress", firedAt: ts(now - 60e3), sessionUrl: "https://claude.ai/code/s", sentItemIds: ["a", "gone"] } };
  assert.strictEqual(board(project, cards).html(), "");
});

test("a handed-over deploy (trainReady) never shows Deving…", () => {
  const cards = [{ id: "b", projectId: P, status: "backlog" }];
  const project = { id: P, trainReady: true, notifyRoutine: { status: "in-progress", mode: "per-item", firedAt: ts(now - 60e3), sessionUrl: "x", sentItemIds: ["b"] } };
  assert.strictEqual(board(project, cards).html(), "");
});

test("a running Deploy Routine never shows Deving…", () => {
  const cards = [{ id: "b", projectId: P, status: "backlog" }];
  const project = { id: P, deployRoutine: { status: "in-progress", firedAt: ts(now - 60e3) }, notifyRoutine: { status: "in-progress", mode: "per-item", firedAt: ts(now - 60e3), sessionUrl: "x", sentItemIds: ["b"] } };
  assert.strictEqual(board(project, cards).html(), "");
});

test("an older single-session record is over once its cards left Backlog", () => {
  const cards = [{ id: "a", projectId: P, status: "ready-for-testing" }, { id: "n", projectId: P, status: "backlog" }];
  const project = { id: P, notifyRoutine: { status: "in-progress", firedAt: ts(now - 60e3), sessionUrl: "x", sentItemIds: ["a"] } };
  const html = board(project, cards).html();
  assert.doesNotMatch(html, /Deving/);
  assert.match(html, /Ready for Dev/, "the next Backlog card can be sent");
});

test("a spinner marks the board for the stale-clearing tick", () => {
  const cards = [{ id: "a", projectId: P, status: "backlog" }];
  const project = { id: P, notifyRoutine: { status: "in-progress", mode: "per-item", firedAt: ts(now - 60e3), sessionUrl: "x", sentItemIds: ["a"] } };
  const b = board(project, cards);
  b.html();
  assert.strictEqual(vm.runInContext("timedSpinnerShown", b.ctx), true);
});

// 14 Nov 2026: build sessions send heartbeats. A beating session is building,
// however long it has run; a silent one is counted on the chip at once.
const ATTEMPT = "aaaaaaaaaaaaaaaa";
const beatingCard = (firedMinAgo, beatMinAgo) => ({
  id: "a", projectId: P, status: "backlog", buildAttemptId: ATTEMPT,
  lastFire: { status: "started", sessionId: "s", at: ts(now - firedMinAgo * 60e3), buildAttemptId: ATTEMPT },
  ...(beatMinAgo == null ? {} : { buildSession: { heartbeatAt: new Date(now - beatMinAgo * 60e3).toISOString(), phase: "testing", attemptId: ATTEMPT } }),
});
const record = (firedMinAgo) => ({ id: P, notifyRoutine: { status: "in-progress", mode: "per-item", firedAt: ts(now - firedMinAgo * 60e3), sessionUrl: "https://claude.ai/code/s", sentItemIds: ["a"] } });

test("a session still beating after 80 minutes keeps Deving… and is not counted as silent", () => {
  const html = board(record(80), [beatingCard(80, 3)]).html();
  assert.match(html, /Deving/);
  assert.doesNotMatch(html, /report back/);
});

test("a session silent for 20 minutes is counted on the Build didn't report back chip", () => {
  const html = board(record(40), [beatingCard(40, 21)]).html();
  assert.match(html, /report back/);
  assert.match(html, /notify-claude-count-pill">1</);
  assert.doesNotMatch(board(record(40), [beatingCard(40, 19)]).html(), /report back/, "19 minutes is not silent yet");
});

test("no first heartbeat 6 minutes after the fire counts; 5 minutes does not; a fire from before heartbeats never does", () => {
  assert.match(board(record(7), [beatingCard(7, null)]).html(), /report back/);
  assert.doesNotMatch(board(record(5), [beatingCard(5, null)]).html(), /report back/);
  const legacy = { id: "a", projectId: P, status: "backlog", lastFire: { status: "started", sessionId: "s", at: ts(now - 40 * 60e3) } };
  assert.doesNotMatch(board(record(40), [legacy]).html(), /report back/);
});

test("a heartbeat from a superseded attempt does not count as this session's", () => {
  const card = beatingCard(15, 1);
  card.buildSession.attemptId = "bbbbbbbbbbbbbbbb";
  assert.match(board(record(15), [card]).html(), /report back/);
});

// 20 Oct 2026: Deploy to Main stopped on a merge conflict and the button came
// straight back as an ordinary "Deploy to Main" — every click looked unheard.
test("a whole approved train offers Deploy to Main", () => {
  const cards = [{ id: "a", projectId: P, status: "ready-to-publish", deployCommit: "abc" }];
  const html = board({ id: P, trainLocked: true }, cards).deploy();
  assert.match(html, /Deploy to Main/);
  assert.doesNotMatch(html, /blocked/);
});

test("Deploy to Main is locked for anyone but the deployment owner or an admin (5IrenAlxufZqgRYWz2Dn)", () => {
  const cards = [{ id: "a", projectId: P, status: "ready-to-publish", deployCommit: "abc" }];
  const b = board({ id: P, trainLocked: true }, cards);
  b.ctx.canDeployHere = () => false;
  b.ctx.projectDocFor = (pid) => ({ id: pid, deploymentOwnerEmail: "dana@ph.example" });
  const html = b.deploy();
  assert.match(html, /deploy-owner-only/);
  assert.match(html, /disabled/);
  assert.match(html, /deployment owner \(dana@ph\.example\)/);
  assert.doesNotMatch(html, /data-project-id=/, "nothing to click");
});

test("in a release group, another member's deployment owner is pointed at their own project (5IrenAlxufZqgRYWz2Dn)", () => {
  const cards = [{ id: "a", projectId: P, status: "ready-to-publish", deployCommit: "abc" }];
  const b = board({ id: P, trainLocked: true }, cards);
  b.ctx.canDeployHere = () => false;
  b.ctx.trainProjectIdsFor = () => [P, "p2"];
  b.ctx.approvalViewer = () => ({ email: "kim@ph.example", isAdmin: false });
  b.ctx.projectDocFor = (pid) => (pid === P ? { id: P, deploymentOwnerEmail: "dana@ph.example" } : { id: "p2", name: "Staff Kanban", deploymentOwnerEmail: "kim@ph.example" });
  const html = b.deploy();
  assert.match(html, /deploy-owner-only/);
  assert.match(html, /deployment owner \(dana@ph\.example\)/);
  assert.match(html, /Staff Kanban, where you are the deployment owner: deploy it from there/);
});

test("a deploy parked on a merge conflict says so, with the reason, and can still be retried", () => {
  const cards = [{ id: "a", projectId: P, status: "ready-to-publish", deployCommit: "abc" }];
  const project = { id: P, trainLocked: true, trainStatus: "conflict", trainReady: false, trainNote: "Merging main into deploy/x conflicted on README.md" };
  const html = board(project, cards).deploy();
  assert.match(html, /Deploy blocked — retry/);
  assert.match(html, /deploy-notify-btn-conflict/);
  assert.match(html, /conflicted on README\.md/, "the pipeline's reason is on the button");
  assert.match(html, /data-project-id="p1"/, "still a live button, so a click retries");
});

test("a conflicted deploy the pipeline is retrying shows Deploying…, not the blocked button", () => {
  const cards = [{ id: "a", projectId: P, status: "ready-to-publish", deployCommit: "abc" }];
  const project = { id: P, trainLocked: true, trainStatus: "deploying", trainReady: true };
  const html = board(project, cards).deploy();
  assert.match(html, /Deploying/);
});

// a1url1yfUzDeQ2TIRPyZ: the same train is not offered for the same refusal again.
test("after a refusal Deploy to Main is not offered until something on the train changes; one that only needs another click still is", () => {
  const cards = [{ id: "a", projectId: P, status: "ready-to-publish", deployCommit: "abc" }, { id: "b", projectId: P, status: "ready-to-publish", deployCommit: "def" }];
  const refused = (more) => ({ id: P, trainLocked: true, deployRefused: { key: deployTrainKey(cards), reason: "Ticket a: the hero check failed", action: "Send it back.", at: new Date(now).toISOString(), ...more } });
  assert.strictEqual(board(refused(), cards).deploy(), "", "no button at all");
  assert.match(board(refused({ retry: true }), cards).deploy(), /Deploy to Main/);
  for (const changed of [[cards[0]], [cards[0], { ...cards[1], deployCommit: "999" }], [cards[0], { ...cards[1], approvedAt: new Date(now).toISOString() }]]) {
    assert.match(board(refused(), changed).deploy(), /class="notify-claude-btn deploy-notify-btn"/);
  }
});

// PglMzjEGriViQfHEnC4k: held on the fix itself, with no refusal on record.
test("Deploy to Main is not offered while a fix for this release is still in Backlog, and is once it is on the train and approved", () => {
  const cards = [{ id: "a", projectId: P, status: "ready-to-publish", deployCommit: "abc" }];
  const project = { id: P, trainLocked: true };
  const fix = { id: "f", projectId: P, title: "Correct a", status: "backlog", releaseFix: { itemIds: ["a"] } };
  assert.strictEqual(board(project, [...cards, fix]).deploy(), "");
  assert.match(board(project, [...cards, { ...fix, releaseFix: null }]).deploy(), /Deploy to Main/);
  assert.match(board(project, [...cards, { ...fix, status: "ready-to-publish", deployCommit: "def", releaseFix: null, releaseFixLanded: { itemIds: ["a"] } }]).deploy(), /Deploy to Main/);
});

// Build order (ZE8h8cfaezOb0eTsRjSH): what the last click held or queued is
// said beside Ready for Dev, for two hours, and never in the deploy phase.
test("a click that held tickets says so beside Ready for Dev", () => {
  const cards = [{ id: "b", projectId: P, status: "backlog" }];
  const summary = '2 held: they need "Roles page", which was not sent.';
  const project = { id: P, notifyRoutine: { status: "error", firedAt: ts(now - 60e3), buildOrder: { summary, at: ts(now - 60e3) } } };
  assert.match(board(project, cards).html(), /order-chip-click[\s\S]*2 held: they need "Roles page", which was not sent\./);
  const old = { id: P, notifyRoutine: { buildOrder: { summary, at: ts(now - 3 * 3600e3) } } };
  assert.doesNotMatch(board(old, cards).html(), /order-chip-click/, "gone after two hours");
  const locked = { id: P, trainReady: true, notifyRoutine: { buildOrder: { summary, at: ts(now - 60e3) } } };
  assert.doesNotMatch(board(locked, cards).html(), /order-chip-click/, "not in the deploy phase");
});

// 23 Dec 2026: a second click is refused while the click's session is still
// going, so the button is not live then either, past the 20 minutes too.
test("a Deploy session still sending heartbeats after 20 minutes keeps Deploying…; a silent one gives the button back", () => {
  const cards = [{ id: "a", projectId: P, status: "ready-to-publish", deployCommit: "abc" }];
  const project = (beatMinAgo) => ({ id: P, trainLocked: true, deployNotifyRequestedAt: ts(now - 41 * 60e3),
    deployRoutine: { status: "in-progress", firedAt: ts(now - 40 * 60e3), heartbeatAt: ts(now - beatMinAgo * 60e3), sessionUrl: "https://claude.ai/code/s" } });
  assert.match(board(project(3), cards).deploy(), /Deploying/);
  assert.doesNotMatch(board(project(3), cards).deploy(), /data-project-id/, "nothing to click");
  assert.match(board(project(26), cards).deploy(), /data-project-id="p1"/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
