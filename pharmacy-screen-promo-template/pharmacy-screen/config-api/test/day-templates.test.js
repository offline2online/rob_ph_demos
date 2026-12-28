"use strict";

// The six day templates (REQUIREMENTS.md items 9, 11 and 23): each its own built-in promotion with its own code, a
// master per business type, inherited like Morning's; codes unique, reserved and fixed; the Fallback has no code.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createConfigApi } = require("../src/api");
const { createMemoryStore } = require("../src/adapters/memory-store");
const { createMemoryBlobs } = require("../src/adapters/blobs");
const { createStaticAuth } = require("../src/adapters/auth");
const { DAY_CODES } = require("../src/builtins");
const { seedConfig, ids } = require("../../seed/seed");
const { makeSeasonal } = require("../../seed/test/seasonal-store");

const COLOURS = { primary: "#0A7D5A", accent: "#f2a900" };
const PROMOS = "/api/admin/promotions/", PH = "/api/admin/pharmacies/";

async function setup(edit) {
  const store = createMemoryStore(), blobs = createMemoryBlobs();
  await seedConfig({ store, blobs });
  if (edit) await makeSeasonal(store, edit);
  const api = createConfigApi({ store, blobs, auth: createStaticAuth({ hq: { uid: "hq", admin: true }, shop: { uid: "s", admin: false, stores: ["VIC-MP-004"] } }) });
  const call = async (method, path, body, as = "hq") => {
    const headers = { ...(as ? { authorization: `Bearer ${as}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) };
    return api.handle({ method, path, headers, query: {}, body: body === undefined ? undefined : Buffer.from(JSON.stringify(body)) });
  };
  const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} -> ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const screen = (code) => ok("GET", `/api/screens/${code}`, undefined, null);
  return { store, call, ok, screen };
}
const lines = (promo) => promo.content.beats.map((b) => b.text);

test("each code publishes its own design; `occasions` and a made-up code are unknown", async () => {
  const { call, screen } = await setup();
  assert.deepEqual(DAY_CODES, ["christmas", "new-years", "australia-day", "valentines-day", "easter", "anzac-day"]);
  const s = await screen("VIC-MP-001");
  for (const code of DAY_CODES) {
    assert.deepEqual([s.promotions[code].template.id, s.promotions[code].template.occasion], [`builtin-occasion-${code}`, code]);
    assert.equal(s.promotions[code].content.beats.reduce((a, b) => a + b.dur, 0), 7);
    assert.equal("schedule" in s.promotions[code], false);
  }
  for (const code of ["occasions", "fallback", "halloween"]) assert.equal((await call("GET", `/api/screens/VIC-MP-001/${code}`, undefined, null)).status, 404, code);
});

test("a master edit reaches inheriting locations of its type; a location with its own copy keeps it", async () => {
  const { ok, screen } = await setup();
  const xmas = ids.promotion("christmas"), ocean = ids.pharmacy("vic-mp-003"); // VIC-MP-004
  const dentist = await ok("POST", "/api/admin/pharmacies", { storeCode: "DEN-001", name: "Dentist", businessType: "dentist", colours: COLOURS });
  const own = { beats: [{ text: "Our own Christmas", dur: 5 }, { label: "L", text: "from us", dur: 2 }] };
  await ok("PUT", `${PH}${ocean}/content/${xmas}`, own, "shop");
  assert.deepEqual(lines((await screen("VIC-MP-004")).promotions.christmas)[0], "Merry Christmas, ${Suburb}", "still inherited");
  await ok("PATCH", PH + ocean, { detached: { [xmas]: ["beats"] } }, "shop");

  const master = { beats: [{ text: "HQ says hello", dur: 4 }, { label: "", text: "bye", dur: 3 }] };
  await ok("PATCH", PROMOS + xmas, { master });
  assert.deepEqual((await screen("VIC-MP-001")).promotions.christmas.content, master);
  assert.deepEqual((await screen("VIC-MP-004")).promotions.christmas.content, own);
  assert.equal(lines((await screen("DEN-001")).promotions.christmas)[0], "Merry Christmas, ${Suburb}", "another business type has its own master");
  await ok("PATCH", PROMOS + xmas, { typeMasters: { dentist: { beats: [{ text: "Dentists' Christmas" }, { text: "x" }] } } });
  assert.equal(lines((await screen("DEN-001")).promotions.christmas)[0], "Dentists' Christmas");
  assert.deepEqual((await screen("VIC-MP-001")).promotions.christmas.content, master);
  assert.equal(lines((await screen("VIC-MP-001")).promotions.easter)[0], "Happy Easter, ${Suburb}", "the other templates are separate");
  // Back to the master.
  await ok("PATCH", PH + ocean, { detached: {} }, "shop");
  assert.deepEqual((await screen("VIC-MP-004")).promotions.christmas.content, master);
  assert.equal((await ok("GET", PH + dentist.id)).businessType, "dentist");
});

test("codes: built-ins keep theirs, `local-promo` is reserved, none can change or be used twice", async () => {
  const { call, ok } = await setup();
  const post = (promoId, templateId = "builtin-promotion-scenes") => call("POST", "/api/admin/promotions", { name: "X", promoId, templateId });
  const code = (r) => [r.status, r.body.error && r.body.error.code];
  assert.deepEqual(code(await post("local-promo")), [409, "reserved-promo-id"]);
  assert.deepEqual(code(await post("Local-Promo")), [409, "reserved-promo-id"]);
  assert.deepEqual(code(await post("christmas")), [409, "duplicate-promo-id"]);
  assert.equal((await post("two words")).status, 400);
  assert.equal((await post("gifts", "builtin-occasion-christmas")).status, 400, "a day template is its own code's");
  assert.equal((await post("thanks", "builtin-occasion-fallback")).status, 400, "the Fallback has no code");
  const xmas = ids.promotion("christmas");
  assert.deepEqual(code(await call("DELETE", PROMOS + xmas)), [409, "builtin-promotion"]);
  assert.deepEqual(code(await call("PATCH", PROMOS + xmas, { templateId: "builtin-occasion-easter" })), [409, "builtin-promotion"]);
  assert.deepEqual(code(await call("PATCH", PROMOS + xmas, { promoId: "xmas" })), [409, "builtin-promotion"]);
  const winter = await ok("POST", "/api/admin/promotions", { name: "Winter", promoId: "winter", templateId: "builtin-promotion-scenes" });
  assert.deepEqual(code(await call("PATCH", PROMOS + winter.id, { promoId: "winter-2" })), [409, "promo-id-fixed"]);
  assert.equal((await ok("PATCH", PROMOS + winter.id, { promoId: "winter", name: "Cold" })).name, "Cold");
  assert.equal((await call("DELETE", PROMOS + winter.id)).status, 200);
});

test("the Fallback's copy: the business type's, or a location's own kept from before, never set by a request", async () => {
  const { store, ok, screen } = await setup();
  assert.equal("fallback" in (await screen("VIC-MP-001")), false, "the screen's own default");
  await ok("POST", "/api/admin/pharmacies", { storeCode: "DEN-001", name: "Dentist", businessType: "dentist", colours: COLOURS });
  assert.equal((await screen("DEN-001")).fallback.beats[1].text, "for supporting your local dental practice");
  const id = ids.pharmacy("vic-mp-001"), { id: _id, ...rec } = await ok("GET", PH + id);
  await store.transaction(async (tx) => tx.set("pharmacies", id, { ...rec, fallback: { beats: [{ text: "Cheers" }, { text: "for supporting your local pharmacy" }, { text: "${StoreName}" }] } }));
  await ok("PATCH", PH + id, { name: "Renamed", fallback: { beats: [{ text: "from a request" }] } });
  assert.deepEqual((await screen("VIC-MP-001")).fallback.beats.map((b) => b.text), ["Cheers", "for supporting your local pharmacy", "${StoreName}"]);
  await ok("PATCH", PH + id, { businessType: "dentist", confirmServices: true });
  assert.deepEqual((await screen("VIC-MP-001")).fallback.beats.map((b) => b.text), ["Cheers", "for supporting your local dental practice", "${StoreName}"], "only the unedited line follows the type");
});

test("before the seed has split it, the old Seasonal promotion is an unknown code, and its records can still be edited", async () => {
  const { call, ok, screen } = await setup(() => {});
  await ok("PATCH", PH + ids.pharmacy("vic-mp-001"), { name: "Still editable" });
  assert.deepEqual(Object.keys((await screen("VIC-MP-001")).promotions), ["afternoon", "closed", "morning", "sale"]);
  assert.equal((await call("GET", "/api/screens/VIC-MP-001/occasions", undefined, null)).status, 404);
});
