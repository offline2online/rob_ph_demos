"use strict";

// The seed against the in-memory adapters (no network). Covers the ticket's
// test steps:
//   1. an empty store gets five pharmacies, ten promotions (Sales Promos first, then Morning, Afternoon, Closed and the six day templates), ten
//      built-in templates (three plus the Fallback and six occasions) and 52 services (28 pharmacy, 12 dentist, 12 medical centre)
//   2. a second run creates no duplicates and changes nothing
//   3. an edited pharmacy survives a re-run without --reset (and --reset puts it back)
// plus the fixtures themselves: they match the concept prototype data the
// screen page already plays (fixtures/config.json) and the mock Location API
// data (fixtures/campaign-data.json).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { seedConfig, loadFixtures, campaignDataFor, summarise, parseArgs, ids } = require("../seed");
const { toBeats } = require("../split-seasonal");
const { createMemoryStore } = require("../../config-api/src/adapters/memory-store");
const { createMemoryBlobs } = require("../../config-api/src/adapters/blobs");
const { createConfigService } = require("../../config-api/src/service");

const DAYS = ["christmas", "new-years", "australia-day", "valentines-day", "easter", "anzac-day"];
const CODES = ["VIC-MP-001", "VIC-MP-002", "VIC-MP-003", "VIC-MP-004", "VIC-MP-005"];

function setup() {
  const store = createMemoryStore();
  const blobs = createMemoryBlobs();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 10, 20, 0, 0, tick++)).toISOString();
  const svc = createConfigService({ store, blobs, now });
  return { store, blobs, now, svc, seed: (opts = {}) => seedConfig({ store, blobs, now, ...opts }) };
}

test("step 1: an empty store gets 5 pharmacies, 10 promotions, 10 templates, 52 services", async () => {
  const { store, blobs, svc, seed } = setup();
  const report = await seed();
  assert.deepEqual(report.pharmacies.created.sort(), CODES);
  assert.deepEqual(report.promotions.created, ["sale", "morning", "afternoon", "closed", ...DAYS]);
  assert.equal(report.services.created.length, 52);
  assert.deepEqual(report.templates.builtIn, ["builtin-promotion-scenes", "builtin-opening-hours", "builtin-sale", "builtin-occasion-fallback", ...DAYS.map((d) => `builtin-occasion-${d}`)]);

  const pharmacies = await svc.listPharmacies();
  assert.deepEqual(pharmacies.map((p) => p.storeCode), CODES);
  assert.deepEqual(pharmacies.map((p) => p.name), [
    "Beaumaris Pharmacy",
    "Aspendale Pharmacy",
    "Edithvale Pharmacy",
    "Ocean Grove Terrace Pharmacy",
    "O'Brien's Pharmacy",
  ]);
  const promotions = await svc.listPromotions();
  assert.deepEqual(promotions.map((p) => [p.promoId, p.name, p.templateId]).sort(), [
    ["afternoon", "Afternoon", "builtin-promotion-scenes"],
    ["closed", "Closed", "builtin-opening-hours"],
    ["morning", "Morning", "builtin-promotion-scenes"],
    ["sale", "Sales Promos", "builtin-sale"],
    ...[["christmas", "Christmas"], ["new-years", "New Year's"], ["australia-day", "Australia Day"], ["valentines-day", "Valentine's Day"], ["easter", "Easter"], ["anzac-day", "Anzac Day"]].map(([c, n]) => [c, n, `builtin-occasion-${c}`]),
  ].sort());
  const templates = await svc.listTemplates();
  assert.deepEqual(templates.map((t) => [t.name, t.builtIn]), [["Promotion scenes", true], ["Opening hours", true], ["Sales promo", true], ["Fallback", true],
    ["Christmas", true], ["New Year's", true], ["Australia Day", true], ["Valentine's Day", true], ["Easter", true], ["Anzac Day", true]]);
  assert.equal((await svc.listServices()).length, 52);

  // Every pharmacy has its logo (WebP in the media store) and content for the promotions other than Sales Promos,
  // and its published screen config carries them. Sales Promos has a master (the Big Brand Sale copy) and no
  // pharmacy's own copy: each publishes the master's until it edits its own.
  const sale = promotions.find((x) => x.promoId === "sale");
  assert.deepEqual(sale.master.sale.brands, ["TOSHI", "CETAPHIL", "NATIO", "BLACKMORES"]);
  assert.equal(sale.master.sale.endDate, "2026-12-02");
  for (const p of pharmacies) {
    assert.equal(p.logo.contentType, "image/webp");
    const obj = blobs.objects.get(p.logo.path);
    assert.ok(obj && obj.buffer.toString("ascii", 0, 4) === "RIFF" && obj.buffer.toString("ascii", 8, 12) === "WEBP", `${p.storeCode} logo is a WebP`);
    assert.deepEqual(p.promotionsWithContent, promotions.filter((x) => x.promoId !== "sale").map((x) => x.id).sort());
    const screen = await svc.getScreenConfig(p.storeCode);
    assert.equal(screen.logo, p.logo.url);
    assert.deepEqual(Object.keys(screen.promotions), ["sale", "morning", "afternoon", "closed", ...DAYS].sort());
    assert.equal(screen.promotions.sale.template.kind, "sale");
    assert.deepEqual(screen.promotions.sale.content, sale.master);
    for (const d of DAYS) {
      assert.deepEqual([screen.promotions[d].template.kind, screen.promotions[d].template.occasion], ["occasion", d]);
      assert.equal(/StoreName/.test(JSON.stringify(screen.promotions[d].content)), ["christmas", "new-years"].includes(d), `${d}: who signs off with the store name`);
    }
    assert.deepEqual(screen.promotions.christmas.content.beats[1], { label: "With warm wishes", text: "from the whole ${StoreName} team", dur: 4 });
    assert.equal(screen.promotions.closed.template.kind, "opening-hours");
    assert.ok(screen.promotions.morning.content.greeting.startsWith("Good morning"));
    assert.ok(Array.isArray(screen.promotions.closed.content.headlines));
  }
  // Records sit under the seed's fixed ids, and the audit log names the seed.
  assert.ok(await store.get("pharmacies", ids.pharmacy("vic-mp-001")));
  assert.ok(await store.get("promotions", ids.promotion("morning")));
  assert.ok(await store.get("services", ids.service("vacc")));
  assert.ok((await svc.listAudit({ limit: 500 })).every((a) => a.actorUid === "seed"));
});

