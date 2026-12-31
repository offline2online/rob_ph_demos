"use strict";

// Business types (src/business-types.js, REQUIREMENTS.md item 45), through the API on seeded data: existing pharmacies
// unchanged, a dentist's and a medical centre's own masters and services, changing type and who may do it, and which types
// a template is for (item 61).

const test = require("node:test");
const assert = require("node:assert/strict");
const { createConfigApi } = require("../src/api");
const { createMemoryStore } = require("../src/adapters/memory-store");
const { createMemoryBlobs } = require("../src/adapters/blobs");
const { createStaticAuth } = require("../src/adapters/auth");
const { seedConfig } = require("../../seed/seed");

const COLOURS = { primary: "#0a7d5a", accent: "#f2a900" };
const PHARMACY_WORDS = /pharmac|medicine|script|medscheck|websterpak/i;

async function setup() {
  let tick = 0;
  const store = process.env.PS_TEST_STORE ? require(process.env.PS_TEST_STORE).createTestStore() : createMemoryStore(), blobs = createMemoryBlobs();
  const now = () => new Date(Date.UTC(2026, 11, 28, 0, 0, tick++)).toISOString();
  await seedConfig({ store, blobs, now });
  const api = createConfigApi({ store, blobs, now, auth: createStaticAuth({ hq: { uid: "hq", admin: true }, shop: { uid: "s", admin: false, stores: ["DEN-1", "VIC-MP-001"] } }) });
  const call = (method, path, body, as = "hq", query = {}) => api.handle({ method, path, query, headers: { authorization: `Bearer ${as}`, "content-type": "application/json" }, body: body === undefined ? undefined : Buffer.from(JSON.stringify(body)) });
  const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} -> ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const add = (businessType, storeCode = "DEN-1") => ok("POST", "/api/admin/pharmacies", { storeCode, name: "Example location", colours: COLOURS, businessType });
  const screen = async (code) => ok("GET", `/api/screens/${code}`);
  return { store, call, ok, add, screen };
}
const PH = "/api/admin/pharmacies/", MORNING = "seed-promotion-morning", AFTERNOON = "seed-promotion-afternoon";
const slot = (svc, label = "x") => ({ label, icon: "face", title: "t", sub: "", line1: "", line2: "", svc });

test("the list of types, and every seeded pharmacy and service with its type", async () => {
  const { ok } = await setup();
  const types = await ok("GET", "/api/admin/business-types", undefined, "shop");
  assert.deepEqual(types.map((t) => [t.id, t.name, t.label]), [["pharmacy", "Pharmacy", "Pharmacy"], ["dentist", "Dentist", "Practice"], ["medical-centre", "Medical centre", "Medical centre"]]);
  for (const p of await ok("GET", "/api/admin/pharmacies")) assert.equal(p.businessType, undefined, "a pharmacy's record keeps its shape");
  const n = {};
  for (const s of await ok("GET", "/api/admin/services")) n[s.businessType] = (n[s.businessType] || 0) + 1;
  assert.deepEqual(n, { pharmacy: 28, dentist: 12, "medical-centre": 12 });
});

test("a service stored before business types is a Pharmacy one", async () => {
  const { store, ok } = await setup();
  await store.transaction(async (tx) => { const { businessType, ...old } = await tx.get("services", "seed-service-flu"); tx.set("services", "seed-service-flu", old); });
  assert.equal((await ok("GET", "/api/admin/services")).find((s) => s.id === "seed-service-flu").businessType, "pharmacy");
});

