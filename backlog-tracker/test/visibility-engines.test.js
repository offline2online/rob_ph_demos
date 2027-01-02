// ask_visibility_engine: the server asks ChatGPT and Perplexity with the keys saved in Settings
// (functions/visibility-engines.js, functions/visibility.js). No Firebase, no network: Firestore and
// fetch are stubbed. Run: node test/visibility-engines.test.js
"use strict";
const assert = require("assert");
const crypto = require("crypto");
const Module = require("module");

let db = null;
const DEL = "__stamp__";
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "firebase-admin/firestore") return { FieldValue: { serverTimestamp: () => DEL }, getFirestore: () => db };
  return origLoad.call(this, request, ...rest);
};
const { visibilityTools, SEED_STEPS, ASK_CAP, ASK_MAX } = require("../functions/visibility");
const engines = require("../functions/visibility-engines");
const mediaKeys = require("../functions/media-keys");
const weekly = require("../functions/weekly-visibility");

const ENC = crypto.randomBytes(32).toString("base64");
const KEYS = { openai: "sk-proj-SECRETOPENAIVALUE0123456789", perplexity: "pplx-SECRETPERPLEXITYVALUE012345" };
const NOW = Date.parse("2026-12-29T02:00:00Z"), DAY = "2026-12-29"; // 1:00 pm in Sydney
const Q = (id, more = {}) => ({ industry: "retail-media", text: `Question ${id}?`, active: true, order: 1, ...more });