test("step 2: a second run makes no duplicates and no changes", async () => {
  const { store, seed } = setup();
  await seed();
  const before = store.dump();
  const report = await seed();
  assert.deepEqual(store.dump(), before, "nothing written, not even an audit entry");
  for (const k of ["pharmacies", "promotions", "services"]) {
    assert.equal(report[k].created.length, 0);
    assert.equal(report[k].updated.length, 0);
  }
  assert.equal(report.services.unchanged.length, 52);
  // --reset on an untouched store changes nothing either.
  await seed({ reset: true });
  assert.deepEqual(store.dump(), before);
});

test("step 3: an edit survives a re-run without --reset; --reset puts the fixture back", async () => {
  const { store, svc, seed } = setup();
  await seed();
  const actor = { uid: "u-admin", email: "admin@example.com", admin: true };
  const id = ids.pharmacy("aspendale");
  const promoMorning = ids.promotion("morning");
  await svc.updatePharmacy(actor, id, { name: "Aspendale Pharmacy & Clinic", colours: { accent: "#123456" } });
  await svc.setPharmacyContent(actor, id, promoMorning, { greeting: "Hello, ${Suburb}" });
  await svc.updatePromotion(actor, promoMorning, { name: "Breakfast" });
  await svc.updateService(actor, ids.service("bp"), { line2: "Edited copy" });
  await svc.removeLogo(actor, ids.pharmacy("vic-mp-003")); // Ocean Grove (VIC-MP-004): its fixed id is from its first seed as VIC-MP-003

  const edited = store.dump();
  const report = await seed();
  assert.deepEqual(store.dump(), edited, "a plain re-run keeps every edit");
  assert.equal(report.pharmacies.updated.length + report.pharmacies.created.length, 0);

  const reset = await seed({ reset: true });
  assert.deepEqual(reset.pharmacies.updated.sort(), ["VIC-MP-002", "VIC-MP-004"]);
  assert.deepEqual(reset.promotions.updated, ["morning"]);
  assert.deepEqual(reset.services.updated, ["bp"]);
  const ph = await svc.getPharmacy(id);
  assert.equal(ph.name, "Aspendale Pharmacy");
  assert.deepEqual(ph.colours, { primary: "#0e5a7a", accent: "#3fb8af" });
  assert.ok(ph.content[promoMorning].greeting.startsWith("Good morning"));
  assert.ok((await svc.getPharmacy(ids.pharmacy("vic-mp-003"))).logo);
  assert.equal((await svc.getPromotion(promoMorning)).name, "Morning");
  assert.equal((await svc.getService(ids.service("bp"))).line2, "Walk-ins welcome");
  // and a second --reset is then a no-op
  const after = store.dump();
  await seed({ reset: true });
  assert.deepEqual(store.dump(), after);
});

test("records made by hand with the same natural key are not duplicated or overwritten", async () => {
  const { store, svc, seed } = setup();
  const actor = { uid: "u-admin", email: null, admin: true };
  await svc.createPromotion(actor, { name: "Mornings", promoId: "morning", templateId: "builtin-promotion-scenes" });
  await svc.createPharmacy(actor, { storeCode: "VIC-MP-001", name: "Beaumaris (hand made)", colours: { primary: "#000000", accent: "#ffffff" } });
  await svc.createService(actor, { label: "Blood pressure", headline: "Mine" });
  const report = await seed();
  assert.deepEqual(report.promotions.unchanged, ["morning"]);
  assert.deepEqual(report.pharmacies.unchanged, ["VIC-MP-001"]);
  assert.deepEqual(report.services.unchanged, ["bp"]);
  assert.equal((await svc.listPromotions()).length, 10);
  assert.equal((await svc.listPharmacies()).length, 5);
  assert.equal((await svc.listServices()).length, 52);
  assert.equal((await svc.listPharmacies()).find((p) => p.storeCode === "VIC-MP-001").name, "Beaumaris (hand made)");
  // Seeded pharmacies' morning content is stored under the hand-made promotion's id.
  const handMorning = (await svc.listPromotions()).find((p) => p.promoId === "morning").id;
  assert.ok((await svc.getPharmacy(ids.pharmacy("aspendale"))).content[handMorning]);
});

test("fixtures: 28 pharmacy services from the prototype, 12 dentist and 12 medical centre, offered by launch store codes only", () => {
  const f = loadFixtures();
  const of = (type) => f.services.filter((s) => s.businessType === type);
  assert.deepEqual([of("pharmacy").length, of("dentist").length, of("medical-centre").length, f.services.length], [28, 12, 12, 52]);
  assert.equal(new Set(f.services.map((s) => s.key)).size, 52);
  assert.equal(new Set(f.services.map((s) => s.sku)).size, 52);
  assert.equal(new Set(f.services.map((s) => `${s.businessType}|${s.label}`)).size, 52, "labels are unique within a type (the natural key)");
  assert.deepEqual([...new Set(of("pharmacy").map((s) => s.category))].sort(), ["Care", "Health checks", "Medicines", "Prescriptions", "Shop", "Vaccinations"]);
  // The new copy: landscape wording on each, and none of the words advertising rules single out.
  for (const s of [...of("dentist"), ...of("medical-centre")]) {
    assert.ok(s.landscape && s.landscape.line2, `${s.key}.landscape`);
    assert.doesNotMatch(JSON.stringify(s), /pharmac|\bfree\b|best|leading|expert|specialist|guarantee|painless|cure|perfect|\$|% off|discount/i, s.key);
  }
  for (const s of f.services) {
    for (const k of ["label", "icon", "category", "headline", "accent", "line1", "line2"]) assert.ok(s[k], `${s.key}.${k}`);
    assert.ok(Array.isArray(s.offeredBy) && s.offeredBy.every((c) => CODES.includes(c)), `${s.key}.offeredBy`);
  }
  // The stores the library was researched from (Beaumaris, Ocean Grove, the test pharmacy) each offer something;
  // Aspendale and Edithvale were not researched, and every service is offered to every pharmacy in the editor.
  for (const code of ["VIC-MP-001", "VIC-MP-004", "VIC-MP-005"]) assert.ok(f.services.some((s) => s.offeredBy.includes(code)), `${code} offers something`);
});

