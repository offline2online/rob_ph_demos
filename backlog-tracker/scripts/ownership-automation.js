"use strict";
// The automation's half of code ownership (2WFBsUXFivYcDuOvTRXA): stop a build
// that strays into another project's files and re-file that part, keep the record
// in step with what each release changed, bring the other open trains up to date
// when a release lands, and publish the record to the board. The rules are in
// functions/ownership.js, the file format in code-owners-lib.js; git and
// Firestore are passed in by run-backlog-automation.js.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const ownership = require("../functions/ownership");
const deployQueue = require("../functions/deploy-queue");
const buildOrder = require("../functions/build-order");
const releaseGroups = require("../functions/release-groups");
const lib = require("./code-owners-lib");

const STATE_DOC = "systemStatus/ownership";
const DOC_PAGE = "ph-code-ownership"; // docArticles id: Support › Documentation
const DOC_CATEGORIES = ["sec-engineering-process", "sec-architecture-solution-design"];
const DIFF_MAX = 700 * 1024; // one Firestore document holds 1 MiB
const DRIFT_RE = /has drifted from main/;
const TEXT_FILE_RE = /\.(?:js|mjs|cjs|ts|tsx|jsx|html|css|rules|json|ya?ml|sh|py|php|md|sql|txt|csv)$/i;