function fakeDb(saved = ["openai", "perplexity"]) {
  const state = { consoleConfig: Object.fromEntries(SEED_STEPS.map((s) => [s.marker, { done: true }])),
    visibilityQuestions: { q1: Q("q1"), q2: Q("q2", { location: "Australia" }), q3: Q("q3"), q4: Q("q4"), q5: Q("q5"), q6: Q("q6"), off: Q("off", { active: false }), old: Q("old", { industry: "grocery" }), odd: Q("odd", { location: "Atlantis" }) },
    visibilityChecks: { [`2026-12-20_google-ai-overview_q1`]: { runDate: "2026-12-20", surface: "google-ai-overview", questionId: "q1", industry: "retail-media", named: false, otherVendors: ["Yodeck", "Square", "Acme Media"] } },
    mediaProviderKeys: Object.fromEntries(saved.map((id) => [id, { box: mediaKeys.encrypt(mediaKeys.keyBytes(ENC), id, KEYS[id]) }])) };
  const col = (c) => (state[c] = state[c] || {});
  const ref = (c, id) => ({ id, get: async () => ({ id, exists: id in col(c), data: () => col(c)[id] }), set: async (d) => { col(c)[id] = d; }, update: async (d) => { col(c)[id] = { ...col(c)[id], ...d }; } });
  const query = (c, filters = []) => ({ where: (f, op, v) => query(c, [...filters, [f, v]]), get: async () => ({ docs: Object.entries(col(c)).filter(([, d]) => filters.every(([f, v]) => d[f] === v)).map(([id, d]) => ({ id, data: () => d })) }) });
  let last = Promise.resolve();
  return { state,
    collection: (c) => ({ ...query(c), doc: (id) => ref(c, id), add: async (d) => { col(c)[`a${Object.keys(col(c)).length}`] = d; } }),
    batch: () => { const ops = []; return { set: (r, d) => ops.push(() => r.set(d)), commit: async () => { for (const o of ops) await o(); } }; },
    runTransaction: (fn) => { const run = last.then(async () => { const w = []; const r = await fn({ get: (x) => x.get(), set: (x, d) => w.push(() => x.set(d)) }); for (const o of w) await o(); return r; }); last = run.catch(() => {}); return run; } };
}
const reply = (status, body, headers = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
const gpt = (text, { sources = ["https://www.yodeck.com/a"], links = [], ...more } = {}) => ({ model: "gpt-6.2-sol-2026-11-10", status: "completed", output: [
  { type: "web_search_call", action: { type: "search", ...(sources ? { sources: sources.map((url) => ({ type: "url", url })) } : {}) } },
  { type: "message", content: [{ type: "output_text", text, annotations: links.map((url) => ({ type: "url_citation", url })) }] }], ...more });
const pplx = (text, urls = ["https://personalisationhub.com/x", "https://yodeck.com"], more = {}) => ({ id: "r1", object: "response", model: "perplexity/sonar", status: "completed", output: [
  { type: "search_results", queries: ["q"], results: urls.map((url, n) => ({ id: n + 1, title: "t", url, snippet: "s" })) },
  { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }], ...more });

let calls, audits, waits, logged;
const printed = (...a) => logged.push(a.map(String).join(" "));
function setup(answer, { saved, enc = ENC } = {}) {
  db = fakeDb(saved); calls = []; audits = []; waits = []; logged = [];
  const fetch = async (url, o) => { calls.push({ url, ...o, body: JSON.parse(o.body) }); return answer(calls[calls.length - 1], calls.length); };
  const tool = visibilityTools({ textResult: (x) => ({ content: [{ text: JSON.stringify(x) }] }), toolError: (m) => ({ isError: true, content: [{ text: m }] }),
    audit: async (s, name, d) => { audits.push([name, d]); }, encKey: () => enc, fetch, sleep: async (ms) => { waits.push(ms); }, now: () => NOW }).find((t) => t.name === "ask_visibility_engine");
  return async (surface, questionIds, runDate = DAY) => { const r = await tool.run({ runDate, surface, questionIds }, { email: "ed@ph.example", role: "editor" }); noKeyIn(r); return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); };
}
// No key, whole or in part, and no header in the tool's answer, the audit, the log or anything stored.
function noKeyIn(r) {
  const all = JSON.stringify([r, audits, logged, db.state]);
  for (const k of Object.values(KEYS)) for (const part of [k, k.slice(0, 12), k.slice(-8)]) assert.ok(!all.includes(part), `a key is in: ${part}`);
  assert.doesNotMatch(all, /Bearer|Authorization/i);
}
const rowsOf = () => Object.entries(db.state.visibilityChecks).filter(([id]) => id.startsWith(DAY));
const asks = (s) => db.state.visibilityEngineAsks[`${DAY}_${s}`];

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("ChatGPT: the exact question, web search required, its location or none, and an api row with the reply's model", async () => {
  const ask = setup(() => reply(200, gpt("Yodeck and Personalisation Hub ([personalisationhub.com](https://personalisationhub.com/a)).", { sources: ["https://www.yodeck.com/a", "https://personalisationhub.com/a"] })));
  const r = await ask("chatgpt", ["q1", "q2"]);
  assert.strictEqual(calls.length, 2);
  const [c1, c2] = calls;
  assert.deepStrictEqual([c1.url, c1.redirect, c1.headers.Authorization], ["https://api.openai.com/v1/responses", "error", `Bearer ${KEYS.openai}`]);
  assert.deepStrictEqual([c1.body.input, c1.body.tools, c1.body.tool_choice, c1.body.include, c1.body.store], ["Question q1?", [{ type: "web_search", user_location: { type: "approximate" } }], "required", ["web_search_call.action.sources"], false]);
  assert.deepStrictEqual(c2.body.tools[0].user_location, { type: "approximate", country: "AU" });
  const row = db.state.visibilityChecks[`${DAY}_chatgpt_q1_api`];
  assert.deepStrictEqual([row.route, row.model, row.named, row.cited, row.otherVendors, row.citedSources, row.siteRank, row.recordedByEmail], ["api", "gpt-6.2-sol-2026-11-10", true, true, ["Yodeck"], ["yodeck.com", "personalisationhub.com"], null, "ed@ph.example"]);
  assert.deepStrictEqual([r.recorded.length, r.notAnswered, r.stop], [2, [], false]);
  assert.match(r.recorded[0].answer, /^Yodeck and/);
  assert.deepStrictEqual([asks("chatgpt").requests, asks("chatgpt").failed], [2, {}], "what was held for retries is given back");
  assert.ok(db.state.mediaProviderKeys.openai.lastUsedAt);
  assert.deepStrictEqual(Object.values(db.state.mediaKeyAudit).map((a) => [a.action, a.provider, a.by, a.requests]), [["server-use", "openai", "ed@ph.example", 2]]);
});

