"use strict";

// Promo Performance (src/promo-performance.js) over the HTTP surface, against the in-memory adapters (or, with
// PS_TEST_STORE, another store with the same contract: aws/test/ runs this file against the DynamoDB store).
// The ticket's test steps:
//   1. HQ creates, edits and removes a brand campaign, uploads and clears its thumbnail; a store user gets 403
//   2. a store user logs an enquiry and a sale for a brand campaign and a service; totals go up by one
//   3. undo last sale brings the sale total back down; undo with nothing to undo is a no-op
//   4. a store user cannot write or read another store's events
//   5. HQ totals for all pharmacies equal the sum across stores, for each period (and byStore breaks them down)
// plus records per promotion and the logging streak (item 40),
// plus SKU, RRP and category on brand campaigns, services and pharmacy brands, kept with each tap (item 42),
// plus HQ's Activity log: every tap and undo, filtered and paged, administrators only (item 43),
// plus the Sydney day and week boundaries.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createConfigApi } = require("../src/api");
const { createMemoryStore } = require("../src/adapters/memory-store");
const { createMemoryBlobs } = require("../src/adapters/blobs");
const { createStaticAuth } = require("../src/adapters/auth");
const { imageSize, sydneyDay, sydneyWeekStart, sydneyHour, recordGroupOf, rollRecord, recordSale, streakAfterTap, streakDays } = require("../src/promo-performance");

const COLOURS = { primary: "#0A7D5A", accent: "#f2a900" };

// A PNG header saying width × height (enough for the size check; the body is never decoded).
function png(width, height, extra = "") {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return Buffer.concat([b, Buffer.from(extra)]);
}

// A minimal JPEG: SOI, an APP0 segment, then a baseline SOF0 saying height × width.
function jpeg(width, height) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

async function setup({ start = Date.UTC(2026, 11, 3, 23, 0, 0) } = {}) {
  const store = process.env.PS_TEST_STORE ? require(process.env.PS_TEST_STORE).createTestStore() : createMemoryStore();
  const blobs = createMemoryBlobs();
  const clock = { t: start };
  const api = createConfigApi({
    store,
    blobs,
    auth: createStaticAuth({
      hq: { uid: "ph-hq-1", email: "hq@example.com", admin: true },
      ocean: { uid: "ph-store-7", admin: false, stores: ["VIC-MP-004"] },
      beau: { uid: "ph-store-1", admin: false, stores: ["VIC-MP-001"] },
      viewer: { uid: "u-viewer", admin: false },
    }),
    // Each call one second on, so every record's stamp differs.
    now: () => new Date((clock.t += 1000)).toISOString(),
  });
  const call = (method, path, { as = "hq", body, headers = {}, query = {} } = {}) => {
    const h = { ...headers };
    if (as) h.authorization = `Bearer ${as}`;
    let buf;
    if (Buffer.isBuffer(body)) buf = body;
    else if (body !== undefined) {
      buf = Buffer.from(JSON.stringify(body));
      h["content-type"] = h["content-type"] || "application/json";
    }
    return api.handle({ method, path, headers: h, query, body: buf });
  };
  const ocean = (await call("POST", "/api/admin/pharmacies", { body: { storeCode: "VIC-MP-004", name: "Ocean Grove Terrace Pharmacy", colours: COLOURS } })).body;
  const beau = (await call("POST", "/api/admin/pharmacies", { body: { storeCode: "VIC-MP-001", name: "Beaumaris Pharmacy", colours: COLOURS } })).body;
  const morning = (await call("POST", "/api/admin/promotions", { body: { name: "Morning", promoId: "morning", templateId: "builtin-promotion-scenes" } })).body;
  const lamisil = (await call("POST", "/api/admin/brand-campaigns", { body: { brand: "Lamisil", campaign: "Tinea and fungal nail treatment", thumbnailLabel: "ASK US", thumbnailHeadline: "Treat tinea fast" } })).body;
  return { api, store, blobs, call, clock, ocean, beau, morning, lamisil };
}

const row = (totals, promoKind, itemId) => totals.rows.find((r) => r.promoKind === promoKind && r.itemId === itemId);
// A service tap's extra fields: its name and the promotions featuring it.
const svcBody = (morning) => ({ name: "Blood pressure checks", featuredIn: [morning.id] });

// ── 1. brand campaigns ──────────────────────────────────────────────────

test("brand campaigns: HQ creates, edits, uploads and clears a thumbnail, removes; store users read only", async () => {
  const { call, blobs, lamisil } = await setup();
  assert.equal(lamisil.brand, "Lamisil");
  assert.equal(lamisil.thumbnail, null);
  assert.equal(lamisil.sortOrder, 0);
  assert.equal(lamisil.version, 1);

  const loreal = await call("POST", "/api/admin/brand-campaigns", { body: { brand: "L'Oréal", campaign: "Summer sun care range" } });
  assert.equal(loreal.status, 201);
  assert.equal(loreal.body.sortOrder, 1, "a new campaign goes after the last one");
  assert.equal(loreal.body.thumbnailLabel, "");

  // Sort order decides the list order.
  const moved = await call("PATCH", `/api/admin/brand-campaigns/${loreal.body.id}`, { body: { sortOrder: 0, campaign: "Sun care", thumbnail: { url: "https://evil.example/x.png" } }, headers: { "if-match": '"1"' } });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.campaign, "Sun care");
  assert.equal(moved.body.thumbnail, null, "a JSON body cannot set the thumbnail");
  assert.equal(moved.body.version, 2);
  assert.equal((await call("PATCH", `/api/admin/brand-campaigns/${loreal.body.id}`, { body: { brand: "x" }, headers: { "if-match": '"1"' } })).status, 409, "stale version");
  await call("PATCH", `/api/admin/brand-campaigns/${lamisil.id}`, { body: { sortOrder: 5 } });
  assert.deepEqual((await call("GET", "/api/admin/brand-campaigns")).body.map((c) => c.brand), ["L'Oréal", "Lamisil"]);

  // Validation.
  assert.equal((await call("POST", "/api/admin/brand-campaigns", { body: { campaign: "No brand" } })).status, 400);
  assert.equal((await call("POST", "/api/admin/brand-campaigns", { body: { brand: "B", campaign: "C", thumbnailLabel: "x".repeat(25) } })).status, 400);
  assert.equal((await call("POST", "/api/admin/brand-campaigns", { body: { brand: "<b>B</b>", campaign: "C" } })).status, 400);
  assert.equal((await call("POST", "/api/admin/brand-campaigns", { body: { brand: "B", campaign: "C", sortOrder: -1 } })).status, 400);

  // Thumbnail: 330 × 400 PNG, JPEG or WebP, to the media bucket; replacing removes the old object.
  const thumbPath = `/api/admin/brand-campaigns/${lamisil.id}/thumbnail`;
  const up = await call("PUT", thumbPath, { body: png(330, 400), headers: { "content-type": "image/png" } });
  assert.equal(up.status, 200);
  assert.match(up.body.thumbnail.path, new RegExp(`^pharmacyScreen/media/brand-campaigns/${lamisil.id}/[0-9a-f]+\\.png$`));
  assert.equal(up.body.thumbnail.width, 330);
  assert.ok(blobs.objects.has(up.body.thumbnail.path));
  const up2 = await call("PUT", thumbPath, { body: jpeg(330, 400), headers: { "content-type": "image/jpeg" } });
  assert.equal(up2.status, 200);
  assert.ok(up2.body.thumbnail.path.endsWith(".jpg"));
  assert.ok(!blobs.objects.has(up.body.thumbnail.path), "the replaced thumbnail is removed");
  assert.equal((await call("PUT", thumbPath, { body: png(660, 800), headers: { "content-type": "image/png" } })).status, 400, "wrong size");
  assert.equal((await call("PUT", thumbPath, { body: Buffer.from("not an image"), headers: { "content-type": "image/png" } })).status, 400);
  assert.equal((await call("PUT", thumbPath, { body: png(330, 400), headers: { "content-type": "image/gif" } })).status, 415);
  const cleared = await call("DELETE", thumbPath);
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.thumbnail, null);
  assert.equal(blobs.objects.size, 0, "clearing removes the object");

  // Store users and other non-admins: read only.
  for (const as of ["ocean", "beau"]) {
    assert.equal((await call("GET", "/api/admin/brand-campaigns", { as })).status, 200);
    assert.equal((await call("GET", `/api/admin/brand-campaigns/${lamisil.id}`, { as })).body.brand, "Lamisil");
  }
  const refused = [
    ["POST", "/api/admin/brand-campaigns", { brand: "B", campaign: "C" }],
    ["PATCH", `/api/admin/brand-campaigns/${lamisil.id}`, { brand: "Hacked" }],
    ["PUT", `/api/admin/brand-campaigns/${lamisil.id}`, { brand: "Hacked" }],
    ["DELETE", `/api/admin/brand-campaigns/${lamisil.id}`],
    ["DELETE", thumbPath],
  ];
  for (const [method, path, body] of refused) {
    assert.equal((await call(method, path, { as: "ocean", body })).status, 403, `${method} ${path} as a store user`);
    assert.equal((await call(method, path, { as: "viewer", body })).status, 403, `${method} ${path} as non-admin`);
    assert.equal((await call(method, path, { as: null, body })).status, 401, `${method} ${path} without a token`);
  }
  assert.equal((await call("PUT", thumbPath, { as: "ocean", body: png(330, 400), headers: { "content-type": "image/png" } })).status, 403);
  assert.equal((await call("GET", "/api/admin/brand-campaigns", { as: "viewer" })).status, 403, "a non-admin with no store reads nothing");
  assert.equal((await call("GET", `/api/admin/brand-campaigns/${lamisil.id}`)).body.brand, "Lamisil", "nothing refused took effect");

  // Remove: the record and its thumbnail go.
  await call("PUT", thumbPath, { body: png(330, 400), headers: { "content-type": "image/png" } });
  assert.equal(blobs.objects.size, 1);
  const del = await call("DELETE", `/api/admin/brand-campaigns/${lamisil.id}`);
  assert.equal(del.status, 200);
  assert.equal(blobs.objects.size, 0);
  assert.equal((await call("GET", `/api/admin/brand-campaigns/${lamisil.id}`)).status, 404);

  // Every write is audit-logged.
  const audit = (await call("GET", "/api/admin/audit", { query: { entity: "brandCampaign" } })).body;
  assert.ok(audit.some((a) => a.action === "create") && audit.some((a) => a.action === "upload") && audit.some((a) => a.action === "remove-media") && audit.some((a) => a.action === "delete"));
  assert.equal(audit.find((a) => a.action === "delete").actorEmail, "hq@example.com");
});

