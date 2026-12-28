"use strict";

// New template and Duplicate on head office's Templates page (REQUIREMENTS.md items 9 and 51): a new template starts as a
// copy of any other, built-in or not, under its own code; it plays for every location; the two are then separate.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createConfigApi } = require("../src/api");
const { createMemoryStore } = require("../src/adapters/memory-store");
const { createMemoryBlobs } = require("../src/adapters/blobs");
const { createStaticAuth } = require("../src/adapters/auth");
const { seedConfig, ids } = require("../../seed/seed");

const PROMOS = "/api/admin/promotions";

async function setup() {
  const store = createMemoryStore(), blobs = createMemoryBlobs();
  await seedConfig({ store, blobs });
  const api = createConfigApi({ store, blobs, auth: createStaticAuth({ hq: { uid: "hq", admin: true }, shop: { uid: "s", admin: false, stores: ["VIC-MP-004"] } }) });
  const call = async (method, path, body, as = "hq") => {
    const headers = { ...(as ? { authorization: `Bearer ${as}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) };
    return api.handle({ method, path, headers, query: {}, body: body === undefined ? undefined : Buffer.from(JSON.stringify(body)) });
  };
  const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} -> ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const screen = (code) => ok("GET", `/api/screens/${code}`, undefined, null);
  return { store, blobs, call, ok, screen };
}

test("a copy of a day template plays that design under its own code, for every location, and is then separate", async () => {
  const { store, blobs, call, ok, screen } = await setup();
  await ok("POST", "/api/admin/pharmacies", { storeCode: "DEN-001", name: "Dentist", businessType: "dentist", colours: { primary: "#0A7D5A", accent: "#f2a900" } });
  const xmas = ids.promotion("christmas");
  const made = await ok("POST", PROMOS, { name: "Boxing Day", promoId: "boxing-day", from: xmas });
  assert.deepEqual([made.promoId, made.templateId, made.basedOn], ["boxing-day", "builtin-occasion-christmas", "christmas"]);
  for (const code of ["VIC-MP-001", "VIC-MP-004", "DEN-001"]) {
    const { promotions } = await screen(code);
    assert.equal(promotions["boxing-day"].template.occasion, "christmas", code);
    assert.deepEqual(promotions["boxing-day"].content, promotions.christmas.content, code);
  }
  const beats = { beats: [{ text: "Happy Boxing Day", dur: 4 }, { label: "", text: "bye", dur: 3 }] };
  await ok("PATCH", `${PROMOS}/${made.id}`, { master: beats });
  const s = await screen("VIC-MP-001");
  assert.deepEqual(s.promotions["boxing-day"].content, beats);
  assert.equal(s.promotions.christmas.content.beats[0].text, "Merry Christmas, ${Suburb}", "the original is untouched");
  // A copy of the copy still knows its design; the seed, which removes the old Seasonal, leaves both alone.
  await ok("POST", PROMOS, { name: "Boxing Day 2", promoId: "boxing-day-2", from: made.id });
  await seedConfig({ store, blobs });
  assert.deepEqual(Object.keys((await screen("VIC-MP-001")).promotions).filter((c) => c.startsWith("boxing")), ["boxing-day", "boxing-day-2"]);
  // It can't take another built-in's design, and it can be deleted: its code is then unknown, Christmas still plays.
  assert.equal((await call("PATCH", `${PROMOS}/${made.id}`, { templateId: "builtin-occasion-easter" })).status, 400);
  assert.equal((await call("DELETE", `${PROMOS}/${made.id}`)).status, 200);
  const after = (await screen("VIC-MP-001")).promotions;
  assert.deepEqual([after["boxing-day"], after.christmas.template.occasion], [undefined, "christmas"]);
});

test("copies of Afternoon and Sales Promos carry every business type's copy", async () => {
  const { ok, screen } = await setup();
  await ok("POST", "/api/admin/pharmacies", { storeCode: "DEN-001", name: "Dentist", businessType: "dentist", colours: { primary: "#0A7D5A", accent: "#f2a900" } });
  await ok("POST", PROMOS, { name: "Late", promoId: "late", from: ids.promotion("afternoon") });
  await ok("POST", PROMOS, { name: "Winter sale", promoId: "winter-sale", from: ids.promotion("sale") });
  const dentist = (await screen("DEN-001")).promotions, pharmacy = (await screen("VIC-MP-001")).promotions;
  assert.deepEqual(dentist.late.content, dentist.afternoon.content, "the dentists' Afternoon, not their Morning");
  assert.equal(pharmacy.late.content.greeting, "Good afternoon,<br>${Suburb}");
  assert.equal(pharmacy["winter-sale"].template.kind, "sale");
});

test("a copy of a template with HTML of its own gets its own HTML", async () => {
  const { ok, screen } = await setup();
  const design = await ok("POST", "/api/admin/templates/builtin-promotion-scenes/clone", { name: "Fancy" });
  await ok("PATCH", `/api/admin/templates/${design.id}`, { css: ".s-head h2{letter-spacing:0}" });
  const a = await ok("POST", PROMOS, { name: "A", promoId: "a", templateId: design.id });
  const b = await ok("POST", PROMOS, { name: "B", promoId: "b", from: a.id });
  assert.notEqual(b.templateId, design.id);
  await ok("PATCH", `/api/admin/templates/${b.templateId}`, { css: ".s-head h2{color:red}" });
  const { promotions } = await screen("VIC-MP-001");
  assert.deepEqual([promotions.a.template.css, promotions.b.template.css], [".s-head h2{letter-spacing:0}", ".s-head h2{color:red}"]);
});

test("refused: a code in use, reserved or with spaces, a source that is gone, basedOn from a request, and store users", async () => {
  const { call, ok } = await setup();
  const from = ids.promotion("easter"), code = (r) => [r.status, r.body.error && r.body.error.code];
  const make = (promoId, extra = {}, as) => call("POST", PROMOS, { name: "X", promoId, from, ...extra }, as);
  assert.deepEqual(code(await make("morning")), [409, "duplicate-promo-id"]);
  assert.deepEqual(code(await make("local-promo")), [409, "reserved-promo-id"]);
  assert.equal((await make("two words")).status, 400);
  assert.equal((await make("x", { name: "" })).status, 400);
  assert.equal((await make("x", { from: "nope" })).status, 400);
  assert.equal((await call("POST", PROMOS, { name: "X", promoId: "x", templateId: "builtin-occasion-easter", basedOn: "easter" })).status, 400);
  assert.equal((await make("x", {}, "shop")).status, 403);
  const own = await ok("POST", PROMOS, { name: "X", promoId: "x", from });
  assert.equal((await call("PATCH", `${PROMOS}/${own.id}`, { name: "Y" }, "shop")).status, 403);
  assert.equal((await call("DELETE", `${PROMOS}/${own.id}`, undefined, "shop")).status, 403);
  assert.deepEqual(code(await call("DELETE", `${PROMOS}/${from}`)), [409, "builtin-promotion"]);
});
