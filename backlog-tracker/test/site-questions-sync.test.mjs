// The question bank's one-way sync to WordPress (ticket fAppe7i1v2DIeG6vL5iS; functions/site-questions-sync.js,
// the sync rules in public/js/site-questions-core.js, the three MCP tools in functions/site-questions.js). No
// network, no Firebase: Firestore is in memory and WordPress is a fake of the ph-faq/v1 routes in
// ph-website/snippets/ph-industry-enhancements/faq-entries.php (upsert by bank id with its duplicate refusal,
// unpublish, list), reached through a stubbed fetch.
import assert from "node:assert";
import { createRequire } from "node:module";
import * as core from "../public/js/site-questions-core.js";

const require = createRequire(import.meta.url);
const Module = require("module");
let stubDb = null;
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "firebase-admin/firestore") return { FieldValue: { serverTimestamp: () => "2026-12-16T04:00:00.000Z" }, getFirestore: () => stubDb };
  if (request === "./site-questions-review") return { keepQuietly: async () => {} }; // the owner's ticket: site-questions-review.test.js
  return origLoad.call(this, request, ...rest);
};
const { createSiteQuestionSync, createWpClient, basicFromKeys, NO_CREDENTIAL } = require("../functions/site-questions-sync.js");
const { siteQuestionTools, loadAll } = require("../functions/site-questions.js");
const mediaKeys = require("../functions/media-keys.js");

let n = 0;
async function test(name, fn) { await fn(); n++; console.log(`  ok  ${name}`); }

// ── In-memory Firestore: collection get/add, doc get/set(merge)/update/create, orderBy + limit ──
function fakeDb() {
  const state = {};
  const col = (c) => (state[c] = state[c] || {});
  const clone = (d) => JSON.parse(JSON.stringify(d, (k, v) => (v instanceof Date ? v.toISOString() : v)));
  let auto = 0;
  const ref = (c, id) => ({
    id,
    get: async () => ({ id, exists: Boolean(col(c)[id]), data: () => col(c)[id] }),
    set: async (d, opts) => { col(c)[id] = opts && opts.merge ? { ...(col(c)[id] || {}), ...clone(d) } : clone(d); },
    update: async (d) => { if (!col(c)[id]) throw new Error(`no document ${c}/${id}`); col(c)[id] = { ...col(c)[id], ...clone(d) }; },
    create: async (d) => { if (col(c)[id]) throw Object.assign(new Error("6 ALREADY_EXISTS"), { code: 6 }); col(c)[id] = clone(d); },
  });
  const snap = (c, ids) => ({ docs: ids.map((id) => ({ id, data: () => col(c)[id] })) });
  const q = (c, order, lim) => ({
    orderBy: (f, dir) => q(c, { f, dir }, lim),
    limit: (k) => q(c, order, k),
    get: async () => {
      let ids = Object.keys(col(c));
      if (order) ids.sort((a, b) => (String(col(c)[a][order.f]) < String(col(c)[b][order.f]) ? -1 : 1) * (order.dir === "desc" ? -1 : 1));
      return snap(c, lim ? ids.slice(0, lim) : ids);
    },
  });
  const where = (c, f, v) => ({ get: async () => snap(c, Object.keys(col(c)).filter((id) => col(c)[id][f] === v)) });
  // runTransaction: one at a time, as Firestore's contention retries make them look to each other.
  let txChain = Promise.resolve();
  const runTransaction = (fn) => {
    const run = txChain.then(() => fn({ get: (r) => r.get(), set: (r, d, o) => r.set(d, o), update: (r, d) => r.update(d) }));
    txChain = run.catch(() => {});
    return run;
  };
  return {
    state, runTransaction,
    collection: (c) => ({ where: (f, _op, v) => where(c, f, v), doc: (id) => ref(c, id), add: async (d) => { const id = `l${String(++auto).padStart(4, "0")}`; col(c)[id] = clone(d); return { id }; }, ...q(c) }),
  };
}