// ── 2 and 3. taps, totals and undo ──────────────────────────────────────

test("a store user logs enquiries and sales for a brand campaign and a service; totals go up by one each", async () => {
  const { call, lamisil, morning } = await setup();
  const before = (await call("GET", "/api/admin/promo-totals", { as: "ocean", query: { storeCode: "VIC-MP-004" } })).body;
  assert.equal(before.timeZone, "Australia/Sydney");
  assert.deepEqual(row(before, "brandCampaign", lamisil.id).today, { enquiry: 0, sale: 0 }, "a campaign has a row before its first tap");
  assert.equal(row(before, "brandCampaign", lamisil.id).name, "Lamisil");
  assert.equal(row(before, "legacyPromotion", morning.id), undefined, "a promotion has no row of its own");

  for (const [promoKind, itemId, extra] of [["brandCampaign", lamisil.id, {}], ["service", "bp-1", svcBody(morning)]]) {
    for (const kind of ["enquiry", "sale"]) {
      const r = await call("POST", "/api/admin/promo-taps", { as: "ocean", body: { storeCode: "VIC-MP-004", promoKind, itemId, ...extra, kind } });
      assert.equal(r.status, 201, `${promoKind} ${kind}`);
      assert.equal(r.body.event.storeCode, "VIC-MP-004");
      assert.equal(r.body.event.userId, "ph-store-7");
      assert.equal(r.body.event.kind, kind);
      assert.ok(r.body.event.at);
      assert.equal(r.body.counts.today[kind], 1);
    }
  }
  const after = (await call("GET", "/api/admin/promo-totals", { as: "ocean", query: { storeCode: "VIC-MP-004" } })).body;
  for (const [k, id] of [["brandCampaign", lamisil.id], ["service", "bp-1"]]) {
    for (const p of ["today", "week", "toDate"]) assert.deepEqual(row(after, k, id)[p], { enquiry: 1, sale: 1 }, `${k} ${p}`);
  }
  assert.deepEqual(after.summary.brandCampaign.today, { enquiry: 1, sale: 1 });
  assert.deepEqual(after.summary.service.toDate, { enquiry: 1, sale: 1 });
  assert.deepEqual(after.summary.pharmacy.toDate, { enquiry: 1, sale: 1 }, "services and brands together");
  assert.equal(row(after, "service", "bp-1").name, "Blood pressure checks");
  assert.deepEqual(row(after, "service", "bp-1").featuredIn, [{ id: morning.id, name: "Morning" }]);

  // With one store, the store code may be left out.
  assert.equal((await call("POST", "/api/admin/promo-taps", { as: "ocean", body: { promoKind: "brandCampaign", itemId: lamisil.id, kind: "sale" } })).status, 201);

  // Bad input and unknown promotions.
  for (const body of [
    { promoKind: "brandCampaign", itemId: lamisil.id, kind: "refund" },
    { promoKind: "other", itemId: lamisil.id, kind: "sale" },
    { promoKind: "brandCampaign", kind: "sale" },
    { promoKind: "brandCampaign", itemId: lamisil.id, kind: "sale", storeCode: 7 },
  ]) {
    assert.equal((await call("POST", "/api/admin/promo-taps", { as: "ocean", body })).status, 400, JSON.stringify(body));
  }
  assert.equal((await call("POST", "/api/admin/promo-taps", { as: "ocean", body: { promoKind: "brandCampaign", itemId: "nope", kind: "sale" } })).status, 404);
  assert.equal((await call("POST", "/api/admin/promo-taps", { as: "ocean", body: { promoKind: "own", itemId: morning.id, kind: "sale" } })).status, 400, "never against a promotion itself");
  assert.equal((await call("POST", "/api/admin/promo-taps", { as: "ocean", body: { promoKind: "brand", promoId: lamisil.id, kind: "sale" } })).status, 400, "the old brand campaign body is refused, not counted as a pharmacy brand");
  assert.equal((await call("POST", "/api/admin/promo-taps", { body: { storeCode: "VIC-MP-999", promoKind: "brandCampaign", itemId: lamisil.id, kind: "sale" } })).status, 404, "no pharmacy has that store code");
  assert.equal((await call("POST", "/api/admin/promo-taps", { as: "viewer", body: { storeCode: "VIC-MP-004", promoKind: "brandCampaign", itemId: lamisil.id, kind: "sale" } })).status, 403);
});

test("undo last: removes the most recent tap of that kind for that promotion today; nothing to undo is a no-op", async () => {
  const { call, store, lamisil, morning } = await setup();
  const tap = (kind, promoKind = "brandCampaign", itemId = lamisil.id) => call("POST", "/api/admin/promo-taps", { as: "ocean", body: { storeCode: "VIC-MP-004", promoKind, itemId, ...(promoKind === "service" ? svcBody(morning) : {}), kind } });
  const undo = (kind, promoKind = "brandCampaign", itemId = lamisil.id) => call("POST", "/api/admin/promo-taps/undo", { as: "ocean", body: { storeCode: "VIC-MP-004", promoKind, itemId, kind } });
  const totals = async () => (await call("GET", "/api/admin/promo-totals", { as: "ocean" })).body;

  // Nothing yet.
  const none = await undo("sale");
  assert.equal(none.status, 200);
  assert.equal(none.body.undone, null);

  await tap("sale");
  const second = (await tap("sale")).body.event;
  await tap("enquiry");
  await tap("sale", "service", "bp-1");
  assert.deepEqual(row(await totals(), "brandCampaign", lamisil.id).toDate, { enquiry: 1, sale: 2 });

  const u = await undo("sale");
  assert.equal(u.status, 200);
  assert.equal(u.body.undone.id, second.id, "the most recent sale");
  // Item 43: the tap's event stays, marked undone, and an undo event referencing it is added.
  const kept = await store.get("promoTaps", second.id);
  assert.equal(kept.kind, "sale", "its event is kept");
  assert.ok(kept.undoneAt, "and marked undone");
  assert.equal(kept.undoneBy, "ph-store-7");
  const undoEvent = await store.get("promoTaps", u.body.undoId);
  assert.equal(undoEvent.kind, "undo");
  assert.equal(undoEvent.undoes, second.id);
  assert.equal(undoEvent.undoneKind, "sale");
  assert.equal(undoEvent.storeCode, "VIC-MP-004");
  assert.equal(undoEvent.name, "Lamisil");
  const t = await totals();
  assert.deepEqual(row(t, "brandCampaign", lamisil.id).today, { enquiry: 1, sale: 1 });
  assert.deepEqual(row(t, "brandCampaign", lamisil.id).toDate, { enquiry: 1, sale: 1 });
  assert.deepEqual(row(t, "service", "bp-1").today, { enquiry: 0, sale: 1 }, "another item is untouched");

  assert.ok((await undo("sale")).body.undone);
  assert.equal((await undo("sale")).body.undone, null, "nothing left to undo");
  assert.deepEqual(row(await totals(), "brandCampaign", lamisil.id).today, { enquiry: 1, sale: 0 }, "never below zero");
});

