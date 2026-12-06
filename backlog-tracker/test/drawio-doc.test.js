// functions/drawio-doc.js — the Documentation page synced from a draw.io file
// in GitHub ("Personalisation Hub Core Platform Architecture").
// No Firebase, no network: Firestore, Storage, sharp and GitHub are stubbed.
// Run: node test/drawio-doc.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const doc = require("../functions/drawio-doc");
const { htmlToMarkdown } = require("../functions/html-to-md");
const docLibrary = require("../functions/documentation-library");

const FIXTURE = fs.readFileSync(path.join(__dirname, "fixtures", "architecture.drawio"), "utf8");
const MIRROR = doc.SYNCED_DOCS[0];

// The same file as draw.io writes it when "Compressed" is on.
function compressed(xml) {
  const model = xml.slice(xml.indexOf("<mxGraphModel"), xml.indexOf("</mxGraphModel>") + "</mxGraphModel>".length);
  const packed = zlib.deflateRawSync(Buffer.from(encodeURIComponent(model))).toString("base64");
  return `<mxfile host="app.diagrams.net"><diagram id="core" name="Core platform">${packed}</diagram></mxfile>`;
}

function fakeDb(seed = {}) {
  const state = JSON.parse(JSON.stringify(seed));
  const col = (name) => {
    state[name] = state[name] || {};
    const ref = (id) => ({
      async get() { const d = state[name][id]; return { exists: d !== undefined, data: () => d }; },
      async set(data, opts) { state[name][id] = opts && opts.merge ? { ...(state[name][id] || {}), ...data } : { ...data }; },
    });
    return {
      doc: ref,
      where: (field, op, value) => ({
        async get() { return { docs: Object.values(state[name]).filter((d) => d[field] === value).map((d) => ({ data: () => d })) }; },
      }),
    };
  };
  return {
    state,
    collection: col,
    async runTransaction(fn) {
      return fn({ get: (r) => r.get(), set: (r, data, opts) => r.set(data, opts) });
    },
  };
}