// ── A fake personalisationhub.com: ph-faq/v1 as faq-entries.php implements it ──
function fakeWp({ user = "ph-mcp", refreshRoute = false } = {}) {
  const posts = new Map(); // post id -> view
  let nextId = 500;
  const calls = [];
  const html = (t) => core.wpAnswerHtml(t);
  const list = (owner) => [...posts.values()].filter((v) => !owner || v.owner_page_id === owner).map((v) => ({ ...v }));
  const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body), json: async () => body });
  const wp = {
    posts, calls, refreshRoute, listGate: null, afterUpsert: null, failNextUpserts: 0, mangleReadBack: false, yieldInUpsert: false, encodeTitles: false,
    edit(bankId, fields) { for (const v of posts.values()) if (v.bank_id === bankId) Object.assign(v, fields); },
    addStray(fields) { const id = nextId++; posts.set(id, { id, bank_id: "", question: "Stray", answer_html: "<p>x</p>", owner_page_id: 10927, order: 9, parent_bank_id: "", status: "publish", ...fields }); return id; },
    async fetch(url, opts = {}) {
      const u = new URL(url);
      const method = opts.method || "GET";
      calls.push(`${method} ${u.pathname}${u.search}`);
      const authed = opts.headers && opts.headers.Authorization;
      if (u.pathname.startsWith("/wp-json/") && u.pathname !== "/wp-json/ph-faq/v1/refresh" && !authed) return json(401, { code: "rest_not_logged_in", message: "not logged in" });
      if (u.pathname === "/wp-json/wp/v2/users/me") return json(200, { slug: user, capabilities: { ph_faq_sync: true } });
      // listGate: the next list read waits for it (a run stalled in its plan read).
      if (u.pathname === "/wp-json/ph-faq/v1/entries" && method === "GET" && wp.listGate) { const g = wp.listGate; wp.listGate = null; await g; }
      // afterUpsert: called once after the next upsert lands (the bank changes during a push).
      if (u.pathname === "/wp-json/ph-faq/v1/entries" && method === "GET") return json(200, list(Number(u.searchParams.get("owner_page_id")) || 0));
      if (u.pathname === "/wp-json/ph-faq/v1/entries" && method === "POST") {
        if (wp.failNextUpserts > 0) { wp.failNextUpserts--; return json(500, { message: "boom" }); }
        const b = JSON.parse(opts.body);
        const key = core.questionKey(b.question);
        const dup = [...posts.values()].find((v) => v.bank_id !== b.bank_id && v.status === "publish" && core.questionKey(v.question) === key);
        if (dup) return json(409, { code: "ph_faq_duplicate", message: `A published entry already asks this question (normalised): ${dup.bank_id}`, data: { status: 409, duplicate_of: dup.bank_id } });
        let v = [...posts.values()].find((x) => x.bank_id === b.bank_id);
        // faq_upsert() runs faq_find() and then wp_insert_post(): another request can land in between.
        if (wp.yieldInUpsert) await new Promise((r) => setTimeout(r, 5));
        if (!v) { v = { id: nextId++ }; posts.set(v.id, v); }
        Object.assign(v, { bank_id: b.bank_id, question: wp.encodeTitles ? b.question.replace(/&/g, "&amp;") : b.question, answer_html: html(b.answer), owner_page_id: Number(b.owner_page_id), order: Number(b.order), parent_bank_id: b.parent_bank_id || "", status: b.status || "publish" });
        if (wp.mangleReadBack) v.order = 99;
        if (wp.afterUpsert) { const f = wp.afterUpsert; wp.afterUpsert = null; f(); }
        return json(200, { ...v });
      }
      let m = /^\/wp-json\/ph-faq\/v1\/entries\/([A-Za-z0-9_-]+)\/unpublish$/.exec(u.pathname);
      if (m && method === "POST") {
        const v = [...posts.values()].find((x) => x.bank_id === m[1]);
        if (!v) return json(404, { code: "ph_faq_not_found", message: "No entry" });
        v.status = "draft";
        return json(200, { ...v });
      }
      m = /^\/wp-json\/wp\/v2\/ph-faq\/(\d+)$/.exec(u.pathname);
      if (m && method === "POST") { const v = posts.get(Number(m[1])); v.status = JSON.parse(opts.body).status; return json(200, { id: v.id, status: v.status }); }
      if (u.pathname === "/wp-json/ph-faq/v1/refresh") return wp.refreshRoute ? json(200, { ok: true }) : json(404, { code: "rest_no_route", message: "No route" });
      return json(200, {}); // a public page, its twin, /llms.txt
    },
  };
  return wp;
}

