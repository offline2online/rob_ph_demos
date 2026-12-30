"use strict";

// Store users: a Personalisation Hub Retail Admin session carries the store
// codes it may edit (ph-proxy/src/ph-session.js). The config API must hold
// them to their own pharmacies' overrides, whatever the browser sends.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createConfigApi } = require("../src/api");
const { createMemoryStore } = require("../src/adapters/memory-store");
const { createMemoryBlobs } = require("../src/adapters/blobs");
const { createStaticAuth, actorFromClaims } = require("../src/adapters/auth");

const COLOURS = { primary: "#0A7D5A", accent: "#f2a900" };

async function setup() {
  let tick = 0;
  const api = createConfigApi({
    store: process.env.PS_TEST_STORE ? require(process.env.PS_TEST_STORE).createTestStore() : createMemoryStore(),
    blobs: createMemoryBlobs(),
    auth: createStaticAuth({
      hq: { uid: "ph-hq-1", admin: true },
      ocean: { uid: "ph-store-7", admin: false, stores: ["VIC-MP-004"] },
      nobody: { uid: "ph-store-9", admin: false, stores: [] },
    }),
    now: () => new Date(Date.UTC(2026, 10, 21, 0, 0, tick++)).toISOString(),
  });
  const call = (method, path, { as = "hq", body, headers = {} } = {}) => {
    const h = { ...headers, authorization: `Bearer ${as}` };
    let buf;
    if (Buffer.isBuffer(body)) buf = body;
    else if (body !== undefined) {
      buf = Buffer.from(JSON.stringify(body));
      h["content-type"] = h["content-type"] || "application/json";
    }
    return api.handle({ method, path, headers: h, query: {}, body: buf });
  };
  const ocean = (await call("POST", "/api/admin/pharmacies", { body: { storeCode: "VIC-MP-004", name: "Ocean Grove Terrace Pharmacy", colours: COLOURS } })).body;
  const other = (await call("POST", "/api/admin/pharmacies", { body: { storeCode: "VIC-MP-001", name: "Beaumaris Pharmacy", colours: COLOURS } })).body;
  const promo = (await call("POST", "/api/admin/promotions", { body: { name: "Morning", promoId: "morning", templateId: "builtin-promotion-scenes" } })).body;
  return { call, ocean, other, promo };
}

test("a store user sees only their own pharmacy", async () => {
  const { call, ocean, other } = await setup();
  const me = await call("GET", "/api/admin/me", { as: "ocean" });
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.stores, ["VIC-MP-004"]);
  assert.equal(me.body.admin, false);

  const list = await call("GET", "/api/admin/pharmacies", { as: "ocean" });
  assert.deepEqual(list.body.map((p) => p.storeCode), ["VIC-MP-004"]);
  assert.equal((await call("GET", `/api/admin/pharmacies/${ocean.id}`, { as: "ocean" })).status, 200);
  assert.equal((await call("GET", `/api/admin/pharmacies/${other.id}`, { as: "ocean" })).status, 403);
  // Same answer for an id that does not exist, so ids cannot be probed.
  assert.equal((await call("GET", "/api/admin/pharmacies/nope", { as: "ocean" })).status, 403);
  // What the editor needs to draw the page.
  for (const p of ["promotions", "templates", "services"]) assert.equal((await call("GET", `/api/admin/${p}`, { as: "ocean" })).status, 200, p);
});