test("undo is today only (Sydney): yesterday's taps stay; a removed campaign's tap can still be undone", async () => {
  // 3 Dec 2026 12:30 UTC = 23:30 on 3 Dec in Sydney (AEDT, UTC+11).
  const { call, clock, lamisil } = await setup({ start: Date.UTC(2026, 11, 3, 12, 30, 0) });
  const body = { storeCode: "VIC-MP-004", promoKind: "brandCampaign", itemId: lamisil.id, kind: "sale" };
  const first = (await call("POST", "/api/admin/promo-taps", { as: "ocean", body })).body.event;
  assert.equal(first.day, "2026-12-03");
  clock.t = Date.UTC(2026, 11, 3, 13, 30, 0); // 00:30 on 4 Dec in Sydney
  assert.equal((await call("POST", "/api/admin/promo-taps/undo", { as: "ocean", body })).body.undone, null, "yesterday's sale is not undone");
  const t = (await call("GET", "/api/admin/promo-totals", { as: "ocean" })).body;
  assert.equal(t.today, "2026-12-04");
  assert.deepEqual(row(t, "brandCampaign", lamisil.id).today, { enquiry: 0, sale: 0 });
  assert.deepEqual(row(t, "brandCampaign", lamisil.id).week, { enquiry: 0, sale: 1 }, "3 and 4 Dec are in the same week (from Monday 30 Nov)");

  // Tap, then HQ removes the campaign: the tap can still be undone, and the history keeps its name.
  await call("POST", "/api/admin/promo-taps", { as: "ocean", body });
  await call("DELETE", `/api/admin/brand-campaigns/${lamisil.id}`);
  assert.equal((await call("POST", "/api/admin/promo-taps", { as: "ocean", body })).status, 404, "no new taps on a removed campaign");
  assert.ok((await call("POST", "/api/admin/promo-taps/undo", { as: "ocean", body })).body.undone);
  const gone = row((await call("GET", "/api/admin/promo-totals")).body, "brandCampaign", lamisil.id);
  assert.equal(gone.removed, true);
  assert.equal(gone.name, "Lamisil");
  assert.deepEqual(gone.toDate, { enquiry: 0, sale: 1 });
});

// ── 4. store users are held to their own store ──────────────────────────

test("a store user cannot write or read another store's events", async () => {
  const { call, lamisil } = await setup();
  const other = { storeCode: "VIC-MP-001", promoKind: "brandCampaign", itemId: lamisil.id, kind: "sale" };
  await call("POST", "/api/admin/promo-taps", { as: "beau", body: other });
  assert.equal((await call("POST", "/api/admin/promo-taps", { as: "ocean", body: other })).status, 403);
  assert.equal((await call("POST", "/api/admin/promo-taps/undo", { as: "ocean", body: other })).status, 403);
  assert.equal((await call("POST", "/api/admin/promo-taps", { as: "ocean", body: { ...other, storeCode: "VIC-MP-999" } })).status, 403, "same answer for a store that does not exist");
  assert.equal((await call("GET", "/api/admin/promo-totals", { as: "ocean", query: { storeCode: "VIC-MP-001" } })).status, 403);
  // "All" for a store user is their own stores only.
  const mine = (await call("GET", "/api/admin/promo-totals", { as: "ocean", query: { storeCode: "all" } })).body;
  assert.deepEqual(mine.stores, []);
  assert.deepEqual(row(mine, "brandCampaign", lamisil.id).toDate, { enquiry: 0, sale: 0 });
  // Beaumaris's sale is still there.
  assert.deepEqual(row((await call("GET", "/api/admin/promo-totals", { as: "beau" })).body, "brandCampaign", lamisil.id).toDate, { enquiry: 0, sale: 1 });
});

// ── 5. all pharmacies = the sum across stores ───────────────────────────

test("HQ totals for all pharmacies equal the sum across stores for each period", async () => {
  // Thursday 3 Dec 2026, 10:00 in Sydney.
  const { call, clock, lamisil, morning } = await setup({ start: Date.UTC(2026, 11, 2, 23, 0, 0) });
  const tap = (as, storeCode, promoKind, itemId, kind) => call("POST", "/api/admin/promo-taps", { as, body: { storeCode, promoKind, itemId, ...(promoKind === "brandCampaign" ? {} : svcBody(morning)), kind } });
  // Last week (Sunday 29 Nov, Sydney), this week (Monday 30 Nov) and today.
  clock.t = Date.UTC(2026, 10, 28, 23, 0, 0);
  await tap("ocean", "VIC-MP-004", "brandCampaign", lamisil.id, "sale");
  clock.t = Date.UTC(2026, 10, 29, 23, 0, 0);
  await tap("ocean", "VIC-MP-004", "brandCampaign", lamisil.id, "enquiry");
  await tap("beau", "VIC-MP-001", "service", "bp-1", "sale");
  clock.t = Date.UTC(2026, 11, 2, 23, 0, 0);
  await tap("ocean", "VIC-MP-004", "brandCampaign", lamisil.id, "sale");
  await tap("beau", "VIC-MP-001", "brandCampaign", lamisil.id, "enquiry");
  await tap("hq", "VIC-MP-001", "brandCampaign", lamisil.id, "sale");

  const all = (await call("GET", "/api/admin/promo-totals", { query: { storeCode: "all" } })).body;
  assert.equal(all.today, "2026-12-03");
  assert.equal(all.weekStart, "2026-11-30");
  assert.deepEqual(all.stores, ["VIC-MP-001", "VIC-MP-004"]);
  const per = await Promise.all(["VIC-MP-001", "VIC-MP-004"].map(async (s) => (await call("GET", "/api/admin/promo-totals", { query: { storeCode: s } })).body));
  for (const r of all.rows) {
    for (const p of ["today", "week", "toDate"]) {
      const sum = per.reduce((acc, t) => {
        const x = (row(t, r.promoKind, r.itemId) || { [p]: { enquiry: 0, sale: 0 } })[p];
        return { enquiry: acc.enquiry + x.enquiry, sale: acc.sale + x.sale };
      }, { enquiry: 0, sale: 0 });
      assert.deepEqual(r[p], sum, `${r.promoKind} ${r.itemId} ${p}`);
    }
  }
  assert.deepEqual(row(all, "brandCampaign", lamisil.id).today, { enquiry: 1, sale: 2 });
  assert.deepEqual(row(all, "brandCampaign", lamisil.id).week, { enquiry: 2, sale: 2 });
  assert.deepEqual(row(all, "brandCampaign", lamisil.id).toDate, { enquiry: 2, sale: 3 });
  assert.deepEqual(all.summary.pharmacy.week, { enquiry: 0, sale: 1 });
  // No store code means all.
  assert.deepEqual((await call("GET", "/api/admin/promo-totals")).body.rows, all.rows);
  assert.equal((await call("GET", "/api/admin/promo-totals", { query: { storeCode: "not a code" } })).status, 400);

  // byStore: each store's own rows with any activity to date, the same numbers as asking for that store alone.
  assert.equal(all.byStore, undefined, "no breakdown unless asked");
  const by = (await call("GET", "/api/admin/promo-totals", { query: { storeCode: "all", byStore: "1" } })).body;
  assert.deepEqual(by.rows, all.rows);
  assert.deepEqual(by.byStore.map((s) => s.storeCode), ["VIC-MP-001", "VIC-MP-004"]);
  for (const s of by.byStore) {
    const alone = per[s.storeCode === "VIC-MP-001" ? 0 : 1];
    const active = alone.rows.filter((r) => r.toDate.enquiry > 0 || r.toDate.sale > 0);
    assert.deepEqual(s.rows, active, s.storeCode);
  }
  assert.deepEqual(by.byStore[0].rows.map((r) => `${r.promoKind}:${r.itemId}`).sort(), [`brandCampaign:${lamisil.id}`, "service:bp-1"].sort());
  // A store user's breakdown holds only their own store.
  const mine = (await call("GET", "/api/admin/promo-totals", { as: "ocean", query: { byStore: "true" } })).body;
  assert.deepEqual(mine.byStore.map((s) => s.storeCode), ["VIC-MP-004"]);
});

// ── item 38: services and brands, never promotions ─────────────────────