// What the fact check gate records on text that may be on the website. The runs below load the bank
// through it, so an entry a test writes counts as approved unless it carries an approval of its own.
const approved = (e) => (e.approval ? e : { ...e, approval: { hash: core.textHash(e), kind: "review", model: "claude-opus-5-6", at: null } });
const entry = (id, f) => ({ question: `Question ${id}?`, answer: `Answer for ${id}.`, ownerPath: "/broadsign-alternative/", ownerPageId: 10927, order: 1, status: "published", source: { kind: "existing-page", ref: "/broadsign-alternative/" }, slugs: [], parentId: null, flag: null, ...f });
function setup({ entries, synced = [10927], basic = "cGgtbWNwOnB3", wpOpts } = {}) {
  stubDb = fakeDb();
  stubDb.state.consoleConfig = { siteQuestionsImport: { importedAt: "x" }, siteQuestionsQueueRivals: { added: 0 } }; // the import and the two queue questions have run
  stubDb.state.siteQuestions = Object.fromEntries(Object.entries(entries).map(([id, e]) => [id, JSON.parse(JSON.stringify(e))]));
  stubDb.state.siteQuestionPages = Object.fromEntries(synced.map((id) => [String(id), { synced: true, path: "/broadsign-alternative/" }]));
  const wp = fakeWp(wpOpts);
  let clock = Date.parse("2026-12-16T04:00:00Z");
  const sync = createSiteQuestionSync({ db: stubDb, getBasic: async () => basic, loadEntries: async () => (await loadAll(stubDb)).map(approved), fetch: (u, o) => wp.fetch(u, o), now: () => new Date(clock), logger: { info() {}, warn() {}, error() {} } });
  return { wp, sync, tick: (ms) => { clock += ms; }, rec: (id) => (stubDb.state.siteQuestionSync || {})[id], log: () => Object.values(stubDb.state.siteQuestionSyncLog || {}) };
}

// ── Pure rules ──
await test("wpAnswerHtml matches faq_answer_html(): paragraphs, links, escaping, a non-https link stays text", () => {
  assert.strictEqual(core.wpAnswerHtml("It's <b> & [docs](/x/).\n\nSecond [bad](http://a.b) para"), "<p>It&apos;s &lt;b&gt; &amp; <a href=\"/x/\">docs</a>.</p>\n<p>Second bad para</p>");
  assert.strictEqual(core.normaliseHtml("<p>It&#039;s  a\n test</p>"), core.normaliseHtml("<p>It&apos;s a test</p>"));
});

await test("what is pushed: approved and published on a synced page; proposed, other pages and no page id stay console-only", () => {
  const synced = new Set([10927]);
  const e = (f) => core.normaliseEntry("x", entry("x", f));
  assert.strictEqual(core.syncIntent(e({}), synced), "publish");
  assert.strictEqual(core.syncIntent(e({ status: "approved" }), synced), "publish");
  assert.strictEqual(core.syncIntent(e({ status: "proposed" }), synced), "console-only");
  assert.strictEqual(core.syncIntent(e({ ownerPageId: 3566 }), synced), "console-only");
  assert.strictEqual(core.syncIntent(e({ ownerPageId: null }), synced), "console-only");
  assert.strictEqual(core.syncIntent(e({ status: "retired" }), synced), "unpublish");
  assert.deepStrictEqual([...core.syncedPageIds([{ id: "10927", synced: true }, { id: "3566", synced: false }])], [10927]);
});

await test("compareRemote names each differing field; sydneyTime is Sydney time", () => {
  const e = core.normaliseEntry("a", entry("a", { order: 2 }));
  const view = { bank_id: "a", question: "Question a?", answer_html: core.wpAnswerHtml("Changed."), owner_page_id: 10927, order: 3, status: "publish" };
  assert.deepStrictEqual(core.compareRemote(e, view).map((d) => d.field), ["content", "order"]);
  assert.strictEqual(core.sydneyTime("2026-12-16T04:12:00Z"), "16 Dec 2026, 3:12 pm Sydney");
  assert.strictEqual(core.sydneyTime("2026-06-16T04:12:00Z"), "16 Jun 2026, 2:12 pm Sydney");
});

// ── The engine ──
await test("test step 1: an edited answer on a synced page is pushed, read back and shown synced; caches refreshed", async () => {
  const t = setup({ entries: { a: entry("a"), b: entry("b", { order: 2 }) } });
  await t.sync.run({ pageId: 10927, by: "test" });
  assert.strictEqual(t.wp.posts.size, 2);
  stubDb.state.siteQuestions.a.answer = "A new answer with [a link](/personalisation/).";
  const out = await t.sync.run({ entryId: "a", by: "change" });
  assert.deepStrictEqual(out.counts, { synced: 1 });
  const v = [...t.wp.posts.values()].find((x) => x.bank_id === "a");
  assert.strictEqual(v.answer_html, "<p>A new answer with <a href=\"/personalisation/\">a link</a>.</p>");
  assert.strictEqual(t.rec("a").state, "synced");
  assert.ok(t.rec("a").syncedAt);
  assert.strictEqual(t.rec("a").cacheRefresh.route, "unavailable", "no refresh route on the site yet: recorded, not hidden");
  assert.strictEqual(t.rec("a").cacheRefresh.fetched, 3, "the page, its ?format=md twin and /llms.txt fetched fresh");
  assert.ok(t.wp.calls.some((c) => /^GET \/broadsign-alternative\/\?format=md&ph-sync=/.test(c)));
  assert.ok(t.wp.calls.some((c) => /^GET \/llms\.txt\?ph-sync=/.test(c)));
  assert.ok(t.log().some((l) => l.kind === "push" && l.entryId === "a"));
});

