// What the automation asks git when it checks the advisor's decision about a
// sent-back ticket (functions/triage.js, ugWwh1Mvgc0QqSA56lRn). Read-only: no
// commit, no push, no change to the working tree or its index. Runs in the
// current directory, a checkout of the train. test/triage-flow.test.js.
"use strict";
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { lineChanges, joinChanges } = require("../functions/triage");

const git = (args, opts = {}) => execFileSync("git", ["-c", "core.quotepath=false", ...args],
  { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024, ...opts });
const lines = (out) => out.split("\n").filter(Boolean);
const DIFF = ["diff", "--no-color", "--no-ext-diff", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "-U0"];

const changeBetween = (from, to) => lineChanges(git([...DIFF, from, to]));
// The lines the ticket's own commits on the train add and remove.
const changeOfCommits = (commits) => joinChanges(...commits.map((sha) => changeBetween(`${sha}^`, sha)));
const stagedChange = () => lineChanges(git([...DIFF, "--cached"]));
const pathsOfCommits = (commits) => [...new Set(commits.flatMap((sha) => lines(git(["diff", "--name-only", "--no-renames", `${sha}^`, sha]))))];

// The lines `files` ([{path, content|null}]) add and remove against `base`: the
// change the build made, whatever has happened on the train since. Built in an
// index of its own.
function changeOfFiles(base, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "triage-index-"));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(dir, "index") };
  try {
    git(["read-tree", base], { env });
    for (const f of files) {
      if (f.content == null) { git(["rm", "--cached", "--quiet", "--ignore-unmatch", "--", f.path], { env }); continue; }
      const mode = (/^(\d{6}) /.exec(git(["ls-tree", base, "--", f.path])) || [])[1] || "100644";
      const blob = git(["hash-object", "-w", "--stdin"], { input: f.content }).trim();
      git(["update-index", "--add", "--cacheinfo", `${mode},${blob},${f.path}`], { env });
    }
    return changeBetween(base, git(["write-tree"], { env }).trim());
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const isAncestor = (a, b) => { try { git(["merge-base", "--is-ancestor", a, b]); return true; } catch { return false; } };
// Does `sha` hold any of this ticket's work? Read from the trailer every train
// commit carries, so an earlier landing of the same ticket counts too.
const holdsTicket = (sha, itemId) => !!git(["log", "-1", "--format=%H", "--fixed-strings", `--grep=Backlog item: ${itemId}`, sha]).trim();
// A tracked, ordinary file (never a link to somewhere else)?
const isPlainFile = (p) => /^100(?:644|755) /.test(git(["ls-files", "-s", "--", p]));
const trackedFiles = () => lines(git(["ls-files"]));

module.exports = { changeBetween, changeOfCommits, changeOfFiles, stagedChange, pathsOfCommits, isAncestor, holdsTicket, isPlainFile, trackedFiles };