test("a store user edits only their own overrides; Restore to default works for their store", async () => {
  const { call, ocean, other, promo } = await setup();
  const content = { greeting: "Open late on Thursdays" };
  const own = await call("PUT", `/api/admin/pharmacies/${ocean.id}/content/${promo.id}`, { as: "ocean", body: content });
  assert.equal(own.status, 200);
  const detach = await call("PATCH", `/api/admin/pharmacies/${ocean.id}`, { as: "ocean", body: { detached: { [promo.id]: ["greeting"] } } });
  assert.equal(detach.status, 200);
  // Restore to default: content back to nothing, nothing detached.
  assert.equal((await call("PUT", `/api/admin/pharmacies/${ocean.id}/content/${promo.id}`, { as: "ocean", body: {} })).status, 200);
  const restored = await call("PATCH", `/api/admin/pharmacies/${ocean.id}`, { as: "ocean", body: { detached: {} } });
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.body.detached || {}, {});

  // Another store: refused, and nothing changed.
  assert.equal((await call("PUT", `/api/admin/pharmacies/${other.id}/content/${promo.id}`, { as: "ocean", body: content })).status, 403);
  assert.equal((await call("PATCH", `/api/admin/pharmacies/${other.id}`, { as: "ocean", body: { detached: {} } })).status, 403);
  const untouched = (await call("GET", `/api/admin/pharmacies/${other.id}`)).body;
  assert.equal(untouched.version, other.version);
});

test("a store user cannot change pharmacy details, the master, or anything an administrator owns", async () => {
  const { call, ocean, promo } = await setup();
  for (const body of [{ name: "Renamed" }, { storeCode: "VIC-MP-001" }, { colours: { primary: "#000000" } }, { tokens: { Phone: "1" } }, { detached: {}, name: "Renamed" }]) {
    assert.equal((await call("PATCH", `/api/admin/pharmacies/${ocean.id}`, { as: "ocean", body })).status, 403, JSON.stringify(body));
  }
  const refused = [
    ["PUT", `/api/admin/pharmacies/${ocean.id}`, { name: "x" }],
    ["DELETE", `/api/admin/pharmacies/${ocean.id}`],
    ["POST", "/api/admin/pharmacies", { storeCode: "VIC-MP-009", name: "New", colours: COLOURS }],
    ["PATCH", `/api/admin/promotions/${promo.id}`, { master: {} }],
    ["POST", "/api/admin/promotions", { name: "x", promoId: "x", templateId: "builtin-promotion-scenes" }],
    ["DELETE", `/api/admin/promotions/${promo.id}`],
    ["PATCH", "/api/admin/templates/builtin-promotion-scenes", { name: "x" }],
    ["POST", "/api/admin/templates/builtin-promotion-scenes/clone", {}],
    ["POST", "/api/admin/services", { name: "x" }],
    ["GET", "/api/admin/audit"],
  ];
  for (const [method, path, body] of refused) assert.equal((await call(method, path, { as: "ocean", body })).status, 403, `${method} ${path}`);
  assert.equal((await call("GET", `/api/admin/pharmacies/${ocean.id}`)).body.name, "Ocean Grove Terrace Pharmacy");
});