await test("the cache refresh route is used once the site has it", async () => {
  const t = setup({ entries: { a: entry("a") }, wpOpts: { refreshRoute: true } });
  await t.sync.run({ pageId: 10927 });
  assert.strictEqual(t.rec("a").cacheRefresh.route, "ok");
});

await test("test step 2: a retired question is unpublished (a draft), not deleted", async () => {
  const t = setup({ entries: { a: entry("a"), b: entry("b", { order: 2 }) } });
  await t.sync.run({ pageId: 10927 });
  stubDb.state.siteQuestions.a.status = "retired";
  const out = await t.sync.run({ entryId: "a" });
  assert.deepStrictEqual(out.counts, { unpublished: 1 });
  const v = [...t.wp.posts.values()].find((x) => x.bank_id === "a");
  assert.strictEqual(v.status, "draft");
  assert.strictEqual(t.wp.posts.size, 2, "nothing deleted");
});

await test("test step 3: the drift check overwrites an edit made in WordPress, unpublishes an entry with no bank id, and logs both", async () => {
  const t = setup({ entries: { a: entry("a"), b: entry("b", { order: 2 }) } });
  await t.sync.run({ pageId: 10927 });
  t.wp.edit("a", { question: "Edited in WordPress?", answer_html: "<p>Edited.</p>" });
  const stray = t.wp.addStray({});
  t.tick(25 * 3600 * 1000);
  const out = await t.sync.driftIfDue();
  assert.strictEqual(out.skipped, false);
  const v = [...t.wp.posts.values()].find((x) => x.bank_id === "a");
  assert.strictEqual(v.question, "Question a?");
  assert.strictEqual(v.answer_html, "<p>Answer for a.</p>");
  assert.strictEqual(t.wp.posts.get(stray).status, "draft", "unpublished");
  assert.ok(t.wp.posts.has(stray), "not deleted");
  const drift = t.log().filter((l) => l.kind === "drift");
  assert.ok(drift.some((l) => l.entryId === "a" && l.changes.some((c) => c.startsWith("title: Edited in WordPress?"))), "the overwrite says what changed");
  assert.ok(drift.some((l) => l.wpPostId === stray && /no bank id/.test(l.reason)));
  assert.strictEqual((await t.sync.driftIfDue()).skipped, true, "once a day");
});

await test("test step 4: a question that fails the bank's duplicate check is refused and nothing is written to WordPress", async () => {
  const t = setup({ entries: { a: entry("a"), twin: entry("twin", { question: "Question a?", ownerPath: "/personalisation/", ownerPageId: 3566 }) } });
  const out = await t.sync.run({ entryId: "a" });
  assert.deepStrictEqual(out.counts, { refused: 1 });
  assert.ok(!t.wp.calls.some((c) => c.startsWith("POST")), "no write reached WordPress");
  assert.strictEqual(t.rec("a").state, "failed");
  assert.match(t.rec("a").reason, /Refused by the duplicate check: the same question is approved or published on another page too \(twin on \/personalisation\/\)/);
  assert.strictEqual(t.rec("a").refused, true, "a refusal is not retried");
});

await test("test step 5: a dry run lists what would change and writes nothing", async () => {
  const t = setup({ entries: { a: entry("a"), b: entry("b", { order: 2 }), p: entry("p", { status: "proposed", order: 3 }) } });
  const out = await t.sync.run({ drift: true, dryRun: true, by: "sam@ph.example" });
  assert.strictEqual(out.dryRun, true);
  assert.deepStrictEqual(out.actions.filter((a) => a.kind === "upsert").map((a) => a.id), ["a", "b"]);
  assert.ok(out.actions.find((a) => a.id === "p" && a.kind === "console-only" && /proposed/.test(a.reason)));
  assert.ok(!t.wp.calls.some((c) => c.startsWith("POST")), "nothing posted");
  assert.strictEqual(t.wp.posts.size, 0);
  assert.strictEqual(Object.keys(stubDb.state.siteQuestionSync || {}).length, 0, "no record written");
  assert.strictEqual(Object.keys(stubDb.state.siteQuestionSyncLog || {}).length, 0, "no log written");
});