test("services and brands: name and featuredIn as at the tap, checked; renamed items keep history; old promotion-level counts are history only", async () => {
  const { call, store, morning, lamisil } = await setup();
  const sale = (await call("POST", "/api/admin/promotions", { body: { name: "Sales Promos", promoId: "sale", templateId: "builtin-sale" } })).body;
  const tap = (body) => call("POST", "/api/admin/promo-taps", { as: "ocean", body: { storeCode: "VIC-MP-004", kind: "sale", ...body } });
  const totals = async (query = {}) => (await call("GET", "/api/admin/promo-totals", { as: "ocean", query })).body;

  // A brand of the pharmacy's Sales Promos.
  const r = await tap({ promoKind: "brand", itemId: "natio", name: "Natio", featuredIn: [sale.id, "not-a-promotion"] });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.event.featuredIn, [{ id: sale.id, name: "Sales Promos" }], "unknown promotions are dropped, the rest named");
  assert.equal(r.body.event.itemId, "natio");
  assert.equal(r.body.event.name, "Natio");
  let t = await totals();
  assert.deepEqual(row(t, "brand", "natio").today, { enquiry: 0, sale: 1 });
  assert.deepEqual(t.summary.brand.today, { enquiry: 0, sale: 1 });
  assert.deepEqual(t.summary.pharmacy.today, { enquiry: 0, sale: 1 });
  assert.deepEqual(t.summary.brandCampaign.today, { enquiry: 0, sale: 0 }, "a pharmacy brand is not a brand campaign");
  assert.deepEqual(row(t, "brandCampaign", lamisil.id).today, { enquiry: 0, sale: 0 });

  // A service and a brand with the same key are two items.
  await tap({ promoKind: "service", itemId: "natio", name: "Natio consult", featuredIn: [morning.id] });
  t = await totals();
  assert.deepEqual(row(t, "service", "natio").toDate, { enquiry: 0, sale: 1 });
  assert.deepEqual(row(t, "brand", "natio").toDate, { enquiry: 0, sale: 1 });

  // The name (and the promotions featuring it) are the newest tap's; the history stays under the same id.
  await tap({ promoKind: "brand", itemId: "natio", name: "NATIO", featuredIn: [sale.id], kind: "enquiry" });
  t = await totals();
  assert.equal(row(t, "brand", "natio").name, "NATIO");
  assert.deepEqual(row(t, "brand", "natio").toDate, { enquiry: 1, sale: 1 });

  // Bad items: no name, no promotion featuring it, a bad id, too many promotions.
  for (const body of [
    { promoKind: "brand", itemId: "natio", featuredIn: [sale.id] },
    { promoKind: "brand", itemId: "natio", name: "Natio" },
    { promoKind: "brand", itemId: "natio", name: "Natio", featuredIn: [] },
    { promoKind: "brand", itemId: "has space", name: "Natio", featuredIn: [sale.id] },
    { promoKind: "brand", itemId: "natio", name: "<b>Natio</b>", featuredIn: [sale.id] },
    { promoKind: "brand", itemId: "natio", name: "Natio", featuredIn: Array.from({ length: 13 }, (_, i) => `p${i}`) },
    { promoKind: "brand", itemId: "natio", name: "Natio", featuredIn: ["nope"] },
  ]) {
    assert.equal((await tap(body)).status, 400, JSON.stringify(body));
  }

  // Undo needs only the item.
  const u = await call("POST", "/api/admin/promo-taps/undo", { as: "ocean", body: { promoKind: "brand", itemId: "natio", kind: "enquiry" } });
  assert.ok(u.body.undone);
  assert.deepEqual(row(await totals(), "brand", "natio").today, { enquiry: 0, sale: 1 });

  // Counts logged against a promotion before item 38 ("own:<id>") are read back as legacyPromotion rows, by store
  // too, and are not in the pharmacy tiles.
  await store.transaction(async (tx) => {
    const c = await tx.get("promoTapCounts", "VIC-MP-004");
    tx.set("promoTapCounts", "VIC-MP-004", { ...c, total: { ...c.total, [`own:${morning.id}`]: { enquiry: 2, sale: 3 } } });
  });
  t = await totals({ byStore: "1" });
  const old = row(t, "legacyPromotion", morning.id);
  assert.equal(old.name, "Morning");
  assert.deepEqual(old.toDate, { enquiry: 2, sale: 3 });
  assert.deepEqual(t.summary.legacyPromotion.toDate, { enquiry: 2, sale: 3 });
  assert.deepEqual(t.summary.pharmacy.toDate, { enquiry: 0, sale: 2 }, "history is not in the pharmacy totals (2 sales: the brand and the service)");
  const mine = t.byStore.find((s) => s.storeCode === "VIC-MP-004").rows;
  assert.ok(mine.some((x) => x.promoKind === "legacyPromotion" && x.itemId === morning.id));
  assert.deepEqual(mine.find((x) => x.promoKind === "brand").featuredIn, [{ id: sale.id, name: "Sales Promos" }]);
});

test("a store can have counts for at most 300 services and brands", async () => {
  const { call, store, morning } = await setup();
  const total = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`svc:s${i}`, { enquiry: 1, sale: 0 }]));
  await store.transaction(async (tx) => tx.set("promoTapCounts", "VIC-MP-004", { storeCode: "VIC-MP-004", total, days: {}, today: { day: null, stacks: {} }, names: {} }));
  const tap = (itemId) => call("POST", "/api/admin/promo-taps", { as: "ocean", body: { promoKind: "service", itemId, ...svcBody(morning), kind: "sale" } });
  assert.equal((await tap("s7")).status, 201, "one it already counts");
  assert.equal((await tap("s300")).status, 409, "a new one past the limit");
});

// ── 6. daily series (the Results tab, REQUIREMENTS.md item 39) ─────────