test("a store user fills in its own settings; head office and the store edit the same fields, and the last save wins", async () => {
  const { call, ocean, other } = await setup();
  const path = (ph) => `/api/admin/pharmacies/${ph.id}/details`, get = async () => (await call("GET", `/api/admin/pharmacies/${ocean.id}`)).body;
  const hours = { mon: { open: "08:30", close: "19:00" }, sat: { open: "09:00", close: "13:00" } };
  const filled = await call("PUT", path(ocean), { as: "ocean", body: { suburb: " Ocean Grove ", state: "Victoria", address: "The Terrace", phone: "03 5255 1331", hours, primary: "#1A2C76" } });
  assert.equal(filled.status, 200, JSON.stringify(filled.body));
  assert.deepEqual((await get()).details, { address: "The Terrace", suburb: "Ocean Grove", state: "Victoria", phone: "03 5255 1331", hours });
  assert.deepEqual((await get()).colours, { primary: "#1a2c76", accent: COLOURS.accent }, "only what was sent changes");
  // Head office saves one field from a page opened before that: no version to be refused on, and the rest stays.
  const hq = await call("PUT", path(ocean), { body: { phone: "03 5255 0000", suburb: "Ocean Grove" }, headers: { "if-match": '"1"' } });
  assert.equal(hq.status, 200);
  const { saved, details } = await get();
  assert.equal(details.phone, "03 5255 0000");
  assert.deepEqual(Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, v.by])), { name: "hq", accent: "hq", primary: "store", suburb: "store", state: "store", address: "store", phone: "hq", hours: "store" }, "a field sent with the value it had is not a new save");
  assert.ok(saved.phone.at > saved.suburb.at);
  // Either side can clear a field, the name too; saving what is there already writes nothing.
  assert.equal((await call("PUT", path(ocean), { body: { name: "", address: "" } })).status, 200);
  const cleared = await get();
  assert.equal(cleared.name, "");
  assert.ok(!("address" in cleared.details));
  assert.equal((await call("PUT", path(ocean), { as: "ocean", body: { name: "", suburb: "Ocean Grove" } })).body.version, cleared.version);
  // A record with no name can still be edited everywhere else.
  assert.equal((await call("PATCH", `/api/admin/pharmacies/${ocean.id}`, { as: "ocean", body: { businessType: "dentist" } })).status, 200);
  assert.equal((await call("PATCH", `/api/admin/pharmacies/${ocean.id}`, { body: { name: "" } })).status, 400);

  // Another store's: refused, and untouched. Its logo too.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const logo = (ph) => ["PUT", `/api/admin/pharmacies/${ph.id}/logo`, { as: "ocean", body: png, headers: { "content-type": "image/png" } }];
  assert.equal((await call("PUT", path(other), { as: "ocean", body: { suburb: "Mine" } })).status, 403);
  assert.equal((await call(...logo(other))).status, 403);
  assert.equal((await call("DELETE", `/api/admin/pharmacies/${other.id}/logo`, { as: "ocean" })).status, 403);
  assert.equal((await call("PUT", path({ id: "nope" }), { as: "ocean", body: { suburb: "x" } })).status, 403);
  assert.equal((await call("PUT", path(ocean), { as: "nobody", body: { suburb: "x" } })).status, 403);
  assert.equal((await call("GET", `/api/admin/pharmacies/${other.id}`)).body.version, other.version);
  const own = await call(...logo(ocean));
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.equal(own.body.saved.logo.by, "store");
  assert.equal((await call("DELETE", `/api/admin/pharmacies/${ocean.id}/logo`)).body.saved.logo.by, "hq");
});

test("settings: checked, and never sent to a screen", async () => {
  const { call, ocean } = await setup();
  const put = (body) => call("PUT", `/api/admin/pharmacies/${ocean.id}/details`, { body });
  for (const body of [{ storeCode: "VIC-MP-001" }, { logo: null }, { saved: {} }, { state: "Vic" }, { primary: "" }, { suburb: 3 }, { phone: "1".repeat(41) }, { hours: "9-5" }, { hours: { monday: {} } }, { hours: { mon: { open: "9:00", close: "17:00" } } }, { hours: { mon: { open: "09:00" } } }, []]) {
    assert.equal((await put(body)).status, 400, JSON.stringify(body));
  }
  const screen = async () => (await call("GET", "/api/screens/VIC-MP-004")).body;
  const before = await screen();
  assert.equal((await put({ suburb: "Testville", phone: "03 1111 1111", hours: { sun: { open: "10:00", close: "16:00" } } })).status, 200);
  assert.deepEqual(await screen(), before, "a screen reads its store's own details from Personalisation Hub");
  await put({ name: "Ocean Grove Chemist" });
  assert.equal((await screen()).name, "Ocean Grove Chemist");
  assert.ok(!/details|saved|Testville/.test(JSON.stringify(await screen())));
  // Who saved a field cannot be sent, by anyone.
  assert.equal((await call("PATCH", `/api/admin/pharmacies/${ocean.id}`, { body: { saved: { suburb: { by: "store", at: "x" } } } })).body.saved.suburb.by, "hq");
  // A screen device ID stored before 28 Dec 2026, or sent by a page still open from then, is dropped.
  const old = await call("PATCH", `/api/admin/pharmacies/${ocean.id}`, { body: { device: "DEVICE-1", phFields: ["name"], name: "Renamed" } });
  assert.equal(old.body.name, "Renamed");
  assert.ok(!("device" in old.body) && !("phFields" in old.body));
});