await test("a read-back mismatch retries once, then the entry is sync failed with the reason; the retry sweep tries again later", async () => {
  const t = setup({ entries: { a: entry("a") } });
  t.wp.mangleReadBack = true;
  await t.sync.run({ entryId: "a" });
  assert.strictEqual(t.rec("a").state, "failed");
  assert.match(t.rec("a").reason, /Read back after two pushes still differs: order/);
  assert.strictEqual(t.wp.calls.filter((c) => c === "POST /wp-json/ph-faq/v1/entries").length, 2, "pushed twice, no more");
  t.wp.mangleReadBack = false;
  const r = await t.sync.retryIfDue();
  assert.strictEqual(r.entries, 1);
  assert.strictEqual(t.rec("a").state, "synced");
  assert.strictEqual((await t.sync.retryIfDue()).skipped, true, "at most every 2 minutes");
});

await test("an error on the first push is retried once in the same run", async () => {
  const t = setup({ entries: { a: entry("a") } });
  t.wp.failNextUpserts = 1;
  await t.sync.run({ entryId: "a" });
  assert.strictEqual(t.rec("a").state, "synced");
});

await test("WordPress's own duplicate refusal (409) is recorded as failed and not retried", async () => {
  const t = setup({ entries: { a: entry("a") } });
  t.wp.addStray({ bank_id: "other", question: "Question a?" });
  await t.sync.run({ entryId: "a" });
  assert.strictEqual(t.rec("a").state, "failed");
  assert.match(t.rec("a").reason, /duplicate of other/);
  assert.strictEqual(t.rec("a").refused, true);
});

await test("an entry moved off a synced page is unpublished once that move is approved, refused before; console-only entries need no credential", async () => {
  const t = setup({ entries: { a: entry("a") } });
  await t.sync.run({ entryId: "a" });
  stubDb.state.siteQuestions.a.ownerPageId = 3566;
  stubDb.state.siteQuestions.a.ownerPath = "/personalisation/";
  const no = await t.sync.run({ entryId: "a" });
  assert.deepStrictEqual([no.counts, [...t.wp.posts.values()][0].status], [{ refused: 1 }, "publish"]);
  stubDb.state.siteQuestions.a.removal = { hash: "h", kind: "review", model: "claude-opus-5-6", at: "2026-12-22T00:00:00.000Z", pageId: 3566 };
  await t.sync.run({ entryId: "a" });
  assert.strictEqual([...t.wp.posts.values()][0].status, "draft");
  const t2 = setup({ entries: { c: entry("c", { ownerPageId: 3566 }) }, basic: "" });
  const out = await t2.sync.run({ entryId: "c" });
  assert.strictEqual(out.error, undefined);
  assert.deepStrictEqual(out.counts, { "console-only": 1 });
});

await test("credentials: none set leaves the entry pending with the reason; another user than ph-mcp is refused", async () => {
  const t = setup({ entries: { a: entry("a") }, basic: "" });
  const out = await t.sync.run({ entryId: "a" });
  assert.strictEqual(out.error, NO_CREDENTIAL);
  assert.strictEqual(t.rec("a").state, "pending");
  assert.strictEqual(t.rec("a").reason, NO_CREDENTIAL);
  const t2 = setup({ entries: { a: entry("a") }, wpOpts: { user: "rob" } });
  const out2 = await t2.sync.run({ entryId: "a" });
  assert.match(out2.error, /signs in as "rob", not ph-mcp/);
  assert.ok(!t2.wp.calls.some((c) => c.startsWith("POST")), "nothing pushed with another account");
});

await test("the credential is the phwordpress key, decrypted under MEDIA_KEYS_ENC_KEY, sent as Basic auth; never handed out by /v1/runtime", async () => {
  stubDb = fakeDb();
  const keyB64 = Buffer.alloc(32, 7).toString("base64");
  const box = mediaKeys.encrypt(mediaKeys.keyBytes(keyB64), "phwordpress", "ph-mcp:abcd efgh ijkl");
  await stubDb.collection("mediaProviderKeys").doc("phwordpress").set({ box });
  assert.strictEqual(await basicFromKeys(stubDb, keyB64), Buffer.from("ph-mcp:abcdefghijkl").toString("base64"));
  assert.strictEqual(await basicFromKeys(stubDb, ""), "", "no encryption key: no credential");
  assert.strictEqual(mediaKeys.PROVIDERS.phwordpress.runtime, false);
  assert.match(mediaKeys.validateValue("phwordpress", "rob:abcd efgh"), /only as ph-mcp/);
  assert.strictEqual(mediaKeys.validateValue("phwordpress", "ph-mcp:abcd efgh ijkl"), null);
  const seen = [];
  const wp = createWpClient({ basic: "QUJD", fetch: async (u, o) => { seen.push([u, o.headers.Authorization]); return { ok: true, status: 200, text: async () => "[]" }; } });
  await wp.list(10927);
  assert.deepStrictEqual(seen, [["https://personalisationhub.com/wp-json/ph-faq/v1/entries?owner_page_id=10927", "Basic QUJD"]]);
});