test("a returned row can be sent again as it is with record_visibility_check, with a new vendor added", async () => {
  const ask = setup(() => reply(200, gpt("Newcomer Screens leads.")));
  const { row } = (await ask("chatgpt", ["q1"])).recorded[0];
  assert.deepStrictEqual(row.otherVendors, [], "a vendor never seen before is for the reader to add");
  const record = visibilityTools({ textResult: (x) => x, toolError: (m) => { throw new Error(m); }, audit: async () => {} }).find((t) => t.name === "record_visibility_check");
  const allowed = Object.keys(record.inputSchema.properties.rows.items.properties);
  assert.deepStrictEqual(Object.keys(row).filter((k) => !allowed.includes(k)), []);
  const r = await record.run({ runDate: DAY, rows: [{ ...row, otherVendors: ["Newcomer Screens"] }] }, { email: "ed@ph.example" });
  assert.deepStrictEqual([r.created, r.replaced, rowsOf().length, rowsOf()[0][1].otherVendors], [0, 1, 1, ["Newcomer Screens"]]);
});

test("Perplexity: every request goes to the Agent API with its Sonar model, the question as input, web search required and its country", async () => {
  const ask = setup(() => reply(200, pplx("Broadsign is one.")));
  const r = await ask("perplexity", ["q1", "q2"]);
  assert.deepStrictEqual(calls.map((c) => [c.method, c.url, c.redirect, c.headers.Authorization]), Array(2).fill(["POST", "https://api.perplexity.ai/v1/agent", "error", `Bearer ${KEYS.perplexity}`]));
  const body = (input, tool) => ({ model: "perplexity/sonar", input, store: false, max_output_tokens: 8000, tools: [{ type: "web_search", ...tool }], tool_choice: "required" });
  assert.deepStrictEqual(calls.map((c) => c.body), [body("Question q1?"), body("Question q2?", { user_location: { country: "AU" } })]);
  const row = db.state.visibilityChecks[`${DAY}_perplexity_q2_api`];
  assert.deepStrictEqual([row.named, row.cited, row.otherVendors, row.citedSources, row.route, row.model], [false, true, ["Broadsign"], ["personalisationhub.com", "yodeck.com"], "api", "perplexity/sonar"]);
  assert.strictEqual(r.recorded[0].answer, "Broadsign is one.");
});

test("Perplexity: sources from search_results items or the message's annotations; none listed is not checked; a cut-short, failed or empty answer is no row", async () => {
  let r;
  const cited = async (output, more) => { r = await setup(() => reply(200, pplx("", [], { output, ...more })))("perplexity", ["q1"]); const row = db.state.visibilityChecks[`${DAY}_perplexity_q1_api`]; return row && [row.named, row.cited, row.citedSources, row.model]; };
  const site = "https://personalisationhub.com/a", other = "https://yodeck.com", model = "perplexity/sonar";
  const found = (...urls) => ({ type: "search_results", results: urls.map((url) => ({ url })) });
  const message = (links = [], more = {}) => ({ type: "message", content: [{ type: "output_text", text: "Personalisation Hub[1] is one.", annotations: links.map((url) => ({ type: "url_citation", url, start_index: 0, end_index: 3 })) }], ...more });
  assert.deepStrictEqual(await cited([found(site), message()]), [true, true, ["personalisationhub.com"], model]);
  assert.deepStrictEqual(await cited([found(other), found(site), message()]), [true, true, ["yodeck.com", "personalisationhub.com"], model], "one item per search: all are read");
  assert.deepStrictEqual(await cited([message([site])]), [true, true, ["personalisationhub.com"], model]);
  assert.deepStrictEqual(await cited([found(other), message()], { model: "perplexity/sonar-2" }), [true, false, ["yodeck.com"], "perplexity/sonar-2"], "the model the reply names");
  assert.deepStrictEqual(await cited([message()]), [true, null, [], model]);
  for (const [output, more] of [[[message()], { status: "incomplete" }], [[message([], { status: "incomplete" })]], [[found(site)]], [[{ type: "message", content: [{ type: "output_text", text: " " }] }]], [[]], [undefined]]) assert.deepStrictEqual([await cited(output, more), r.stop, r.notAnswered.length], [undefined, false, 1]);
  await cited([], { status: "failed", error: { type: "server_error", message: KEYS.perplexity } });
  assert.strictEqual(r.notAnswered[0].reason, "the answer from api.perplexity.ai was not completed (error type server_error)");
});