test("fixtures match the screen page's prototype data and the mock Location API data", () => {
  const f = loadFixtures();
  const screen = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "fixtures", "config.json"), "utf8"));
  assert.deepEqual(f.pharmacies.map((p) => p.storeCode).sort(), CODES);
  for (const p of f.pharmacies) {
    const s = screen.pharmacies.find((x) => x.storeCode === p.storeCode);
    assert.ok(s, `${p.storeCode} is in fixtures/config.json`);
    assert.equal(p.name, s.name);
    assert.deepEqual(p.colours, { primary: s.brand.p, accent: s.brand.a });
    assert.equal(`data:${p.logo.contentType};base64,${p.logo.bytes.toString("base64")}`, s.logo, `${p.storeCode} logo is the prototype's`);
    for (const promo of ["morning", "afternoon", "closed", ...DAYS]) assert.deepEqual(p.content[promo], s.content[promo], `${p.storeCode} ${promo} content`);

    const cd = campaignDataFor(p.device, f);
    assert.ok(cd, `${p.device} has mock campaign_data`);
    assert.equal(cd.data.store_location.store_code, p.storeCode);
    assert.ok(cd.data.store_location.store_timezone);
    assert.ok(Array.isArray(cd.data.store_info.opening_hours) && cd.data.store_info.opening_hours.length > 0);
    assert.ok(cd.data.store_info.address_info && "suburb" in cd.data.store_info.address_info);
  }
  assert.equal(campaignDataFor("NO-SUCH-DEVICE", f), null);
  assert.deepEqual(f.promotions.map((p) => p.promoId), ["sale", "morning", "afternoon", "closed", ...DAYS]);
});

// ── Seasonal becomes six templates (split-seasonal.js) ──

const { makeSeasonal, SEASONAL } = require("./seasonal-store");
const HQ = { uid: "u-admin", email: null, admin: true };
const beat = (ph, season, i) => ph.content[SEASONAL].occasions[season].beats[i];
const phOf = (rows, key) => rows.find((p) => p.id === ids.pharmacy(key));

test("fixtures: every day template's beats carry their seconds on screen and total exactly 7", () => {
  for (const p of loadFixtures().pharmacies) for (const d of DAYS) assert.equal(p.content[d].beats.reduce((a, b) => a + b.dur, 0), 7, `${p.storeCode} ${d}`);
});

test("an untouched Seasonal promotion becomes the six templates, inherited everywhere; a second run changes nothing", async () => {
  const { store, svc, seed } = setup();
  await seed();
  const fresh = (await svc.listPromotions()).map((p) => [p.id, p.promoId, p.name, p.templateId, p.master]);
  await makeSeasonal(store);
  const report = await seed();
  assert.deepEqual(report.split, { templates: DAYS, pharmacies: [], removed: ["occasions"] });
  assert.deepEqual((await svc.listPromotions()).map((p) => [p.id, p.promoId, p.name, p.templateId, p.master]), fresh, "as on a new deployment");
  for (const p of await store.list("pharmacies")) assert.equal(p.detached, undefined, p.storeCode);
  assert.match(summarise(report), /Seasonal split: 6 templates added, own copy kept at 0 locations/);

  const after = store.dump();
  const again = await seed();
  assert.deepEqual(again.split, { templates: [], pharmacies: [], removed: [] });
  assert.deepEqual(store.dump(), after, "nothing written, not even an audit entry");
});

test("copy edited under Seasonal is on the matching template: a location's its own, the masters' by business type, timings kept", async () => {
  const { store, svc, seed } = setup();
  await seed();
  await svc.createPharmacy(HQ, { storeCode: "DEN-001", name: "Dentist", businessType: "dentist", colours: { primary: "#111111", accent: "#222222" } });
  await makeSeasonal(store, ({ seasonal, pharmacies }) => {
    seasonal.master.occasions.christmas.beats[0].text = "HQ Christmas";
    seasonal.typeMasters = { dentist: { occasions: { "new-year": { beats: [{ text: "Dentists' New Year", dur: 4 }, { text: "b", dur: 1 }, { label: "c", text: "d", dur: 1 }] } } } };
    const a = phOf(pharmacies, "aspendale");
    beat(a, "easter", 0).text = "Hoppy Easter";
    beat(a, "new-year", 1).dur = 9;
    Object.assign(a.content[SEASONAL], { activation: { occasion: "easter", until: "2027-03-29" } });
    Object.assign(a.content[SEASONAL].occasions.easter, { from: "04-01", to: "04-08" });
    a.content[SEASONAL].occasions.fallback.beats[0].text = "Cheers, ${Suburb}";
  });
  const report = await seed();
  assert.deepEqual(report.split.pharmacies, ["VIC-MP-002"]);

  const a = await svc.getPharmacy(ids.pharmacy("aspendale")), s = (await svc.getScreenConfig("VIC-MP-002"));
  assert.deepEqual(a.detached, { [ids.promotion("new-years")]: ["beats"], [ids.promotion("easter")]: ["beats"] });
  assert.deepEqual(s.promotions.easter.content, { beats: [{ text: "Hoppy Easter", dur: 2 }, { text: "Wishing you a restful long weekend", dur: 3 }, { text: "Take time to recharge", dur: 2 }] }, "no dates, nothing activated");
  assert.deepEqual(s.promotions["new-years"].content.beats.map((b) => b.dur), [2, 9, 3]);
  assert.equal(s.fallback.beats[0].text, "Cheers, ${Suburb}");
  assert.equal(s.promotions.christmas.content.beats[0].text, "HQ Christmas", "unedited there: it follows the master");
  assert.equal((await svc.getScreenConfig("VIC-MP-001")).promotions.christmas.content.beats[0].text, "HQ Christmas");
  const den = (await svc.getScreenConfig("DEN-001")).promotions;
  assert.equal(den["new-years"].content.beats[0].text, "Dentists' New Year");
  assert.equal(den.christmas.content.beats[0].text, "Merry Christmas, ${Suburb}");

  // An edit after the split survives every later run.
  await svc.setPharmacyContent(HQ, a.id, ids.promotion("easter"), { beats: [{ text: "Edited since" }] });
  const after = store.dump();
  await seed();
  assert.deepEqual(store.dump(), after);
});

