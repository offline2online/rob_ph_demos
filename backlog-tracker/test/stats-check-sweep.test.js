// The weekly source check of the statistics page, started by the backlog
// automation (TeJAPENJbdHd2ILM3jRN): the Monday 06:00 UTC slot, one run a
// week, the one-line result, bounded retries, and the real stats-check.mjs
// run as the sweep runs it. No network.
// Run with:  node test/stats-check-sweep.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const S = require("../scripts/stats-check-sweep.js");

const at = (iso) => Date.parse(iso);
const clean = { day: "2026-12-21", live: 30, withFindings: 0, ticket: null, quarterly: null, actions: [] };

function fakeBoard({ marker = null, open = [], check, start = "2026-12-21T21:40:00Z" } = {}) {
  const b = { marker, puts: [], tickets: [], checks: [], clock: at(start) };
  b.io = {
    now: () => b.clock,
    getMarker: async () => b.marker,
    putMarker: async (f) => { b.puts.push(f); b.marker = { ...b.marker, ...f }; },
    token: async () => "tok",
    openTickets: async () => open.concat(b.tickets),
    createTicket: async (t) => { b.tickets.push(t); return "NEW"; },
    scrub: (s) => s,
    check: (args) => { b.checks.push(args); return check ? check(args) : { report: clean, output: "ok" }; },
  };
  return b;
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failures.push(name); console.log(`FAIL  ${name}\n      ${err.stack.split("\n").slice(0, 6).join("\n      ")}`); }
}