for (const [type, label, thanks] of [["dentist", "Practice", "for supporting your local dental practice"], ["medical-centre", "Medical centre", "for supporting your local medical centre"]]) {
  test(`a new ${type} starts with its own Morning, Afternoon, Closed and day templates, with no pharmacy wording`, async () => {
    const { add, screen, ok } = await setup();
    const before = await screen("VIC-MP-001");
    await add(type);
    const s = await screen("DEN-1");
    assert.equal(s.businessLabel, label);
    for (const id of ["morning", "afternoon", "closed", "christmas", "new-years", "easter"]) assert.doesNotMatch(JSON.stringify(s.promotions[id].content), PHARMACY_WORDS, id);
    assert.equal(s.fallback.beats[1].text, thanks);
    assert.equal(s.promotions.closed.content.headlines[0], "Sorry, we're closed");
    // The slots are that type's library services, word for word.
    const lib = new Map((await ok("GET", "/api/admin/services")).map((x) => [x.id, x]));
    for (const id of ["morning", "afternoon"]) {
      assert.equal(s.promotions[id].content.slots.length, 3);
      for (const x of s.promotions[id].content.slots) {
        const v = lib.get(x.svc);
        assert.equal(v.businessType, type);
        assert.deepEqual([x.label, x.icon, x.title, x.sub, x.line1, x.line2, x.landscape], [v.label, v.icon, v.headline, v.accent, v.line1, v.line2, v.landscape]);
      }
    }
    // Beaumaris's screens, and the pharmacies' masters, are as they were.
    assert.deepEqual(await screen("VIC-MP-001"), before);
    assert.equal(before.businessLabel, undefined);
  });
}

test("a promotion head office adds never gives another type pharmacy copy, on either template", async () => {
  const { add, ok, screen } = await setup();
  await add("dentist");
  for (const [promoId, templateId] of [["weekend", "builtin-promotion-scenes"], ["late", "builtin-opening-hours"]]) await ok("POST", "/api/admin/promotions", { name: promoId, promoId, templateId, master: { slots: [slot("", "Scripts")], headlines: ["Your pharmacist"] } });
  const s = await screen("DEN-1");
  for (const id of ["weekend", "late"]) {
    assert.doesNotMatch(JSON.stringify(s.promotions[id].content), PHARMACY_WORDS);
    assert.ok(s.promotions[id].content.slots.length && s.promotions[id].content.headlines.length);
  }
});

test("editing one type's master reaches its locations only; null puts its starting master back", async () => {
  const { add, ok, call, screen } = await setup();
  await add("dentist"); await add("medical-centre", "MED-1");
  const was = { ph: await screen("VIC-MP-001"), med: (await screen("MED-1")).promotions, den: (await screen("DEN-1")).promotions.morning.content };
  const p = await ok("PATCH", `/api/admin/promotions/${MORNING}`, { typeMasters: { dentist: { ...was.den, greeting: "Hello from head office" } } });
  assert.equal(p.master.greeting, "Good morning,<br>${Suburb}");
  assert.equal((await screen("DEN-1")).promotions.morning.content.greeting, "Hello from head office");
  assert.deepEqual((await screen("MED-1")).promotions, was.med);
  assert.deepEqual((await screen("VIC-MP-001")).promotions, was.ph.promotions);
  await ok("PATCH", `/api/admin/promotions/${MORNING}`, { typeMasters: { dentist: null } });
  assert.deepEqual((await screen("DEN-1")).promotions.morning.content, was.den);
  for (const typeMasters of [{ pharmacy: {} }, { vet: {} }, []]) assert.equal((await call("PATCH", `/api/admin/promotions/${MORNING}`, { typeMasters })).status, 400);
});

test("only services of the location's own type can be added", async () => {
  const { add, call, ok } = await setup();
  const d = await add("dentist");
  const put = (id, svc, as) => call("PUT", `${PH}${id}/content/${MORNING}`, { greeting: "Hi", slots: [slot(svc)] }, as);
  assert.equal((await put(d.id, "seed-service-dent-implants", "shop")).status, 200);
  const no = await put(d.id, "seed-service-flu", "shop");
  assert.equal(no.status, 400);
  assert.match(no.body.error.message, /Flu vaccine is a Pharmacy service, so it cannot be added to a Dentist template/);
  assert.equal((await put("seed-pharmacy-vic-mp-001", "seed-service-dent-implants")).status, 400);
  assert.equal((await put("seed-pharmacy-vic-mp-001", "seed-service-flu")).status, 200);
  assert.equal((await call("PATCH", `/api/admin/promotions/${MORNING}`, { typeMasters: { dentist: { slots: [slot("seed-service-mc-gp")] } } })).status, 400);
  assert.equal((await call("POST", "/api/admin/services", { label: "Vet", businessType: "vet" })).status, 400);
  assert.equal((await ok("POST", "/api/admin/services", { label: "Night guards", businessType: "dentist" })).businessType, "dentist");
});

