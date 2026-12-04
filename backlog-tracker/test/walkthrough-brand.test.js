// The walkthrough brand (functions/walkthrough-brand.js; REQUIREMENTS.md →
// "Walkthrough brand logo"): the logo lookup returns a brand's logos in place of
// the company's own, a brand's logos are captured and checked exactly as a
// company's, "Use this company's logos" copies and records its source, the MCP
// tools take and return it, and the release runner's report. No network, no
// Firebase: the image checks run on real PNGs drawn in memory.
"use strict";
const assert = require("assert");
const Module = require("module");
let stubDb = null;
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "firebase-admin/firestore") return { FieldValue: { serverTimestamp: () => "SERVER_TS" }, getFirestore: () => stubDb };
  return origLoad.call(this, request, ...rest);
};
const std = require("../functions/logo-standard");
const fx = require("./logo-fixtures");
const wb = require("../functions/walkthrough-brand");
const { createLeadIngest } = require("../functions/lead-ingest");
const { createLeadEnrich, linkMerge } = require("../functions/lead-enrich");
const { leadsTools } = require("../functions/leads");
const { prospectsTools } = require("../functions/prospects");
const runner = require("../scripts/walkthrough-brands");

let n = 0;
async function test(name, fn) { await fn(); n++; console.log(`  ok  ${name}`); }

// A Firestore-shaped fake (enough for lead-ingest, lead-enrich and the MCP tools).
function fakeDb(seed) {
  const state = {};
  for (const [c, docs] of Object.entries(seed || {})) state[c] = Object.fromEntries(Object.entries(docs).map(([id, d]) => [id, JSON.parse(JSON.stringify(d))]));
  const col = (c) => (state[c] = state[c] || {});
  const ref = (c, id) => ({
    id,
    get: async () => ({ id, exists: Boolean(col(c)[id]), data: () => col(c)[id], ref: ref(c, id) }),
    set: async (d) => { col(c)[id] = { ...d }; },
    update: async (p) => { if (!col(c)[id]) throw new Error(`no ${c}/${id}`); Object.assign(col(c)[id], p); },
  });
  const db = {
    state,
    collection: (c) => ({
      get: async () => { const docs = Object.keys(col(c)).map((id) => ({ id, data: () => col(c)[id], ref: ref(c, id) })); return { docs, forEach: (f) => docs.forEach(f) }; },
      doc: (id) => ref(c, id),
      add: async (d) => { const id = `x${Object.keys(col(c)).length + 1}`; col(c)[id] = d; return { id }; },
    }),
    batch: () => { const ops = []; return { set: (r, d) => ops.push(() => r.set(d)), update: (r, d) => ops.push(() => r.update(d)), commit: async () => { for (const o of ops) await o(); } }; },
  };
  return db;
}
const S = (f) => `https://firebasestorage.googleapis.com/v0/b/backlog-tracker-e4ed2.firebasestorage.app/o/brand%2F${f}?alt=media&token=t`;
const ok = (url, extra) => ({ ok: true, url, source: "https://brand.example/x.svg", capturedAt: "2026-12-04T00:00:00Z", ...extra });

// Logos that pass the standard, and one that fails it.
const LIGHT = fx.png({ w: 480, h: 160, colours: [[200, 16, 46]] }); // red bars, legible on white, one colour
const DARK = fx.png({ w: 480, h: 160, colours: [[255, 255, 255]] }); // white bars for the dark background
const ICON = fx.png({ w: 256, h: 256, colours: [[255, 255, 255]], bg: [200, 16, 46] }); // an opaque square tile
const ON_A_BOX = fx.png({ w: 480, h: 160, colours: [[200, 16, 46]], bg: [255, 255, 255] }); // a logo on a white rectangle

const resp = (status, body, type = "text/html") => ({
  status, ok: status >= 200 && status < 300, headers: { get: (h) => (h.toLowerCase() === "content-type" ? type : null) },
  text: async () => (Buffer.isBuffer(body) ? body.toString("utf8") : String(body)), arrayBuffer: async () => { const b = Buffer.isBuffer(body) ? body : Buffer.from(String(body)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); },
});
// The brand's own site: a header logo and an apple-touch-icon.
const SITE = {
  "https://brand.example": resp(200, '<html><head><link rel="apple-touch-icon" href="/icon.png"></head><body><header><a class="navbar-brand" href="/"><img src="/brandco-logo.png" alt="BrandCo logo"></a></header><main>Hi</main></body></html>'),
  "https://brand.example/brandco-logo.png": resp(200, LIGHT, "image/png"),
  "https://brand.example/icon.png": resp(200, ICON, "image/png"),
  "https://boxed.example": resp(200, '<html><body><header><img src="/boxco-logo.png" alt="BoxCo logo" class="site-logo"></header></body></html>'),
  "https://boxed.example/boxco-logo.png": resp(200, ON_A_BOX, "image/png"),
};