// ── The MCP tools ──
await test("MCP: sync_site_questions (one page, all, dry run), get_sync_status in Sydney time, set_site_question_page_sync", async () => {
  const t = setup({ entries: { a: entry("a"), b: entry("b", { order: 2 }), c: entry("c", { ownerPageId: 3566, ownerPath: "/personalisation/" }) } });
  const audits = [];
  const tools = siteQuestionTools({ textResult: (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] }), toolError: (m) => ({ isError: true, content: [{ type: "text", text: m }] }), audit: async (s, a, d) => audits.push([a, d]), getSync: () => t.sync });
  const call = (name, args, session = { email: "sam@ph.example", role: "editor" }) => tools.find((x) => x.name === name).run(args, session);
  const body = (r) => JSON.parse(r.content[0].text);
  assert.ok(tools.find((x) => x.name === "set_site_question_page_sync").role === "admin", "admin only");
  assert.strictEqual(tools.find((x) => x.name === "get_sync_status").scope, "board.read");
  assert.ok((await call("sync_site_questions", {})).isError, "pageId or all");
  const dry = body(await call("sync_site_questions", { pageId: 10927, dryRun: true }));
  assert.deepStrictEqual(dry.actions.map((a) => a.kind), ["upsert", "upsert"]);
  assert.strictEqual(t.wp.posts.size, 0);
  assert.strictEqual(audits.length, 0, "a dry run is not audited as a change");
  const real = body(await call("sync_site_questions", { pageId: 10927 }));
  assert.deepStrictEqual(real.counts, { synced: 2 });
  const st = body(await call("get_sync_status", {}));
  assert.deepStrictEqual(st.counts, { synced: 2, pending: 0, failed: 0, "console-only": 1 });
  assert.match(st.entries.find((e) => e.id === "a").lastSyncedSydney, / Sydney$/);
  assert.strictEqual(st.entries.find((e) => e.id === "c").sync, "console-only");
  assert.ok(st.lastRunSydney.endsWith("Sydney"));
  const set = body(await call("set_site_question_page_sync", { pageId: 3566, synced: true }, { email: "admin@ph.example", role: "admin" }));
  assert.deepStrictEqual(set, { pageId: 3566, path: "/personalisation/", synced: true, entries: 1 });
  assert.strictEqual(stubDb.state.siteQuestionPages["3566"].synced, true);
  assert.strictEqual(stubDb.state.siteQuestionPages["3566"].setBy, "admin@ph.example");
});

await test("idempotent under a race: two pushes of the same new entry at once leave one ph_faq post, and the later text wins", async () => {
  const t = setup({ entries: { qa: entry("qa") } });
  t.wp.yieldInUpsert = true; // faq_upsert() yields between faq_find() and wp_insert_post()
  const [one, two] = await Promise.all([t.sync.run({ entryId: "qa" }), t.sync.run({ entryId: "qa" })]);
  const posts = [...t.wp.posts.values()].filter((v) => v.bank_id === "qa");
  assert.strictEqual(posts.length, 1, "one post for the bank id");
  assert.deepStrictEqual([one.counts, two.counts].map((c) => Object.keys(c)[0]).sort(), ["busy", "requeued"], "one pushes, the other waits for it");
  assert.strictEqual(t.rec("qa").state, "pending", "left pending for the retry sweep");
  assert.strictEqual(t.rec("qa").leaseBy, null, "the lease is released");
  // The bank changed while the first push ran: the retry pushes the newer text onto the same post.
  stubDb.state.siteQuestions.qa.answer = "Newer answer for qa.";
  const r = await t.sync.retryIfDue();
  assert.strictEqual(r.entries, 1);
  assert.strictEqual(t.rec("qa").state, "synced");
  assert.strictEqual([...t.wp.posts.values()].filter((v) => v.bank_id === "qa").length, 1);
  assert.match([...t.wp.posts.values()].find((v) => v.bank_id === "qa").answer_html, /Newer answer/);
});

await test("a lease left by a run that died expires; a held lease is never taken over", async () => {
  const t = setup({ entries: { a: entry("a") } });
  stubDb.state.siteQuestionSync = { a: { state: "pending", leaseBy: "other", leaseUntil: new Date(Date.parse("2026-12-16T04:01:00Z")).toISOString() } };
  const held = await t.sync.run({ entryId: "a" });
  assert.deepStrictEqual(held.counts, { busy: 1 });
  assert.strictEqual(t.wp.posts.size, 0, "nothing written while another run holds it");
  assert.strictEqual(t.rec("a").requeue, true);
  t.tick(2 * 60 * 1000);
  const after = await t.sync.run({ entryId: "a" });
  assert.deepStrictEqual(after.counts, { synced: 1 }, "the expired lease is claimed");
});