test("changing type asks first when the old type's services are in use, and keeps the location's own content", async () => {
  const { call, ok, screen } = await setup();
  const id = "seed-pharmacy-vic-mp-001";
  const mine = { ...(await ok("GET", PH + id)).content[MORNING], slots: [slot("seed-service-flu", "Flu vaccine")] };
  await ok("PUT", `${PH}${id}/content/${MORNING}`, mine);
  await ok("PATCH", PH + id, { detached: { [MORNING]: ["slots"] } });
  const before = await ok("GET", PH + id);

  const ask = await call("PATCH", PH + id, { businessType: "dentist" });
  assert.equal(ask.status, 409);
  assert.equal(ask.body.error.code, "services-in-use");
  assert.ok(ask.body.error.details.services.includes("Flu vaccine"));
  assert.deepEqual(ask.body.error.details.promotions.sort(), ["Afternoon", "Morning"]);
  assert.deepEqual(await ok("GET", PH + id), before, "nothing changed");

  const after = await ok("PATCH", PH + id, { businessType: "dentist", confirmServices: true });
  assert.equal(after.businessType, "dentist");
  assert.equal(after.confirmServices, undefined);
  assert.deepEqual(after.content[MORNING], before.content[MORNING]);
  const published = await screen("VIC-MP-001"), s = published.promotions;
  assert.deepEqual(s.morning.content.slots, mine.slots, "its own slots still play");
  assert.equal(s.morning.content.introTitle, "Three ways we can help", "what it inherits is the dentist master");
  assert.doesNotMatch(JSON.stringify(s.afternoon.content), PHARMACY_WORDS);
  assert.equal(published.fallback.beats[1].text, "for supporting your local dental practice");
  assert.deepEqual(s.easter.content, before.content["seed-promotion-easter"]);
  // What it kept can still be edited; and it can go back.
  await ok("PUT", `${PH}${id}/content/${MORNING}`, { ...mine, slots: [{ ...mine.slots[0], title: "Edited" }] }, "shop");
  const back = await ok("PATCH", PH + id, { businessType: "pharmacy", confirmServices: true });
  assert.equal(back.businessType, undefined);
  assert.deepEqual((await screen("VIC-MP-001")).promotions.afternoon.content, (await screen("VIC-MP-004")).promotions.afternoon.content);
});

test("own content of a promotion with no master stays on the screens after a change of type", async () => {
  const { ok, screen } = await setup();
  const p = await ok("POST", "/api/admin/promotions", { name: "Local", promoId: "local", templateId: "builtin-promotion-scenes" });
  const id = "seed-pharmacy-vic-mp-003"; // Ocean Grove, VIC-MP-004
  await ok("PUT", `${PH}${id}/content/${p.id}`, { greeting: "Our own hello", slots: [slot("", "Something of ours")] });
  await ok("PATCH", PH + id, { businessType: "medical-centre", confirmServices: true });
  const c = (await screen("VIC-MP-004")).promotions.local.content;
  assert.equal(c.greeting, "Our own hello");
  assert.equal(c.slots[0].label, "Something of ours");
});

