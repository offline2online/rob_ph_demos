"use strict";

// The seed's upgrade to the five signed-up stores on the DynamoDB store (pharmacy-screen/seed/README.md → "Promo
// Performance history"): Ocean Grove's Promo Performance history moves from VIC-MP-003 to VIC-MP-004 and the removed
// stores' is deleted, in transactions DynamoDB accepts (at most 100 items each) however many taps there are, and a
// re-run moves nothing. On the fake by default; on DynamoDB Local via test/dynamodb-local.integration.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createTestStore } = require("./test-store");

const PS = path.join(__dirname, "..", "..", "pharmacy-screen");
const { seedConfig, loadFixtures, ids } = require(path.join(PS, "seed", "seed.js"));
const { createMemoryBlobs } = require(path.join(PS, "config-api", "src", "adapters", "blobs"));
const { createPromoPerformance } = require(path.join(PS, "config-api", "src", "promo-performance"));
const { createLegacyWrites } = require(path.join(PS, "config-api", "test", "legacy-writes")); // how the last release logged
const { makeSeasonal, SEASONAL } = require("../../pharmacy-screen/seed/test/seasonal-store");

const ADMIN = { uid: "u-admin", email: "hq@example.com", admin: true };

// What a deployment seeded before the five signed-up stores holds (as in seed/test/seed.test.js).
function beforeTheFiveStores(f) {
  const byCode = Object.fromEntries(f.pharmacies.map((p) => [p.storeCode, p]));
  const retired = (key, code, name) => ({ ...byCode["VIC-MP-002"], key, storeCode: code, name, device: undefined, colours: { primary: "#111111", accent: "#eeeeee" } });
  const { formerStoreCodes: _f, ...oceanGrove } = byCode["VIC-MP-004"];
  return {
    ...f,
    retiredPharmacies: [],
    pharmacies: [byCode["VIC-MP-001"], retired("vic-mp-002", "VIC-MP-002", "Retired Store Two"), { ...oceanGrove, storeCode: "VIC-MP-003" },
      retired("vic-mp-004", "VIC-MP-004", "Retired Store Four"), byCode["VIC-MP-005"]],
  };
}

test("DynamoDB: upgrading to the five stores moves Ocean Grove's 45 taps to VIC-MP-004 and removes the retired stores' 30; a re-run moves nothing", async () => {
  const store = createTestStore();
  const blobs = createMemoryBlobs();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 10, 20, 0, 0, tick++)).toISOString();
  await seedConfig({ store, blobs, now, fixtures: beforeTheFiveStores(loadFixtures()) });
  const pp = createPromoPerformance({ store, now });
  const legacy = createLegacyWrites({ store, now });
  const tap = (storeCode, kind) => legacy.logTap(ADMIN, { storeCode, promoKind: "service", itemId: ids.service("vacc"), kind, name: "Vaccinations", featuredIn: [ids.promotion("morning")] });
  for (let i = 0; i < 45; i++) await tap("VIC-MP-003", i % 3 ? "sale" : "enquiry");
  for (let i = 0; i < 15; i++) { await tap("VIC-MP-002", "sale"); await tap("VIC-MP-004", "enquiry"); }

  const report = await seedConfig({ store, blobs, now });
  assert.deepEqual(report.history.moved.map((h) => [h.from, h.to, h.events, h.counters]), [["VIC-MP-003", "VIC-MP-004", 45, true]]);
  assert.deepEqual(report.history.removed.map((h) => [h.storeCode, h.events]).sort(), [["VIC-MP-002", 15], ["VIC-MP-004", 15]]);
  const totals = await pp.totals(ADMIN, {});
  assert.deepEqual(totals.stores, ["VIC-MP-004"]);
  assert.deepEqual(totals.rows.find((r) => r.itemId === ids.service("vacc")).toDate, { enquiry: 15, sale: 30 });
  const rows = (await pp.activity(ADMIN, { all: "1" })).rows;
  assert.equal(rows.length, 45);
  assert.ok(rows.every((r) => r.storeCode === "VIC-MP-004" && r.pharmacy === "Ocean Grove Terrace Pharmacy"));

  await tap("VIC-MP-003", "sale"); // Edithvale's own
  const again = await seedConfig({ store, blobs, now, reset: true });
  assert.deepEqual(again.history, { moved: [], removed: [] });
  const after = (await pp.activity(ADMIN, { all: "1" })).rows;
  assert.deepEqual(after.filter((r) => r.storeCode === "VIC-MP-003").map((r) => r.pharmacy), ["Edithvale Pharmacy"]);
  assert.equal(after.filter((r) => r.storeCode === "VIC-MP-004").length, 45);
});

test("DynamoDB: Seasonal becomes the six day templates, edited copy kept; a second run writes nothing", async () => {
  const store = createTestStore();
  const blobs = createMemoryBlobs();
  await seedConfig({ store, blobs });
  await makeSeasonal(store, ({ seasonal, pharmacies }) => {
    seasonal.master.occasions.christmas.beats[0].text = "HQ Christmas";
    pharmacies.find((p) => p.id === ids.pharmacy("aspendale")).content[SEASONAL].occasions["new-year"].beats[1].dur = 9;
  });
  const report = await seedConfig({ store, blobs });
  assert.deepEqual([report.split.templates.length, report.split.pharmacies, report.split.removed], [6, ["VIC-MP-002"], ["occasions"]]);
  const promos = (await store.get("screens", "VIC-MP-002")).promotions;
  assert.equal("occasions" in promos, false);
  assert.equal(promos.christmas.content.beats[0].text, "HQ Christmas");
  assert.deepEqual(promos["new-years"].content.beats.map((b) => b.dur), [2, 9, 3]);
  const state = async () => JSON.stringify(await Promise.all(["promotions", "pharmacies", "screens", "audit"].map((c) => store.list(c))));
  const after = await state();
  assert.deepEqual((await seedConfig({ store, blobs })).split, { templates: [], pharmacies: [], removed: [] });
  assert.equal(await state(), after);
});