test("Perplexity refuses: a plain reason with its status and error type, one try, nothing else the provider said passed on, and ChatGPT carries on", async () => {
  const quoted = `key ${KEYS.perplexity} Authorization: Bearer ${KEYS.perplexity}`, at = (s, type) => ` (HTTP ${s} from api.perplexity.ai, ${type ? `error type ${type}` : "no error type given"})`;
  const KEY = "the key was refused: check it in Settings → Integrations & MCP", OUT = "out of API credits", COVER = "this account's credit does not cover this API", GONE = "Perplexity no longer offers this API or model";
  const cases = [
    [401, { error: { message: `Invalid API key. ${quoted}`, type: "invalid_api_key", code: 401 } }, KEY, "invalid_api_key"],
    [401, "<html><title>401 Authorization Required</title></html>", KEY],
    [401, { error: { message: `You exceeded your current quota. ${quoted}`, type: "insufficient_quota", code: 401 } }, OUT, "insufficient_quota"],
    [402, { error: { message: quoted, type: "payment_required" } }, OUT, "payment_required"],
    [403, { detail: `Add API credits to continue. ${quoted}` }, OUT],
    [403, { error: { message: `Sign-up credits alone do not unlock the Agent API. ${quoted}` } }, COVER],
    [403, { error: { message: quoted, type: "permission_denied", code: 403 } }, "this key or account has no access to this API", "permission_denied"],
    [403, { error: { message: "x".repeat(9000), type: "forbidden" } }, "this key or account has no access to this API", "forbidden"],
    [429, { error: { message: `Insufficient credits. ${quoted}`, type: "insufficient_quota" } }, OUT, "insufficient_quota"],
    [400, { error: { message: `Invalid model 'sonar'. ${quoted}`, type: "invalid_model" } }, GONE, "invalid_model"],
    [404, { error: { message: "no", type: "not_found" } }, GONE, "not_found"], [404, "not found", GONE], [410, { error: { message: "gone" } }, GONE],
    // A type that is the key, a part of it in any case, or a sentence is never passed on.
    ...[KEYS.perplexity, KEYS.perplexity.slice(0, 9), "pplx", "secretperp", "bad_VALUE012345", quoted, 403, null].map((type) => [403, { error: { message: quoted, type } }, "this key or account has no access to this API"]),
  ];
  for (const [status, body, plain, type] of cases) {
    const r = await setup(() => reply(status, body))("perplexity", ["q1"]), reason = plain + at(status, type);
    assert.deepStrictEqual([calls.length, waits, r.stop, r.reason, r.notAnswered, asks("perplexity").engineReason, rowsOf().length], [1, [], true, reason, [{ questionId: "q1", reason }], reason, 0], `${status} ${JSON.stringify(body).slice(0, 300)}`);
    assert.doesNotMatch(JSON.stringify(r), /secretperp|value012345/i);
  }
  // Any other failure has its status and type too: a plain rate limit is tried once more and stops nothing.
  let r = await setup(() => reply(429, { error: { message: "Rate limit exceeded. Purchase more credits for a higher limit", type: "rate_limit_exceeded" } }))("perplexity", ["q1"]);
  assert.deepStrictEqual([calls.length, r.stop, r.reason, r.notAnswered[0].reason], [2, false, "", "HTTP 429 from api.perplexity.ai, error type rate_limit_exceeded"]);
  r = await setup(() => reply(400, { error: { type: "bad_request" } }))("perplexity", ["q1"]);
  assert.deepStrictEqual([calls.length, r.stop, r.reason], [1, true, "HTTP 400 from api.perplexity.ai, error type bad_request"]);
  // The credit runs out part-way: what was answered stays, and the other engine records.
  const ask = setup((c) => (c.url.includes("openai") ? reply(200, gpt("x")) : c.body.input === "Question q2?" ? reply(402, {}) : reply(200, pplx("x"))));
  r = await ask("perplexity", ["q1", "q2"]);
  assert.deepStrictEqual([r.recorded.length, r.stop, r.notAnswered], [1, true, [{ questionId: "q2", reason: OUT + at(402) }]]);
  assert.strictEqual((await ask("chatgpt", ["q1", "q2"])).recorded.length, 2);
  const google = weekly.SURFACES.flatMap((surface) => ["q1", "q2"].map((questionId) => ({ runDate: DAY, surface, questionId })));
  const engine = weekly.runResult({ card: { weeklyCheck: { startedAt: NOW } }, questions: ["q1", "q2"].map((id) => ({ id, industry: "retail-media", active: true })), checks: [...google, { runDate: DAY, surface: "perplexity", questionId: "q1", route: "api" }], asks: { perplexity: asks("perplexity") } }).engines.find((e) => e.surface === "perplexity");
  assert.deepStrictEqual([engine.checked, engine.reason], [1, OUT + at(402)]);
});