function enrich(seed, { files = {} } = {}) {
  const db = fakeDb(seed);
  const stored = new Map(Object.entries(files));
  const tokens = new Map(); // path -> the download token storage holds for it (as Firebase Storage does)
  const api = createLeadEnrich({
    db,
    verifyIdToken: async (t) => { if (t !== "tok") throw new Error("bad"); return { email: "sam@ph.example" }; },
    resolveConsoleUser: async (e) => (e === "sam@ph.example" ? { email: e, role: "editor" } : null),
    inspect: async (b) => std.inspectPure(b),
    toPng: async (bytes) => Buffer.from(bytes),
    bucket: () => ({ file: (path) => ({
      save: async (bytes, opts) => { stored.set(path, Buffer.from(bytes)); tokens.set(path, String((opts && opts.metadata && opts.metadata.metadata && opts.metadata.metadata.firebaseStorageDownloadTokens) || "")); },
      exists: async () => [stored.has(path)],
      getMetadata: async () => [{ metadata: { firebaseStorageDownloadTokens: tokens.get(path) || "" } }],
      download: async () => { if (!stored.has(path)) throw new Error("No such object"); return [stored.get(path)]; },
    }) }),
    lookup: async () => [{ address: "93.184.216.34" }],
    fetch: async (url) => SITE[String(url).replace(/\/$/, "")] || (String(url).includes("commons.wikimedia.org") ? resp(200, "{}", "application/json") : resp(404, "not found")),
    logger: { warn() {}, error() {} },
    now: () => new Date("2026-12-04T10:00:00Z"),
  });
  // Whether a stored URL still opens: its object exists and storage still holds its token.
  const resolves = (url) => {
    const m = /\/o\/([^?]+)\?alt=media&token=(.+)$/.exec(String(url || ""));
    if (!m) return false;
    const path = decodeURIComponent(m[1]);
    return stored.has(path) && tokens.get(path) === m[2];
  };
  const pathOf = (url) => decodeURIComponent((/\/o\/([^?]+)/.exec(url) || [])[1] || "");
  return { api, db, stored, tokens, resolves, pathOf };
}
const httpRes = () => { const r = { code: 0, body: null, status(c) { r.code = c; return r; }, set() { return r; }, json(b) { r.body = b; return r; } }; return r; };
const post = (body) => ({ method: "POST", path: "/leadEnrich/v1/brand", body, get: (h) => (h.toLowerCase() === "x-firebase-id-token" ? "tok" : "") });

