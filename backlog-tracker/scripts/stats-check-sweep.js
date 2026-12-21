// The weekly source check of the in-store retail media statistics page
// (ph-website/tools/stats-check.mjs), started by the backlog automation
// (TeJAPENJbdHd2ILM3jRN). A build can neither add a workflow file nor use
// Cloud Scheduler, so the check runs from the schedule the board already
// has: backlog-automation.yml, whose last step calls sweepStatsCheck().
//
// THE SCHEDULE IS HERE: WEEKLY_SLOT below, Monday 06:00 UTC. The first
// automation run at or after that time does the week's check; a late or
// skipped run only delays it. The marker systemStatus/statsCheck holds the
// slot, the one-line result and the next run in UTC and Sydney time.
//
// A run that found nothing leaves only that line. Findings are filed by
// stats-check.mjs itself. A check that could not run is tried again, at
// most MAX_ATTEMPTS times for the week; then one ticket says so, so the
// check cannot stop without anyone noticing.
"use strict";
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const WEEKLY_SLOT = { weekday: 1, hour: 6 }; // Monday 06:00, UTC
const WEEK_MS = 7 * 24 * 3600e3;
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 30 * 60e3;
const CHECK_TIMEOUT_MS = 5 * 60e3;
const STATS_MARKER = "systemStatus/statsCheck";
const PH_WEBSITE_PROJECT_ID = "ezm0maxN6hmtogaW5M2P";
const COULD_NOT_RUN_TITLE = "Retail media statistics: weekly source check could not run";
const ROOT = path.resolve(__dirname, "..", "..");

// The newest weekly slot at or before `now` (ms).
function slotAt(now) {
  const d = new Date(now);
  const back = (d.getUTCDay() - WEEKLY_SLOT.weekday + 7) % 7;
  const slot = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back, WEEKLY_SLOT.hour);
  return slot > now ? slot - WEEK_MS : slot;
}

const sydneyTime = (ms) => new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Sydney", weekday: "short", day: "numeric", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short",
}).format(new Date(ms));

// null when there is nothing to do, else { slot, attempt }.
function statsCheckPlan(marker, now) {
  const slot = new Date(slotAt(now)).toISOString();
  if (!marker || !marker.slot || marker.slot < slot) return { slot, attempt: 1 };
  if (marker.slot > slot || marker.status === "done" || marker.status === "gave-up") return null;
  const attempts = Number(marker.attempts) || 0;
  if (now - Date.parse(marker.startedAt || 0) < RETRY_AFTER_MS) return null;
  return { slot, attempt: attempts + 1 };
}

// The report of a finished run as one line; throws when findings were not put on the board.
function resultLine(report) {
  const { live, withFindings, actions = [] } = report;
  if ((report.ticket || report.quarterly) && !actions.length) throw new Error("the check had something to file but nothing reached the board");
  return `${report.day}: ${live} live figures checked, ${withFindings} with findings; ${actions.length ? actions.join("; ") : "no ticket filed"}.`;
}

// PDF sources need pdftotext, which a runner may not have.
function ensurePdftotext(exec) {
  try { exec("pdftotext", ["-v"], { stdio: "ignore" }); return; } catch (err) { if (err.code !== "ENOENT") return; }
  exec("sudo", ["apt-get", "update", "-qq"], { stdio: "ignore", timeout: 120e3 });
  exec("sudo", ["apt-get", "install", "-y", "-qq", "poppler-utils"], { stdio: "ignore", timeout: 120e3 });
}