await test("the drift check heals two ph_faq posts with one bank id: keeps the owner page's, unpublishes the other (draft, not deleted)", async () => {
  const t = setup({ entries: { qa: entry("qa") } });
  await t.sync.run({ entryId: "qa" });
  const kept = [...t.wp.posts.values()].find((v) => v.bank_id === "qa");
  const extraId = t.wp.addStray({ bank_id: "qa", question: kept.question, answer_html: kept.answer_html, order: kept.order });
  t.tick(25 * 60 * 60 * 1000);
  const out = await t.sync.driftIfDue();
  assert.ok(!out.skipped);
  assert.strictEqual(t.wp.posts.get(extraId).status, "draft", "the extra is unpublished");
  assert.ok(t.wp.posts.has(extraId), "not deleted");
  assert.strictEqual(t.wp.posts.get(kept.id).status, "publish", "the first post is kept");
  assert.ok(t.wp.calls.includes(`POST /wp-json/wp/v2/ph-faq/${extraId}`), "unpublished by post id, not by bank id");
  assert.ok(t.log().some((l) => l.kind === "unpublish" && l.wpPostId === extraId && /same bank id/.test(l.reason)));
  assert.strictEqual(t.rec("qa").state, "synced");
});

await test("a push that reads back a second post with its bank id unpublishes the extra at once", async () => {
  const t = setup({ entries: { qa: entry("qa") } });
  await t.sync.run({ entryId: "qa" });
  const first = [...t.wp.posts.values()].find((v) => v.bank_id === "qa");
  const extraId = t.wp.addStray({ bank_id: "qa", question: "Question qa?", order: 1 });
  stubDb.state.siteQuestions.qa.answer = "Edited answer.";
  const out = await t.sync.run({ entryId: "qa" });
  assert.strictEqual(out.counts.synced, 1);
  assert.strictEqual(out.counts.unpublished, 1);
  assert.strictEqual(t.wp.posts.get(extraId).status, "draft");
  assert.strictEqual(t.wp.posts.get(first.id).status, "publish");
});

await test("a title WordPress stores entity-encoded (&amp;) reads back as equal", async () => {
  const t = setup({ entries: { a: entry("a", { question: "Signage & screens: which one?" }) } });
  t.wp.encodeTitles = true;
  const out = await t.sync.run({ entryId: "a" });
  assert.deepStrictEqual(out.counts, { synced: 1 });
  assert.strictEqual(t.wp.calls.filter((c) => c === "POST /wp-json/ph-faq/v1/entries").length, 1, "no second push");
});

await test("a failed push is retried up to 3 times after the first failure, then left failed", async () => {
  const t = setup({ entries: { a: entry("a") } });
  t.wp.mangleReadBack = true;
  await t.sync.run({ entryId: "a" });
  let retries = 0;
  for (let i = 0; i < 6; i++) { t.tick(3 * 60 * 1000); const r = await t.sync.retryIfDue(); if (r.entries) retries++; }
  assert.strictEqual(retries, 3);
  assert.strictEqual(t.rec("a").state, "failed");
  assert.strictEqual(t.rec("a").attempts, 4);
});

await test("stale text never overwrites newer text: a run that loaded the bank before an edit pushes nothing for it", async () => {
  const t = setup({ entries: { qa: entry("qa", { answer: "Old answer." }) } });
  let release;
  t.wp.listGate = new Promise((r) => { release = r; });
  const runB = t.sync.run({ all: true }); // loads "Old answer.", then stalls in its plan read
  await new Promise((r) => setTimeout(r, 5));
  stubDb.state.siteQuestions.qa.answer = "New answer.";
  const a = await t.sync.run({ entryId: "qa" }); // the edit's own push
  assert.deepStrictEqual(a.counts, { synced: 1 });
  const upsertsBefore = t.wp.calls.filter((c) => c === "POST /wp-json/ph-faq/v1/entries").length;
  release();
  const b = await runB;
  assert.strictEqual(b.actions.find((x) => x.id === "qa").outcome, "requeued");
  assert.strictEqual(t.wp.calls.filter((c) => c === "POST /wp-json/ph-faq/v1/entries").length, upsertsBefore, "run B wrote nothing to WordPress for qa");
  const post = [...t.wp.posts.values()].find((v) => v.bank_id === "qa");
  assert.strictEqual(post.answer_html, core.wpAnswerHtml("New answer."));
  assert.strictEqual(t.rec("qa").state, "synced", "run A already pushed the current text, so it stays synced");
  assert.strictEqual(t.rec("qa").hash, core.syncHash(core.normaliseEntry("qa", stubDb.state.siteQuestions.qa)));
  assert.ok(!t.rec("qa").leaseBy, "lease released");
});