// GitHub: commits per path and file contents at a commit.
function fakeGithub({ commits = {}, files = {}, status = 200 } = {}) {
  const calls = [];
  const fetch = async (url, opts) => {
    calls.push({ url, auth: opts.headers.Authorization });
    if (status !== 200) return { ok: false, status, json: async () => ({}), text: async () => "" };
    const u = new URL(url);
    if (u.pathname.endsWith("/commits")) {
      const c = commits[u.searchParams.get("path")];
      return { ok: true, status: 200, json: async () => (c ? [{ sha: c.sha, commit: { committer: { date: c.date } } }] : []) };
    }
    const m = /\/contents\/(.+)$/.exec(u.pathname);
    const body = m && files[decodeURIComponent(m[1])];
    if (body == null) return { ok: false, status: 404, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    const buf = Buffer.from(body);
    return { ok: true, status: 200, text: async () => buf.toString("utf8"), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
  };
  return { fetch, calls };
}

function makeSync({ db = fakeDb(), token = "github_pat_test_0123456789", gh = fakeGithub(), clock } = {}) {
  const uploads = [];
  let t = clock || new Date("2026-12-05T01:00:00Z");
  const sync = doc.createDocMirrorSync({
    db,
    fetch: gh.fetch,
    getToken: async () => token,
    upload: async (p, bytes, type) => { uploads.push({ path: p, bytes: Buffer.from(bytes), type }); return `https://storage.example/${encodeURIComponent(p)}?token=t`; },
    toPng: async (svg) => Buffer.concat([Buffer.from("PNG:"), Buffer.from(svg).subarray(0, 10)]),
    now: () => t,
    logger: { warn() {}, info() {}, error() {} },
    serverTimestamp: () => "SERVER_TS",
  });
  return { sync, db, uploads, gh, tick: (ms) => { t = new Date(t.getTime() + ms); } };
}

const checks = [];
const test = (name, fn) => checks.push({ name, fn });

test("parses a draw.io file, plain and compressed, including <object> labels", () => {
  for (const xml of [FIXTURE, compressed(FIXTURE)]) {
    const parsed = doc.parseDrawio(xml);
    assert.strictEqual(parsed.pages.length, 1);
    const labels = parsed.pages[0].cells.map((c) => c.label).filter(Boolean);
    assert.ok(labels.includes("Application Load Balancer"), "label carried on an <object> wrapper");
    assert.ok(labels.includes("Staff\n(HQ Admin, Staff Tablet)"), "<br> in an HTML label becomes a line break");
    assert.ok(labels.includes("Auth & Admin"), "entities decoded once for the attribute and once for the HTML label");
  }
  assert.throws(() => doc.parseDrawio("<html></html>"), /not a draw\.io file/);
});

test("inventory nests by parent and by geometric containment, and lists connections", () => {
  const model = doc.buildModel(doc.parseDrawio(FIXTURE).pages[0]);
  const inv = doc.inventoryOf(model);
  const top = inv.groups.map((g) => g.label);
  assert.deepStrictEqual(top, ["Users", "VPC", "Amazon RDS for PostgreSQL"]);
  const vpc = inv.groups.find((g) => g.label === "VPC");
  // Not parented in the file: placed inside the VPC and subnet shapes.
  assert.deepStrictEqual(vpc.children.map((c) => c.label), ["Public subnets (3 AZ)", "Amazon EKS cluster"]);
  assert.deepStrictEqual(vpc.children[0].children.map((c) => c.label), ["Internet Gateway", "Application Load Balancer"]);
  assert.deepStrictEqual(vpc.children[1].children[0].children.map((c) => c.label), ["Auth API", "HQ Admin"]);
  assert.deepStrictEqual(inv.connections, [
    { from: "Staff (HQ Admin, Staff Tablet)", to: "Internet Gateway", label: "HTTPS" },
    { from: "Auth API", to: "Amazon RDS for PostgreSQL", label: "SQL" },
    { from: "Internet Gateway", to: "Application Load Balancer", label: "" },
  ]);
  const md = htmlToMarkdown(doc.inventoryHtml(inv));
  assert.match(md, /### VPC/);
  assert.match(md, /Auth API → Amazon RDS for PostgreSQL: SQL/);
});

test("renderSvg draws every labelled shape and connector, escaped, in the platform font", () => {
  const svg = doc.renderSvg(doc.buildModel(doc.parseDrawio(FIXTURE).pages[0]));
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /font-family="Roboto/);
  assert.match(svg, /Auth &amp; Admin/);
  assert.ok(!/Auth & Admin/.test(svg), "text is escaped");
  assert.strictEqual((svg.match(/<polyline /g) || []).length, 3);
  assert.match(svg, />SQL</);
  assert.ok(svg.endsWith("</svg>"));
});

test("without a token: the page is created with the provisional inventory and a not-synced note", async () => {
  const db = fakeDb({ docArticles: { other: { categoryId: MIRROR.categoryId, order: 4, title: "SDD" } } });
  const { sync, uploads } = makeSync({ db, token: "" });
  const r = await sync.syncOne(MIRROR);
  assert.strictEqual(r.status, "needs-access");
  const a = db.state.docArticles[MIRROR.docId];
  assert.strictEqual(a.title, "Personalisation Hub Core Platform Architecture");
  assert.strictEqual(a.categoryId, "sec-architecture-solution-design");
  assert.strictEqual(a.status, "published");
  assert.strictEqual(a.order, 5);
  assert.strictEqual(a.source.system, "github");
  assert.strictEqual(a.source.syncStatus, "needs-access");
  assert.strictEqual(a.source.commit, null);
  assert.match(a.bodyMd, /Not synced yet: read access/);
  assert.match(a.bodyMd, /Provisional/);
  assert.match(a.bodyMd, /Amazon Kinesis Data Firehose/);
  assert.match(a.bodyMd, /AWS Foundational Technical Review/);
  assert.match(a.bodyMd, /https:\/\/github\.com\/offline2online\/diagrams\/blob\/develop\/architectural_diagram\.drawio/);
  assert.strictEqual(uploads.length, 0);
  const origin = docLibrary.sourceOf(a);
  assert.strictEqual(origin.system, "github");
  assert.strictEqual(origin.repo, "offline2online/diagrams");
});

test("with a token: renders, uploads SVG and PNG, writes the inventory, source link and last synced commit", async () => {
  const sha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
  const gh = fakeGithub({ commits: { "architectural_diagram.drawio": { sha, date: "2026-12-04T10:00:00Z" } }, files: { "architectural_diagram.drawio": FIXTURE } });
  const { sync, db, uploads } = makeSync({ gh });
  const r = await sync.syncOne(MIRROR);
  assert.strictEqual(r.status, "synced");
  assert.strictEqual(r.renderer, "simplified");
  assert.deepStrictEqual(uploads.map((u) => [u.path, u.type]), [
    [`docAssets/${MIRROR.docId}/architecture-a1b2c3d4e5f6.svg`, "image/svg+xml"],
    [`docAssets/${MIRROR.docId}/architecture-a1b2c3d4e5f6.png`, "image/png"],
  ]);
  assert.ok(gh.calls.every((c) => c.auth === "Bearer github_pat_test_0123456789"));
  const a = db.state.docArticles[MIRROR.docId];
  assert.strictEqual(a.source.commit, sha);
  assert.strictEqual(a.source.syncStatus, "ok");
  assert.strictEqual(a.source.renderer, "simplified");
  assert.match(a.bodyMd, /<img src="https:\/\/storage\.example\/[^"]+\.svg/);
  assert.match(a.bodyMd, /Open the diagram as PNG/);
  assert.match(a.bodyMd, /from commit <code>a1b2c3d<\/code>/);
  assert.match(a.bodyMd, /Last synced:<\/strong> 5 Dec 2026/);
  assert.match(a.bodyMd, /Simplified render/);
  assert.ok(!/Provisional/.test(a.bodyMd), "the provisional inventory is replaced");
  const md = htmlToMarkdown(a.bodyMd);
  assert.match(md, /Application Load Balancer/);
  assert.match(md, /Staff \(HQ Admin, Staff Tablet\) → Internet Gateway: HTTPS/);
  assert.match(md, /blob\/a1b2c3d4e5f60718293a4b5c6d7e8f9012345678\/architectural_diagram\.drawio/);
});

test("unchanged commit: nothing is re-rendered; a hand edit or a new commit rewrites the page", async () => {
  const commits = { "architectural_diagram.drawio": { sha: "1".repeat(40), date: "2026-12-04T10:00:00Z" } };
  const files = { "architectural_diagram.drawio": FIXTURE };
  const { sync, db, uploads } = makeSync({ gh: fakeGithub({ commits, files }) });
  await sync.syncOne(MIRROR);
  assert.strictEqual(uploads.length, 2);
  assert.strictEqual((await sync.syncOne(MIRROR)).status, "unchanged");
  assert.strictEqual(uploads.length, 2);
  db.state.docArticles[MIRROR.docId].bodyMd = "<p>edited by hand</p>";
  const r = await sync.syncOne(MIRROR);
  assert.strictEqual(r.status, "synced");
  assert.strictEqual(r.handEdited, true);
  assert.ok(!/edited by hand/.test(db.state.docArticles[MIRROR.docId].bodyMd));
  commits["architectural_diagram.drawio"] = { sha: "2".repeat(40), date: "2026-12-05T09:00:00Z" };
  files["architectural_diagram.drawio"] = FIXTURE.replace("Auth API", "Identity API");
  assert.strictEqual((await sync.syncOne(MIRROR)).status, "synced");
  const a = db.state.docArticles[MIRROR.docId];
  assert.strictEqual(a.source.commit, "2".repeat(40));
  assert.match(a.bodyMd, /Identity API/);
  assert.ok(!/Auth API/.test(a.bodyMd));
});

test("a committed export at least as new as the .drawio is used instead of the simplified render", async () => {
  const sha = "3".repeat(40);
  const exportSvg = '<svg xmlns="http://www.w3.org/2000/svg"><text>faithful export</text></svg>';
  const gh = fakeGithub({
    commits: { "architectural_diagram.drawio": { sha, date: "2026-12-04T10:00:00Z" }, "architectural_diagram.drawio.svg": { sha, date: "2026-12-04T10:00:00Z" } },
    files: { "architectural_diagram.drawio": FIXTURE, "architectural_diagram.drawio.svg": exportSvg },
  });
  const { sync, db, uploads } = makeSync({ gh });
  const r = await sync.syncOne(MIRROR);
  assert.strictEqual(r.renderer, "export");
  assert.strictEqual(uploads[0].bytes.toString(), exportSvg);
  assert.ok(!/Simplified render/.test(db.state.docArticles[MIRROR.docId].bodyMd));
  assert.strictEqual(db.state.docArticles[MIRROR.docId].source.exportPath, "architectural_diagram.drawio.svg");
});

test("an export older than the .drawio is ignored", async () => {
  const gh = fakeGithub({
    commits: { "architectural_diagram.drawio": { sha: "4".repeat(40), date: "2026-12-04T10:00:00Z" }, "architectural_diagram.svg": { sha: "5".repeat(40), date: "2026-11-01T10:00:00Z" } },
    files: { "architectural_diagram.drawio": FIXTURE, "architectural_diagram.svg": "<svg/>" },
  });
  const { sync } = makeSync({ gh });
  assert.strictEqual((await sync.syncOne(MIRROR)).renderer, "simplified");
});

test("a refused token or a broken file keeps the last good page and records why", async () => {
  const commits = { "architectural_diagram.drawio": { sha: "6".repeat(40), date: "2026-12-04T10:00:00Z" } };
  const files = { "architectural_diagram.drawio": FIXTURE };
  const db = fakeDb();
  await makeSync({ db, gh: fakeGithub({ commits, files }) }).sync.syncOne(MIRROR);
  const good = db.state.docArticles[MIRROR.docId].bodyMd;
  const refused = await makeSync({ db, gh: fakeGithub({ status: 401 }) }).sync.syncOne(MIRROR);
  assert.strictEqual(refused.syncStatus, "needs-access");
  assert.strictEqual(db.state.docArticles[MIRROR.docId].bodyMd, good);
  assert.match(db.state.docArticles[MIRROR.docId].source.syncError, /HTTP 401/);
  commits["architectural_diagram.drawio"] = { sha: "7".repeat(40), date: "2026-12-05T10:00:00Z" };
  files["architectural_diagram.drawio"] = "<html>not a diagram</html>";
  const broken = await makeSync({ db, gh: fakeGithub({ commits, files }) }).sync.syncOne(MIRROR);
  assert.strictEqual(broken.syncStatus, "error");
  assert.strictEqual(db.state.docArticles[MIRROR.docId].bodyMd, good);
  assert.strictEqual(db.state.docArticles[MIRROR.docId].source.commit, "6".repeat(40));
});

test("runIfDue calls GitHub at most every 10 minutes", async () => {
  const gh = fakeGithub({ commits: { "architectural_diagram.drawio": { sha: "8".repeat(40), date: "2026-12-04T10:00:00Z" } }, files: { "architectural_diagram.drawio": FIXTURE } });
  const { sync, db, tick } = makeSync({ gh });
  const first = await sync.runIfDue();
  assert.strictEqual(first.results[0].status, "synced");
  assert.deepStrictEqual(await sync.runIfDue(), { skipped: "not due" });
  tick(doc.CHECK_INTERVAL_MS);
  assert.strictEqual((await sync.runIfDue()).results[0].status, "unchanged");
  assert.strictEqual(db.state.systemStatus.docMirrors.lastResults[0].status, "unchanged");
});

test("the Settings key store offers the GitHub read token and checks it against the diagrams repo", async () => {
  const { PROVIDERS, createMediaKeysApi } = require("../functions/media-keys");
  assert.ok(PROVIDERS.githubdiagrams, "githubdiagrams provider");
  assert.match(PROVIDERS.githubdiagrams.label, /offline2online\/diagrams/);
  const src = fs.readFileSync(path.join(__dirname, "..", "functions", "index.js"), "utf8");
  assert.match(src, /exports\.syncDocMirrorsOnPipelineRun = onDocumentWritten\(\{ document: "systemStatus\/pipeline", secrets: \[MEDIA_KEYS_ENC_KEY\]/);
  assert.match(src, /exports\.aceToGa4 = onRequest\(\{[^)]*MEDIA_KEYS_ENC_KEY/);
  assert.ok(createMediaKeysApi);
});

(async () => {
  let failed = 0;
  for (const c of checks) {
    try { await c.fn(); console.log(`  ✓ ${c.name}`); } catch (err) { failed++; console.log(`  ✗ ${c.name}\n    ${err.stack.split("\n").slice(0, 3).join("\n    ")}`); }
  }
  console.log(failed ? `drawio-doc: ${failed} failed` : `drawio-doc: all ${checks.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
