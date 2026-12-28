"use strict";

// A location's schedules (docs/SCHEDULE-CONTRACT.md): the same contract tests run on both providers, this app's store and
// the mock Personalisation Hub Core, then the API, checked against docs/schedules.openapi.json. PS_TEST_STORE runs it all
// on another store (aws/test/ runs it on the DynamoDB one).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createConfigApi } = require("../src/api");
const { createMemoryStore } = require("../src/adapters/memory-store");
const { createMemoryBlobs } = require("../src/adapters/blobs");
const { createStaticAuth } = require("../src/adapters/auth");
const { normaliseSchedule, MODES, REPEATS, LIMITS } = require("../src/schedules/contract");
const { toPhCore, fromPhCore } = require("../src/schedules/ph-core-adapter");
const SPEC = require("../../../docs/schedules.openapi.json");

const evaluator = () => import(path.join("file://", __dirname, "../../js/schedule.js"));
const LUNCH = { name: "Weekday lunch 12-2", mode: "time-range", timeRange: { from: "12:00", to: "14:00" }, start: { date: "2026-11-02", time: "00:00" }, end: { date: "2027-06-30", time: "23:59" }, repeat: "weekdays" };
const HOURS = { ...LUNCH, name: "While open", mode: "opening-hours", timeRange: null, repeat: "daily" };