test("a run that stopped part-way finishes next time and writes over nothing", async () => {
  const { store, blobs, svc, seed } = setup();
  await seed();
  await makeSeasonal(store, ({ pharmacies }) => {
    beat(phOf(pharmacies, "aspendale"), "easter", 0).text = "Hoppy Easter";
    beat(phOf(pharmacies, "vic-mp-005"), "anzac-day", 1).text = "We will remember them";
  });
  // Stops on the third location: the six templates and some locations are done, Seasonal is still there.
  let writes = 0;
  const failing = { ...store, transaction: (fn) => { if (++writes > 8) throw new Error("connection lost"); return store.transaction(fn); } };
  await assert.rejects(seedConfig({ store: failing, blobs }), /connection lost/);
  assert.ok(await store.get("promotions", SEASONAL));
  await svc.updatePromotion(HQ, ids.promotion("christmas"), { master: { beats: [{ text: "Edited between runs" }, { text: "x" }] } });
  const report = await seed();
  assert.deepEqual(report.split.removed, ["occasions"]);
  assert.equal((await svc.getPromotion(ids.promotion("christmas"))).master.beats[0].text, "Edited between runs");
  assert.equal((await svc.getScreenConfig("VIC-MP-002")).promotions.easter.content.beats[0].text, "Hoppy Easter");
  assert.equal((await svc.getScreenConfig("VIC-MP-005")).promotions["anzac-day"].content.beats[1].text, "We will remember them");
  const after = store.dump();
  await seed();
  assert.deepEqual(store.dump(), after);
});

test("copy in the shape before the standalone designs, and seeded copy with no seconds, move too", () => {
  const f = loadFixtures(), fresh = f.pharmacies[0].content.easter, legacy = f.legacyOccasions.easter;
  assert.deepEqual(toBeats(legacy, fresh, legacy, false), fresh, "never edited: the default copy");
  const edited = { scenes: [{ ...legacy.scenes[0], title: "Hoppy Easter" }, ...legacy.scenes.slice(1)] };
  assert.deepEqual(toBeats(edited, fresh, legacy, false).beats.map((b) => b.text), ["Hoppy Easter", "Here for you<br>over Easter", "Thank you,<br>${Suburb}"]);
  const untimed = { beats: [{ text: "A" }, { text: "B" }, { text: "C" }] };
  assert.deepEqual(toBeats(untimed, fresh, legacy, true).beats.map((b) => b.dur), [2, 3, 2], "a record the seed made");
  assert.deepEqual(toBeats(untimed, fresh, legacy, false).beats.map((b) => b.dur), [undefined, undefined, undefined], "one made by hand keeps its loop");
  assert.deepEqual(toBeats({ beats: [{ text: "A", dur: 8 }, { text: "B" }, { text: "C" }] }, fresh, legacy, true).beats.map((b) => b.dur), [8, undefined, undefined]);
  assert.equal(toBeats(undefined, fresh, legacy, true), null);
});

test("summary and arguments", () => {
  assert.deepEqual(parseArgs(["--project", "rob-ph-demos", "--reset"]), { project: "rob-ph-demos", reset: true });
  assert.throws(() => parseArgs(["--project"]), /needs a value/);
  assert.throws(() => parseArgs(["--nope"]), /Unknown option/);
  const text = summarise({ reset: false, pharmacies: { created: [1, 2], updated: [], unchanged: [] }, promotions: { created: [1], updated: [], unchanged: [] }, services: { created: [], updated: [], unchanged: [1] }, templates: { builtIn: [1, 2] } });
  assert.match(text, /pharmacies: 2 created, 0 updated, 0 unchanged/);
  assert.match(text, /templates: 2 built-in/);
});

test("master template: each default promotion's master is Beaumaris's content, inherited by every pharmacy", async () => {
  const { store, svc, seed } = setup();
  await seed();
  const f = loadFixtures();
  assert.equal(f.masterFrom, "VIC-MP-001");
  const beaumaris = f.pharmacies.find((p) => p.storeCode === "VIC-MP-001");
  for (const p of await svc.listPromotions()) {
    // Sales Promos' master is given in promotions.json itself (the Big Brand Sale copy).
    const want = (f.promotions.find((x) => x.promoId === p.promoId) || {}).master || beaumaris.content[p.promoId];
    assert.deepEqual(p.master, want, `${p.promoId} master is Beaumaris's`);
    for (const code of CODES) {
      const screen = await svc.getScreenConfig(code);
      assert.deepEqual(screen.promotions[p.promoId].content, want, `${code} plays the master's ${p.promoId}`);
    }
  }
  // Branding stays each pharmacy's own.
  const aspendale = await svc.getScreenConfig("VIC-MP-002");
  assert.equal(aspendale.name, "Aspendale Pharmacy");
  assert.deepEqual(aspendale.colours, { primary: "#0e5a7a", accent: "#3fb8af" });
  const edithvale = await svc.getScreenConfig("VIC-MP-003");
  assert.equal(edithvale.name, "Edithvale Pharmacy");
  assert.deepEqual(edithvale.colours, { primary: "#2f6b4f", accent: "#e8b04a" });

  // A seeded promotion with no master yet (a store seeded before the master existed) gets it on a re-run; an edited
  // master is kept without --reset and put back with it.
  const actor = { uid: "u-admin", email: null, admin: true };
  await svc.updatePromotion(actor, ids.promotion("closed"), { master: null });
  await svc.updatePromotion(actor, ids.promotion("morning"), { master: { ...beaumaris.content.morning, introTitle: "Edited master" } });
  const report = await seed();
  assert.deepEqual(report.promotions.updated, ["closed"]);
  assert.deepEqual((await svc.getPromotion(ids.promotion("closed"))).master, beaumaris.content.closed);
  assert.equal((await svc.getPromotion(ids.promotion("morning"))).master.introTitle, "Edited master");
  const reset = await seed({ reset: true });
  assert.deepEqual(reset.promotions.updated, ["morning"]);
  assert.deepEqual((await svc.getPromotion(ids.promotion("morning"))).master, beaumaris.content.morning);
  const after = store.dump();
  await seed();
  assert.deepEqual(store.dump(), after);
});