test("only an administrator sets a location's business type: a store user is refused in plain words, and nothing is stored", async () => {
  const { store, call, ok, screen } = await setup();
  const own = PH + "seed-pharmacy-vic-mp-001";
  const all = async () => [await store.get("pharmacies", "seed-pharmacy-vic-mp-001"), await screen("VIC-MP-001"), (await ok("GET", "/api/admin/audit")).length];
  const was = await all();
  // As a page left open from before asks, the type it already has included, and beside something it may change.
  for (const body of [{ businessType: "dentist" }, { businessType: "dentist", confirmServices: true }, { businessType: "pharmacy" }, { businessType: "vet" }, { businessType: null }, { detached: {}, businessType: "medical-centre" }]) {
    const r = await call("PATCH", own, body, "shop");
    assert.equal(r.status, 403, JSON.stringify(body));
    assert.match(r.body.error.message, /^The business type is set by head office, so it was not changed\. Contact your administrator/);
  }
  assert.equal((await call("PUT", own, { businessType: "dentist" }, "shop")).status, 403);
  assert.deepEqual(await all(), was);
  assert.equal((await call("PATCH", own, { businessType: "vet" })).status, 400);
  await ok("PATCH", own, { businessType: "dentist", confirmServices: true });
  const entry = (await ok("GET", "/api/admin/audit"))[0];
  assert.deepEqual([entry.actorUid, entry.after.businessType, entry.changedFields.includes("businessType")], ["hq", "dentist", true]);
  // Nothing is asked when no service of the old type is on its screens, as Closed's dentist master only carries some.
  const next = await call("PATCH", own, { businessType: "pharmacy" });
  assert.deepEqual([next.status, next.body.error.details.promotions.sort()], [409, ["Afternoon", "Morning"]]);
});

test("a new location needs a store code and a business type, and is never made a Pharmacy by itself; its name can follow", async () => {
  const { call, ok, screen } = await setup();
  const make = (body) => call("POST", "/api/admin/pharmacies", { colours: COLOURS, ...body });
  const n = (await ok("GET", "/api/admin/pharmacies")).length;
  for (const body of [{ storeCode: "NEW-1" }, { storeCode: "NEW-1", businessType: "" }, { storeCode: "NEW-1", businessType: null }]) {
    const r = await make({ name: "New", ...body });
    assert.deepEqual([r.status, r.body.error.message], [400, "Choose a business type."]);
  }
  assert.equal((await make({ businessType: "dentist" })).status, 400);
  assert.equal((await make({ storeCode: "NEW-1", businessType: "vet" })).status, 400);
  assert.equal((await make({ storeCode: "VIC-MP-001", businessType: "dentist" })).body.error.code, "duplicate-store-code");
  assert.equal((await ok("GET", "/api/admin/pharmacies")).length, n);
  const made = (await make({ storeCode: "NEW-1", businessType: "dentist" })).body;
  assert.deepEqual([made.name, made.businessType, (await screen("NEW-1")).businessLabel], ["", "dentist", "Practice"]);
});

// ── which types a template is for (item 61) ──
const SALE = "seed-promotion-sale", CHRISTMAS = "seed-promotion-christmas";
const ALL = ["pharmacy", "dentist", "medical-centre"];

test("starting values: Big Brand Sale is for pharmacies only, everything else for every type, one added before included", async () => {
  const { store, add, ok, screen } = await setup();
  await ok("POST", "/api/admin/promotions", { name: "Local", promoId: "local", templateId: "builtin-promotion-scenes" });
  assert.equal("availableTo" in (await store.get("promotions", SALE)), false, "nothing is written for them");
  for (const p of await ok("GET", "/api/admin/promotions")) assert.deepEqual(p.availableTo, p.promoId === "sale" ? ["pharmacy"] : ALL, p.promoId);
  await add("dentist"); await add("medical-centre", "MED-1");
  for (const code of ["DEN-1", "MED-1"]) {
    const s = await screen(code);
    assert.deepEqual([s.promotions.sale, s.fallbackFor, Object.keys(s.promotions).length], [undefined, ["sale"], 10], code);
  }
  const ph = await screen("VIC-MP-001");
  assert.deepEqual([!!ph.promotions.sale, "fallbackFor" in ph, Object.keys(ph.promotions).length], [true, false, 11]);
});