test("a whole run: every active question gets a Perplexity row beside ChatGPT's, five a call, within the limit", async () => {
  const ask = setup((c) => reply(200, c.url.includes("openai") ? gpt("x") : pplx("x")));
  const ids = Array.from({ length: 66 }, (_, n) => `run-${n}`);
  db.state.visibilityQuestions = Object.fromEntries(ids.map((id) => [id, Q(id)]));
  for (const surface of ["chatgpt", "perplexity"]) for (let n = 0; n < ids.length; n += ASK_MAX) assert.strictEqual((await ask(surface, ids.slice(n, n + ASK_MAX))).stop, false);
  const checks = [...rowsOf().map(([, d]) => d), ...weekly.SURFACES.flatMap((surface) => ids.map((questionId) => ({ runDate: DAY, surface, questionId })))];
  const result = weekly.runResult({ card: { weeklyCheck: { startedAt: NOW } }, questions: ids.map((id) => ({ id, industry: "retail-media", active: true })), checks, asks: { chatgpt: asks("chatgpt"), perplexity: asks("perplexity") } });
  assert.deepStrictEqual([result.engines.map((e) => [e.surface, e.checked, e.of]), result.needsLook], [[["chatgpt", 66, 66], ["perplexity", 66, 66]], []]);
});

test("Perplexity: the same question twice on one day is asked once and has one row", async () => {
  const ask = setup(() => reply(200, pplx("x")));
  await ask("perplexity", ["q1"]);
  const r = await ask("perplexity", ["q1"]);
  assert.deepStrictEqual([calls.length, r.alreadyRecorded, r.recorded, rowsOf().length], [1, ["q1"], [], 1]);
});

test("what an answer says: the name with its capitals, never a link; no source list is not checked; whole vendor names", () => {
  const row = (text, sources, cited = []) => engines.rowFrom({ surface: "chatgpt", question: { id: "q" }, model: "m", read: { text, cited, sources }, known: ["Square", "Salesforce", "Salesforce Commerce", "Yodeck", "YODECK"] });
  assert.deepStrictEqual([row("a personalisation hub for shops", []).named, row("see https://personalisationhub.com/a and personalisationhub.com", []).named, row("Personalization Hub", []).named], [false, false, false]);
  assert.strictEqual(row("Personalization Hub", ["https://personalisationhub.com"]).named, true, "the other spelling, with the site among the sources");
  assert.deepStrictEqual([row("x", null).cited, row("x", []).cited, row("x", null, ["https://www.personalisationhub.com/a"]).cited, row("x", ["https://notpersonalisationhub.com"]).cited], [null, false, true, false]);
  assert.deepStrictEqual(row("a square screen, Salesforce Commerce, Yodeck", []).otherVendors, ["Salesforce Commerce", "Yodeck"]);
  assert.deepStrictEqual(["Australia", "united kingdom", "UK", "Germany", "Atlantis", ""].map(engines.countryOf), ["AU", "GB", "GB", "DE", "", ""]);
});