// Runs stats-check.mjs for the slot's day and returns { report, output }.
// It gets the board token and nothing else of this job's environment.
function runStatsCheck({ day, token, exec = execFileSync }) {
  ensurePdftotext(exec);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stats-check-"));
  try {
    const out = path.join(dir, "report.json");
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, BOARD_ACCESS_TOKEN: token };
    let output;
    try {
      output = exec(process.execPath, [path.join(ROOT, "ph-website", "tools", "stats-check.mjs"), "--file", "--today", day, "--out", out],
        { encoding: "utf8", env, timeout: CHECK_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      if (err.status !== 1) { // 1 = findings, which is a finished run
        const why = err.code === "ETIMEDOUT" ? "timed out" : `exit ${err.status}`;
        throw new Error(`stats-check.mjs ${why}: ${`${err.stdout || ""}${err.stderr || ""}`.trim().slice(-400)}`);
      }
      output = err.stdout;
    }
    return { report: JSON.parse(fs.readFileSync(out, "utf8")), output };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// io: getMarker(), putMarker(fields), token(), openTickets(), createTicket(fields),
// scrub(text), runUrl, and for tests now() and check(). Returns the marker written, or null.
async function sweepStatsCheck(io) {
  const now = io.now ? io.now() : Date.now();
  const plan = statsCheckPlan(await io.getMarker(), now);
  if (!plan) return null;
  const next = Date.parse(plan.slot) + WEEK_MS;
  const marker = {
    slot: plan.slot, attempts: plan.attempt, startedAt: new Date(now).toISOString(), runUrl: io.runUrl || null,
    nextRunAt: new Date(next).toISOString(), nextRunSydney: sydneyTime(next),
  };
  // Claimed before the run, so a job killed half way counts as an attempt.
  await io.putMarker({ ...marker, status: "running", result: "Running" });
  try {
    if (plan.attempt > MAX_ATTEMPTS) throw new Error("every attempt was cut off before it finished");
    const { report, output } = (io.check || runStatsCheck)({ day: plan.slot.slice(0, 10), token: await io.token() });
    console.log(`[stats-check] ${String(output || "").trim().split("\n").join("\n[stats-check] ")}`);
    Object.assign(marker, { status: "done", result: resultLine(report) });
  } catch (err) {
    const why = io.scrub(err.message || String(err));
    const last = plan.attempt >= MAX_ATTEMPTS;
    Object.assign(marker, { status: last ? "gave-up" : "failed", result: `${plan.slot.slice(0, 10)}: could not run (attempt ${Math.min(plan.attempt, MAX_ATTEMPTS)} of ${MAX_ATTEMPTS}): ${why}.` });
    if (last) await fileCouldNotRun(io, plan.slot.slice(0, 10), why, now);
  }
  await io.putMarker(marker);
  console.log(`[stats-check] ${marker.result} Next run: ${marker.nextRunSydney}.`);
  return marker;
}

async function fileCouldNotRun(io, day, why, now) {
  const open = (await io.openTickets()).some((t) => String(t.title || "").startsWith(COULD_NOT_RUN_TITLE) && !["published-live", "archived"].includes(t.status));
  if (open) return;
  const at = new Date(now);
  await io.createTicket({
    projectId: PH_WEBSITE_PROJECT_ID, title: `${COULD_NOT_RUN_TITLE} (${day})`, type: "bug", category: "PH Website", status: "backlog",
    createdVia: "stats-check", createdByEmail: "backlog-automation@backlog-tracker-e4ed2.firebaseapp.com", createdAt: at, updatedAt: at, notes: [],
    desc: `## Outcome\nThe weekly source check of the in-store retail media statistics page runs again. The check for ${day} failed ${MAX_ATTEMPTS} times, so that week's figures were not checked. Last error:\n\n${why}\n\n` +
      "## Test steps\n1. node ph-website/tools/stats-check.mjs finishes with exit code 0 or 1.\n2. After the next weekly run, systemStatus/statsCheck has status \"done\".\n\n" +
      "## Dependencies\nNone\n\n## Spec reference\nph-website/README.md → \"In-store retail media statistics page\" → \"The weekly source check\"",
  });
}

module.exports = { WEEKLY_SLOT, MAX_ATTEMPTS, STATS_MARKER, PH_WEBSITE_PROJECT_ID, COULD_NOT_RUN_TITLE, slotAt, sydneyTime, statsCheckPlan, resultLine, runStatsCheck, sweepStatsCheck };