async function setup({ phCore = "mock" } = {}) {
  const store = process.env.PS_TEST_STORE ? require(process.env.PS_TEST_STORE).createTestStore() : createMemoryStore();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 10, 21, 0, 0, tick++)).toISOString();
  const api = createConfigApi({
    store, blobs: createMemoryBlobs(), now, phCoreSchedules: phCore,
    auth: createStaticAuth({
      hq: { uid: "u-hq", email: "hq@example.com", admin: true },
      ocean: { uid: "u-ocean", email: "ocean@example.com", admin: false, stores: ["VIC-MP-004"] },
    }),
  });
  const call = (method, p, { as = "hq", body, headers = {} } = {}) =>
    api.handle({ method, path: p, query: {}, headers: { ...headers, ...(as ? { authorization: `Bearer ${as}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : Buffer.from(JSON.stringify(body)) });
  const made = async (p, body) => {
    const r = await call("POST", p, { body });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  const colours = { primary: "#0A7D5A", accent: "#f2a900" };
  const ocean = await made("/api/admin/pharmacies", { storeCode: "VIC-MP-004", name: "Ocean Grove", colours });
  const other = await made("/api/admin/pharmacies", { storeCode: "VIC-MP-001", name: "Beaumaris", colours });
  const own = await made("/api/admin/promotions", { name: "Lunch", promoId: "lunch", templateId: "builtin-promotion-scenes" });
  const morning = await made("/api/admin/promotions", { name: "Morning", promoId: "morning", templateId: "builtin-promotion-scenes" });
  const at = (ph = ocean, t = own) => `/api/admin/pharmacies/${ph.id}/templates/${t.id}/schedules`;
  const audit = async (entity) => (await call("GET", "/api/admin/audit")).body.filter((e) => e.entity === entity);
  const screen = async (code = "VIC-MP-004") => (await call("GET", `/api/screens/${code}`, { as: null })).body.promotions;
  return { api, store, call, ocean, other, own, morning, at, audit, screen };
}
const code = (r) => r.body.error && r.body.error.code;

// ── the OpenAPI file ─────────────────────────────────────────────────────────
// Enough of JSON Schema for this file, so the check needs no install. Unknown keywords fail, so it cannot pass by
// skipping one.
const KNOWN = new Set(["$ref", "type", "enum", "const", "pattern", "format", "minLength", "maxLength", "minimum", "maxItems", "items", "required", "properties", "additionalProperties", "oneOf", "description", "example", "default"]);
const deref = (s) => (s.$ref ? s.$ref.slice(2).split("/").reduce((o, k) => (assert.ok(o[k], s.$ref), o[k]), SPEC) : s);
const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
function problems(schema, v, at = "$") {
  const s = deref(schema), out = [];
  for (const k of Object.keys(s)) assert.ok(KNOWN.has(k), `${at}: unchecked keyword ${k}`);
  if (s.oneOf) { if (s.oneOf.filter((x) => !problems(x, v, at).length).length !== 1) out.push(`${at}: oneOf`); return out; }
  const t = typeOf(v);
  if (s.type && ![].concat(s.type).includes(t)) return [`${at}: ${t}, not ${s.type}`];
  if (s.enum && !s.enum.includes(v)) out.push(`${at}: enum`);
  if ("const" in s && s.const !== v) out.push(`${at}: const`);
  if (t === "string") {
    if (s.pattern && !new RegExp(s.pattern).test(v)) out.push(`${at}: pattern`);
    if (s.format === "date-time" && new Date(v).toISOString() !== v) out.push(`${at}: date-time`);
    if (v.length < (s.minLength || 0) || v.length > (s.maxLength ?? Infinity)) out.push(`${at}: length`);
  }
  if (t === "integer" && v < (s.minimum ?? -Infinity)) out.push(`${at}: minimum`);
  if (t === "array") { if (v.length > (s.maxItems ?? Infinity)) out.push(`${at}: maxItems`); v.forEach((x, i) => out.push(...problems(s.items, x, `${at}[${i}]`))); }
  if (t === "object") {
    for (const k of s.required || []) if (!(k in v)) out.push(`${at}.${k}: missing`);
    for (const [k, x] of Object.entries(v)) {
      if (s.properties && s.properties[k]) out.push(...problems(s.properties[k], x, `${at}.${k}`));
      else if (s.additionalProperties === false) out.push(`${at}.${k}: not in the contract`);
    }
  }
  return out;
}
/** The response is one the OpenAPI file has for this operation, and its body fits. */
function conforms(operationId, res) {
  const op = Object.values(SPEC.paths).flatMap((p) => Object.values(p)).find((o) => o.operationId === operationId);
  assert.ok(op, operationId);
  assert.ok(op.responses[res.status], `${operationId}: ${res.status} is not documented`);
  assert.deepEqual(problems(deref(op.responses[res.status]).content["application/json"].schema, res.body), [], `${operationId} ${res.status}`);
  return res;
}

test("the OpenAPI file: every reference resolves, ids are unique, path parameters are declared, examples fit, and its lists are the code's", () => {
  assert.match(SPEC.openapi, /^3\.1\./);
  let refs = 0;
  (function walk(o) {
    if (!o || typeof o !== "object") return;
    if (o.$ref) { deref(o); refs++; }
    Object.values(o).forEach(walk);
  })(SPEC);
  assert.ok(refs > 30);
  const ids = [];
  for (const [p, item] of Object.entries(SPEC.paths)) {
    const declared = item.parameters.map((x) => deref(x).name).sort();
    assert.deepEqual(declared, [...p.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), p);
    for (const [method, op] of Object.entries(item)) {
      if (method === "parameters") continue;
      ids.push(op.operationId);
      const b = op.requestBody && op.requestBody.content["application/json"];
      if (b) assert.deepEqual(problems(b.schema, b.example), [], `${op.operationId} example`);
    }
  }
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(SPEC.components.schemas.Mode.enum, [...MODES]);
  assert.deepEqual(SPEC.components.schemas.Repeat.enum, [...REPEATS]);
  assert.equal(SPEC.components.schemas.ScheduleSet.properties.schedules.maxItems, LIMITS.perTemplate);
});

test("the editor offers exactly the contract's modes and repeat options", async () => {
  const { SCHEDULE_MODES, SCHEDULE_REPEATS } = await evaluator();
  assert.deepEqual(SCHEDULE_MODES.map((m) => m.id), [...MODES]);
  assert.deepEqual(SCHEDULE_REPEATS.map((r) => r.id), [...REPEATS]);
});

// ── the contract, on both providers ──────────────────────────────────────────
for (const id of ["app", "ph-core"]) {
  test(`provider ${id}: add, change, delete, versions, limits and hand-over keep the contract`, async () => {
    const { api, ocean, own } = await setup();
    const p = api.schedules.providers[id];
    const actor = { uid: "u-hq", admin: true };
    const ref = { pharmacyId: ocean.id, storeCode: ocean.storeCode, templateId: own.id };
    const fits = (s) => assert.deepEqual(problems({ $ref: "#/components/schemas/Schedule" }, s), []);
    assert.equal(p.id, id);
    assert.deepEqual(await p.list(ref), []);

    const a = await p.create(actor, ref, normaliseSchedule({ ...LUNCH, touchPoint: "signage", playlists: ["front", "queue"] }));
    const b = await p.create(actor, ref, normaliseSchedule(HOURS));
    fits(a); fits(b);
    assert.equal(a.version, 1);
    assert.deepEqual(await p.list(ref), [a, b]);
    assert.deepEqual(await p.list({ ...ref, templateId: "another" }), []);

    const a2 = await p.update(actor, ref, a.id, normaliseSchedule({ ...LUNCH, name: "Lunch" }), 1);
    fits(a2);
    assert.deepEqual([a2.id, a2.name, a2.version, a2.createdAt, a2.touchPoint], [a.id, "Lunch", 2, a.createdAt, null]);
    assert.ok(a2.updatedAt > a.updatedAt);
    await assert.rejects(p.update(actor, ref, a.id, normaliseSchedule(LUNCH), 1), { status: 409, code: "version-conflict" });
    await assert.rejects(p.update(actor, ref, "nope", normaliseSchedule(LUNCH)), { status: 404, code: "not-found" });
    await assert.rejects(p.remove(actor, ref, a.id, 1), { status: 409, code: "version-conflict" });
    assert.deepEqual(await p.list(ref), [a2, b], "a refused change leaves everything as it was");

    assert.deepEqual(await p.remove(actor, ref, a.id, 2), { id: a.id, deleted: true });
    await assert.rejects(p.remove(actor, ref, a.id), { status: 404, code: "not-found" });
    assert.deepEqual(await p.list(ref), [b]);

    const many = Array.from({ length: LIMITS.perTemplate }, (_, i) => ({ ...b, id: `s${i}`, version: i + 1 }));
    await p.replaceAll(actor, ref, many);
    assert.deepEqual(await p.list(ref), many, "taken as they are, ids and versions kept");
    await assert.rejects(p.create(actor, ref, normaliseSchedule(LUNCH)), { status: 409, code: "too-many-schedules" });
  });

  test(`provider ${id}: its schedules evaluate the same`, async () => {
    const { evaluateSchedules, storeInstant } = await evaluator();
    const { api, ocean, own } = await setup();
    const ref = { pharmacyId: ocean.id, storeCode: ocean.storeCode, templateId: own.id };
    await api.schedules.providers[id].create({ uid: "u" }, ref, normaliseSchedule(LUNCH));
    const list = await api.schedules.providers[id].list(ref);
    const tz = "Australia/Melbourne";
    const at = (d, h, m = 0) => evaluateSchedules(list, { tz, sessions: [], special: [] }, storeInstant(tz, d, h * 60 + m)).state;
    assert.deepEqual([at("2026-11-10", 12, 30), at("2026-11-10", 11), at("2026-11-15", 12, 30), at("2027-07-01", 12, 30)], ["live", "scheduled", "scheduled", "ended"]);
  });
}

test("the PH Core adapter: every mode and repeat option goes there and back; one it does not know is refused, not guessed", () => {
  for (const mode of MODES) {
    for (const repeat of REPEATS) {
      const s = { id: "x", ...normaliseSchedule({ ...LUNCH, mode, repeat, playlists: ["p1"] }), version: 3, createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-02T00:00:00.000Z" };
      assert.deepEqual(fromPhCore(toPhCore(s)), s);
    }
  }
  const r = toPhCore({ id: "x", ...normaliseSchedule(LUNCH), version: 1, createdAt: "a", updatedAt: "a" });
  assert.throws(() => fromPhCore({ ...r, "Repeat Option": "Monthly" }), /unknown Repeat Option/);
  assert.throws(() => fromPhCore({ ...r, Mode: "Lunar" }), /unknown Mode/);
});

// ── validation ───────────────────────────────────────────────────────────────
test("a schedule that cannot be right is refused with a clear message for each field", async () => {
  const { call, at } = await setup();
  const post = async (over) => {
    const r = conforms("createSchedule", await call("POST", at(), { body: { ...LUNCH, ...over } }));
    return r.status === 201 ? null : [r.status, code(r), r.body.error.details.map((d) => d.field).join(","), r.body.error.message];
  };
  assert.deepEqual(await post({ name: "  " }), [400, "invalid-schedule", "name", "Enter a name for the schedule."]);
  assert.deepEqual(await post({ end: { date: "2026-11-01", time: "10:00" } }), [400, "invalid-schedule", "end.date", "The end must be after the start."]);
  assert.deepEqual(await post({ end: LUNCH.start }), [400, "invalid-schedule", "end.date", "The end must be after the start."]);
  assert.equal((await post({ start: { date: "2026-02-30", time: "00:00" } }))[2], "start.date");
  assert.equal((await post({ end: null }))[2], "end.date,end.time");
  assert.equal((await post({ timeRange: null }))[2], "timeRange.from,timeRange.to");
  assert.equal((await post({ timeRange: { from: "12:00", to: "12:00" } }))[2], "timeRange.to");
  assert.equal((await post({ timeRange: { from: "25:00", to: "12:00" } }))[2], "timeRange.from");
  assert.equal((await post({ mode: "lunar" }))[2], "mode");
  assert.equal((await post({ repeat: "monthly" }))[2], "repeat");
  assert.equal((await post({ touchPoint: "a b", playlists: "front" }))[2], "touchPoint,playlists");
  assert.equal((await post({ name: "", repeat: "", end: { date: "", time: "" } }))[2], "name,end.date,end.time,repeat", "every problem at once");
  // Monday to Friday, weekends only; and a one-off lunch on a day that starts after it.
  const week = { start: { date: "2026-11-09", time: "00:00" }, end: { date: "2026-11-13", time: "23:59" } };
  assert.match((await post({ ...week, repeat: "weekends" }))[3], /never play/);
  assert.match((await post({ start: { date: "2026-11-09", time: "15:00" }, repeat: "none" }))[3], /never play/);
  assert.equal(await post({ ...week, repeat: "weekdays" }), null);
  assert.equal(await post({ timeRange: { from: "22:00", to: "02:00" } }), null, "overnight is allowed");
  for (const body of [[], "x", null]) assert.equal((await call("POST", at(), { body })).status, 400);
  assert.equal((await call("GET", at())).body.count, 2, "only the good ones are stored");
});

// ── the API ──────────────────────────────────────────────────────────────────
test("the API follows the contract, tells the screens, and is audit-logged", async () => {
  const { call, at, audit, screen, ocean, own } = await setup();
  const empty = conforms("listSchedules", await call("GET", at(), { as: "ocean" })).body;
  assert.deepEqual([empty.count, empty.managedBy, empty.readOnly, empty.storeCode], [0, "app", false, "VIC-MP-004"]);
  assert.equal("schedules" in (await screen()).lunch, false, "none: the promotion plays whenever its campaign does");

  const s = conforms("createSchedule", await call("POST", at(), { as: "ocean", body: { ...LUNCH, id: "mine", version: 9, extra: 1 } })).body;
  assert.notEqual(s.id, "mine");
  assert.equal(s.version, 1);
  assert.deepEqual(conforms("getSchedule", await call("GET", `${at()}/${s.id}`)).body, s);
  // The public config carries what the screen needs, and neither the name nor who set it.
  assert.deepEqual((await screen()).lunch.schedules, [{ id: s.id, mode: "time-range", timeRange: LUNCH.timeRange, start: LUNCH.start, end: LUNCH.end, repeat: "weekdays" }]);
  assert.equal("schedules" in (await screen("VIC-MP-001")).lunch, false, "another location's screens are untouched");

  const put = conforms("updateSchedule", await call("PUT", `${at()}/${s.id}`, { as: "ocean", body: { ...LUNCH, name: "Lunch" }, headers: { "if-match": '"1"' } }));
  assert.equal(put.body.version, 2);
  assert.equal(code(conforms("updateSchedule", await call("PUT", `${at()}/${s.id}`, { body: LUNCH, headers: { "if-match": '"1"' } }))), "version-conflict");
  conforms("deleteSchedule", await call("DELETE", `${at()}/${s.id}`, { as: "ocean" }));
  assert.equal(code(conforms("getSchedule", await call("GET", `${at()}/${s.id}`))), "not-found");
  assert.equal("schedules" in (await screen()).lunch, false);

  const log = (await audit("schedule")).reverse();
  assert.deepEqual(log.map((e) => [e.action, e.entityId, e.actorUid, e.pharmacyId, e.storeCode, e.templateId]), ["create", "update", "delete"].map((a) => [a, s.id, "u-ocean", ocean.id, "VIC-MP-004", own.id]));
  assert.deepEqual(log[1].changedFields, ["name"]);
});

test("a store user can read and change only their own location's schedules", async () => {
  const { call, at, other, own, audit } = await setup();
  const s = (await call("POST", at(other), { body: LUNCH })).body;
  const as = "ocean";
  for (const [op, m, p, body] of [["listSchedules", "GET", at(other)], ["createSchedule", "POST", at(other), LUNCH], ["getSchedule", "GET", `${at(other)}/${s.id}`], ["updateSchedule", "PUT", `${at(other)}/${s.id}`, LUNCH], ["deleteSchedule", "DELETE", `${at(other)}/${s.id}`],
    // Who manages them is an administrator's choice, for one's own location too.
    ["setSchedulesManager", "PUT", `${at()}-manager`, { managedBy: "ph-core" }]]) {
    assert.equal(conforms(op, await call(m, p, { as, body })).status, 403, op);
  }
  // A location that does not exist answers the same, so ids cannot be probed.
  assert.equal((await call("GET", at({ id: "nope" }, own), { as })).status, 403);
  assert.deepEqual((await call("GET", at(other))).body.schedules, [s]);
  assert.equal((await audit("schedule")).length, 1);
  assert.equal(conforms("listSchedules", await call("GET", at(), { as: null })).status, 401);
});

test("standard promotions and day templates have no schedules here; unknown templates are 404", async () => {
  const { call, at, ocean, morning, screen } = await setup();
  const r = conforms("createSchedule", await call("POST", at(ocean, morning), { body: LUNCH }));
  assert.deepEqual([r.status, code(r)], [409, "schedules-not-supported"]);
  const xmas = (await call("POST", "/api/admin/promotions", { body: { name: "Christmas", promoId: "christmas", templateId: "builtin-occasion-christmas" } })).body;
  assert.equal(code(await call("GET", at(ocean, xmas))), "schedules-not-supported");
  assert.equal(conforms("listSchedules", await call("GET", at(ocean, { id: "nope" }))).status, 404);
  assert.equal("schedules" in (await screen()).morning, false);
});

test("handed to the mock PH Core: the same schedules, read-only, and back again", async () => {
  const { evaluateSchedules } = await evaluator();
  const { call, at, audit, screen } = await setup();
  const made = [(await call("POST", at(), { body: LUNCH })).body, (await call("POST", at(), { body: HOURS })).body];
  const before = (await call("GET", at())).body;
  assert.deepEqual(before.managers, ["app", "ph-core"]);

  const over = conforms("setSchedulesManager", await call("PUT", `${at()}-manager`, { body: { managedBy: "ph-core" } })).body;
  assert.deepEqual([over.managedBy, over.readOnly], ["ph-core", true]);
  const read = conforms("listSchedules", await call("GET", at(), { as: "ocean" })).body;
  assert.deepEqual(read.schedules, made);
  for (const t of ["2026-11-10T01:30:00Z", "2026-11-15T01:30:00Z"]) {
    const st = { tz: "Australia/Melbourne", sessions: [], special: [] };
    assert.deepEqual(evaluateSchedules(read.schedules, st, new Date(t)), evaluateSchedules(before.schedules, st, new Date(t)));
  }
  for (const [op, m, p, body] of [["createSchedule", "POST", at(), LUNCH], ["updateSchedule", "PUT", `${at()}/${made[0].id}`, LUNCH], ["deleteSchedule", "DELETE", `${at()}/${made[0].id}`]]) {
    const r = conforms(op, await call(m, p, { body }));
    assert.deepEqual([r.status, code(r)], [409, "managed-in-personalisation-hub"], op);
  }
  // PH Core restricts its own campaign, so the screen gets no copy to restrict it by a second time.
  assert.equal((await screen()).lunch.schedulesManagedBy, "ph-core");
  assert.equal("schedules" in (await screen()).lunch, false);

  const back = (await call("PUT", `${at()}-manager`, { body: { managedBy: "app" } })).body;
  assert.deepEqual([back.managedBy, back.readOnly, back.schedules], ["app", false, made]);
  assert.equal((await screen()).lunch.schedules.length, 2);
  assert.equal((await call("DELETE", `${at()}/${made[0].id}`)).status, 200);
  assert.deepEqual((await audit("schedule-set")).map((e) => `${e.before.managedBy}>${e.after.managedBy}`).reverse(), ["app>ph-core", "ph-core>app"]);
  assert.equal((await call("PUT", `${at()}-manager`, { body: { managedBy: "someone" } })).status, 400);
});

test("the mock PH Core is off by default", async () => {
  const { call, at, api } = await setup({ phCore: "" });
  assert.deepEqual(Object.keys(api.schedules.providers), ["app"]);
  assert.deepEqual((await call("GET", at())).body.managers, ["app"]);
  const r = conforms("setSchedulesManager", await call("PUT", `${at()}-manager`, { body: { managedBy: "ph-core" } }));
  assert.deepEqual([r.status, code(r)], [503, "ph-core-unavailable"]);
  assert.equal((await call("GET", at())).body.managedBy, "app");
});

test("schedules go with a deleted promotion or pharmacy", async () => {
  const { call, at, own, other, ocean, store } = await setup();
  await call("POST", at(), { body: LUNCH });
  await call("POST", at(other), { body: LUNCH });
  assert.equal((await store.list("scheduleSets")).length, 2);
  assert.equal((await call("DELETE", `/api/admin/pharmacies/${ocean.id}`)).status, 200);
  assert.deepEqual((await store.list("scheduleSets")).map((x) => x.pharmacyId), [other.id]);
  assert.equal((await call("DELETE", `/api/admin/promotions/${own.id}`)).status, 200);
  assert.deepEqual(await store.list("scheduleSets"), []);
});