test("no key saved: Not set up, with the Settings instruction, nothing asked, and the other engine carries on", async () => {
  process.env.OPENAI_API_KEY = "sk-from-the-environment"; // still set somewhere: ignored
  const ask = setup(() => reply(200, pplx("x")), { saved: ["perplexity"] });
  const r = await ask("chatgpt", ["q1", "q2"]);
  delete process.env.OPENAI_API_KEY;
  assert.deepStrictEqual([calls.length, r.stop, r.reason, r.notAnswered.length], [0, true, "Not set up. Add the key in Settings → Integrations & MCP", 2]);
  assert.strictEqual((await ask("perplexity", ["q1"])).recorded.length, 1);
  // The run then needs a look, with that reason, though its session reported nothing.
  const google = weekly.SURFACES.map((surface) => ({ runDate: DAY, surface, questionId: "q1" }));
  const result = weekly.runResult({ card: { weeklyCheck: { startedAt: NOW } }, questions: [{ id: "q1", industry: "retail-media", active: true }], checks: [...google, { runDate: DAY, surface: "perplexity", questionId: "q1", route: "api" }], asks: { chatgpt: asks("chatgpt"), perplexity: asks("perplexity") } });
  assert.deepStrictEqual(result.needsLook, [{ surface: "chatgpt", reason: r.reason }]);
  assert.ok(result.checkedAny);
  // A key saved under another encryption key is said apart from none at all.
  assert.match((await setup(() => { throw new Error("asked"); }, { enc: crypto.randomBytes(32).toString("base64") })("chatgpt", ["q1"])).reason, /can't be read/);
});

test("a 429 or a 5xx is tried once more, no more than that, and the reason is stored", async () => {
  let ask = setup((c, n) => (n === 1 ? reply(429, { error: { code: "rate_limit_exceeded" } }, { "retry-after": "2" }) : reply(200, gpt("x"))));
  assert.strictEqual((await ask("chatgpt", ["q1"])).recorded.length, 1);
  assert.deepStrictEqual([calls.length, waits, asks("chatgpt").requests], [2, [2000], 2]);
  ask = setup(() => reply(503, "down"));
  const r = await ask("chatgpt", ["q1", "q2"]);
  assert.deepStrictEqual([calls.length, r.stop, r.notAnswered[0]], [4, false, { questionId: "q1", reason: "HTTP 503 from api.openai.com" }]);
  assert.deepStrictEqual([asks("chatgpt").failed.q2, rowsOf().length], ["HTTP 503 from api.openai.com", 0]);
  const qs = ["q1", "q2"].map((id) => ({ id, industry: "retail-media", active: true }));
  const e = weekly.runResult({ card: { weeklyCheck: { startedAt: NOW } }, questions: qs, checks: [], asks: { chatgpt: asks("chatgpt") } }).engines[0];
  assert.strictEqual(e.reason, "HTTP 503 from api.openai.com (2 questions)");
  // A wait the engine asks for is bounded.
  ask = setup((c, n) => (n === 1 ? reply(429, {}, { "retry-after": "3600" }) : reply(200, gpt("x"))));
  await ask("chatgpt", ["q1"]);
  assert.deepStrictEqual(waits, [10000]);
});

test("a refused key or a used-up account stops the engine after one try, and a provider that quotes the key back is not passed on", async () => {
  const quoted = `Incorrect API key provided: ${KEYS.openai}. Authorization: Bearer ${KEYS.openai}`;
  let ask = setup(() => reply(401, { error: { message: quoted, code: "invalid_api_key" } }));
  let r = await ask("chatgpt", ["q1"]);
  assert.deepStrictEqual([calls.length, r.stop, r.reason], [1, true, "HTTP 401 from api.openai.com (invalid_api_key). The key was refused: check it in Settings → Integrations & MCP"]);
  ask = setup(() => reply(401, { error: { message: quoted, code: KEYS.openai, type: quoted } }));
  assert.strictEqual((await ask("chatgpt", ["q1"])).stop, true);
  ask = setup(() => reply(429, { error: { code: "insufficient_quota", message: quoted } }));
  r = await ask("chatgpt", ["q1"]);
  assert.deepStrictEqual([calls.length, r.stop, r.reason], [1, true, "HTTP 429 from api.openai.com (insufficient_quota)"]);
});

test("a timeout, a host that cannot be reached, an unreadable, empty or cut-short reply: not answered, never a row", async () => {
  const cases = [
    [() => { throw Object.assign(new Error(`x ${KEYS.openai}`), { name: "TimeoutError" }); }, "no answer from api.openai.com within 90 seconds"],
    [() => { throw new TypeError(`fetch failed ${KEYS.openai}`); }, "api.openai.com could not be reached"],
    [() => reply(200, "<html>"), "the reply from api.openai.com could not be read"],
    [() => reply(200, gpt("")), "api.openai.com gave no answer"],
    [() => reply(200, gpt("half", { status: "incomplete" })), "the answer from api.openai.com was not completed"],
    [() => reply(200, gpt("x", { model: "" })), "the reply from api.openai.com names no model"],
  ];
  for (const [answer, reason] of cases) {
    const r = await setup(answer)("chatgpt", ["q1"]);
    assert.deepStrictEqual([r.notAnswered, r.stop, rowsOf().length, calls.length], [[{ questionId: "q1", reason }], false, 0, 1]);
  }
  const r = await setup(() => reply(200, gpt("x")))("chatgpt", ["odd"]);
  assert.match(r.notAnswered[0].reason, /"Atlantis" is not a country name/);
  assert.strictEqual(calls.length, 0);
});

test("a question already recorded is not asked again, and one answered later leaves the list of failures", async () => {
  let down = true;
  const ask = setup((c) => (down && c.body.input === "Question q2?" ? reply(500, {}) : reply(200, gpt("x"))));
  assert.deepStrictEqual((await ask("chatgpt", ["q1", "q2"])).notAnswered.map((x) => x.questionId), ["q2"]);
  down = false; calls.length = 0;
  const r = await ask("chatgpt", ["q1", "q2", "q2"]);
  assert.deepStrictEqual([calls.length, r.alreadyRecorded, r.recorded.map((x) => x.row.questionId), asks("chatgpt").failed], [1, ["q1"], ["q2"], {}]);
  assert.deepStrictEqual((await ask("chatgpt", ["q1"])).alreadyRecorded, ["q1"]);
  assert.strictEqual(calls.length, 1);
});

test("bounds: the date, the questions, five a call, and the limit of requests a run", async () => {
  const ask = setup(() => reply(200, gpt("x")));
  assert.match((await ask("chatgpt", ["q1"], "2026-12-27")).error, /today or yesterday in Sydney/);
  assert.match((await ask("chatgpt", ["q1"], "2026-12-30")).error, /today or yesterday/);
  assert.match((await ask("copilot", ["q1"])).error, /surface is one of chatgpt, perplexity/);
  for (const ids of [["off"], ["old"], ["nope"]]) assert.match((await ask("chatgpt", ids)).error, /Not an active question/);
  assert.match((await ask("chatgpt", [])).error, /1 to 5/);
  assert.match((await ask("chatgpt", ["q1", "q2", "q3", "q4", "q5", "q6"])).error, /1 to 5/);
  assert.deepStrictEqual([calls.length, ASK_MAX], [0, 5]);
  assert.strictEqual((await ask("chatgpt", ["q1"], "2026-12-28")).recorded.length, 1, "a run that began before midnight keeps its date");
  db.state.visibilityEngineAsks = { [`${DAY}_chatgpt`]: { requests: ASK_CAP - 3 } };
  calls.length = 0;
  const two = await Promise.all([ask("chatgpt", ["q1"]), ask("chatgpt", ["q2"])]);
  assert.deepStrictEqual([calls.length, two.map((r) => r.stop)], [1, [false, true]], "two calls at once cannot both take the last places");
  assert.match(two[1].reason, /limit of 200 requests to ChatGPT/);
});

(async () => {
  const real = { log: console.log, warn: console.warn, error: console.error };
  let failed = 0;
  for (const [name, fn] of tests) {
    Object.assign(console, { log: printed, warn: printed, error: printed });
    let err = null;
    try { await fn(); } catch (e) { err = e; }
    Object.assign(console, real);
    if (err) { failed++; console.log(`  FAIL ${name}\n       ${err.stack}`); } else console.log(`  ok  ${name}`);
  }
  console.log(failed ? `visibility-engines: ${failed} failed` : `visibility-engines: all ${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