await test("stale text before its own push is left pending, and the retry sweep pushes the current text", async () => {
  const t = setup({ entries: { qa: entry("qa", { answer: "Old answer." }) } });
  let release;
  t.wp.listGate = new Promise((r) => { release = r; });
  const runB = t.sync.run({ all: true });
  await new Promise((r) => setTimeout(r, 5));
  stubDb.state.siteQuestions.qa.answer = "New answer."; // its own push has not run yet
  release();
  const b = await runB;
  assert.strictEqual(b.actions.find((x) => x.id === "qa").outcome, "requeued");
  assert.strictEqual([...t.wp.posts.values()].filter((v) => v.bank_id === "qa").length, 0, "nothing pushed");
  assert.strictEqual(t.rec("qa").state, "pending");
  t.tick(3 * 60 * 1000);
  const r = await t.sync.retryIfDue();
  assert.strictEqual(r.entries, 1);
  assert.strictEqual(t.rec("qa").state, "synced");
  assert.strictEqual([...t.wp.posts.values()].find((v) => v.bank_id === "qa").answer_html, core.wpAnswerHtml("New answer."));
});

await test("an edit that lands while the entry is being pushed leaves it pending, never synced with the old text", async () => {
  const t = setup({ entries: { qa: entry("qa", { answer: "Old answer." }) } });
  t.wp.afterUpsert = () => { stubDb.state.siteQuestions.qa.answer = "New answer."; };
  const out = await t.sync.run({ entryId: "qa" });
  assert.strictEqual(out.actions.find((x) => x.id === "qa").outcome, "requeued");
  assert.strictEqual(t.rec("qa").state, "pending");
  t.tick(3 * 60 * 1000);
  await t.sync.retryIfDue();
  assert.strictEqual(t.rec("qa").state, "synced");
  assert.strictEqual([...t.wp.posts.values()].find((v) => v.bank_id === "qa").answer_html, core.wpAnswerHtml("New answer."));
});

await test("a retire that was un-done before its unpublish ran leaves the entry published", async () => {
  const t = setup({ entries: { qa: entry("qa") } });
  await t.sync.run({ entryId: "qa" });
  stubDb.state.siteQuestions.qa.status = "retired";
  let release;
  t.wp.listGate = new Promise((r) => { release = r; });
  const runB = t.sync.run({ all: true }); // loads "retired", stalls
  await new Promise((r) => setTimeout(r, 5));
  stubDb.state.siteQuestions.qa.status = "published";
  release();
  await runB;
  assert.strictEqual([...t.wp.posts.values()].find((v) => v.bank_id === "qa").status, "publish");
});

// ── The fact check gate (ticket 5ZkQWpBtUpTQusW0MyrT) ──
await test("the sync refuses text with no pass for it, and a refused text or retirement never takes the live one down", async () => {
  const t = setup({ entries: { qa: entry("qa"), qb: entry("qb", { order: 2 }) } });
  await t.sync.run({ all: true });
  const onSite = () => [...t.wp.posts.values()].map((v) => `${v.bank_id}:${v.status}:${v.answer_html}`).sort();
  const before = onSite();
  // Approved for other words than the ones it has, then a retirement no one checked.
  const other = { hash: "0", kind: "review", model: "claude-opus-5-6" };
  Object.assign(stubDb.state.siteQuestions.qa, { answer: "Unchecked words.", approval: other });
  Object.assign(stubDb.state.siteQuestions.qb, { status: "retired", approval: other });
  const out = await t.sync.run({ drift: true });
  assert.deepStrictEqual(out.actions.map((a) => [a.id, a.kind, a.outcome]), [["qa", "refuse", "refused"], ["qb", "refuse", "refused"]]);
  assert.match(t.rec("qa").reason, /no fact check/);
  assert.deepStrictEqual(onSite(), before, "the website keeps what it had");
});

await test("a waiting change over a live question pushes nothing, and the drift check keeps the live version", async () => {
  const t = setup({ entries: { qa: entry("qa") } });
  await t.sync.run({ all: true });
  stubDb.state.siteQuestions.qa.pending = { changes: { answer: "Waiting." }, retire: false, hash: "x" };
  t.wp.edit("qa", { answer_html: "<p>Someone's edit</p>" });
  const out = await t.sync.run({ drift: true });
  assert.strictEqual(out.actions[0].outcome, "synced");
  assert.strictEqual([...t.wp.posts.values()][0].answer_html, core.wpAnswerHtml("Answer for qa."));
});

console.log(`site-questions-sync: ${n} tests passed`);