test("upgrade: a deployment seeded before Sales Promos gets it on a re-run, and nothing else changes", async () => {
  const { store, svc, seed } = setup();
  const f = loadFixtures();
  // Seeded without Sales Promos, then edited.
  await seed({ fixtures: { ...f, promotions: f.promotions.filter((p) => p.promoId !== "sale") } });
  const actor = { uid: "u-admin", email: null, admin: true };
  const morningId = ids.promotion("morning");
  const ph = await svc.getPharmacy(ids.pharmacy("vic-mp-003")); // Ocean Grove, VIC-MP-004
  await svc.setPharmacyContent(actor, ph.id, morningId, { ...ph.content[morningId], greeting: "Ocean Grove edit" }, ph.version);
  const promosBefore = await svc.listPromotions();
  const pharmaciesBefore = await Promise.all((await svc.listPharmacies()).map((p) => svc.getPharmacy(p.id)));
  const report = await seed();
  assert.deepEqual(report.promotions.created, ["sale"]);
  assert.deepEqual(report.promotions.updated, []);
  assert.deepEqual(report.pharmacies.updated, []);
  const promosAfter = await svc.listPromotions();
  assert.deepEqual(promosAfter.filter((p) => p.promoId !== "sale"), promosBefore, "the other promotions are unchanged");
  const pharmaciesAfter = await Promise.all((await svc.listPharmacies()).map((p) => svc.getPharmacy(p.id)));
  assert.deepEqual(pharmaciesAfter.map((p) => p.content), pharmaciesBefore.map((p) => p.content), "every pharmacy's copy is unchanged");
  assert.equal(pharmaciesAfter.find((p) => p.storeCode === "VIC-MP-004").content[morningId].greeting, "Ocean Grove edit");
  const sale = promosAfter.find((p) => p.promoId === "sale");
  assert.deepEqual([sale.name, sale.templateId, sale.master.sale.value], ["Sales Promos", "builtin-sale", 30]);
  for (const code of CODES) assert.equal((await svc.getScreenConfig(code)).promotions.sale.template.kind, "sale");
  assert.equal((await seed()).promotions.created.length, 0, "a further run adds nothing");
});

// The five signed-up stores (Dec 2026). What a deployment seeded before then holds: two launch pharmacies for stores
// that never signed up (under the fixed ids vic-mp-002 and vic-mp-004) and Ocean Grove on VIC-MP-003.
function beforeTheFiveStores(f) {
  const byCode = Object.fromEntries(f.pharmacies.map((p) => [p.storeCode, p]));
  const retired = (key, code, name) => ({ ...byCode["VIC-MP-002"], key, storeCode: code, name, device: undefined, colours: { primary: "#111111", accent: "#eeeeee" } });
  const { formerStoreCodes: _f, ...oceanGrove } = byCode["VIC-MP-004"];
  return {
    ...f,
    retiredPharmacies: [],
    pharmacies: [byCode["VIC-MP-001"], retired("vic-mp-002", "VIC-MP-002", "Retired Store Two"), { ...oceanGrove, storeCode: "VIC-MP-003" },
      retired("vic-mp-004", "VIC-MP-004", "Retired Store Four"), byCode["VIC-MP-005"]],
    services: f.services.filter((s) => s.businessType === "pharmacy").map((s) => ({ ...s, offeredBy: ["VIC-MP-002", "VIC-MP-003", "VIC-MP-004"] })),
  };
}