test("a signed-in user with no admin role and no store gets nothing", async () => {
  const { call } = await setup();
  for (const p of ["me", "pharmacies", "promotions", "templates", "services"]) assert.equal((await call("GET", `/api/admin/${p}`, { as: "nobody" })).status, 403, p);
});

test("session claims: a PH session past its end is refused; requirePhSession refuses any other sign-in", () => {
  const now = () => Date.parse("2026-11-21T00:00:00Z");
  const sx = Math.floor(now() / 1000);
  assert.deepEqual(actorFromClaims({ uid: "a", ph: true, admin: true, stores: [], sx: sx + 60 }, { now }), { uid: "a", email: null, admin: true, stores: [], ph: true });
  assert.equal(actorFromClaims({ uid: "a", ph: true, admin: true, sx: sx - 1 }, { now }), null);
  assert.equal(actorFromClaims({ uid: "a", ph: true, admin: true }, { now }), null);
  // Another kind of sign-in: allowed unless the deployment is PH-only, and never given stores.
  assert.deepEqual(actorFromClaims({ uid: "g", email: "owner@example.com", admin: true, stores: ["VIC-MP-004"] }, { now }).stores, []);
  assert.equal(actorFromClaims({ uid: "g", admin: true }, { now, requirePhSession: true }), null);
  // Store codes that could not be a store code are dropped.
  assert.deepEqual(actorFromClaims({ uid: "s", ph: true, stores: ["VIC-MP-004", "a/b", 7], sx: sx + 60 }, { now }).stores, ["VIC-MP-004"]);
});