test("the public read of a hidden template's campaign is its location's config with nothing to play, never an error", async () => {
  const { add, call } = await setup();
  await add("dentist");
  const read = (promo) => call("GET", "/api/screens/DEN-1", undefined, "hq", { promo });
  const hidden = await read("sale");
  assert.deepEqual([hidden.status, hidden.body.promotions, hidden.body.fallbackFor, hidden.body.fallback.beats[1].text], [200, {}, ["sale"], "for supporting your local dental practice"]);
  assert.equal((await read("morning")).status, 200);
  assert.deepEqual([(await read("nope")).status, (await read("nope")).body.error.code], [404, "unknown-promo"]);
});

test("Available to: an administrator's, at least one, audit-logged, and only the locations it touches are published again", async () => {
  const { add, call, ok, screen } = await setup();
  await add("dentist"); await add("medical-centre", "MED-1");
  const codes = ["VIC-MP-001", "DEN-1", "MED-1"], published = async () => Promise.all(codes.map(async (c) => (await screen(c)).publishedAt));
  const set = (availableTo, as) => call("PATCH", `/api/admin/promotions/${CHRISTMAS}`, { availableTo }, as);
  assert.equal((await set(["dentist"], "shop")).status, 403);
  for (const [bad, why] of [[[], /^Choose at least one business type\.$/], [["vet"], /availableTo must hold only/], ["dentist", /must be a list/], [null, /must be a list/]]) {
    const r = await set(bad);
    assert.equal(r.status, 400); assert.match(r.body.error.message, why);
  }
  const before = await published();
  assert.deepEqual((await set(["medical-centre", "medical-centre", "pharmacy"])).body.availableTo, ["pharmacy", "medical-centre"], "in the types' own order, once each");
  const after = await published();
  assert.deepEqual(codes.map((c, i) => after[i] !== before[i]), [false, true, false], "the dentist's only");
  assert.deepEqual([(await screen("DEN-1")).promotions.christmas, (await screen("DEN-1")).fallbackFor], [undefined, ["christmas", "sale"]]);
  assert.ok((await screen("MED-1")).promotions.christmas);
  const [entry] = await ok("GET", "/api/admin/audit");
  assert.deepEqual([entry.actorUid, entry.entity, entry.entityId, entry.changedFields, entry.availableTo], ["hq", "promotion", CHRISTMAS, ["availableTo"], { before: ALL, after: ["pharmacy", "medical-centre"] }]);
  // Another change of the template keeps it; all three again leaves the record as it was.
  assert.deepEqual((await ok("PATCH", `/api/admin/promotions/${CHRISTMAS}`, { name: "Xmas" })).availableTo, ["pharmacy", "medical-centre"]);
  assert.deepEqual((await set(ALL)).body.availableTo, ALL);
  assert.ok((await screen("DEN-1")).promotions.christmas);
  // Big Brand Sale for a dentist too, and back.
  assert.deepEqual((await ok("PATCH", `/api/admin/promotions/${SALE}`, { availableTo: ALL })).availableTo, ALL);
  assert.deepEqual([!!(await screen("DEN-1")).promotions.sale, (await screen("DEN-1")).fallbackFor], [true, undefined]);
});

test("a new template is for every type unless it says otherwise; a copy is for its original's", async () => {
  const { ok, call } = await setup();
  const make = (promoId, more) => ok("POST", "/api/admin/promotions", { name: promoId, promoId, ...more });
  assert.deepEqual((await make("a", { templateId: "builtin-promotion-scenes" })).availableTo, ALL);
  assert.deepEqual((await make("b", { templateId: "builtin-promotion-scenes", availableTo: ["dentist"] })).availableTo, ["dentist"]);
  assert.deepEqual((await make("big-sale", { from: SALE })).availableTo, ["pharmacy"]);
  assert.deepEqual((await make("any-sale", { from: SALE, availableTo: ALL })).availableTo, ALL);
  assert.equal((await call("POST", "/api/admin/promotions", { name: "c", promoId: "c", templateId: "builtin-promotion-scenes", availableTo: [] })).status, 400);
});