test("an environment seeded before the five signed-up stores: retired stores removed, Ocean Grove on VIC-MP-004, Aspendale and Edithvale added", async () => {
  const { store, blobs, svc, seed } = setup();
  const f = loadFixtures();
  assert.deepEqual(f.retiredPharmacies, ["vic-mp-002", "vic-mp-004"]);
  await seed({ fixtures: beforeTheFiveStores(f) });
  const actor = { uid: "u-admin", email: null, admin: true };
  // Edits made since: Ocean Grove's morning greeting, and a pharmacy added by hand.
  const morningId = ids.promotion("morning");
  const og = await svc.getPharmacy(ids.pharmacy("vic-mp-003"));
  await svc.setPharmacyContent(actor, og.id, morningId, { ...og.content[morningId], greeting: "Ocean Grove edit" }, og.version);
  await svc.createPharmacy(actor, { storeCode: "VIC-MP-010", name: "Hand Made Pharmacy", colours: { primary: "#000000", accent: "#ffffff" } });
  const retiredLogo = (await svc.getPharmacy(ids.pharmacy("vic-mp-002"))).logo.path;
  const untouched = { b: await svc.getPharmacy(ids.pharmacy("vic-mp-001")), t: await svc.getPharmacy(ids.pharmacy("vic-mp-005")) };

  const report = await seed();
  assert.deepEqual(report.pharmacies.removed.sort(), ["VIC-MP-002", "VIC-MP-004"]);
  assert.deepEqual(report.pharmacies.created.sort(), ["VIC-MP-002", "VIC-MP-003"]);
  assert.deepEqual(report.pharmacies.updated, ["VIC-MP-004"]);
  assert.deepEqual(report.pharmacies.unchanged.sort(), ["VIC-MP-001", "VIC-MP-005"]);
  assert.equal(report.services.updated.length, 28, "every seed-made pharmacy service gets today's offeredBy");
  assert.match(summarise(report), /pharmacies: 2 created, 1 updated, 2 unchanged, 2 removed/);

  const list = await svc.listPharmacies();
  assert.deepEqual(list.map((p) => [p.storeCode, p.name]), [
    ["VIC-MP-001", "Beaumaris Pharmacy"], ["VIC-MP-002", "Aspendale Pharmacy"], ["VIC-MP-003", "Edithvale Pharmacy"],
    ["VIC-MP-004", "Ocean Grove Terrace Pharmacy"], ["VIC-MP-005", "O'Brien's Pharmacy"], ["VIC-MP-010", "Hand Made Pharmacy"],
  ]);
  const deletes = (await svc.listAudit({ limit: 500 })).filter((a) => a.action === "delete" && a.entity === "pharmacy");
  assert.deepEqual(deletes.map((a) => [a.entityId, a.actorUid]).sort(), [[ids.pharmacy("vic-mp-002"), "seed"], [ids.pharmacy("vic-mp-004"), "seed"]], "deleted by the seed, audit-logged");
  for (const key of ["vic-mp-002", "vic-mp-004"]) assert.equal(await store.get("pharmacies", ids.pharmacy(key)), null, `${key} deleted`);
  assert.ok(!blobs.objects.has(retiredLogo), "a retired store's logo is dropped");
  // Ocean Grove is the same record with its edits, on its new code; its screen config moved with it.
  const ogAfter = await svc.getPharmacy(ids.pharmacy("vic-mp-003"));
  assert.equal(ogAfter.storeCode, "VIC-MP-004");
  assert.equal(ogAfter.content[morningId].greeting, "Ocean Grove edit");
  assert.equal((await svc.getScreenConfig("VIC-MP-004")).name, "Ocean Grove Terrace Pharmacy");
  // The new stores have their own branding and logo.
  for (const [code, key, colours] of [["VIC-MP-002", "aspendale", { primary: "#0e5a7a", accent: "#3fb8af" }], ["VIC-MP-003", "edithvale", { primary: "#2f6b4f", accent: "#e8b04a" }]]) {
    const ph = await svc.getPharmacy(ids.pharmacy(key));
    assert.deepEqual([ph.storeCode, ph.colours], [code, colours]);
    assert.equal((await svc.getScreenConfig(code)).logo, ph.logo.url);
  }
  // Beaumaris and the test pharmacy are exactly as they were.
  assert.deepEqual(await svc.getPharmacy(ids.pharmacy("vic-mp-001")), untouched.b);
  assert.deepEqual(await svc.getPharmacy(ids.pharmacy("vic-mp-005")), untouched.t);
  assert.deepEqual((await svc.getService(ids.service("compound"))).offeredBy, ["VIC-MP-001", "VIC-MP-004"]);

  const before = store.dump();
  const again = await seed();
  assert.equal(again.pharmacies.removed.length + again.pharmacies.created.length + again.pharmacies.updated.length + again.services.updated.length, 0);
  assert.deepEqual(store.dump(), before, "re-running is a no-op");
});

test("Ocean Grove's store code managed by Personalisation Hub: kept, with a warning, and the seed carries on", async () => {
  const { svc, seed } = setup();
  const f = loadFixtures();
  await seed({ fixtures: beforeTheFiveStores(f) });
  const actor = { uid: "u-admin", email: null, admin: true };
  // A verified screen device: PH supplies the name and store code, so the API keeps them.
  await svc.updatePharmacy(actor, ids.pharmacy("vic-mp-003"), { device: "DEVICE-OG", phFields: ["name", "storeCode"], name: "Ocean Grove Terrace Pharmacy", storeCode: "VIC-MP-003" });
  const warnings = [];
  const report = await seed({ log: (level, msg) => level === "warn" && warnings.push(msg) });
  assert.equal((await svc.getPharmacy(ids.pharmacy("vic-mp-003"))).storeCode, "VIC-MP-003");
  assert.ok(warnings.some((w) => /Ocean Grove Terrace Pharmacy keeps store code VIC-MP-003/.test(w)), warnings.join("\n"));
  assert.ok(warnings.some((w) => /Edithvale Pharmacy not added/.test(w)), warnings.join("\n"));
  assert.deepEqual(report.pharmacies.created, ["VIC-MP-002"]);
  assert.equal((await svc.getPharmacy(ids.pharmacy("vic-mp-003"))).name, "Ocean Grove Terrace Pharmacy", "never overwritten with another store's details");
  await seed({ reset: true, log: () => {} });
  assert.equal((await svc.getPharmacy(ids.pharmacy("vic-mp-003"))).name, "Ocean Grove Terrace Pharmacy", "not even by --reset");
});

// Promo Performance history follows the store codes (review of the five signed-up stores, K1): it is keyed by store
// code (promoTapCounts/{code}, promoTaps.storeCode, txOutbox), and the Activity log names each event from the
// pharmacy that has its code now.
const { createPromoPerformance } = require("../../config-api/src/promo-performance");
const { createLegacyWrites } = require("../../config-api/test/legacy-writes"); // how the last release logged
const ADMIN = { uid: "u-admin", email: "hq@example.com", admin: true };

function performance({ store, blobs, now }) {
  const pp = createPromoPerformance({ store, now });
  const legacy = createLegacyWrites({ store, now });
  const tap = (storeCode, kind = "sale", itemId = ids.service("vacc"), name = "Vaccinations") =>
    legacy.logTap(ADMIN, { storeCode, promoKind: "service", itemId, kind, name, featuredIn: [ids.promotion("morning")] });
  // A sale still to publish to the PH Transaction API: its outbox row, as the last release wrote it.
  const pending = (event) => store.transaction(async (tx) => tx.set("txOutbox", event.id, { op: "sale", eventId: event.id, transaction: { transaction_id: event.id, store_code: event.storeCode }, attempts: 0 }));
  const log = async () => (await pp.activity(ADMIN, { all: "1" })).rows.map((r) => [r.storeCode, r.pharmacy, r.event]);
  return { pp, tap, pending, log };
}