const add = async (call, name, promoId, templateId, master) => {
  const r = await call("POST", "/api/admin/promotions", { body: { name, promoId, templateId, ...(master ? { master } : {}) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const SALE = { headline1: "BIG BRAND", headline2: "SALE", brands: ["TOSHI"], lead: "UP TO", value: 30, suffix: "OFF", caption: "", endDate: "2027-12-02", panelLabel: "ENDS", s1: 4, s2: 7 };

test("a store user makes its own version of any head office template, for its own location only", async () => {
  const { call, ocean, other, promo } = await setup();
  const closed = await add(call, "Closed", "closed", "builtin-opening-hours", { headlines: ["Closed", "", ""], showAddress: false });
  const christmas = await add(call, "Christmas", "christmas", "builtin-occasion-christmas", { beats: [{ text: "Merry Christmas" }, { text: "From us" }] });
  const sale = await add(call, "Sales Promos", "sale", "builtin-sale", { sale: SALE });
  const added = await add(call, "Mother's Day", "mothers-day", "builtin-promotion-scenes", { greeting: "Mum", slots: [] });
  const at = `/api/admin/pharmacies/${ocean.id}`, put = (p, body, ph = at) => call("PUT", `${ph}/content/${p.id}`, { as: "ocean", body });
  const detached = (d, as = "ocean") => call("PATCH", at, { as, body: { detached: d } });
  const screen = async (code) => (await call("GET", `/api/screens/${code}`)).body.promotions;
  const before = await screen("VIC-MP-001");
  const mine = [[closed, { headlines: ["Shut", "", ""] }, "headlines"], [christmas, { beats: [{ text: "Happy Christmas" }, { text: "From us" }] }, "beats"], [added, { greeting: "Hello Mum" }, "greeting"], [sale, { sale: { ...SALE, endDate: "2027-12-24" } }]];
  for (const [p, body] of mine) assert.equal((await put(p, body)).status, 200, p.name);
  // A sale has no sections: it is the location's own at once. The others are once the section is.
  assert.deepEqual([(await screen("VIC-MP-004")).sale.content.sale.endDate, (await screen("VIC-MP-004")).christmas.content.beats[0].text], ["2027-12-24", "Merry Christmas"]);
  const all = Object.fromEntries(mine.filter((m) => m[2]).map(([p, , sec]) => [p.id, [sec]]));
  assert.deepEqual((await detached(all)).body.detached, all);
  const now = await screen("VIC-MP-004");
  assert.deepEqual([now.closed.content.headlines[0], now.christmas.content.beats[0].text, now["mothers-day"].content.greeting], ["Shut", "Happy Christmas", "Hello Mum"]);
  // Head office changes the masters: this location keeps its version, another follows.
  assert.deepEqual(await screen("VIC-MP-001"), before);
  assert.equal((await call("PATCH", `/api/admin/promotions/${christmas.id}`, { body: { master: { beats: [{ text: "Season's greetings" }, { text: "From us" }] } } })).status, 200);
  assert.equal((await call("PATCH", `/api/admin/promotions/${sale.id}`, { body: { master: { sale: { ...SALE, value: 50 } } } })).status, 200);
  assert.deepEqual([(await screen("VIC-MP-004")).christmas.content.beats[0].text, (await screen("VIC-MP-001")).christmas.content.beats[0].text], ["Happy Christmas", "Season's greetings"]);
  assert.deepEqual([(await screen("VIC-MP-004")).sale.content.sale.value, (await screen("VIC-MP-001")).sale.content.sale.value], [30, 50]);
  // Use the HQ default.
  assert.equal((await put(sale, {})).status, 200);
  assert.equal((await detached({})).status, 200);
  assert.deepEqual(await screen("VIC-MP-004"), await screen("VIC-MP-001"));
  const log = (await call("GET", "/api/admin/audit")).body.filter((e) => e.actorUid === "ph-store-7");
  assert.equal(log.length, mine.length + 3, "every change is logged");

  // Refused: another location, a template there is not, and everything that is head office's.
  for (const [p, body] of mine) {
    assert.equal((await put(p, body, `/api/admin/pharmacies/${other.id}`)).status, 403, p.name);
    for (const [method, path, sent] of [["PATCH", `/api/admin/promotions/${p.id}`, { master: body }], ["PATCH", `/api/admin/promotions/${p.id}`, { templateId: "builtin-opening-hours" }], ["DELETE", `/api/admin/promotions/${p.id}`], ["PUT", `${at}/promotions/${p.id}/state`, { active: true }]]) {
      assert.equal((await call(method, path, { as: "ocean", body: sent })).status, 403, `${method} ${path}`);
    }
  }
  assert.equal((await put({ id: "nope" }, {})).status, 404);
  assert.equal((await detached({ nope: ["slots"] })).status, 404);
  for (const bad of [null, "x", [1]]) assert.equal((await detached(bad)).status, 400, JSON.stringify(bad));
  // What is stored for a template head office deleted stays, whether or not the page sends it.
  await detached({ [added.id]: ["greeting"] });
  assert.equal((await call("DELETE", `/api/admin/promotions/${added.id}`)).status, 200);
  assert.deepEqual((await detached({ [promo.id]: ["slots"] })).body.detached, { [added.id]: ["greeting"], [promo.id]: ["slots"] });
  assert.equal((await detached({ [added.id]: ["greeting"], [closed.id]: ["headlines"] })).status, 200);
});

test("scenes' seconds: a store user's save keeps the ones stored, or the master's; an administrator sets them", async () => {
  const { call, ocean } = await setup();
  const slot = (label, dur, svc) => ({ label, title: label, ...(dur ? { dur } : {}), ...(svc ? { svc } : {}) });
  const lunch = await add(call, "Lunch", "lunch", "builtin-promotion-scenes", { greeting: "Hi", introDur: 5, slots: [slot("A", 4, "sa"), slot("B", 6), slot("C")], close: { title: "Bye", dur: 7 } });
  const closed = await add(call, "Closed", "closed", "builtin-opening-hours", { headlines: ["a", "b", "c"], headlineDurs: [3, null, 5] });
  const easter = await add(call, "Easter", "easter", "builtin-occasion-easter", { beats: [{ text: "1", dur: 4 }, { text: "2" }, { text: "3", dur: 6 }] });
  const sale = await add(call, "Sales Promos", "sale", "builtin-sale", { sale: SALE });
  const save = async (p, body, as = "ocean") => { const r = await call("PUT", `/api/admin/pharmacies/${ocean.id}/content/${p.id}`, { as, body }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.content[p.id]; };
  const durs = (c) => c.slots.map((x) => x.dur);

  const first = await save(lunch, { greeting: "Ours", introDur: 60, slots: [slot("A", 60, "sa"), slot("B", 60), slot("C", 60)], close: { title: "Ours", dur: 60 } });
  assert.deepEqual([first.greeting, first.introDur, durs(first), first.close], ["Ours", 5, [4, 6, undefined], { title: "Ours", dur: 7 }]);
  // Moved, renamed, taken away and added: each keeps its own, and a new one has none.
  assert.deepEqual(durs(await save(lunch, { slots: [slot("C"), slot("B", 1), slot("New label", 1, "sa")] })), [undefined, 6, 4]);
  assert.deepEqual(durs(await save(lunch, { slots: [slot("A", 4, "sa"), slot("B, renamed", 1), slot("C")] })), [4, 6, undefined]);
  assert.deepEqual(durs(await save(lunch, { slots: [slot("B", 6), slot("Z", 60)] })), [6, undefined]);
  assert.deepEqual((await save(closed, { headlines: ["x", "b", "c"], headlineDurs: [60, 60, 60] })).headlineDurs, [3, null, 5]);
  assert.deepEqual((await save(easter, { beats: [{ text: "Ours", dur: 60 }, { text: "2", dur: 60 }, { text: "3" }] })).beats.map((b) => b.dur), [4, undefined, 6]);
  const own = (await save(sale, { sale: { ...SALE, value: 10, s1: 60, s2: 1 } })).sale;
  assert.deepEqual([own.value, own.s1, own.s2], [10, 4, 7]);

  // Head office sets this location's own: they stay through the location's next save, also when the master's change.
  await save(sale, { sale: { ...SALE, s1: 9, s2: 9 } }, "hq");
  assert.equal((await call("PATCH", `/api/admin/promotions/${sale.id}`, { body: { master: { sale: { ...SALE, s1: 2 } } } })).status, 200);
  const next = (await save(sale, { sale: { ...SALE, value: 20 } })).sale;
  assert.deepEqual([next.value, next.s1, next.s2], [20, 9, 9]);
  assert.deepEqual(await save(sale, {}), {});
  for (const bad of [[], "x", { slots: "x", beats: [1], close: [] }]) assert.ok([200, 400].includes((await call("PUT", `/api/admin/pharmacies/${ocean.id}/content/${lunch.id}`, { as: "ocean", body: bad })).status));
});

// `detached` saved before the content: the section is the location's own with nothing stored for it yet.
test("scenes' seconds: they stay when a store user sends `detached` before the content", async () => {
  const { call, ocean, promo } = await setup();
  const at = `/api/admin/pharmacies/${ocean.id}`;
  const ok = async (method, path, body, as = "ocean") => { const r = await call(method, path, { as, body }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const content = (word, dur) => ({ greeting: word, introDur: dur, slots: [{ label: "A", title: "A", dur }], close: { title: word, dur } });
  const durs = (c) => [c.introDur, c.slots[0].dur, c.close.dur];
  const master = (dur) => ({ ...content("Hi", dur), introDur: 5, close: { title: "Hi", dur: 7 } });
  const published = async () => (await ok("GET", "/api/screens/VIC-MP-004")).promotions.morning.content;
  const save = async (body) => (await ok("PUT", `${at}/content/${promo.id}`, body)).content[promo.id];
  await ok("PATCH", `/api/admin/promotions/${promo.id}`, { master: master(4) }, "hq");

  await ok("PATCH", at, { detached: { [promo.id]: ["slots", "greeting", "close"] } });
  for (const word of ["Ours", "Ours, again"]) {
    const stored = await save(content(word, 60));
    assert.deepEqual([stored.greeting, ...durs(stored)], [word, 5, 4, 7]);
    const plays = await published();
    assert.deepEqual([plays.greeting, ...durs(plays)], [word, 5, 4, 7]);
  }
  // Its own now: the master's later ones do not reach it.
  await ok("PATCH", `/api/admin/promotions/${promo.id}`, { master: master(9) }, "hq");
  assert.deepEqual(durs(await save(content("Ours", 60))), [5, 4, 7]);

  // Back on the HQ default, an old copy stays stored: the next save keeps what plays, the master's, not the old copy's.
  await ok("PATCH", at, { detached: {} });
  assert.deepEqual(durs(await published()), [5, 9, 7]);
  assert.deepEqual(durs(await save(content("Ours", 60))), [5, 9, 7]);
});

// Active / Inactive per promotion (REQUIREMENTS.md item 37): administrators only.
test("an administrator marks a pharmacy's promotions Active or Inactive; audit-logged", async () => {
  const { call, ocean, other, promo } = await setup();
  // Created by an administrator over the API: starts Inactive (no state stored yet).
  assert.equal(promo.startsInactive, true);
  const path = (ph, pid = promo.id) => `/api/admin/pharmacies/${ph.id}/promotions/${pid}/state`;

  const on = await call("PUT", path(ocean), { body: { active: true } });
  assert.equal(on.status, 200);
  assert.equal(on.body.promotionStates[promo.id].active, true);
  assert.equal(on.body.promotionStates[promo.id].by, "ph-hq-1");
  assert.match(on.body.promotionStates[promo.id].since, /^2026-11-21T/);
  assert.equal(on.body.version, ocean.version + 1);

  // The same state again changes nothing: same version, same since, no audit entry.
  const again = await call("PUT", path(ocean), { body: { active: true } });
  assert.equal(again.body.version, on.body.version);
  assert.equal(again.body.promotionStates[promo.id].since, on.body.promotionStates[promo.id].since);

  const off = await call("PUT", path(ocean), { body: { active: false } });
  assert.equal(off.body.promotionStates[promo.id].active, false);

  const audit = (await call("GET", "/api/admin/audit")).body;
  const entries = (Array.isArray(audit) ? audit : audit.entries || audit.items || []).filter((e) => e.promotionState);
  assert.equal(entries.length, 2);
  const states = entries.map((e) => `${e.promotionState.before}>${e.promotionState.after}`).sort();
  assert.deepEqual(states, ["active>inactive", "inactive>active"]);
  assert.ok(entries.every((e) => e.actorUid === "ph-hq-1" && e.promotionId === promo.id && e.changedFields.includes("promotionStates")));

  // A store user is refused (403), and nothing changes there.
  assert.equal((await call("PUT", path(other), { as: "ocean", body: { active: true } })).status, 403);
  assert.equal((await call("GET", `/api/admin/pharmacies/${other.id}`)).body.promotionStates, undefined);
  // An administrator may set it for any pharmacy.
  assert.equal((await call("PUT", path(other), { body: { active: true } })).status, 200);

  // Bad input and unknown promotions.
  assert.equal((await call("PUT", path(ocean), { body: { active: "yes" } })).status, 400);
  assert.equal((await call("PUT", path(ocean, "nope"), { body: { active: true } })).status, 404);

  // The state can't be written through the pharmacy's own record, and a details save keeps it.
  const cur = (await call("GET", `/api/admin/pharmacies/${ocean.id}`)).body;
  const put = await call("PATCH", `/api/admin/pharmacies/${ocean.id}`, { body: { name: "Ocean Grove", promotionStates: { [promo.id]: { active: true } } } });
  assert.equal(put.status, 200);
  assert.equal(put.body.promotionStates[promo.id].active, false);
  assert.deepEqual(put.body.promotionStates, cur.promotionStates);

  // A screen never sees it.
  const screen = await call("GET", "/api/screens/VIC-MP-004");
  assert.equal(JSON.stringify(screen.body).includes("promotionStates"), false);
});