(async () => {
  // ── 1. The logo lookup ──
  await test("brand(): a walkthrough brand's logos replace the company's own; the name stays the company's", async () => {
    const own = { logoRule: 3, logoUrl: S("yum%2Ficon.png"), logos: { light: S("yum%2Flight.png"), dark: "" }, logoCheck: { light: ok(S("yum%2Flight.png"), { singleColour: false }), icon: ok(S("yum%2Ficon.png")) } };
    const kfc = { name: "KFC", website: "https://www.kfc.com", logoRule: 3, logoCheck: { light: ok(S("kfc%2Flight.png"), { singleColour: true }), dark: { ok: false, url: "" }, icon: ok(S("kfc%2Ficon.png")) } };
    stubDb = fakeDb({
      prospects: { yumbrands: { name: "Yum! Brands", website: "https://www.yum.com", industry: "Quick Service Restaurants", leadId: "prospect-yumbrands", enrichment: own, walkthroughBrand: kfc } },
      leads: { "prospect-yumbrands": { company: { name: "Yum! Brands" }, prospectId: "yumbrands", enrichment: own, walkthroughBrand: kfc } },
    });
    const api = createLeadIngest({ db: stubDb, key: () => "k" });
    const r = httpRes();
    await api.handle({ method: "POST", path: "/leadIngest/v1/brand", body: { company: "Yum! Brands" }, get: () => "k" }, r);
    assert.deepEqual(r.body, { found: true, name: "Yum! Brands", industry: "Quick Service Restaurants", logos: { light: S("kfc%2Flight.png"), dark: "", icon: S("kfc%2Ficon.png") }, darkFromLight: true }, "the brand's set, the company's name, darkFromLight from the brand's single-colour light logo");
  });
  await test("brand(): with no brand, or a brand whose logos all failed or are hotlinked, the company's own logos are returned", async () => {
    const own = { logoRule: 3, logos: { light: S("cp%2Flight.png"), dark: "" }, logoCheck: { light: ok(S("cp%2Flight.png"), { singleColour: false }) } };
    const failed = { name: "Seven", logoRule: 3, logoCheck: { light: { ok: false, url: "", rejected: [{ reason: "x" }] }, dark: ok("https://upload.wikimedia.org/x.png"), icon: { ok: true, url: "https://hotlink.example/i.png" } } };
    stubDb = fakeDb({
      prospects: { cpgroup: { name: "CP Group", leadId: "", enrichment: own, walkthroughBrand: failed }, plain: { name: "Plain Co", enrichment: own } },
      leads: {},
    });
    const api = createLeadIngest({ db: stubDb, key: () => "k" });
    for (const company of ["CP Group", "Plain Co"]) {
      const r = httpRes();
      await api.handle({ method: "POST", path: "/leadIngest/v1/brand", body: { company }, get: () => "k" }, r);
      assert.deepEqual(r.body.logos, { light: S("cp%2Flight.png"), dark: "", icon: "" }, company);
      assert.equal(r.body.darkFromLight, false, `${company}: a multi-colour light logo is not shown in white`);
      assert.equal(r.body.name, company);
    }
  });
  await test("brand(): a lead not in the TAM uses its own brand; a test lead, an operator inquiry or an archived lead is still excluded", async () => {
    const brand = { name: "Seven", logoRule: 3, logoCheck: { light: ok(S("seven%2Flight.png"), { singleColour: false }), dark: ok(S("seven%2Fdark.png")) } };
    stubDb = fakeDb({ prospects: {}, leads: {
      a: { company: { name: "Group Co", industry: "Grocery & Supermarkets" }, walkthroughBrand: brand },
      t: { test: true, company: { name: "Test Group" }, walkthroughBrand: brand },
      o: { leadType: "operator", company: { name: "Operator Person" }, walkthroughBrand: brand },
      z: { archived: true, company: { name: "Gone Group" }, walkthroughBrand: brand },
    } });
    const api = createLeadIngest({ db: stubDb, key: () => "k" });
    let r = httpRes();
    await api.handle({ method: "POST", path: "/leadIngest/v1/brand", body: { company: "Group Co" }, get: () => "k" }, r);
    assert.deepEqual(r.body, { found: true, name: "Group Co", industry: "Grocery & Supermarkets", logos: { light: S("seven%2Flight.png"), dark: S("seven%2Fdark.png"), icon: "" }, darkFromLight: false });
    for (const company of ["Test Group", "Operator Person", "Gone Group"]) {
      r = httpRes();
      await api.handle({ method: "POST", path: "/leadIngest/v1/brand", body: { company }, get: () => "k" }, r);
      assert.deepEqual(r.body, { found: false }, company);
    }
  });
  await test("brand(): the TAM record's brand wins; a linked test lead's brand is never used", async () => {
    const own = { logoRule: 3, logos: { light: S("own%2Flight.png") }, logoCheck: { light: ok(S("own%2Flight.png")) } };
    const other = { name: "Other", logoRule: 3, logoCheck: { icon: ok(S("other%2Ficon.png")) } };
    stubDb = fakeDb({ prospects: { p: { name: "Linked Co", leadId: "t", enrichment: own } }, leads: { t: { test: true, company: { name: "Linked Co" }, walkthroughBrand: other } } });
    const api = createLeadIngest({ db: stubDb, key: () => "k" });
    const r = httpRes();
    await api.handle({ method: "POST", path: "/leadIngest/v1/brand", body: { company: "Linked Co" }, get: () => "k" }, r);
    assert.equal(r.body.logos.light, S("own%2Flight.png"));
    assert.equal(r.body.logos.icon, "");
  });

  // ── 2. Input and the stored field ──
  await test("brandInput: a name or {name, website}; null or \"\" removes; bad values are refused with a reason", () => {
    assert.deepEqual(wb.brandInput("KFC").value, { name: "KFC", website: "" });
    assert.deepEqual(wb.brandInput({ name: " 7-Eleven ", website: "7-eleven.com" }).value, { name: "7-Eleven", website: "https://7-eleven.com" });
    for (const v of [null, "", { name: "" }]) { const r = wb.brandInput(v); assert.equal(r.value, null); assert.equal(r.error, ""); }
    assert.match(wb.brandInput("x".repeat(81)).error, /80 characters/);
    assert.match(wb.brandInput({ name: "KFC", colour: "red" }).error, /only name and website/);
    assert.match(wb.brandInput({ name: "KFC", website: "javascript:alert(1)" }).error, /web address/);
    assert.match(wb.brandInput(42).error, /brand name/);
    assert.match(wb.brandInput("<b>").error, /< or >/);
  });
  await test("planBrandWrite: a new name queues a capture; the same name keeps its logos; removing clears it", () => {
    const at = new Date("2026-12-04T10:00:00Z");
    const fresh = wb.planBrandWrite(null, { name: "KFC", website: "" }, "a@ph.example", at, "r1");
    assert.equal(fresh.queue, true); assert.equal(fresh.value.request.status, "queued"); assert.equal(fresh.value.logoStatus.status, "missing");
    const kept = { name: "KFC", website: "", logoRule: 3, logoCheck: { light: ok(S("kfc%2Fl.png")) } };
    const same = wb.planBrandWrite(kept, { name: "kfc", website: "" }, "a@ph.example", at, "r2");
    assert.equal(same.queue, false); assert.equal(same.value.logoCheck.light.url, S("kfc%2Fl.png"));
    assert.equal(wb.planBrandWrite(kept, { name: "KFC", website: "" }, "a", at, "r3").changed, false);
    const gone = wb.planBrandWrite(kept, null, "a", at, "r4");
    assert.equal(gone.value, null); assert.equal(gone.changed, true);
    assert.equal(wb.planBrandWrite(null, null, "a", at, "r5").changed, false);
  });
  await test("linkMerge: a lead and its TAM record carry the same brand (the side with none takes the other's, never a queued capture)", () => {
    const brand = { name: "KFC", request: { id: "r", status: "queued" } };
    const { leadPatch, prospectPatch } = linkMerge({ company: { name: "Yum! Brands" } }, { name: "Yum! Brands", walkthroughBrand: brand });
    assert.equal(leadPatch.walkthroughBrand.name, "KFC"); assert.equal(leadPatch.walkthroughBrand.request, null);
    assert.ok(!prospectPatch || !prospectPatch.walkthroughBrand);
  });

  // ── 3. Capture, upload and copy (lead-enrich.js) ──
  const SEED = () => ({
    prospects: { yum: { name: "Yum Group", website: "https://yum.example", leadId: "ly" }, seven: { name: "Seven Shops", leadId: "" } },
    leads: {
      ly: { company: { name: "Yum Group" }, prospectId: "yum", stage: "lead" },
      lb: { company: { name: "BrandCo" }, stage: "lead", enrichment: { logoRule: 3, logoStatus: { status: "complete", missing: [], notes: [] }, logoCheck: {
        light: ok(S("brandco%2Flight-1.png"), { singleColour: true }), dark: ok(S("brandco%2Fdark-1.png")), icon: ok(S("brandco%2Ficon-1.png")) } } },
      lu: { company: { name: "Unchecked Co" }, stage: "lead", enrichment: { logos: { light: "https://unchecked.example/l.png" } } },
      lt: { test: true, company: { name: "Test Co" }, stage: "lead" },
    },
  });
  const FILES = { "brand/brandco/light-1.png": LIGHT, "brand/brandco/dark-1.png": DARK, "brand/brandco/icon-1.png": ICON };
  await test("set + Find logos: the brand's logos are captured from its own site to the standard, stored in the console, kept on both linked records", async () => {
    const { api, db, stored } = enrich(SEED(), { files: FILES });
    const r = httpRes();
    await api.handle(post({ prospectId: "yum", action: "set", name: "BrandCo", website: "brand.example" }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const w = db.state.prospects.yum.walkthroughBrand;
    assert.equal(w.name, "BrandCo"); assert.equal(w.website, "https://brand.example");
    assert.equal(w.logoCheck.light.ok, true); assert.equal(w.logoCheck.light.source, "https://brand.example/brandco-logo.png");
    assert.ok(w.logoCheck.light.url.startsWith(S("wb-brandco%2Flight-").split("?")[0]), "stored under brand/wb-<brand>/");
    assert.equal(w.logoCheck.icon.ok, true);
    assert.equal(w.logoStatus.status, "complete", "a single-colour light logo stands in for dark (rule 5)");
    assert.ok([...stored.keys()].some((k) => k.startsWith("brand/wb-brandco/light-")));
    assert.deepEqual(db.state.leads.ly.walkthroughBrand.logoCheck, w.logoCheck, "the linked lead carries the same brand");
    assert.deepEqual(w.sameAs.map((x) => [x.collection, x.id, x.complete]), [["leads", "lb", true]], "the brand's own record is offered");
    assert.ok(wb.brandLogosOf(w).any);
  });
  await test("a brand whose site offers only a logo on a solid box: nothing is stored, and the reason is kept", async () => {
    const { api, db } = enrich(SEED());
    const r = httpRes();
    await api.handle(post({ prospectId: "yum", action: "set", name: "BoxCo", website: "https://boxed.example" }), r);
    assert.equal(r.code, 200);
    const w = db.state.prospects.yum.walkthroughBrand;
    assert.equal(w.logoCheck.light.ok, false);
    assert.match(w.logoCheck.light.rejected[0].reason, /solid background/);
    assert.equal(wb.brandLogosOf(w).any, false, "so the company's own logos stay in use");
    assert.match(w.lastRun.message, /company's own logos are still used/);
  });
  await test("a bad upload for a brand is refused by the same validator, with the reason; a good one is kept", async () => {
    const { api, db } = enrich(SEED());
    await api.setBrand("prospects", "yum", { name: "BrandCo" }, "sam@ph.example", { find: false });
    let r = httpRes();
    await api.handle(post({ prospectId: "yum", action: "upload", slot: "light", data: fx.JPEG.toString("base64") }), r);
    assert.equal(r.code, 422); assert.match(r.body.error, /^Not kept: It's a JPEG/);
    r = httpRes();
    await api.handle(post({ prospectId: "yum", action: "upload", slot: "light", data: ON_A_BOX.toString("base64") }), r);
    assert.equal(r.code, 422); assert.match(r.body.error, /solid background/);
    assert.equal(db.state.prospects.yum.walkthroughBrand.logoCheck.light, undefined, "nothing was kept");
    r = httpRes();
    await api.handle(post({ prospectId: "yum", action: "upload", slot: "dark", data: DARK.toString("base64") }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body)); assert.equal(r.body.status.status, "partial");
    assert.equal(db.state.prospects.yum.walkthroughBrand.logoCheck.dark.source, "Uploaded by sam@ph.example");
  });
  await test("\"Use this company's logos\" copies the files (re-checked, new storage paths) and records the source record and when", async () => {
    const { api, db, stored } = enrich(SEED(), { files: FILES });
    await api.setBrand("prospects", "seven", { name: "BrandCo" }, "sam@ph.example", { find: false });
    const r = httpRes();
    await api.handle(post({ prospectId: "seven", action: "copy", from: { collection: "leads", id: "lb" } }), r);
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const w = db.state.prospects.seven.walkthroughBrand;
    assert.deepEqual({ ...w.copiedFrom, at: "x" }, { collection: "leads", id: "lb", name: "BrandCo", at: "x" });
    assert.equal(w.copiedFrom.at, "2026-12-04T10:00:00.000Z");
    for (const k of std.SLOTS) {
      assert.equal(w.logoCheck[k].ok, true, k);
      assert.notEqual(w.logoCheck[k].url, db.state.leads.lb.enrichment.logoCheck[k].url, `${k}: its own copy, not the source's file`);
      assert.match(w.logoCheck[k].source, /^Copied from BrandCo \(leads\/lb\); first captured from https:\/\/brand\.example\/x\.svg$/);
    }
    assert.equal(w.logoStatus.status, "complete");
    assert.equal(stored.size, 6, "three copies beside the three originals");
  });
  // Review kick-back (finding 1): the source's files are where storeChecked itself
  // puts them (content-hashed), and storage tracks each file's token.
  const OWN7 = () => ({
    prospects: { cp: { name: "CP Group", leadId: "" }, other: { name: "Other Group", leadId: "" } },
    leads: { l7: { company: { name: "7-Eleven" }, stage: "lead" }, lb: { company: { name: "BrandCo" }, stage: "lead" } },
  });
  const uploadAll = async (api, col, id) => {
    for (const [slot, bytes] of [["light", LIGHT], ["dark", DARK], ["icon", ICON]]) {
      const out = await api.uploadLogo(col, id, slot, bytes, "sam@ph.example");
      assert.equal(out.ok, true, JSON.stringify(out));
    }
  };
  await test("\"Use this company's logos\" never touches the source record's own files: 7-Eleven's URLs still open after CP Group copies them", async () => {
    const { api, db, resolves, pathOf } = enrich(OWN7());
    await uploadAll(api, "leads", "l7");
    const src = db.state.leads.l7.enrichment;
    assert.equal(src.logoStatus.status, "complete");
    const before = Object.fromEntries(std.SLOTS.map((k) => [k, src.logoCheck[k].url]));
    for (const k of std.SLOTS) { assert.ok(resolves(before[k]), `${k}: the source opens before`); assert.ok(pathOf(before[k]).startsWith("brand/7eleven/"), "a company's own directory"); }
    await api.setBrand("prospects", "cp", { name: "7-Eleven" }, "sam@ph.example", { find: false });
    const out = await api.copyBrandLogos("prospects", "cp", { collection: "leads", id: "l7" });
    assert.equal(out.ok, true, JSON.stringify(out));
    const w = db.state.prospects.cp.walkthroughBrand;
    for (const k of std.SLOTS) {
      assert.equal(db.state.leads.l7.enrichment.logoCheck[k].url, before[k], `${k}: the source record is unchanged`);
      assert.ok(resolves(before[k]), `${k}: 7-Eleven's own URL still opens after the copy`);
      assert.ok(resolves(w.logoCheck[k].url), `${k}: CP Group's copy opens`);
      assert.ok(pathOf(w.logoCheck[k].url).startsWith("brand/wb-7eleven/"), `${k}: the brand's own directory`);
      assert.notEqual(pathOf(w.logoCheck[k].url), pathOf(before[k]), `${k}: a different object`);
    }
  });
  await test("Find logos for a brand named like an existing company leaves that company's files alone; two companies with the same brand both keep working URLs", async () => {
    const { api, db, resolves } = enrich(OWN7());
    await uploadAll(api, "leads", "lb"); // BrandCo's own logos: the same bytes its site serves
    const own = Object.fromEntries(std.SLOTS.map((k) => [k, db.state.leads.lb.enrichment.logoCheck[k].url]));
    const a = await api.setBrand("prospects", "cp", { name: "BrandCo", website: "https://brand.example" }, "sam@ph.example");
    assert.equal(a.ok, true, JSON.stringify(a));
    const first = db.state.prospects.cp.walkthroughBrand.logoCheck.light.url;
    for (const k of std.SLOTS) assert.ok(resolves(own[k]), `${k}: BrandCo's own URL still opens`);
    const b = await api.setBrand("prospects", "other", { name: "BrandCo", website: "https://brand.example" }, "sam@ph.example");
    assert.equal(b.ok, true, JSON.stringify(b));
    assert.ok(resolves(first), "the first company's brand logo still opens after the second captured the same file");
    assert.equal(db.state.prospects.other.walkthroughBrand.logoCheck.light.url, first, "the same file, the same URL");
    for (const k of std.SLOTS) assert.ok(resolves(own[k]), `${k}: BrandCo's own URL still opens`);
  });
  await test("copying from a record whose set is not complete (or unchecked), a test lead, or itself is refused", async () => {
    const { api } = enrich(SEED(), { files: FILES });
    await api.setBrand("prospects", "seven", { name: "Unchecked Co" }, "sam@ph.example", { find: false });
    let out = await api.copyBrandLogos("prospects", "seven", { collection: "leads", id: "lu" });
    assert.equal(out.ok, false); assert.equal(out.status, 409); assert.match(out.error, /not checked against the standard/);
    out = await api.copyBrandLogos("prospects", "seven", { collection: "leads", id: "lt" });
    assert.equal(out.ok, false); assert.match(out.error, /test leads/);
    out = await api.copyBrandLogos("prospects", "seven", { collection: "prospects", id: "seven" });
    assert.equal(out.ok, false);
  });
  await test("the brand endpoint: editors only, a test lead or an operator inquiry has none, a brand can't be the company itself, remove clears both records", async () => {
    const { api, db } = enrich(SEED(), { files: FILES });
    let r = httpRes();
    await api.handle({ ...post({ leadId: "lt", action: "set", name: "X" }), get: () => "" }, r); assert.equal(r.code, 401);
    r = httpRes(); await api.handle(post({ leadId: "lt", action: "set", name: "X" }), r); assert.equal(r.code, 400);
    r = httpRes(); await api.handle(post({ prospectId: "yum", action: "set", name: "Yum Group" }), r); assert.equal(r.code, 400); assert.match(r.body.error, /different brand/);
    r = httpRes(); await api.handle(post({ prospectId: "yum", action: "nope" }), r); assert.equal(r.code, 400);
    await api.setBrand("prospects", "yum", { name: "BrandCo" }, "sam@ph.example", { find: false });
    assert.equal(db.state.leads.ly.walkthroughBrand.name, "BrandCo");
    r = httpRes(); await api.handle(post({ leadId: "ly", action: "remove" }), r);
    assert.equal(r.code, 200); assert.equal(r.body.removed, true);
    assert.equal(db.state.leads.ly.walkthroughBrand, null); assert.equal(db.state.prospects.yum.walkthroughBrand, null);
  });
  await test("a capture queued over MCP runs once on the enrichment trigger and clears its request (no loop)", async () => {
    const seed = SEED();
    const { api, db } = enrich(seed);
    const before = JSON.parse(JSON.stringify(db.state.prospects.yum));
    db.state.prospects.yum.walkthroughBrand = wb.planBrandWrite(null, { name: "BrandCo", website: "https://brand.example" }, "a@ph.example", "2026-12-04T10:00:00Z", "req1").value;
    const ev = (b) => ({ params: { prospectId: "yum" }, data: { before: { exists: true, data: () => b }, after: { exists: true, data: () => db.state.prospects.yum } } });
    await api.onEnrichWrite("prospects", ev(before));
    const w = db.state.prospects.yum.walkthroughBrand;
    assert.equal(w.request, null); assert.equal(w.lastRun.status, "captured"); assert.equal(w.logoCheck.light.ok, true);
    const again = JSON.parse(JSON.stringify(db.state.prospects.yum));
    await api.onEnrichWrite("prospects", ev(again));
    assert.equal(db.state.prospects.yum.walkthroughBrand.lastRun.at, w.lastRun.at, "nothing queued, nothing run");
  });

  // ── 4. The release runner (dry run first) ──
  await test("runner: the dry run writes nothing and says what would be set or left unset; for real, a copy captures the source first when it is not complete", async () => {
    const { api, db } = enrich(SEED(), { files: FILES });
    const items = [
      { collection: "prospects", id: "yum", brand: { name: "BrandCo", website: "https://brand.example" } },
      { collection: "prospects", id: "seven", brand: { name: "BoxCo", website: "https://boxed.example" } },
      { collection: "prospects", id: "seven", brand: { name: "BrandCo" }, copyFrom: { collection: "leads", id: "lb" } },
    ];
    const dry = [];
    for (const it of items) dry.push(await api.runBrandItem(it, false));
    assert.deepEqual(dry.map((x) => x.result), ["would-set", "would-leave-unset", "would-set"]);
    assert.equal(db.state.prospects.yum.walkthroughBrand, undefined, "a dry run writes nothing");
    const real = await api.runBrandItem(items[1], true);
    assert.equal(real.result, "left-unset"); assert.equal(db.state.prospects.seven.walkthroughBrand, null, "a brand with no compliant logo is left unset");
    const copy = await api.runBrandItem(items[2], true);
    assert.equal(copy.result, "set"); assert.equal(copy.files.light.source.startsWith("Copied from BrandCo"), true);
    const unchecked = await api.runBrandItem({ collection: "prospects", id: "seven", brand: { name: "Unchecked Co" }, copyFrom: { collection: "leads", id: "lu" } }, true);
    assert.equal(unchecked.sourceStatusBefore, "unchecked");
    assert.equal(unchecked.result, "left-unset", "the source could not be completed to the standard, so nothing is copied");
    assert.equal(db.state.prospects.seven.walkthroughBrand.name, "BrandCo", "a run that can't copy never touches a brand already set");
  });
  await test("runner: a group's matching names and email domains are added to the record and its lead (said, not written, on a dry run)", async () => {
    const { api, db } = enrich(SEED(), { files: FILES });
    const item = { collection: "prospects", id: "yum", brand: { name: "BrandCo", website: "https://brand.example" }, matching: { altNames: ["BrandCo"], emailDomains: ["brand.example"] } };
    const dry = await api.runBrandItem(item, false);
    assert.deepEqual(dry.matching, { altNames: ["BrandCo"], emailDomains: ["brand.example"], applied: false });
    assert.equal(db.state.prospects.yum.altNames, undefined, "a dry run writes nothing");
    const real = await api.runBrandItem(item, true);
    assert.equal(real.result, "set");
    assert.deepEqual(db.state.prospects.yum.altNames, ["BrandCo"]); assert.deepEqual(db.state.prospects.yum.emailDomains, ["brand.example"]);
    assert.deepEqual(db.state.leads.ly.company.altNames, ["BrandCo"], "the lead's company too"); assert.equal(db.state.leads.ly.company.name, "Yum Group");
    const again = await api.runBrandItem(item, true);
    assert.deepEqual([again.matching.altNames, again.matching.emailDomains], [[], []], "nothing added twice");
    const bad = await api.runBrandItem({ ...item, matching: { emailDomains: ["not a domain"] } }, true);
    assert.equal(bad.result, "error");
  });
  await test("runner script: the two requested brands, and a report that names every file and its source", () => {
    assert.deepEqual(runner.ITEMS.map((x) => [x.id, x.brand.name, Boolean(x.copyFrom)]), [["yumbrands", "KFC", false], ["cpgroup", "7-Eleven", true]]);
    assert.deepEqual(runner.ITEMS.map((x) => x.matching), [{ altNames: ["KFC"], emailDomains: ["kfc.com"] }, { altNames: ["CP All"], emailDomains: ["cpall.co.th"] }]);
    assert.ok(!runner.ITEMS[1].matching.altNames.some((a) => /7.?eleven/i.test(a)), "7-Eleven is never an alternative name of CP Group: it has its own records");
    assert.deepEqual(runner.encode({ a: [1, "x", true, null] }), { mapValue: { fields: { a: { arrayValue: { values: [{ integerValue: "1" }, { stringValue: "x" }, { booleanValue: true }, { nullValue: null }] } } } } });
    const lines = runner.reportLines({ apply: true, status: "done", results: [{ collection: "prospects", id: "cpgroup", company: "CP Group", brand: "7-Eleven", result: "set", status: "complete", source: { collection: "leads", id: "l7", name: "7-Eleven" }, sourceStatusBefore: "unchecked", sourceStatus: "complete", files: { light: { url: "u1", source: "Copied from 7-Eleven" }, dark: { url: "", why: "No dark." } } }] });
    assert.ok(lines.includes("CP Group -> 7-Eleven: SET (logos complete)"));
    assert.ok(lines.some((l) => /unchecked before, complete after capturing/.test(l)));
    assert.ok(lines.includes("  light: u1 (from Copied from 7-Eleven)"));
    assert.ok(lines.includes("  dark: none (No dark.)"));
    assert.equal(runner.failed({ status: "done", results: [{ result: "left-unset" }] }), false);
    assert.equal(runner.failed({ status: "done", results: [{ result: "error" }] }), true);
  });

  // ── 5. The MCP tools ──
  const tools = (list) => Object.fromEntries(list({ textResult: (x) => x, toolError: (e) => ({ error: e }), audit: async () => {} }).map((t) => [t.name, t]));
  const session = { email: "agent@ph.example" };
  await test("MCP: update_lead takes walkthroughBrand, keeps the linked TAM record in step, get_lead returns it; bad values are refused", async () => {
    stubDb = fakeDb({ leads: { l1: { company: { name: "Yum Group" }, stage: "lead", source: "Manual", prospectId: "p1", contacts: [] }, op: { leadType: "operator", company: { name: "" }, stage: "applied", contacts: [{ name: "Jo" }] } }, prospects: { p1: { name: "Yum Group", leadId: "l1" } } });
    const t = tools(leadsTools);
    assert.ok(t.update_lead.inputSchema.properties.walkthroughBrand);
    let out = await t.update_lead.run({ leadId: "l1", walkthroughBrand: { name: "KFC", website: "https://www.kfc.com" } }, session);
    assert.equal(out.updated, true, JSON.stringify(out));
    assert.equal(out.lead.walkthroughBrand.name, "KFC"); assert.equal(out.lead.walkthroughBrand.capture, "pending"); assert.equal(out.lead.walkthroughBrand.usedInWalkthrough, false);
    assert.equal(stubDb.state.leads.l1.walkthroughBrand.request.status, "queued", "the capture runs on the lead");
    assert.equal(stubDb.state.prospects.p1.walkthroughBrand.name, "KFC"); assert.equal(stubDb.state.prospects.p1.walkthroughBrand.request, null, "once, not twice");
    assert.ok(stubDb.state.leads.l1.history.slice(-1)[0].text.includes("walkthrough brand KFC"));
    out = await t.get_lead.run({ leadId: "l1" });
    assert.equal(out.walkthroughBrand.name, "KFC"); assert.equal(out.walkthroughBrand.website, "https://www.kfc.com");
    out = await t.update_lead.run({ leadId: "l1", walkthroughBrand: "x".repeat(81) }, session);
    assert.match(out.error, /80 characters/);
    out = await t.update_lead.run({ leadId: "l1", walkthroughBrand: { name: "KFC", colour: "red" } }, session);
    assert.match(out.error, /only name and website/);
    out = await t.update_lead.run({ leadId: "l1", walkthroughBrand: "Yum-Group" }, session);
    assert.match(out.error, /different brand from the company itself/, "a brand named like the company is refused over MCP too");
    out = await t.update_lead.run({ leadId: "op", walkthroughBrand: "KFC" }, session);
    assert.match(out.error, /company lead/);
    out = await t.update_lead.run({ leadId: "l1", walkthroughBrand: null }, session);
    assert.equal(out.updated, true); assert.equal(out.lead.walkthroughBrand, null); assert.equal(stubDb.state.prospects.p1.walkthroughBrand, null);
  });
  await test("MCP: upsert_prospects takes walkthroughBrand (new and existing records, the linked lead kept in step), list_prospects returns it; bad values write nothing", async () => {
    stubDb = fakeDb({ prospects: { cpgroup: { name: "CP Group", country: "Thailand", leadId: "lc" } }, leads: { lc: { company: { name: "CP Group" }, stage: "lead", prospectId: "cpgroup" } } });
    const t = tools(prospectsTools);
    let out = await t.upsert_prospects.run({ prospects: [{ id: "cpgroup", name: "CP Group", walkthroughBrand: "7-Eleven" }, { name: "New Group", country: "France", walkthroughBrand: { name: "NewBrand" } }] }, session);
    assert.equal(out.updated, 1, JSON.stringify(out)); assert.equal(out.created, 1);
    assert.equal(out.prospects[0].walkthroughBrand.name, "7-Eleven"); assert.equal(out.prospects[0].walkthroughBrand.capture, "pending");
    assert.equal(stubDb.state.prospects.cpgroup.walkthroughBrand.request.status, "queued");
    assert.equal(stubDb.state.leads.lc.walkthroughBrand.name, "7-Eleven"); assert.equal(stubDb.state.leads.lc.walkthroughBrand.request, null);
    assert.equal(stubDb.state.prospects["newgroup-france"].walkthroughBrand.name, "NewBrand");
    out = await t.list_prospects.run({});
    assert.equal(out.prospects.find((p) => p.id === "cpgroup").walkthroughBrand.name, "7-Eleven");
    assert.equal(out.prospects.find((p) => p.id === "newgroup-france").walkthroughBrand.logoStatus.status, "missing");
    const was = JSON.stringify(stubDb.state);
    out = await t.upsert_prospects.run({ prospects: [{ id: "cpgroup", name: "CP Group", walkthroughBrand: { name: "y".repeat(90) } }] }, session);
    assert.match(out.error, /Nothing was written.*80 characters/);
    assert.equal(JSON.stringify(stubDb.state), was);
    out = await t.upsert_prospects.run({ prospects: [{ id: "cpgroup", name: "CP Group", walkthroughBrand: "C.P. Group" }] }, session);
    assert.match(out.error, /Nothing was written.*different brand from the company itself/, "a brand named like the company is refused");
    assert.equal(JSON.stringify(stubDb.state), was);
  });

  console.log(`${n} passed`);
})().catch((err) => { console.error(err); process.exit(1); });