test("upgrade to the five stores: Ocean Grove's Promo Performance history moves to VIC-MP-004, the retired stores' is removed, a re-run moves nothing", async () => {
  const { store, blobs, now, seed } = setup();
  await seed({ fixtures: beforeTheFiveStores(loadFixtures()) });
  const { pp, tap, pending, log } = performance({ store, blobs, now });
  const two = await tap("VIC-MP-002");
  const og = await tap("VIC-MP-003");
  await tap("VIC-MP-003", "enquiry");
  const four = await tap("VIC-MP-004");
  for (const t of [two, og, four]) await pending(t.event);
  assert.deepEqual((await log()).map((r) => r[1]).sort(), ["Ocean Grove Terrace Pharmacy", "Ocean Grove Terrace Pharmacy", "Retired Store Four", "Retired Store Two"]);

  const report = await seed();
  assert.deepEqual(report.history.moved, [{ from: "VIC-MP-003", to: "VIC-MP-004", events: 2, outbox: 1, counters: true }]);
  assert.deepEqual(report.history.removed.map((h) => [h.storeCode, h.events, h.outbox, h.counters]).sort(), [["VIC-MP-002", 1, 1, true], ["VIC-MP-004", 1, 1, true]]);
  assert.match(summarise(report), /2 events moved from VIC-MP-003 to VIC-MP-004/);
  // Promo Performance shows Ocean Grove's history under VIC-MP-004 and nothing from a removed store.
  assert.deepEqual((await log()).sort(), [["VIC-MP-004", "Ocean Grove Terrace Pharmacy", "enquiry"], ["VIC-MP-004", "Ocean Grove Terrace Pharmacy", "sale"]]);
  const totals = await pp.totals(ADMIN, { byStore: true });
  assert.deepEqual(totals.stores, ["VIC-MP-004"]);
  assert.deepEqual(totals.rows.find((r) => r.itemId === ids.service("vacc")).toDate, { enquiry: 1, sale: 1 });
  assert.equal((await pp.records(ADMIN, { storeCode: "VIC-MP-004" })).streak.days, 1, "Ocean Grove's streak came with it");
  for (const code of ["VIC-MP-002", "VIC-MP-003"]) assert.equal(await store.get("promoTapCounts", code), null, `nothing left under ${code}`);
  const moved = await store.get("promoTaps", og.event.id);
  assert.deepEqual([moved.storeCode, moved.formerStoreCode], ["VIC-MP-004", "VIC-MP-003"]);
  // Ocean Grove's sale not yet published goes out under its new code; the retired stores' are dropped.
  assert.deepEqual(Object.keys(store.dump().txOutbox), [og.event.id]);
  assert.equal((await store.get("txOutbox", og.event.id)).transaction.store_code, "VIC-MP-004");
  const audit = (await createConfigService({ store, blobs, now }).listAudit({ limit: 500 })).filter((a) => a.entity === "promoPerformance");
  assert.deepEqual(audit.map((a) => [a.action, a.entityId, a.actorUid]).sort(), [["move-history", "VIC-MP-003", "seed"], ["remove-history", "VIC-MP-002", "seed"], ["remove-history", "VIC-MP-004", "seed"]]);

  // The new stores log their own activity under the reused codes; further runs leave it all where it is.
  await tap("VIC-MP-002");
  await tap("VIC-MP-003");
  const before = store.dump();
  const again = await seed();
  assert.deepEqual(again.history, { moved: [], removed: [] });
  await seed({ reset: true });
  assert.deepEqual(store.dump().promoTaps, before.promoTaps, "no event moved or removed by a re-run or --reset");
  assert.deepEqual(store.dump().promoTapCounts, before.promoTapCounts);
  assert.deepEqual((await log()).sort(), [
    ["VIC-MP-002", "Aspendale Pharmacy", "sale"], ["VIC-MP-003", "Edithvale Pharmacy", "sale"],
    ["VIC-MP-004", "Ocean Grove Terrace Pharmacy", "enquiry"], ["VIC-MP-004", "Ocean Grove Terrace Pharmacy", "sale"],
  ]);
});

test("a run that stopped after recoding Ocean Grove finishes moving its history next time, merged with taps logged since", async () => {
  const { store, blobs, now, svc, seed } = setup();
  await seed({ fixtures: beforeTheFiveStores(loadFixtures()) });
  const { pp, tap, log } = performance({ store, blobs, now });
  await tap("VIC-MP-003");
  await tap("VIC-MP-003", "enquiry");
  // What a run leaves when it stops right after the recode: the retired stores gone, the move recorded, history not moved.
  for (const key of ["vic-mp-002", "vic-mp-004"]) await svc.deletePharmacy(ADMIN, ids.pharmacy(key));
  await store.transaction(async (tx) => tx.set("settings", "seedStoreCodeMoves", { moves: { [ids.pharmacy("vic-mp-003")]: { from: "VIC-MP-003", to: "VIC-MP-004", state: "moving", startedAt: now() } } }));
  await svc.updatePharmacy(ADMIN, ids.pharmacy("vic-mp-003"), { storeCode: "VIC-MP-004" });
  await tap("VIC-MP-004"); // Ocean Grove, on its new code meanwhile

  const report = await seed();
  assert.deepEqual(report.history.moved.map((h) => [h.from, h.to, h.events]), [["VIC-MP-003", "VIC-MP-004", 2]]);
  assert.deepEqual(report.pharmacies.created.sort(), ["VIC-MP-002", "VIC-MP-003"]);
  assert.deepEqual((await log()).map((r) => r.slice(0, 2)), Array(3).fill(["VIC-MP-004", "Ocean Grove Terrace Pharmacy"]));
  const totals = await pp.totals(ADMIN, {});
  assert.deepEqual(totals.stores, ["VIC-MP-004"]);
  assert.deepEqual(totals.rows.find((r) => r.itemId === ids.service("vacc")).toDate, { enquiry: 1, sale: 2 }, "counters merged");
  const counts = await store.get("promoTapCounts", "VIC-MP-004");
  assert.equal(counts.today.stacks[`svc:${ids.service("vacc")}`].sale.length, 2, "both sales can still be undone today");
  assert.equal((await store.get("settings", "seedStoreCodeMoves")).moves[ids.pharmacy("vic-mp-003")].state, "done");
  await tap("VIC-MP-003"); // Edithvale
  await seed();
  assert.deepEqual((await log()).filter((r) => r[0] === "VIC-MP-003"), [["VIC-MP-003", "Edithvale Pharmacy", "sale"]], "Edithvale's activity stays Edithvale's");
});