test("promo-series: per-day counts per item for the range and the previous range, Sydney days; tiles' summary; a store user held to their own store", async () => {
  const { call, store, morning, lamisil, clock } = await setup();
  // Today is 2026-12-04 in Sydney. A tap through the API, then earlier days written into the counters directly.
  assert.equal((await call("POST", "/api/admin/promo-taps", { as: "ocean", body: { promoKind: "service", itemId: "bp", ...svcBody(morning), kind: "sale" } })).status, 201);
  assert.equal((await call("POST", "/api/admin/promo-taps", { as: "ocean", body: { promoKind: "brandCampaign", itemId: lamisil.id, kind: "enquiry" } })).status, 201);
  await store.transaction(async (tx) => {
    const c = await tx.get("promoTapCounts", "VIC-MP-004");
    tx.set("promoTapCounts", "VIC-MP-004", {
      ...c,
      days: {
        ...c.days,
        "2026-12-01": { "svc:bp": { enquiry: 1, sale: 2 }, [`brand:${lamisil.id}`]: { enquiry: 0, sale: 4 } },
        "2026-11-25": { "svc:bp": { enquiry: 0, sale: 3 } }, // previous 7-day range (Nov 21-27)
        "2026-11-01": { "pbrand:natio": { enquiry: 0, sale: 5 } }, // only in the 28-day ranges' previous range
        "2026-11-26": { [`own:${morning.id}`]: { enquiry: 9, sale: 9 } }, // history: never a series
      },
      names: { ...c.names, "pbrand:natio": { name: "NATIO", featuredIn: [{ id: "p-sale", name: "Sales Promos" }] } },
    });
  });
  await store.transaction(async (tx) => tx.set("promoTapCounts", "VIC-MP-001", { storeCode: "VIC-MP-001", total: {}, days: { "2026-12-02": { "svc:bp": { enquiry: 0, sale: 7 } } }, today: { day: null, stacks: {} }, names: {} }));
  const series = async (query, as = "hq") => call("GET", "/api/admin/promo-series", { as, query });

  // Defaults: the last 14 days to today, sales.
  let r = await series({ storeCode: "VIC-MP-004" }, "ocean");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.metric, "sale");
  assert.equal(r.body.from, "2026-11-21");
  assert.equal(r.body.to, "2026-12-04");
  assert.equal(r.body.previousFrom, "2026-11-07");
  assert.equal(r.body.previousTo, "2026-11-20");
  assert.equal(r.body.days.length, 14);
  assert.equal(r.body.timeZone, "Australia/Sydney");

  // Last 7 days of sales: Nov 28 - Dec 4 against Nov 21 - 27, day for day.
  r = await series({ storeCode: "VIC-MP-004", from: "2026-11-28", to: "2026-12-04", metric: "sale" }, "ocean");
  assert.deepEqual(r.body.days, ["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
  assert.deepEqual(r.body.previousDays[0], "2026-11-21");
  const bp = r.body.series.find((x) => x.promoKind === "service" && x.itemId === "bp");
  assert.equal(bp.name, "Blood pressure checks");
  assert.deepEqual(bp.featuredIn, [{ id: morning.id, name: "Morning" }]);
  assert.deepEqual(bp.current, [0, 0, 0, 2, 0, 0, 1], "Dec 1: 2, today's tap: 1");
  assert.deepEqual(bp.previous, [0, 0, 0, 0, 3, 0, 0], "Nov 25 lines up with Dec 2");
  assert.equal(bp.total, 3);
  assert.equal(bp.previousTotal, 3);
  const lam = r.body.series.find((x) => x.promoKind === "brandCampaign");
  assert.deepEqual(lam.current, [0, 0, 0, 4, 0, 0, 0]);
  assert.equal(r.body.series.some((x) => x.itemId === "natio"), false, "nothing in either range: no line");
  assert.equal(r.body.series.some((x) => x.promoKind === "legacyPromotion"), false, "promotion-level history is never a line");
  // The tiles: enquiries and sales together, both ranges.
  assert.deepEqual(r.body.summary.brandCampaign, { current: { enquiry: 1, sale: 4 }, previous: { enquiry: 0, sale: 0 } });
  assert.deepEqual(r.body.summary.pharmacy, { current: { enquiry: 1, sale: 3 }, previous: { enquiry: 0, sale: 3 } });

  // Enquiries.
  r = await series({ storeCode: "VIC-MP-004", from: "2026-11-28", to: "2026-12-04", metric: "enquiry" }, "ocean");
  assert.deepEqual(r.body.series.find((x) => x.itemId === lamisil.id).current, [0, 0, 0, 0, 0, 0, 1]);

  // 28 days reaches back 56: the brand logged on Nov 1 is in the previous range (Oct 10 - Nov 6).
  r = await series({ storeCode: "VIC-MP-004", from: "2026-11-07", to: "2026-12-04" }, "ocean");
  const natio = r.body.series.find((x) => x.itemId === "natio");
  assert.equal(natio.name, "NATIO");
  assert.equal(natio.total, 0);
  assert.equal(natio.previousTotal, 5);
  assert.equal(r.body.previousFrom, "2026-10-10");

  // A store user: their own store only (another store's code is refused; "all" means theirs).
  assert.equal((await series({ storeCode: "VIC-MP-001" }, "ocean")).status, 403);
  r = await series({ storeCode: "all", from: "2026-11-28" }, "ocean");
  assert.deepEqual(r.body.stores, ["VIC-MP-004"]);
  // HQ: every store added together.
  r = await series({ storeCode: "all", from: "2026-11-28" });
  assert.deepEqual(r.body.stores, ["VIC-MP-001", "VIC-MP-004"]);
  assert.deepEqual(r.body.series.find((x) => x.itemId === "bp").current, [0, 0, 0, 2, 7, 0, 1]);
  // storeCount (Brand Campaigns' Pharmacies column, item 41): how many stores logged it in either range.
  assert.equal(r.body.series.find((x) => x.itemId === "bp").storeCount, 2, "both stores logged blood pressure checks");
  assert.equal(r.body.series.find((x) => x.itemId === lamisil.id).storeCount, 1, "only Ocean Grove logged Lamisil");
  r = await series({ storeCode: "VIC-MP-001", from: "2026-11-28" });
  assert.equal(r.body.series.find((x) => x.itemId === "bp").storeCount, 1, "one store asked for: at most 1");
  assert.equal(r.body.series.find((x) => x.itemId === lamisil.id).storeCount, 0, "a brand campaign no one logged here: 0");

  // Validation.
  for (const query of [{ metric: "value" }, { from: "2026-13-01" }, { to: "2026-12-05" }, { from: "2026-11-06", to: "2026-12-04" }, { from: "2026-12-04", to: "2026-12-01" }, { storeCode: "bad code" }]) {
    assert.equal((await series({ storeCode: "VIC-MP-004", ...query })).status, 400, JSON.stringify(query));
  }
  assert.equal((await series({}, null)).status, 401);
  // Days older than the counters keep (56) read as 0, they are not refused.
  clock.t += 60 * 86400000;
  r = await series({ storeCode: "VIC-MP-004", from: "2026-12-04", to: "2026-12-04" });
  assert.equal(r.status, 200);
  assert.ok(r.body.keptFrom > "2026-12-04");
});

// ── records and streak (item 40) ────────────────────────────────────────

// Sydney wall-clock time (AEDT in December, UTC+11) as the test clock's milliseconds; `now` adds 1 s per call.
const syd = (day, hour) => { const [y, m, d] = day.split("-").map(Number); return Date.UTC(y, m - 1, d, hour - 11, 0, 0); };

test("records: a sale beating a promotion's best day or week is reported once; Morning or Afternoon by time of day; undo takes it off", async () => {
  const { call, clock, morning, lamisil } = await setup({ start: syd("2026-12-04", 10) });
  const afternoon = (await call("POST", "/api/admin/promotions", { body: { name: "Afternoon", promoId: "afternoon", templateId: "builtin-promotion-scenes" } })).body;
  const both = { promoKind: "service", itemId: "seed-service-bp", name: "Blood pressure checks", featuredIn: [morning.id, afternoon.id] };
  const sale = async (body = both) => {
    const r = await call("POST", "/api/admin/promo-taps", { as: "ocean", body: { storeCode: "VIC-MP-004", kind: "sale", ...body } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  const undoSale = (body = both) => call("POST", "/api/admin/promo-taps/undo", { as: "ocean", body: { storeCode: "VIC-MP-004", kind: "sale", promoKind: body.promoKind, itemId: body.itemId } });
  const recs = async (as = "ocean") => (await call("GET", "/api/admin/promo-records", { as, query: { storeCode: "VIC-MP-004" } })).body;
  const group = (r, id) => r.records.find((g) => g.group === id);

  // Friday 4 Dec, 10:00: the first sales ever. Nothing to beat yet, so no record.
  let r = await sale();
  assert.deepEqual(r.records, []);
  assert.equal(r.event.group, "morning", "featured in Morning and Afternoon, logged before noon");
  assert.deepEqual(r.event.featuredIn.map((f) => f.name), ["Morning", "Afternoon"]);
  assert.deepEqual((await sale()).records, []);

  // Saturday 5 Dec, 10:00: the third sale beats Friday's 2.
  clock.t = syd("2026-12-05", 10);
  assert.deepEqual((await sale()).records, []);
  assert.deepEqual((await sale()).records, [], "equal to the best day is not a record");
  r = await sale();
  assert.deepEqual(r.records, [{ group: "morning", name: "Morning", period: "day", count: 3, best: 2 }]);
  assert.deepEqual((await sale()).records, [], "once per record per day");
  assert.equal((await undoSale()).status, 200);
  assert.deepEqual((await sale()).records, [], "not again after an undo");
  let g = group(await recs(), "morning");
  assert.deepEqual([g.today, g.week, g.bestDay, g.bestWeek, g.recordThisWeek], [4, 6, 4, 6, true]);

  // Monday 7 Dec, 13:00: a new week; the same service now counts towards Afternoon. Saturday's record is last week's.
  clock.t = syd("2026-12-07", 13);
  r = await sale();
  assert.equal(r.event.group, "afternoon");
  r = await recs();
  g = group(r, "morning");
  assert.deepEqual([g.today, g.week, g.bestDay, g.bestWeek, g.recordThisWeek], [0, 0, 4, 6, false]);
  g = group(r, "afternoon");
  assert.deepEqual([g.today, g.week, g.bestDay, g.bestWeek], [1, 1, 1, 1]);
  assert.deepEqual(r.records.map((x) => x.name), ["Brand campaigns", "Sales Promos", "Morning", "Afternoon"]);

  // Tuesday 8 Dec, 09:00: the 5th Morning sale beats the best day (4), the 7th the best week (6).
  clock.t = syd("2026-12-08", 9);
  const set = [];
  for (let i = 0; i < 7; i++) set.push((await sale()).records);
  assert.deepEqual(set.slice(0, 4), [[], [], [], []]);
  assert.deepEqual(set[4], [{ group: "morning", name: "Morning", period: "day", count: 5, best: 4 }]);
  assert.deepEqual(set[5], []);
  assert.deepEqual(set[6], [{ group: "morning", name: "Morning", period: "week", count: 7, best: 6 }]);
  g = group(await recs(), "morning");
  assert.deepEqual([g.today, g.week, g.bestDay, g.bestWeek, g.recordThisWeek], [7, 7, 7, 7, true]);

  // An enquiry is never a record; a brand campaign's and a Sales Promos brand's sales count towards their own.
  r = await call("POST", "/api/admin/promo-taps", { as: "ocean", body: { storeCode: "VIC-MP-004", kind: "enquiry", ...both } });
  assert.deepEqual(r.body.records, []);
  assert.equal((await sale({ promoKind: "brandCampaign", itemId: lamisil.id })).event.group, "brandCampaigns");
  const salePromo = (await call("POST", "/api/admin/promotions", { body: { name: "Sales Promos", promoId: "sale", templateId: "builtin-sale" } })).body;
  assert.equal((await sale({ promoKind: "brand", itemId: "voltaren", name: "Voltaren", featuredIn: [salePromo.id] })).event.group, "salesPromos");
  r = await recs();
  assert.equal(group(r, "brandCampaigns").today, 1);
  assert.equal(group(r, "salesPromos").today, 1);

  // Undoing a sale takes it off its promotion's day and week.
  assert.equal((await undoSale()).status, 200);
  g = group(await recs(), "morning");
  assert.deepEqual([g.today, g.week], [6, 6]);

  // Another store's records: refused for a store user, readable by head office.
  assert.equal((await call("GET", "/api/admin/promo-records", { as: "beau", query: { storeCode: "VIC-MP-004" } })).status, 403);
  assert.equal((await call("GET", "/api/admin/promo-records", { as: "ocean", query: {} })).status, 400);
  assert.equal(group(await recs("hq"), "morning").bestWeek, 6, "this week (6 after the undo) ties last week's best");
});

test("streak: consecutive Sydney days with an enquiry or sale; a day with none resets it; undoing today's only tap takes today off", async () => {
  const { call, clock, lamisil } = await setup({ start: syd("2026-12-03", 9) });
  const tap = (kind = "enquiry") => call("POST", "/api/admin/promo-taps", { as: "ocean", body: { storeCode: "VIC-MP-004", promoKind: "brandCampaign", itemId: lamisil.id, kind } });
  const streak = async () => (await call("GET", "/api/admin/promo-records", { as: "ocean", query: { storeCode: "VIC-MP-004" } })).body.streak;

  assert.deepEqual(await streak(), { days: 0, from: null, loggedToday: false }, "nothing logged yet");
  assert.equal((await tap()).body.streak.days, 1);
  assert.equal((await tap("sale")).body.streak.days, 1, "a second tap the same day is the same day");
  clock.t = syd("2026-12-04", 23); // 23:00 Friday
  assert.equal((await tap()).body.streak.days, 2);
  clock.t = syd("2026-12-05", 8);
  assert.deepEqual(await streak(), { days: 2, from: "2026-12-03", loggedToday: false }, "not broken until a whole day is missed");
  assert.equal((await tap("sale")).body.streak.days, 3);

  // Undo today's only... (two taps today: undo one, still logged today)
  assert.equal((await tap()).body.streak.days, 3);
  await call("POST", "/api/admin/promo-taps/undo", { as: "ocean", body: { storeCode: "VIC-MP-004", promoKind: "brandCampaign", itemId: lamisil.id, kind: "enquiry" } });
  assert.equal((await streak()).days, 3, "a sale is still logged today");
  await call("POST", "/api/admin/promo-taps/undo", { as: "ocean", body: { storeCode: "VIC-MP-004", promoKind: "brandCampaign", itemId: lamisil.id, kind: "sale" } });
  assert.deepEqual(await streak(), { days: 2, from: "2026-12-03", loggedToday: false }, "nothing left today: back to yesterday");

  // Sunday 6 Dec has no taps, so on Monday the streak is gone and the next tap starts a new one.
  clock.t = syd("2026-12-07", 10);
  assert.equal((await streak()).days, 0);
  assert.equal((await tap()).body.streak.days, 1);
  assert.equal((await streak()).from, "2026-12-07");
});

// ── SKU, RRP and category (REQUIREMENTS.md item 42) ─────────────────────

test("SKU, RRP and category: brand campaigns keep them, checked; taps store them as at the tap, so later edits never rewrite history", async () => {
  const { call, store, morning, lamisil } = await setup();
  assert.equal(lamisil.sku, "", "a campaign saved without a SKU has none (it shows No SKU)");
  assert.equal(lamisil.rrp, null);
  assert.equal(lamisil.category, "");
  const patch = (body) => call("PATCH", `/api/admin/brand-campaigns/${lamisil.id}`, { body });
  let r = await patch({ sku: " sku-10021 ", rrp: "$19.99", category: "antifungals" });
  assert.equal(r.status, 200);
  assert.equal(r.body.sku, "SKU-10021", "trimmed and upper-cased");
  assert.equal(r.body.rrp, 19.99, "a number, from \"$19.99\"");
  assert.equal(r.body.category, "Antifungals", "one of the list, matched without regard to case");
  for (const bad of [{ sku: "SKU 1" }, { sku: "PHS-FLU" }, { sku: "X".repeat(41) }, { sku: ["A", "B"] }, { rrp: "abc" }, { rrp: 0 }, { rrp: -2 }, { category: "Snacks" }]) {
    assert.equal((await patch(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call("PATCH", `/api/admin/brand-campaigns/${lamisil.id}`, { as: "ocean", body: { sku: "X" } })).status, 403, "store users only read campaigns");
  assert.equal((await patch({ rrp: null })).body.rrp, null, "the RRP can be cleared");
  await patch({ rrp: 19.99 });

  // A brand campaign's are read from the campaign at the tap.
  const tap = (body) => call("POST", "/api/admin/promo-taps", { as: "ocean", body: { storeCode: "VIC-MP-004", kind: "sale", ...body } });
  r = await tap({ promoKind: "brandCampaign", itemId: lamisil.id, sku: "IGNORED" });
  assert.equal(r.status, 201);
  assert.equal(r.body.event.sku, "SKU-10021");
  assert.equal(r.body.event.rrp, 19.99);
  assert.equal(r.body.event.category, "Antifungals");
  const firstId = r.body.event.id;

  // A library service's: head office's PHS- SKU and its category; a hand-typed service has none.
  const svc = (await call("POST", "/api/admin/services", { body: { label: "Blood pressure", category: "Health checks", sku: "phs-bp-check" } })).body;
  assert.equal(svc.sku, "PHS-BP-CHECK");
  r = await tap({ promoKind: "service", itemId: svc.id, name: "Blood pressure checks", featuredIn: [morning.id], sku: "NOT-THIS" });
  assert.equal(r.body.event.sku, "PHS-BP-CHECK", "read on the server, never taken from the browser");
  assert.equal(r.body.event.category, "Health checks");
  assert.equal(r.body.event.rrp, null, "services have no RRP");
  r = await tap({ promoKind: "service", itemId: "custom-ear-checks", name: "Ear checks", featuredIn: [morning.id] });
  assert.equal(r.status, 201);
  assert.equal(r.body.event.sku, null);

  // A pharmacy brand's: sent with the tap from its Sales Promos copy; anything that does not check out is dropped, and
  // the tap is never refused over it.
  const sale = (await call("POST", "/api/admin/promotions", { body: { name: "Sales Promos", promoId: "sale", templateId: "builtin-sale" } })).body;
  r = await tap({ promoKind: "brand", itemId: "natio", name: "Natio", featuredIn: [sale.id], sku: "nat-200", rrp: 24.95, category: "Skincare" });
  assert.equal(r.status, 201);
  assert.deepEqual([r.body.event.sku, r.body.event.rrp, r.body.event.category], ["NAT-200", 24.95, "Skincare"]);
  r = await tap({ promoKind: "brand", itemId: "toshi", name: "Toshi", featuredIn: [sale.id], sku: "has space", rrp: "lots", category: "Snacks" });
  assert.equal(r.status, 201);
  assert.deepEqual([r.body.event.sku, r.body.event.rrp, r.body.event.category], [null, null, null]);

  // Editing the campaign later changes what new taps carry, never the stored event.
  await patch({ sku: "SKU-99999", rrp: 21.5, category: "Skincare" });
  const stored = await store.get("promoTaps", firstId);
  assert.deepEqual([stored.sku, stored.rrp, stored.category], ["SKU-10021", 19.99, "Antifungals"]);

  // Totals and series rows carry the SKU: a current campaign's as it is now, anything else's as at its last tap.
  const t = (await call("GET", "/api/admin/promo-totals", { as: "ocean" })).body;
  assert.equal(row(t, "brandCampaign", lamisil.id).sku, "SKU-99999");
  assert.equal(row(t, "service", svc.id).sku, "PHS-BP-CHECK");
  assert.equal(row(t, "brand", "natio").sku, "NAT-200");
  assert.equal(row(t, "brand", "natio").rrp, 24.95);
  assert.equal(row(t, "service", "custom-ear-checks").sku, null);
  const s = (await call("GET", "/api/admin/promo-series", { as: "ocean" })).body;
  const sr = (kind, id) => s.series.find((x) => x.promoKind === kind && x.itemId === id);
  assert.equal(sr("brandCampaign", lamisil.id).sku, "SKU-99999");
  assert.equal(sr("brand", "natio").sku, "NAT-200");
  assert.equal(sr("service", svc.id).sku, "PHS-BP-CHECK");
  const hq = (await call("GET", "/api/admin/promo-totals", { query: { byStore: "1" } })).body;
  const mine = hq.byStore.find((b) => b.storeCode === "VIC-MP-004").rows.find((x) => x.promoKind === "brand" && x.itemId === "natio");
  assert.equal(mine.sku, "NAT-200", "byStore rows carry the store's own");
});

test("service SKUs: PHS- and a short code, made from the label when none is given, unique, kept when the service is renamed, administrators only", async () => {
  const { call, store } = await setup();
  const create = (body, as = "hq") => call("POST", "/api/admin/services", { as, body });
  const flu = (await create({ label: "Flu vaccine", sku: "PHS-FLU-VACC" })).body;
  assert.equal(flu.sku, "PHS-FLU-VACC");
  assert.equal((await create({ label: "Other", sku: "PHS-FLU-VACC" })).status, 409, "unique");
  for (const sku of ["FLU-VACC", "PHS-", "PHS-flu vacc", "PHS-" + "A".repeat(40)]) assert.equal((await create({ label: "Bad", sku })).status, 400, sku);
  const made = (await create({ label: "Medication reviews" })).body;
  assert.equal(made.sku, "PHS-MEDICATION-REVIEWS", "made from the label");
  const again = (await create({ label: "Medication reviews" })).body;
  assert.equal(again.sku, "PHS-MEDICATION-REVIEWS-2", "a clash gets a number");
  assert.equal((await create({ label: "Mine" }, "ocean")).status, 403, "store users cannot add services");

  // Renaming keeps it; the same SKU may be sent back; a different one is refused; store users cannot change it.
  const path = `/api/admin/services/${made.id}`;
  let r = await call("PATCH", path, { body: { label: "Medicine review", headline: "Medication reviews" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.sku, "PHS-MEDICATION-REVIEWS");
  assert.equal((await call("PATCH", path, { body: { sku: "PHS-MEDICATION-REVIEWS", line1: "x" } })).status, 200);
  assert.equal((await call("PATCH", path, { body: { sku: "PHS-MED-REVIEW" } })).status, 400);
  assert.equal((await call("PATCH", path, { as: "ocean", body: { label: "Mine" } })).status, 403);

  // A service stored before SKUs: listed with one made from its label, and given the library's own code once.
  await store.transaction(async (tx) => { tx.set("services", "old-bp", { label: "Blood pressure", category: "Health checks", version: 1 }); });
  const listed = (await call("GET", "/api/admin/services", { as: "ocean" })).body.find((x) => x.id === "old-bp");
  assert.equal(listed.sku, "PHS-BLOOD-PRESSURE");
  r = await call("PATCH", "/api/admin/services/old-bp", { body: { sku: "PHS-BP-CHECK" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.sku, "PHS-BP-CHECK");
  assert.equal((await call("PATCH", "/api/admin/services/old-bp", { body: { sku: "PHS-BP" } })).status, 400, "then never changed");
});

test("Sales Promos brandDetails: one SKU, RRP and category per brand, checked when the pharmacy's copy is saved", async () => {
  const { call, ocean } = await setup();
  const sale = (await call("POST", "/api/admin/promotions", { body: { name: "Sales Promos", promoId: "sale", templateId: "builtin-sale" } })).body;
  const put = (s) => call("PATCH", `/api/admin/pharmacies/${ocean.id}`, { body: { content: { [sale.id]: { sale: { brands: ["NATIO", "TOSHI"], ...s } } } } });
  assert.equal((await put({ brandDetails: { natio: { sku: "NAT-200", rrp: 24.95, category: "Skincare" }, toshi: { sku: "", rrp: null, category: "" } } })).status, 200);
  for (const brandDetails of [{ natio: { sku: "A B" } }, { natio: { sku: ["A", "B"] } }, { natio: { rrp: "x" } }, { natio: { category: "Snacks" } }, { "Not A Key": {} }, [], { natio: "NAT-200" }]) {
    assert.equal((await put({ brandDetails })).status, 400, JSON.stringify(brandDetails));
  }
});

test("record helpers: promotion of a tap, rolling a finished day and week into the bests, streak arithmetic", () => {
  const at = (h) => new Date(syd("2026-12-04", h)).toISOString();
  const both = [{ id: "a", promoId: "morning" }, { id: "b", promoId: "afternoon" }];
  assert.equal(sydneyHour(at(11)), 11);
  assert.equal(recordGroupOf("service", both, at(11)), "morning");
  assert.equal(recordGroupOf("service", both, at(12)), "afternoon", "12:00 is the afternoon");
  assert.equal(recordGroupOf("service", [both[1]], at(9)), "afternoon", "only featured in Afternoon: Afternoon, whatever the time");
  assert.equal(recordGroupOf("service", [{ id: "c", promoId: "evening-clone" }], at(9)), null, "a clone counts towards neither");
  assert.equal(recordGroupOf("brand", [], at(9)), "salesPromos");
  assert.equal(recordGroupOf("brandCampaign", [], at(9)), "brandCampaigns");

  let r = rollRecord({ day: { on: "2026-12-04", n: 5 }, week: { from: "2026-11-30", n: 9 }, bestDay: { on: "2026-11-20", n: 3 }, bestWeek: { from: "2026-11-16", n: 12 } }, "2026-12-07", "2026-12-07");
  assert.deepEqual([r.day, r.week, r.bestDay, r.bestWeek], [{ on: "2026-12-07", n: 0 }, { from: "2026-12-07", n: 0 }, { on: "2026-12-04", n: 5 }, { from: "2026-11-16", n: 12 }]);

  const c = {};
  assert.deepEqual(recordSale(c, "morning", "2026-12-04", "2026-11-30", 1), []);
  assert.deepEqual(recordSale(c, null, "2026-12-04", "2026-11-30", 1), [], "no promotion, no record");
  assert.equal(c.records.morning.day.n, 1);

  assert.deepEqual(streakAfterTap(null, "2026-12-04"), { from: "2026-12-04", last: "2026-12-04" });
  assert.deepEqual(streakAfterTap({ from: "2026-12-01", last: "2026-12-03" }, "2026-12-04"), { from: "2026-12-01", last: "2026-12-04" });
  assert.deepEqual(streakAfterTap({ from: "2026-12-01", last: "2026-12-02" }, "2026-12-04"), { from: "2026-12-04", last: "2026-12-04" });
  assert.equal(streakDays({ from: "2026-12-01", last: "2026-12-03" }, "2026-12-04"), 3);
  assert.equal(streakDays({ from: "2026-12-01", last: "2026-12-02" }, "2026-12-04"), 0);
});

// ── helpers ─────────────────────────────────────────────────────────────

test("Sydney days and weeks follow daylight saving; image sizes are read from the file header", () => {
  assert.equal(sydneyDay("2026-12-03T12:59:59Z"), "2026-12-03"); // 23:59:59 AEDT
  assert.equal(sydneyDay("2026-12-03T13:00:00Z"), "2026-12-04");
  assert.equal(sydneyDay("2026-06-03T13:59:59Z"), "2026-06-03"); // 23:59:59 AEST
  assert.equal(sydneyDay("2026-06-03T14:00:00Z"), "2026-06-04");
  assert.equal(sydneyWeekStart("2026-11-29T12:59:59Z"), "2026-11-23", "Sunday 23:59 is the end of the week");
  assert.equal(sydneyWeekStart("2026-11-29T13:00:00Z"), "2026-11-30", "Monday 00:00 starts a new one");
  assert.deepEqual(imageSize("image/png", png(330, 400)), { width: 330, height: 400 });
  assert.deepEqual(imageSize("image/jpeg", jpeg(330, 400)), { width: 330, height: 400 });
  const webp = Buffer.alloc(30);
  webp.write("RIFF", 0, "ascii");
  webp.write("WEBP", 8, "ascii");
  webp.write("VP8X", 12, "ascii");
  webp.writeUIntLE(329, 24, 3);
  webp.writeUIntLE(399, 27, 3);
  assert.deepEqual(imageSize("image/webp", webp), { width: 330, height: 400 });
  assert.equal(imageSize("image/png", Buffer.from("nope")), null);
});

// ── a real JPEG through the HTTP adapters ───────────────────────────────

// What the editor uploads: a real 330 × 400 JPEG, re-encoded in the browser (Chromium canvas, quality 0.88). The test
// fixture is that file's bytes, base64. Firebase: a Hosting rewrite hands the request to the function, which reads
// req.rawBody (Cloud Functions has already read the body). The dev server and any plain Node server stream it instead.
test("a real 330 × 400 JPEG reaches the thumbnail upload intact through the Cloud Functions and plain HTTP adapters", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const http = require("node:http");
  const { toNodeHandler } = require("../src/http");
  const realJpeg = Buffer.from(fs.readFileSync(path.join(__dirname, "../../fixtures/thumbnail-330x400.jpg.b64"), "utf8").trim(), "base64");
  assert.deepEqual(imageSize("image/jpeg", realJpeg), { width: 330, height: 400 });
  const { api, blobs, lamisil } = await setup();
  const handler = toNodeHandler(api);
  const thumbPath = `/api/admin/brand-campaigns/${lamisil.id}/thumbnail`;

  // 1. Cloud Functions' onRequest (behind the Firebase Hosting rewrite): body already in req.rawBody.
  const res = { statusCode: 0, headers: {}, body: "", setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b; } };
  await handler({ method: "PUT", url: thumbPath, originalUrl: thumbPath, headers: { authorization: "Bearer hq", "content-type": "image/jpeg" }, rawBody: realJpeg }, res);
  assert.equal(res.statusCode, 200, res.body);
  const viaFunctions = JSON.parse(res.body).thumbnail;
  assert.ok(viaFunctions.path.endsWith(".jpg"));
  assert.ok(blobs.objects.get(viaFunctions.path).buffer.equals(realJpeg), "the stored bytes are the uploaded bytes");

  // 2. A plain Node HTTP server (the dev server's shape): the body is streamed.
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const put = await fetch(base + thumbPath, { method: "PUT", headers: { Authorization: "Bearer hq", "Content-Type": "image/jpeg" }, body: realJpeg });
    assert.equal(put.status, 200);
    const viaHttp = (await put.json()).thumbnail;
    assert.ok(blobs.objects.get(viaHttp.path).buffer.equals(realJpeg));
    // A refused upload answers a readable message the editor shows under the fields.
    const wrong = await fetch(base + thumbPath, { method: "PUT", headers: { Authorization: "Bearer hq", "Content-Type": "image/png" }, body: png(400, 400) });
    assert.equal(wrong.status, 400);
    assert.match((await wrong.json()).error.message, /330 × 400 px \(this one is 400 × 400\)/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("activity log (item 43): every enquiry, sale and undo, newest first, filtered and paged; administrators only", async () => {
  // 4 Dec 2026 00:00 UTC = 11:00 on 4 Dec in Sydney.
  const { call, clock, store, lamisil, morning } = await setup({ start: Date.UTC(2026, 11, 4, 0, 0, 0) });
  const sale = (await call("POST", "/api/admin/promotions", { body: { name: "Sales Promos", promoId: "sale", templateId: "builtin-sale" } })).body;
  const afternoon = (await call("POST", "/api/admin/promotions", { body: { name: "Afternoon", promoId: "afternoon", templateId: "builtin-promotion-scenes" } })).body;
  const tap = (as, storeCode, kind, extra) => call("POST", "/api/admin/promo-taps", { as, body: { storeCode, kind, ...extra } });
  const lam = { promoKind: "brandCampaign", itemId: lamisil.id };
  const natio = { promoKind: "brand", itemId: "natio", name: "Natio", featuredIn: [sale.id], sku: "NAT-200", category: "Skincare" };
  const bp = { promoKind: "service", itemId: "bp-1", name: "Blood pressure checks", featuredIn: [morning.id, afternoon.id] };
  const log = async (query = {}, as = "hq") => call("GET", "/api/admin/promo-activity", { as, query });

  // Two days ago (2 Dec, Sydney): one enquiry at Beaumaris, outside a "today" range.
  clock.t = Date.UTC(2026, 11, 1, 22, 0, 0);
  await tap("beau", "VIC-MP-001", "enquiry", lam);
  // Today: Ocean Grove logs a Lamisil sale, a Natio enquiry, a blood pressure sale in the morning; then undoes the sale.
  clock.t = Date.UTC(2026, 11, 3, 22, 0, 0); // 09:00 on 4 Dec, Sydney
  const s1 = (await tap("ocean", "VIC-MP-004", "sale", lam)).body.event;
  await tap("ocean", "VIC-MP-004", "enquiry", natio);
  await tap("ocean", "VIC-MP-004", "sale", bp);
  const u = await call("POST", "/api/admin/promo-taps/undo", { as: "ocean", body: { storeCode: "VIC-MP-004", ...lam, kind: "sale" } });
  assert.ok(u.body.undoId);
  // The counters still say the sale was taken back.
  const t = (await call("GET", "/api/admin/promo-totals", { as: "ocean" })).body;
  assert.deepEqual(row(t, "brandCampaign", lamisil.id).today, { enquiry: 0, sale: 0 });

  // Store users can't open it.
  assert.equal((await log({}, "ocean")).status, 403);
  assert.equal((await log({}, "viewer")).status, 403);

  // Default: the last 3 days to today, every store, newest first.
  let r = await log();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.from, "2026-12-02");
  assert.equal(r.body.to, "2026-12-04");
  assert.equal(r.body.total, 5);
  assert.deepEqual(r.body.rows.map((x) => x.event), ["undo", "sale", "enquiry", "sale", "enquiry"]);
  const [undoRow, bpRow, natioRow, saleRow, beauRow] = r.body.rows;
  assert.equal(undoRow.undoes, s1.id);
  assert.equal(undoRow.name, "Lamisil");
  assert.equal(undoRow.promotion, "Brand campaigns");
  assert.equal(saleRow.id, s1.id);
  assert.equal(saleRow.undone, true, "the undone sale keeps its own row");
  assert.deepEqual([saleRow.date, saleRow.time, saleRow.storeCode, saleRow.pharmacy, saleRow.name], ["2026-12-04", "09:00", "VIC-MP-004", "Ocean Grove Terrace Pharmacy", "Lamisil"]);
  assert.deepEqual([natioRow.name, natioRow.sku, natioRow.category, natioRow.promotion], ["Natio", "NAT-200", "Skincare", "Sales Promos"]);
  assert.equal(bpRow.promotion, "Morning", "a service in Morning and Afternoon counts towards the one running at the tap");
  assert.equal(beauRow.date, "2026-12-02");
  assert.equal(beauRow.pharmacy, "Beaumaris Pharmacy");
  assert.match(saleRow.loggedBy, /^User ph-store/, "no email on that sign-in: a shortened user id");

  // Filters: store, event, campaign or promotion, date range.
  assert.deepEqual((await log({ storeCode: "VIC-MP-001" })).body.rows.map((x) => x.storeCode), ["VIC-MP-001"]);
  assert.deepEqual((await log({ event: "undo" })).body.rows.map((x) => x.id), [undoRow.id]);
  assert.equal((await log({ event: "sale" })).body.total, 2);
  assert.equal((await log({ event: "enquiry" })).body.total, 2);
  assert.deepEqual((await log({ promo: "salesPromos" })).body.rows.map((x) => x.name), ["Natio"]);
  assert.deepEqual((await log({ promo: "morning" })).body.rows.map((x) => x.name), ["Blood pressure checks"]);
  assert.equal((await log({ promo: "afternoon" })).body.total, 0);
  assert.equal((await log({ promo: "brandCampaigns" })).body.total, 3);
  assert.equal((await log({ from: "2026-12-04", to: "2026-12-04" })).body.total, 4, "Today");

  // Paging, and all=1 for the export.
  r = await log({ limit: 2, offset: 2 });
  assert.equal(r.body.total, 5);
  assert.deepEqual(r.body.rows.map((x) => x.id), [natioRow.id, saleRow.id]);
  assert.equal((await log({ all: 1, limit: 1 })).body.rows.length, 5);

  // An administrator's email is shown as Logged by.
  await tap("hq", "VIC-MP-004", "enquiry", lam);
  assert.equal((await log()).body.rows[0].loggedBy, "hq@example.com");

  // Bad input.
  assert.equal((await log({ event: "refund" })).status, 400);
  assert.equal((await log({ promo: "closed" })).status, 400);
  assert.equal((await log({ from: "2026-08-01", to: "2026-12-04" })).status, 400, "at most 92 days");
  assert.equal((await log({ to: "2026-12-05" })).status, 400, "not after today");
  assert.equal((await log({ limit: 500 })).status, 400);

  // Nothing was deleted: the log keeps both the tap and its undo.
  const events = await store.list("promoTaps");
  assert.equal(events.filter((e) => e.kind === "undo").length, 1);
  assert.ok(events.find((e) => e.id === s1.id).undoneAt);
});

test("mergeCounts: one pharmacy's counters from its old and new store code add up as one", () => {
  const { mergeCounts } = require("../src/promo-performance");
  const older = {
    storeCode: "VIC-MP-003", updatedAt: "2026-12-01T01:00:00.000Z",
    total: { "svc:a": { enquiry: 2, sale: 3 }, "brand:b": { enquiry: 1, sale: 0 } },
    days: { "2026-12-01": { "svc:a": { enquiry: 1, sale: 2 } } },
    today: { day: "2026-12-01", stacks: { "svc:a": { enquiry: ["e1"], sale: ["s1", "s2"] } } },
    names: { "svc:a": { name: "Old name" }, "brand:b": { name: "Brand B" } },
    records: { morning: { day: { on: "2026-12-01", n: 2 }, week: { from: "2026-11-30", n: 3 }, bestDay: { on: "2026-11-20", n: 5 }, bestWeek: { from: "2026-11-16", n: 9 }, setOn: null, dayCelebrated: null, weekCelebrated: null } },
    streak: { from: "2026-11-28", last: "2026-12-01" },
  };
  const newer = {
    storeCode: "VIC-MP-004", updatedAt: "2026-12-01T02:00:00.000Z",
    total: { "svc:a": { enquiry: 0, sale: 1 } },
    days: { "2026-12-01": { "svc:a": { enquiry: 0, sale: 1 } } },
    today: { day: "2026-12-01", stacks: { "svc:a": { enquiry: [], sale: ["s3"] } } },
    names: { "svc:a": { name: "New name" } },
    records: { morning: { day: { on: "2026-12-01", n: 1 }, week: { from: "2026-11-30", n: 1 }, bestDay: { on: "2026-11-25", n: 6 }, bestWeek: { from: null, n: 0 }, setOn: "2026-11-25", dayCelebrated: null, weekCelebrated: null } },
    streak: { from: "2026-12-01", last: "2026-12-01" },
  };
  const m = mergeCounts(newer, older, "VIC-MP-004");
  assert.equal(m.storeCode, "VIC-MP-004");
  assert.deepEqual(m.total, { "svc:a": { enquiry: 2, sale: 4 }, "brand:b": { enquiry: 1, sale: 0 } });
  assert.deepEqual(m.days["2026-12-01"]["svc:a"], { enquiry: 1, sale: 3 });
  assert.deepEqual(m.today, { day: "2026-12-01", stacks: { "svc:a": { enquiry: ["e1"], sale: ["s1", "s2", "s3"] } } });
  assert.equal(m.names["svc:a"].name, "New name");
  assert.deepEqual([m.records.morning.day.n, m.records.morning.week.n, m.records.morning.bestDay.n, m.records.morning.bestWeek.n], [3, 4, 6, 9]);
  assert.deepEqual(m.streak, { from: "2026-11-28", last: "2026-12-01" });
  assert.equal(m.updatedAt, "2026-12-01T02:00:00.000Z");
  assert.deepEqual(mergeCounts(null, older, "VIC-MP-004"), { ...older, storeCode: "VIC-MP-004" });
  assert.equal(older.storeCode, "VIC-MP-003", "inputs are not changed");
});
