// The console workflow runs ui-console, ui-touch and ui-kanban as parts side by
// side (UI_SHARD / KB_SHARD, 16 Nov 2026; ui-console 30 Dec 2026). The parts must together run every file
// and every profile of the viewport matrix exactly once: a part count in the
// workflow that disagrees with its "i/n" would silently drop tests.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

// What is wrong with a split: a case in no part, or in more than one.
function partProblems(all, parts) {
  const seen = new Map();
  for (const c of parts.flat()) seen.set(c, (seen.get(c) || 0) + 1);
  return [
    ...all.filter((c) => !seen.has(c)).map((c) => `in no part: ${c}`),
    ...[...seen].filter(([, n]) => n > 1).map(([c, n]) => `in ${n} parts: ${c}`),
    ...[...seen.keys()].filter((c) => !all.includes(c)).map((c) => `not a known case: ${c}`),
  ];
}

(async () => {
  const { shardOf, PROFILES, wantedProfiles } = await import("../../kanban-staff-board/test/lib/profiles.mjs");

  // shardOf: n parts partition the list; unset is the whole list; a bad spec throws.
  const list = Array.from({ length: 11 }, (_, k) => k);
  for (const n of [1, 2, 3, 4, 11, 12]) {
    const parts = Array.from({ length: n }, (_, i) => shardOf(list, `${i}/${n}`));
    assert.deepStrictEqual(parts.flat().sort((a, b) => a - b), list, `${n} parts cover the list once`);
  }
  assert.strictEqual(shardOf(list, ""), list);
  assert.strictEqual(shardOf(list, undefined), list);
  for (const bad of ["4/4", "1", "a/b", "-1/3", "0/0", "1/3/5"]) assert.throws(() => shardOf(list, bad), /Bad shard/, bad);
  assert.deepStrictEqual(wantedProfiles({ KB_SHARD: "0/4" }).map((p) => p.id), PROFILES.filter((_, k) => k % 4 === 0).map((p) => p.id));
  assert.deepStrictEqual(wantedProfiles({ KB_PROFILES: "quick", KB_SHARD: "" }).length, 2, "the minified run's quick profiles are not sharded");

  // The workflow: each sharded job's matrix is 0..n-1 and its env says /n.
  const wf = fs.readFileSync(path.join(__dirname, "../../.github/workflows/firestore-rules-test.yml"), "utf8");
  const { workflowJobs } = require("./ci-coverage.test.js");
  const jobs = workflowJobs(wf);
  let sharded = 0;
  for (const [name, text] of Object.entries(jobs)) {
    const env = /\b(UI_SHARD|KB_SHARD):\s*\$\{\{\s*matrix\.shard\s*\}\}\/(\d+)/.exec(text);
    const matrix = /^\s+shard:\s*\[([\d,\s]+)\]/m.exec(text);
    assert.strictEqual(!!env, !!matrix, `job ${name}: a shard matrix and its *_SHARD env go together`);
    if (!env) { assert.ok(!/_SHARD:/.test(text), `job ${name} sets a shard without a matrix`); continue; }
    sharded++;
    const n = +env[2];
    assert.deepStrictEqual(matrix[1].split(",").map((x) => +x.trim()), Array.from({ length: n }, (_, i) => i), `job ${name}: matrix.shard must be 0..${n - 1} to match /${n}`);
    assert.ok(/fail-fast:\s*false/.test(text), `job ${name}: every part reports (fail-fast: false)`);
    assert.ok(/name:\s*flaky-tests-[\w-]+-\$\{\{\s*matrix\.shard\s*\}\}/.test(text), `job ${name}: each part uploads its own flaky-tests artifact`);
    assert.ok(n <= PROFILES.length, "no empty part");
  }
  assert.strictEqual(sharded, 3, "ui-console, ui-touch and ui-kanban run in parts");

  // ui-console: what the parts really run, read from the files themselves.
  assert.deepStrictEqual(partProblems(["a", "b"], [["a"], []]), ["in no part: b"], "a scenario no part runs is named");
  assert.deepStrictEqual(partProblems(["a"], [["a"], ["a"]]), ["in 2 parts: a"]);
  const steps = [...jobs["ui-console"].matchAll(/- name: [^\n]*\n((?:(?!\n {6}- )[\s\S])*?)run: npm run (test:[\w:-]+)/g)].filter((m) => m[2] !== "test:flaky-report");
  assert.deepStrictEqual(steps.map((m) => m[2]), ["test:mcp-app", "test:ui:console"]);
  for (const m of steps) assert.ok(/UI_SHARD: \$\{\{ matrix\.shard \}\}\/\d+/.test(m[1]), `ui-console: ${m[2]} runs in parts (UI_SHARD), or every part would run all of it`);
  const consoleParts = [...new Set([...jobs["ui-console"].matchAll(/UI_SHARD:.*\/(\d+)/g)].map((m) => +m[1]))];
  assert.strictEqual(consoleParts.length, 1, "both steps of ui-console are cut into the same number of parts");
  const specs = Array.from({ length: consoleParts[0] }, (_, i) => `${i}/${consoleParts[0]}`);
  const listCases = (spec) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, "ui/console-click.test.mjs"), "--list"],
    { encoding: "utf8", maxBuffer: 1 << 26, env: { ...process.env, SCENARIO: "", UI_SHARD: spec } }));
  const allCases = listCases("");
  assert.ok(allCases.length > 1000 && new Set(allCases).size === allCases.length, "every scenario at every width, each with a name of its own");
  const caseParts = specs.map(listCases);
  assert.deepStrictEqual(partProblems(allCases, caseParts), []);
  assert.ok(Math.max(...caseParts.map((p) => p.length)) - Math.min(...caseParts.map((p) => p.length)) <= 1, "the parts are the same size");
  const { filesForShard, CASE_SHARDED } = await import("./ui/shard.mjs");
  const scripts = require("./package.json").scripts;
  const uiFiles = (name) => scripts[name].split(/\s+/).filter((f) => f.endsWith(".test.mjs"));
  for (const name of ["test:mcp-app", "test:ui:console"]) {
    const files = uiFiles(name);
    const parts = specs.map((s) => filesForShard(files, s));
    const whole = files.filter((f) => !CASE_SHARDED.includes(path.basename(f)));
    assert.deepStrictEqual(partProblems(whole, parts.map((p) => p.filter((f) => whole.includes(f)))), [], name);
    for (const f of files.filter((x) => !whole.includes(x))) assert.ok(parts.every((p) => p.includes(f)), `${f} shares out its own cases, so every part runs it`);
    assert.deepStrictEqual(filesForShard(files, ""), files, "unset runs every file");
  }
  // A UI test file that no script names would run in no part of any job.
  const wired = ["test:ui:console", "test:ui:touch", "test:ui:kanban:matrix", "test:ui:kanban:minified"].flatMap(uiFiles).map((f) => path.basename(f));
  assert.deepStrictEqual(partProblems(fs.readdirSync(path.join(__dirname, "ui")).filter((f) => f.endsWith(".test.mjs")), [wired]), []);
  // The minified run happens in exactly one part.
  assert.ok(/if:\s*matrix\.shard == \d\s*\n\s*run: npm run test:ui:kanban:minified/.test(jobs["ui-kanban"]), "the minified build is tested by one part only");
  // Every job the run is judged by is in wake-automation's needs.
  const needs = /needs:\s*\[([^\]]+)\]/.exec(jobs["wake-automation"])[1].split(",").map((x) => x.trim()).sort();
  assert.deepStrictEqual(needs, Object.keys(jobs).filter((j) => j !== "wake-automation").sort());
  // The long touch files are spread over the parts (measured 16 Nov 2026:
  // nav-touch 413 s, whiteboard-tablet 392 s, support-touch 264 s, whiteboard 155 s).
  const touch = require("./package.json").scripts["test:ui:touch"].split(/\s+/).filter((f) => f.endsWith(".test.mjs")).map((f) => path.basename(f));
  const partOf = (f) => touch.indexOf(f) % 3;
  assert.strictEqual(new Set(["nav-touch.test.mjs", "whiteboard-tablet.test.mjs", "support-touch.test.mjs"].map(partOf)).size, 3, "the three longest touch files run in different parts");
  assert.strictEqual(partOf("whiteboard.test.mjs"), partOf("support-touch.test.mjs"));
  console.log("ui-shards: ok");
})().catch((err) => { console.error(err); process.exit(1); });