test("history left under VIC-MP-004 by a pharmacy deleted outside the seed is not given to Ocean Grove", async () => {
  const { store, blobs, now, svc, seed } = setup();
  await seed({ fixtures: beforeTheFiveStores(loadFixtures()) });
  const { tap, log } = performance({ store, blobs, now });
  await tap("VIC-MP-004");
  await svc.deletePharmacy(ADMIN, ids.pharmacy("vic-mp-004")); // by hand: its history stays under VIC-MP-004
  await tap("VIC-MP-003");
  const report = await seed();
  assert.deepEqual(report.pharmacies.removed, ["VIC-MP-002"]);
  assert.deepEqual(report.history.removed.map((h) => [h.storeCode, h.events]), [["VIC-MP-004", 1]]);
  assert.deepEqual(await log(), [["VIC-MP-004", "Ocean Grove Terrace Pharmacy", "sale"]]);
});

test("K2: --reset with VIC-MP-004 held by a pharmacy the seed did not make: Ocean Grove keeps VIC-MP-003, with a warning, and the run completes", async () => {
  const { store, blobs, now, svc, seed } = setup();
  await seed({ fixtures: beforeTheFiveStores(loadFixtures()) });
  const { tap, log } = performance({ store, blobs, now });
  await tap("VIC-MP-003");
  await svc.deletePharmacy(ADMIN, ids.pharmacy("vic-mp-004"));
  await svc.createPharmacy(ADMIN, { storeCode: "VIC-MP-004", name: "Hand Made Four", colours: { primary: "#000000", accent: "#ffffff" } });
  const og = await svc.getPharmacy(ids.pharmacy("vic-mp-003"));
  await svc.updatePharmacy(ADMIN, og.id, { name: "Ocean Grove (edited)" });
  const warnings = [];
  const report = await seed({ reset: true, log: (level, msg) => level === "warn" && warnings.push(msg) });
  assert.ok(warnings.some((w) => /Ocean Grove Terrace Pharmacy keeps store code VIC-MP-003: VIC-MP-004 belongs to another pharmacy/.test(w)), warnings.join("\n"));
  assert.ok(warnings.some((w) => /--reset leaves Ocean Grove Terrace Pharmacy on store code VIC-MP-003/.test(w)), warnings.join("\n"));
  assert.ok(warnings.some((w) => /Edithvale Pharmacy not added/.test(w)), warnings.join("\n"));
  const after = await svc.getPharmacy(og.id);
  assert.deepEqual([after.storeCode, after.name], ["VIC-MP-003", "Ocean Grove Terrace Pharmacy"], "reset restores the name, keeps the code");
  assert.deepEqual(report.pharmacies.removed, ["VIC-MP-002"]);
  assert.deepEqual(report.history.moved, []);
  assert.deepEqual(await log(), [["VIC-MP-003", "Ocean Grove Terrace Pharmacy", "sale"]], "Ocean Grove keeps its history under its code");
  assert.equal((await svc.listPharmacies()).find((p) => p.storeCode === "VIC-MP-004").name, "Hand Made Four", "never touched");
  assert.equal(await store.get("settings", "seedStoreCodeMoves"), null, "no move recorded");
  // A plain run and a second --reset behave the same.
  await seed({ log: () => {} });
  await seed({ reset: true, log: () => {} });
  assert.equal((await svc.getPharmacy(og.id)).storeCode, "VIC-MP-003");
});

test("business types: a library from before them gains the new services only; edits to them and to a type's master survive re-runs", async () => {
  const { store, seed, svc } = setup();
  await seed();
  // As it was before: 28 services with no type, one of them edited.
  await store.transaction(async (tx) => {
    for (const s of await tx.list("services")) {
      const { id, businessType, ...old } = s;
      if (businessType === "pharmacy") tx.set("services", id, id === ids.service("flu") ? { ...old, headline: "Edited" } : old);
      else tx.delete("services", id);
    }
  });
  const report = await seed();
  assert.equal(report.services.created.length, 24);
  assert.equal(report.services.updated.length, 0);
  assert.equal((await svc.getService(ids.service("flu"))).headline, "Edited");

  const actor = { uid: "a", admin: true };
  await svc.updateService(actor, ids.service("dent-implants"), { line1: "Edited too" });
  await svc.updatePromotion(actor, ids.promotion("morning"), { typeMasters: { dentist: { greeting: "Edited master" } } });
  const again = await seed();
  assert.equal(again.services.created.length + again.services.updated.length + again.promotions.updated.length, 0);
  assert.equal((await svc.listServices()).length, 52);
  assert.equal((await svc.getService(ids.service("dent-implants"))).line1, "Edited too");
  assert.equal((await store.get("promotions", ids.promotion("morning"))).typeMasters.dentist.greeting, "Edited master");
  // --reset puts both back.
  await seed({ reset: true });
  assert.notEqual((await svc.getService(ids.service("dent-implants"))).line1, "Edited too");
  assert.equal((await store.get("promotions", ids.promotion("morning"))).typeMasters, undefined);
});