test("a store user is told nothing of a hidden template and can't save its content; what is stored stays and comes back", async () => {
  const { store, call, ok, screen } = await setup();
  const id = "seed-pharmacy-vic-mp-001", at = PH + id;
  // Its own version of the sale, and of a design of head office's own that will be for pharmacies only.
  const design = await ok("POST", "/api/admin/templates/builtin-promotion-scenes/clone", { name: "Winter design" });
  const winter = await ok("POST", "/api/admin/promotions", { name: "Winter", promoId: "winter", templateId: design.id, master: { greeting: "Winter", slots: [slot("", "x")] }, availableTo: ["pharmacy"] });
  await ok("PUT", `${at}/content/${SALE}`, { sale: { headline1: "Our own sale" } }, "shop");
  await ok("PUT", `${at}/content/${winter.id}`, { greeting: "Our own winter" }, "shop");
  await ok("PATCH", at, { detached: { [winter.id]: ["greeting"] } }, "shop");
  const list = async () => (await ok("GET", "/api/admin/promotions", undefined, "shop")).map((p) => p.promoId);
  assert.ok((await list()).includes("sale"));
  const before = await screen("VIC-MP-001");

  await ok("PATCH", at, { businessType: "dentist", confirmServices: true });
  const stored = async () => { const { content, detached } = await store.get("pharmacies", id); return [content[SALE], content[winter.id], detached[winter.id]]; };
  const kept = await stored();
  assert.deepEqual([kept[0].sale.headline1, kept[1].greeting, kept[2]], ["Our own sale", "Our own winter", ["greeting"]]);
  assert.deepEqual((await list()).filter((c) => ["sale", "winter"].includes(c)), []);
  const rec = await ok("GET", at, undefined, "shop"), row = (await ok("GET", "/api/admin/pharmacies", undefined, "shop")).find((x) => x.id === id);
  const designs = await ok("GET", "/api/admin/templates", undefined, "shop");
  assert.doesNotMatch(JSON.stringify([rec, row, designs, await ok("GET", "/api/admin/promotions", undefined, "shop")]), /Our own|Winter design|builtin-sale|seed-promotion-sale/);
  for (const [promotionId, body] of [[SALE, { sale: { headline1: "Sneaky" } }], [winter.id, { greeting: "Sneaky" }], [SALE, {}]]) {
    const r = await call("PUT", `${at}/content/${promotionId}`, body, "shop");
    assert.deepEqual([r.status, r.body.error.code], [403, "template-not-available"]);
    assert.match(r.body.error.message, /^This template is not available for your location, so nothing was saved\./);
  }
  assert.equal((await call("PATCH", at, { detached: { [winter.id]: [] } }, "shop")).status, 403);
  // What it may still do, answered the same way, loses none of it: the page sends only what it was given.
  const own = { ...(rec.detached || {}), [MORNING]: ["greeting"] };
  assert.doesNotMatch(JSON.stringify([await ok("PATCH", at, { detached: own }, "shop"), await ok("PUT", `${at}/content/${MORNING}`, { greeting: "Hi" }, "shop"), await ok("PUT", `${at}/details`, { suburb: "Here" }, "shop")]), /Our own/);
  assert.deepEqual(await stored(), kept);
  // An administrator still sees all of it.
  assert.equal((await ok("GET", at)).content[SALE].sale.headline1, "Our own sale");

  await ok("PATCH", at, { businessType: "pharmacy", confirmServices: true });
  const back = await screen("VIC-MP-001");
  assert.deepEqual([back.promotions.sale, back.promotions.winter], [before.promotions.sale, before.promotions.winter]);
  assert.ok((await list()).includes("winter"));
});

test("a type change names only services on templates the location had", async () => {
  const { add, call, ok } = await setup();
  const d = await add("dentist");
  for (const p of [MORNING, AFTERNOON]) await ok("PATCH", `/api/admin/promotions/${p}`, { availableTo: ["pharmacy", "medical-centre"] });
  assert.equal((await call("PATCH", PH + d.id, { businessType: "medical-centre" })).status, 200, "no dental service was on its screens");
});