function createOwnershipSteps(io) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  const names = (...args) => git(...args).split("\0").filter(Boolean);
  const inRepo = (p) => path.join(process.cwd(), p);
  const fault = (err) => io.scrubSecrets(String((err && err.message) || err));

  // ── A build that strays (the backstop) ────────────────────────────────────

  // Every path the staged patch adds, changes or removes. Renames are off: git
  // would list a moved file under its new name only, and the file taken out of
  // another project would pass unseen.
  const stagedPaths = () => names("diff", "--cached", "--name-only", "--no-renames", "-z");

  // The other projects' files among what this patch really changes, or null.
  async function strayIn(project, changedPaths) {
    const projects = (await io.allProjects()).filter((p) => p && p.archived !== true);
    const { stray } = ownership.strayPaths(changedPaths, project, projects, { mates: releaseGroups.trainProjectIdsOf(project) });
    if (!stray.length) return null;
    return stray.map((e) => ({ ...e, finalised: !!(projects.find((p) => p.id === e.projectId) || {}).finalised }));
  }

  // Nothing lands. Each owner gets a ticket with the change already written, and
  // this one waits for them. Called with the patch staged on the train checkout.
  async function refile(item, project, stray, baseSha) {
    const now = new Date();
    const stamp = now.toISOString();
    const round = (Number(item.ownershipStray && item.ownershipStray.round) || 0) + 1;
    const done = { patchReady: false, patchAttempts: 0, updatedAt: stamp };
    const inBacklog = (item.status || "backlog") === "backlog";
    const stuck = stray.filter((e) => e.finalised);
    if (stuck.length || round > ownership.MAX_STRAY_ROUNDS) {
      const why = stuck.length
        ? `Not built: this ticket changes files of ${stuck.map((e) => e.projectName).join(", ")}, which is finalised and takes no tickets.`
        : `Not built: the build changed another project's files again after that part was split off ${ownership.MAX_STRAY_ROUNDS} times.`;
      const notes = await io.appendNote(item, `${stuck.length ? "Not built: it changes files of a finalised project." : "Not built: it keeps changing another project's files."}\nNext: answer the question on the card.`);
      await io.patchItem(item.id, { ...done, notes, ...(inBacklog ? { blocked: ownership.strayDecision(stray, why, stamp) } : {}) });
      return { action: "decision" };
    }
    const parts = stray.map((e) => ownership.strayTicket(item, project, e, { round, baseSha, now }));
    for (const p of parts) {
      // --binary: without it a changed image is one line saying that it differs.
      const diff = git("diff", "--cached", "--binary", "--no-color", "--", ...p.paths);
      await io.createItem("proposed", {
        paths: p.paths, baseSha: baseSha || null, fromItemId: item.id, at: now,
        ...(Buffer.byteLength(diff) <= DIFF_MAX ? { diff } : { diff: "", tooLarge: true }),
      }, `backlogItems/${p.itemId}/pipeline`);
      await io.createItem(p.itemId, p.fields); // false when an earlier try made it
      console.log(`[ownership] ${item.id}: ${p.paths.join(", ")} belong(s) to ${p.projectName} — re-filed as ${p.itemId}`);
    }
    const record = { round, at: now, parts: parts.map((p) => ({ itemId: p.itemId, projectId: p.projectId, projectName: p.projectName, paths: p.paths })) };
    if (!inBacklog) {
      // Already on the train from an earlier build: that version stays in testing.
      const notes = await io.appendNote(item, "This new version was not used: part of it belongs to another project and is a ticket there.\nNext: test the version already here, or send it back.");
      await io.patchItem(item.id, { ...done, notes, ownershipStray: record });
      return { action: "refiled", parts };
    }
    const notes = await io.appendNote(item, ownership.strayNote(parts, parts.every((p) => p.fields.buildAfterTrain === true)));
    await io.patchItem(item.id, {
      ...done, notes, ownershipStray: record,
      desc: ownership.withDependencyLines(item.desc, parts),
      dependsOnItemIds: [...new Set([...(Array.isArray(item.dependsOnItemIds) ? item.dependsOnItemIds : []), ...parts.map((p) => p.itemId)])],
      dependsOnSource: item.dependsOnSource && item.dependsOnSource !== "intake" ? item.dependsOnSource : "build",
      blocked: buildOrder.heldBlock(parts.map((p) => ({ id: p.itemId, title: p.title })), stamp),
    });
    return { action: "refiled", parts };
  }

  // ── The record in the repo ────────────────────────────────────────────────

  function writeRecord(text) {
    const files = { [ownership.CODEOWNERS_PATH]: text, ...lib.generatedFiles(text) };
    for (const [p, content] of Object.entries(files)) { fs.mkdirSync(path.dirname(inRepo(p)), { recursive: true }); fs.writeFileSync(inRepo(p), content); }
    git("add", "--", ...Object.keys(files));
  }

  // A patch that edits the record lands with every generated copy in step.
  // Returns what is wrong with it, or null.
  function keepInStep(changedPaths) {
    if (!changedPaths.some(ownership.isRecordFile) || !fs.existsSync(inRepo(ownership.CODEOWNERS_PATH))) return null;
    try { writeRecord(fs.readFileSync(inRepo(ownership.CODEOWNERS_PATH), "utf8")); return null; } catch (err) { return fault(err); }
  }

  // Merging main into a train: the record conflicts only because both sides
  // added lines to it, so it is merged line by line and its copies regenerated.
  // Returns the paths settled.
  function resolveRecordConflict(conflicted) {
    const mine = conflicted.filter(ownership.isRecordFile);
    if (!mine.length) return [];
    try {
      const stage = (n) => git("show", `:${n}:${ownership.CODEOWNERS_PATH}`);
      const text = mine.includes(ownership.CODEOWNERS_PATH)
        ? lib.mergeCodeOwners(stage(1), stage(2), stage(3))
        : fs.readFileSync(inRepo(ownership.CODEOWNERS_PATH), "utf8");
      writeRecord(text);
      return mine;
    } catch (err) {
      console.log(`[ownership] couldn't merge ${mine.join(", ")} (${fault(err)}) — left for a person`);
      return [];
    }
  }

  // Deploy to Main, beside the version bump: what this release created or
  // touched goes into the record and ships with it. Never stops a deploy.
  async function recordOnTrain(project, onTrain) {
    try {
      const file = inRepo(ownership.CODEOWNERS_PATH);
      if (!fs.existsSync(file)) return null;
      const text = fs.readFileSync(file, "utf8");
      const raw = names("diff", "--name-status", "--no-renames", "-z", "origin/main", "HEAD");
      const byPath = new Map();
      for (const i of onTrain) for (const p of (Array.isArray(i.landedPaths) ? i.landedPaths : [])) byPath.set(p, i.projectId);
      const changes = [];
      for (let i = 0; i + 1 < raw.length; i += 2) changes.push({ status: raw[i][0], path: raw[i + 1], projectId: byPath.get(raw[i + 1]) || project.id });
      const tree = names("ls-tree", "-r", "-z", "--name-only", "HEAD");
      const mainTops = new Set(names("ls-tree", "-z", "--name-only", "origin/main"));
      const members = await io.trainProjectsById(project);
      const learned = lib.learnFromRelease(text, {
        changes, tree, names: Object.fromEntries(Object.values(members).map((p) => [p.id, p.name || p.id])),
        newTops: [...new Set(tree.map((p) => p.split("/")[0]))].filter((t) => !mainTops.has(t)),
      });
      if (learned.text === text) return null;
      writeRecord(learned.text);
      io.commitOnTrain("Record who owns what this release changed\n\nWritten by the automation from the files this release created or touched (.github/CODEOWNERS).");
      console.log(`[ownership] ${project.id}: recorded ${learned.assigned.length} new path(s), ${learned.shared.length} shared, ${learned.dropped.length} removed, ${learned.unowned.length} unowned`);
      return learned;
    } catch (err) {
      console.log(`[ownership] ${project.id}: couldn't update the ownership record (${fault(err)}) — the release goes on without it`);
      try { git("reset", "--hard", "--quiet", "HEAD"); } catch { /* nothing staged */ }
      return null;
    }
  }

  // ── The other trains, when a release lands ────────────────────────────────

  function driftFields(branch, sync) {
    return {
      trainStatus: "conflict", trainConflictAt: io.trainConflictKey(branch),
      trainNote: `${branch} has drifted from main: merging main into it ${sync.detail}, so no new ticket can be built onto it. ` +
        `Resolve it by merging main into ${branch} by hand (or Failed-testing the ticket whose commit conflicts); patch-ready items then land on the next run.\n\n${sync.error || ""}`,
      updatedAt: new Date().toISOString(),
    };
  }
  const onMain = () => { try { git("reset", "--hard", "--quiet"); git("checkout", "main", "--quiet"); } catch { /* the next step checks out what it needs */ } };
  async function syncOne(project) {
    const branch = project.deployBranch;
    const drifted = project.trainStatus === "conflict" && DRIFT_RE.test(String(project.trainNote || ""));
    const sync = io.syncTrainWithMain(branch);
    if (sync.kind === "conflict") {
      await io.patchTrainProjects(project, driftFields(branch, sync));
      console.log(`[sync-trains] ${branch}: merging main into it ${sync.detail}`);
      return "conflict";
    }
    if (drifted) await io.patchTrainProjects(project, { trainStatus: "idle", trainNote: null, trainConflictAt: null, updatedAt: new Date().toISOString() });
    // It carries tickets: their own suites run on the new head now, not at deploy.
    if (sync.kind === "merged") io.dispatchTrainTests(branch, io.trainFilesVsMain(branch), "sync-trains");
    console.log(`[sync-trains] ${branch}: ${sync.kind === "current" ? "already on main" : `${sync.kind}, ${sync.behind} commit(s)`}`);
    return sync.kind;
  }

  // `project`'s release has just landed on main: every other open train takes it
  // now, so a clash shows on that train while its tickets are being built. A
  // train that is deploying, queued to deploy or being checked by its Deploy
  // session is left alone: its deploy merges main itself. A merge, never a
  // rebase: tickets are recorded by commit, and a rewrite would lose them. An
  // approved deploy that stopped on a conflict or red checks is left as well: it
  // tries again by itself now that main has moved (resumeRedTrains).
  async function syncOpenTrains(project, shippedBranch) {
    const out = [];
    try {
      const queue = await io.getDeployQueue().catch(() => ({ entries: [] }));
      const queued = new Set(((queue && queue.entries) || []).map((e) => e.projectId));
      const seen = new Set([shippedBranch]);
      for (const p of await io.allProjects()) {
        if (!p || p.archived === true || !p.deployBranch || seen.has(p.deployBranch)) continue;
        seen.add(p.deployBranch);
        try {
          if (!io.remoteBranchExists(p.deployBranch)) continue;
          const now = await io.getProject(p.id);
          const stopped = now.trainStatus === "conflict" && !parkedBySync(now);
          const waits = stopped || deployQueue.trainDeploying(now) || releaseGroups.trainProjectIdsOf(now).some((id) => queued.has(id)) || await io.deploySessionWorking(now);
          out.push({ projectId: p.id, branch: p.deployBranch, result: waits ? "left" : await syncOne(now) });
          if (waits) console.log(`[sync-trains] ${p.deployBranch}: ${stopped ? "its stopped deploy" : "deploying or about to: its own deploy"} takes main`);
        } catch (err) {
          out.push({ projectId: p.id, branch: p.deployBranch, result: "failed" });
          console.log(`[sync-trains] ${p.deployBranch}: ${fault(err)}`);
        }
      }
    } catch (err) {
      console.log(`[sync-trains] ${fault(err)}`);
    }
    onMain();
    return out;
  }

  // A train parked by the sync above, not by a deploy: tried again once either
  // side has moved. It only ever goes back to idle; nobody asked it to deploy.
  const parkedBySync = (project) => project.trainStatus === "conflict" && DRIFT_RE.test(String(project.trainNote || ""));
  async function retryParked(project) {
    const key = io.trainConflictKey(project.deployBranch);
    if (!key || key === project.trainConflictAt) return null;
    try { return await syncOne(project); } finally { onMain(); }
  }

  // ── The record on the board ───────────────────────────────────────────────

  async function put(docPath, fields) {
    const [id, ...rest] = docPath.split("/").reverse();
    if (!(await io.createItem(id, fields, rest.reverse().join("/")))) await io.patchDocFields(docPath, fields);
  }

  async function publishPage(record, head, now) {
    const body = lib.ownershipHtml(record);
    const have = await io.getDocOrNull(`docArticles/${DOC_PAGE}`);
    if (have && have.bodyMd === body) return false;
    const fields = {
      title: "Code ownership: which project owns which path", bodyMd: body, updatedAt: now,
      summary: "Every path in the repo and the one project that owns it, which paths are shared and with whom, and what nobody owns yet.",
      source: {
        system: "github", repo: "offline2online/rob_ph_demos", ref: "main", path: ownership.CODEOWNERS_PATH,
        url: `${lib.REPO_URL}/blob/main/${ownership.CODEOWNERS_PATH}`, commit: head, syncedAt: now.toISOString(), syncStatus: "ok", syncError: null,
      },
    };
    if (!have) {
      let categoryId = DOC_CATEGORIES[DOC_CATEGORIES.length - 1];
      for (const c of DOC_CATEGORIES) if (await io.getDocOrNull(`docCategories/${c}`)) { categoryId = c; break; }
      const siblings = await io.runQuery({ from: [{ collectionId: "docArticles" }], select: { fields: [{ fieldPath: "order" }] }, where: { fieldFilter: { field: { fieldPath: "categoryId" }, op: "EQUAL", value: { stringValue: categoryId } } } });
      Object.assign(fields, {
        categoryId, slug: "code-ownership", keywords: ["code owners", "ownership", "owned paths", "shared files", "CODEOWNERS"],
        docType: "reference", status: "published", needsReview: false, order: siblings.reduce((m, d) => Math.max(m, Number(d.order) || 0), 0) + 1, createdAt: now,
      });
    }
    await put(`docArticles/${DOC_PAGE}`, fields);
    return true;
  }

  // Every run, last: once main has moved, the record goes to the board. Each
  // project's ownedPaths, the Support › Documentation page, and what intake reads
  // to place a bare file name (systemStatus/ownership). Never fails the run.
  async function publishWhenMainMoves() {
    try {
      try { git("fetch", "origin", "main", "--quiet"); } catch { /* use what we have */ }
      const head = git("rev-parse", "origin/main").trim();
      const state = await io.getDocOrNull(STATE_DOC);
      if (state && state.head === head) return null;
      let text;
      try { text = git("show", `${head}:${ownership.CODEOWNERS_PATH}`); } catch { return null; } // not on main yet
      const record = lib.parseCodeOwners(text);
      const tree = names("ls-tree", "-r", "-z", "--name-only", head);
      const unowned = lib.unownedPaths(tree, record.rules);
      const now = new Date();
      let projects = 0;
      for (const p of await io.allProjects()) {
        if (!p || !ownership.inRecord(p.id, record.rules)) continue;
        const paths = ownership.ownedPathsForBoard(p.id, record.rules);
        if (JSON.stringify(paths) === JSON.stringify(p.ownedPaths || [])) continue;
        await io.patchProject(p.id, { ownedPaths: paths });
        projects += 1;
      }
      const page = await publishPage(record, head, now);
      await put(STATE_DOC, { head, files: tree.filter((p) => TEXT_FILE_RE.test(p)).join("\n"), unowned, unownedCount: unowned.length, at: now });
      console.log(`[ownership] main at ${head.slice(0, 7)}: ${projects} project(s) updated${page ? ", Documentation page rewritten" : ""}. ${unowned.length ? `No owner yet: ${unowned.map((u) => u.path).join(", ")}` : "Every path has an owner."}`);
      return { projects, page, unowned };
    } catch (err) {
      console.log(`[ownership] publishing the record failed (${fault(err)}) — trying again next run`);
      return null;
    }
  }

  return { stagedPaths, strayIn, refile, keepInStep, resolveRecordConflict, recordOnTrain, syncOpenTrains, parkedBySync, retryParked, publishWhenMainMoves };
}

module.exports = { createOwnershipSteps, STATE_DOC, DOC_PAGE };