(async () => {
  await test("slot: the newest Monday 06:00 UTC at or before now", () => {
    const slot = (iso) => new Date(S.slotAt(at(iso))).toISOString();
    assert.strictEqual(slot("2026-12-21T06:00:00Z"), "2026-12-21T06:00:00.000Z");
    assert.strictEqual(slot("2026-12-21T05:59:59Z"), "2026-12-14T06:00:00.000Z");
    assert.strictEqual(slot("2026-12-27T23:59:00Z"), "2026-12-21T06:00:00.000Z");
    assert.strictEqual(slot("2027-01-03T12:00:00Z"), "2026-12-28T06:00:00.000Z");
  });
  await test("Sydney time follows daylight saving", () => {
    assert.match(S.sydneyTime(at("2026-12-28T06:00:00Z")), /Mon.*28 Dec.* 2026.*17:00 (AEDT|GMT\+11)/);
    assert.match(S.sydneyTime(at("2027-06-07T06:00:00Z")), /16:00 (AEST|GMT\+10)/);
  });
  await test("no marker: the current week's check runs, once, and leaves one line and no ticket", async () => {
    const b = fakeBoard();
    const m = await S.sweepStatsCheck(b.io);
    assert.deepStrictEqual(b.checks, [{ day: "2026-12-21", token: "tok" }]);
    assert.strictEqual(m.result, "2026-12-21: 30 live figures checked, 0 with findings; no ticket filed.");
    assert.strictEqual(m.nextRunAt, "2026-12-28T06:00:00.000Z");
    assert.strictEqual(b.puts[0].status, "running", "claimed before the check runs");
    b.clock = at("2026-12-28T05:59:00Z");
    assert.strictEqual(await S.sweepStatsCheck(b.io), null);
    assert.strictEqual(b.checks.length, 1);
    assert.strictEqual(b.tickets.length, 0);
    b.clock = at("2026-12-29T09:00:00Z"); // a late run still checks as that Monday
    await S.sweepStatsCheck(b.io);
    assert.strictEqual(b.checks[1].day, "2026-12-28");
  });
  await test("findings: the line says what was filed; findings that reached no ticket are a failed run", async () => {
    const found = { ...clean, withFindings: 2, ticket: { title: "x" } };
    const ok = fakeBoard({ check: () => ({ report: { ...found, actions: ["filed ticket T1"] }, output: "" }) });
    assert.match((await S.sweepStatsCheck(ok.io)).result, /2 with findings; filed ticket T1\.$/);
    const lost = fakeBoard({ check: () => ({ report: found, output: "" }) });
    const m = await S.sweepStatsCheck(lost.io);
    assert.strictEqual(m.status, "failed");
    assert.match(m.result, /nothing reached the board/);
  });
  await test("a check that cannot run: three attempts, half an hour apart, then one ticket and no more", async () => {
    const b = fakeBoard({ check: () => { throw new Error("no pdftotext"); } });
    await S.sweepStatsCheck(b.io);
    assert.strictEqual(await S.sweepStatsCheck(b.io), null, "not on the next tick");
    for (let i = 0; i < 6; i++) { b.clock += 31 * 60e3; await S.sweepStatsCheck(b.io); }
    assert.strictEqual(b.checks.length, S.MAX_ATTEMPTS);
    assert.strictEqual(b.marker.status, "gave-up");
    assert.strictEqual(b.tickets.length, 1);
    assert.match(b.tickets[0].desc, /no pdftotext[\s\S]*## Test steps[\s\S]*## Dependencies[\s\S]*## Spec reference/);
    b.clock = at("2026-12-28T06:01:00Z"); // still open next week: no second ticket
    for (let i = 0; i < 4; i++) { await S.sweepStatsCheck(b.io); b.clock += 31 * 60e3; }
    assert.strictEqual(b.checks.length, 2 * S.MAX_ATTEMPTS);
    assert.strictEqual(b.tickets.length, 1);
  });
  await test("runs killed half way count as attempts and end in the ticket, never a loop", async () => {
    const b = fakeBoard({ marker: { slot: "2026-12-21T06:00:00.000Z", attempts: 3, status: "running", startedAt: "2026-12-21T20:00:00Z" } });
    assert.strictEqual((await S.sweepStatsCheck(b.io)).status, "gave-up");
    assert.strictEqual(b.checks.length, 0);
    assert.strictEqual(b.tickets.length, 1);
  });
  await test("the child gets the board token and no other secret; exit 1 is a finished run, exit 2 is not", () => {
    process.env.GH_TOKEN = "secret";
    let env;
    const exec = (status) => (cmd, args, opts) => {
      if (cmd === "pdftotext") return "";
      env = opts.env;
      fs.writeFileSync(args[args.indexOf("--out") + 1], JSON.stringify(clean));
      if (status) throw Object.assign(new Error("x"), { status, stdout: "bad file", stderr: "" });
      return "fine";
    };
    assert.strictEqual(S.runStatsCheck({ day: "2026-12-21", token: "tok", exec: exec(0) }).output, "fine");
    assert.deepStrictEqual(Object.keys(env).sort(), ["BOARD_ACCESS_TOKEN", "HOME", "PATH"]);
    assert.strictEqual(S.runStatsCheck({ day: "2026-12-21", token: "tok", exec: exec(1) }).report.live, 30);
    assert.throws(() => S.runStatsCheck({ day: "2026-12-21", token: "tok", exec: exec(2) }), /exit 2: bad file/);
  });
  await test("pdftotext is installed only when it is missing", () => {
    const run = (missing) => {
      const cmds = [];
      S.runStatsCheck({ day: "2026-12-21", token: "t", exec: (cmd, args) => {
        cmds.push([cmd, ...args].join(" "));
        if (cmd === "pdftotext" && missing) throw Object.assign(new Error("x"), { code: "ENOENT" });
        if (cmd === process.execPath) fs.writeFileSync(args[args.indexOf("--out") + 1], "{}");
        return "";
      } });
      return cmds.filter((c) => c.startsWith("sudo"));
    };
    assert.deepStrictEqual(run(false), []);
    assert.ok(run(true).some((c) => c.includes("install") && c.includes("poppler-utils")));
  });
  await test("weeklyStatsCheck: reads and writes systemStatus/statsCheck and files through the board API", async () => {
    const crypto = require("crypto");
    const os = require("os");
    const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const key = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "stats-sweep-")), "sa.json");
    fs.writeFileSync(key, JSON.stringify({ client_email: "sa@test.example", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
    process.env.GOOGLE_APPLICATION_CREDENTIALS = key;
    const slot = new Date(S.slotAt(Date.now())).toISOString();
    const calls = [];
    const real = global.fetch;
    // Three runs of this week already cut off, so nothing is checked: the marker and the ticket are the whole run.
    global.fetch = async (url, o = {}) => {
      const u = String(url);
      const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => "" });
      if (u.startsWith("https://oauth2.googleapis.com/token")) return reply({ access_token: "t", expires_in: 3600 });
      calls.push([o.method || "GET", u.split("/documents")[1].split("?")[0], o.body && JSON.parse(o.body)]);
      if (u.endsWith(":runQuery")) return reply([]);
      if (u.endsWith("/backlogItems")) return reply({ name: "x/NEW" });
      return reply({ fields: { slot: { stringValue: slot }, attempts: { doubleValue: 3 }, status: { stringValue: "running" }, startedAt: { stringValue: "2020-01-01T00:00:00Z" } } });
    };
    try { await require("../scripts/run-backlog-automation.js").weeklyStatsCheck(); } finally { global.fetch = real; }
    assert.deepStrictEqual(calls.map((c) => c.slice(0, 2).join(" ")), ["GET /systemStatus/statsCheck", "PATCH /systemStatus/statsCheck", "POST :runQuery", "POST /backlogItems", "PATCH /systemStatus/statsCheck"]);
    assert.strictEqual(calls[3][2].fields.projectId.stringValue, S.PH_WEBSITE_PROJECT_ID);
    assert.ok(calls[3][2].fields.createdAt.timestampValue);
    assert.strictEqual(calls[4][2].fields.status.stringValue, "gave-up");
  });
  await test("the automation calls it last, from a workflow that is on a schedule", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "scripts", "run-backlog-automation.js"), "utf8");
    const main = src.slice(src.indexOf("async function main()"));
    assert.ok(main.indexOf("await weeklyStatsCheck()") > main.indexOf('recordPipelineHealth("success")'));
    const yml = fs.readFileSync(path.join(__dirname, "..", "..", ".github", "workflows", "backlog-automation.yml"), "utf8");
    assert.match(yml, /schedule:[\s\S]*cron:/);
    assert.match(yml, /node backlog-tracker\/scripts\/run-backlog-automation\.js/);
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
})();
