"use strict";

// The templates a location makes itself (src/own-templates.js) and the images they take (src/image.js), through the API.
// PS_TEST_STORE runs it on another store (aws/test/ runs it on the DynamoDB one).

const test = require("node:test");
const assert = require("node:assert/strict");
const { createConfigApi } = require("../src/api");
const { createMemoryStore } = require("../src/adapters/memory-store");
const { createMemoryBlobs } = require("../src/adapters/blobs");
const { createStaticAuth } = require("../src/adapters/auth");
const { cleanImage } = require("../src/image");
const { MAX_TEMPLATES, MAX_UPLOAD_BYTES } = require("../src/own-templates");
const images = require("./images");

const colours = { primary: "#0A7D5A", accent: "#f2a900" };

async function setup() {
  const store = process.env.PS_TEST_STORE ? require(process.env.PS_TEST_STORE).createTestStore() : createMemoryStore();
  const blobs = createMemoryBlobs({ baseUrl: "/media/" });
  const clock = { t: Date.UTC(2026, 11, 28) };
  const jobs = [];
  const api = createConfigApi({
    store, blobs, now: () => new Date((clock.t += 1000)).toISOString(),
    video: { screenPageUrl: "https://screens.example.com/pharmacy-screen.html", dispatch: async (id) => { jobs.push(id); } },
    auth: createStaticAuth({
      hq: { uid: "u-hq", email: "hq@example.com", admin: true },
      dentist: { uid: "u-dentist", admin: false, stores: ["VIC-DN-001"] },
      other: { uid: "u-other", admin: false, stores: ["VIC-MP-001"] },
    }),
  });
  const call = async (method, path, { as = "dentist", body, headers = {} } = {}) => {
    const raw = Buffer.isBuffer(body);
    const r = await api.handle({ method, path, query: {}, headers: { ...headers, ...(as ? { authorization: `Bearer ${as}` } : {}), ...(body === undefined || raw ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : raw ? body : Buffer.from(JSON.stringify(body)) });
    return { status: r.status, body: r.body, message: r.body && r.body.error && r.body.error.message };
  };
  const made = async (path, body, as = "hq") => {
    const r = await call("POST", path, { as, body });
    assert.equal(r.status, 201, r.message);
    return r.body;
  };
  const dentist = await made("/api/admin/pharmacies", { storeCode: "VIC-DN-001", name: "Bayside Dental", businessType: "dentist", colours, details: { address: "1 Bay Street", suburb: "Brighton", state: "Victoria", phone: "03 9000 0001", hours: { mon: { open: "09:00", close: "17:00" } } } });
  const pharmacy = await made("/api/admin/pharmacies", { storeCode: "VIC-MP-001", name: "Beaumaris Pharmacy", businessType: "pharmacy", colours });
  const clean = await made("/api/admin/services", { label: "Check-up and clean", businessType: "dentist", icon: "dentistry", headline: "Check-up and clean" });
  const vaccines = await made("/api/admin/services", { label: "Vaccinations", icon: "vaccines" });
  const at = (ph = dentist) => `/api/admin/pharmacies/${ph.id}/templates`;
  const upload = (body, as = "dentist", ph = dentist) => call("POST", `/api/admin/pharmacies/${ph.id}/template-images`, { as, body });
  const full = async (name = "Poster") => {
    const im = (await upload(images.png(20, 10))).body;
    return { name, design: { layout: "full-image", images: { portrait: { imageId: im.imageId } } } };
  };
  return { api, store, blobs, clock, jobs, call, made, dentist, pharmacy, clean, vaccines, at, upload, full };
}

test("an image is checked by its content; metadata goes, the picture and the way it is turned stay", () => {
  const max = { maxBytes: MAX_UPLOAD_BYTES };
  const text = ["tEXt", Buffer.from("Comment\0Secret place")];
  for (const [name, file, type, width, height] of [
    ["png", images.png(20, 10, { extra: [text, ["eXIf", Buffer.from("Secret")]] }), "image/png", 20, 10],
    ["jpeg, to be turned", images.jpeg, "image/jpeg", 8, 16],
    ["progressive jpeg", images.progressive, "image/jpeg", 16, 8],
    ["webp", images.webp, "image/webp", 16, 8],
    ["lossless webp", images.webpLossless, "image/webp", 16, 8],
  ]) {
    const out = cleanImage(file, max);
    assert.deepEqual([out.type, out.width, out.height], [type, width, height], name);
    assert.doesNotMatch(out.bytes.toString("latin1"), /Secret/, name);
    const again = cleanImage(out.bytes, max);
    assert.ok(again.bytes.equals(out.bytes) && again.width === width, `${name}: what is stored is itself a whole image`);
  }
  // A JPEG's application segments: only what says how to read the colours stays, never a thumbnail or another program's data.
  const seg = (m, ...parts) => { const d = Buffer.concat(parts.map((x) => Buffer.from(x))); return Buffer.concat([Buffer.from([0xff, m, (d.length + 2) >> 8, (d.length + 2) & 0xff]), d]); };
  const jfif = ["JFIF\0", [1, 1, 0, 0, 1, 0, 1]], adobe = ["Adobe", [0, 100, 0, 0, 0, 0, 1]], icc = seg(0xe2, "ICC_PROFILE\0", [1, 1], "colours");
  const own = images.progressive.subarray(20); // after the file's own start and JFIF segment
  const kept = cleanImage(Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, ...jfif, [2, 1], "Secret"), seg(0xe0, "JFXX\0", [0x10], "Secret"), seg(0xee, "Secret"), seg(0xee, ...adobe, "Secret"), icc, own]), max).bytes;
  assert.doesNotMatch(kept.toString("latin1"), /Secret|JFXX/);
  assert.ok(kept.equals(Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, ...jfif, [0, 0]), seg(0xee, ...adobe), icc, own])));
  // Anything added after the picture is left behind.
  const tail = cleanImage(Buffer.concat([images.progressive, Buffer.from("<script>Secret</script>")]), max);
  assert.doesNotMatch(tail.bytes.toString("latin1"), /Secret/);

  const refused = (file, status, re) => assert.throws(() => cleanImage(file, max), (e) => e.status === status && re.test(e.message));
  for (const f of ["<svg xmlns='http://www.w3.org/2000/svg'/>", "<!doctype html><p>hi", "GIF89a.......", "%PDF-1.7 ......"]) refused(Buffer.from(f), 415, /not a PNG, JPEG or WebP/);
  refused(Buffer.alloc(0), 400, /empty/);
  refused(Buffer.alloc(MAX_UPLOAD_BYTES + 1), 413, /at most 4 MB/);
  refused(images.webpAnimated, 400, /Animated/);
  refused(images.png(20, 10, { extra: [["acTL", Buffer.alloc(8)]] }), 400, /Animated/);
  refused(images.png(9000, 1), 400, /9000 × 1 pixels, which is too large/);
  for (const f of [images.png(20, 10), images.jpeg, images.progressive, images.webp]) {
    refused(f.subarray(0, f.length - 20), 400, /damaged/);
    refused(Buffer.concat([f.subarray(0, 12), Buffer.from("not an image at all, whatever its first bytes say")]), 400, /damaged/);
  }
});

test("a store user makes, changes, duplicates and deletes a template; an Inactive one is never published", async () => {
  const s = await setup();
  const before = (await s.call("GET", "/api/screens/VIC-DN-001", { as: null })).body;
  const empty = (await s.call("GET", s.at())).body;
  assert.deepEqual([empty.limit, empty.seconds, empty.templates], [20, 8, []]);
  assert.deepEqual(empty.layouts.map((l) => l.id), ["full-image", "image-headline", "service-spotlight", "sales-promo", "free"]);
  assert.deepEqual([empty.seconds, empty.layouts.filter((l) => l.offered === false).map((l) => l.id)], [8, ["full-image", "image-headline", "service-spotlight", "sales-promo"]], "a new one is a free design");

  const im = (await s.upload(images.jpeg)).body;
  assert.deepEqual(Object.keys(im).sort(), ["height", "imageId", "url", "width"]);
  const t = await s.made(s.at(), { name: " Summer  ", design: { layout: "image-headline", html: "<b>x</b>", images: { portrait: { imageId: im.imageId, url: "https://evil.example/x.png", crop: { x: 0.1, y: 0, w: 0.5, h: 0.5 } } }, text: { headline: { text: "Smile, ${Suburb}\n<b>now</b>" }, offer: { text: "Book today" }, extra: { text: "dropped" } } } }, "dentist");
  assert.deepEqual(t.design, {
    schemaVersion: 1, layout: "image-headline", layoutVersion: 1, showLogo: true,
    images: { portrait: { ...im, crop: { x: 0.1, y: 0, w: 0.5, h: 0.5 } }, landscape: null },
    text: { headline: { text: "Smile, ${Suburb} <b>now</b>", effect: "fade", order: 1 }, offer: { text: "Book today", effect: "fade", order: 2 }, smallPrint: { text: "", effect: "fade", order: 3 } },
  });
  assert.deepEqual([t.name, t.version, t.active, "priority" in t], ["Summer", 1, false, false]);

  const renamed = await s.call("PATCH", `${s.at()}/${t.id}`, { body: { name: "Winter" }, headers: { "if-match": '"1"' } });
  assert.deepEqual([renamed.body.name, renamed.body.version, renamed.body.design], ["Winter", 2, t.design]);
  assert.equal((await s.call("PATCH", `${s.at()}/${t.id}`, { body: { name: "Late" }, headers: { "if-match": '"1"' } })).status, 409);

  const copy = await s.made(`${s.at()}/${t.id}/duplicate`, undefined, "dentist");
  assert.deepEqual([copy.name, copy.version, copy.design], ["Winter (copy)", 1, t.design]);
  assert.notEqual(copy.id, t.id);
  // The two share the image: it goes with the last template that uses it.
  assert.equal((await s.call("DELETE", `${s.at()}/${t.id}`)).status, 200);
  assert.equal(s.blobs.objects.size, 1);
  assert.equal((await s.call("GET", `${s.at()}/${t.id}`)).status, 404);
  assert.equal((await s.call("DELETE", `${s.at()}/${copy.id}`)).status, 200);
  assert.equal(s.blobs.objects.size, 0);

  assert.deepEqual((await s.call("GET", "/api/screens/VIC-DN-001", { as: null })).body, before, "an Inactive one never reaches the published config");
  const audit = (await s.call("GET", "/api/admin/audit", { as: "hq" })).body.filter((e) => e.entity === "own-template");
  assert.deepEqual(audit.map((e) => e.action), ["delete", "delete", "duplicate", "update", "create"]);
  assert.ok(audit.every((e) => e.actorUid === "u-dentist" && e.pharmacyId === s.dentist.id));
});

test("only the location's own people and administrators reach its templates", async () => {
  const s = await setup();
  const t = await s.made(s.at(), await s.full(), "dentist");
  const one = `${s.at()}/${t.id}`;
  for (const [method, path, body] of [["GET", s.at()], ["POST", s.at(), { name: "x", design: t.design }], ["GET", one], ["PATCH", one, { name: "x" }], ["DELETE", one], ["POST", `${one}/duplicate`], ["PUT", `${one}/state`, { active: true }], ["PUT", `/api/admin/pharmacies/${s.dentist.id}/template-order`, { order: [t.id] }], ["POST", `/api/admin/pharmacies/${s.dentist.id}/template-images`, images.png(4, 4)]]) {
    assert.equal((await s.call(method, path, { as: "other", body })).status, 403, `${method} ${path}`);
    assert.equal((await s.call(method, path, { as: null, body })).status, 401, `${method} ${path}`);
  }
  // Through one's own location, another's template and image are not there.
  assert.equal((await s.call("GET", `${s.at(s.pharmacy)}/${t.id}`, { as: "other" })).status, 404);
  const theirs = await s.call("POST", s.at(s.pharmacy), { as: "other", body: { name: "x", design: t.design } });
  assert.deepEqual([theirs.status, /Upload it again/.test(theirs.message)], [400, true]);
  assert.equal((await s.call("PATCH", one, { as: "hq", body: { name: "By head office" } })).body.name, "By head office");
});

test("what a layout needs is asked for in plain words", async () => {
  const s = await setup();
  const { design } = await s.full();
  const post = async (name, d) => { const r = await s.call("POST", s.at(), { body: { name, design: d } }); return [r.status, r.message]; };
  const headline = { ...design, layout: "image-headline" };
  assert.deepEqual(await post("", design), [400, "Enter a name"]);
  assert.deepEqual(await post("x", { layout: "full-image" }), [400, "Add an image"]);
  assert.deepEqual(await post("x", headline), [400, "Enter a headline"]);
  assert.deepEqual(await post("x", { ...headline, text: { headline: { text: "Hi" } } }), [400, "Enter an offer line"]);
  assert.deepEqual(await post("x", { ...headline, text: { headline: { text: "H".repeat(121) } } }), [400, "Headline is longer than 120 characters"]);
  assert.deepEqual(await post("x", { ...design, layout: "video" }), [400, "layout must be one of full-image, image-headline, service-spotlight, sales-promo, free"]);
  for (const crop of [{ x: 0.6, y: 0, w: 0.5, h: 1 }, { x: 0, y: 0, w: 0, h: 1 }, { x: "0", y: 0, w: 1, h: 1 }]) assert.equal((await post("x", { ...design, images: { portrait: { ...design.images.portrait, crop } } }))[0], 400);
  const t = await s.made(s.at(), { name: "x", design: { ...design, showLogo: false } }, "dentist");
  assert.equal(t.design.showLogo, false);
  const swap = await s.call("PATCH", `${s.at()}/${t.id}`, { body: { design: { ...headline, text: { headline: { text: "Hi" }, offer: { text: "Yo" } } } } });
  assert.match(swap.message, /layout can't be changed/);
});

test("each text block keeps its effect and place; an unknown effect is stored as Fade and the order is always 1, 2, 3", async () => {
  const s = await setup();
  const { design } = await s.full();
  const save = async (text) => (await s.made(s.at(), { name: "x", design: { ...design, layout: "image-headline", text } }, "dentist")).design.text;
  const a = await save({ headline: { text: "Hi", effect: "typewriter", order: 3 }, offer: { text: "Yo", effect: "none", order: 1 }, smallPrint: { text: "", effect: "pop", order: 2 } });
  assert.deepEqual(Object.values(a).map((b) => [b.effect, b.order]), [["typewriter", 3], ["none", 1], ["pop", 2]]);
  const b = await save({ headline: { text: "Hi", effect: "<script>", order: 9 }, offer: { text: "Yo", effect: "constructor", order: 9 }, smallPrint: { order: "1", keyframes: [1] } });
  assert.deepEqual(b, { headline: { text: "Hi", effect: "fade", order: 2 }, offer: { text: "Yo", effect: "fade", order: 3 }, smallPrint: { text: "", effect: "fade", order: 1 } });
});

test("Service spotlight takes only services of the location's business type, and keeps one the library lost", async () => {
  const s = await setup();
  const design = (service) => ({ layout: "service-spotlight", service, text: { headline: { text: "Check-up" } } });
  const wrong = await s.call("POST", s.at(), { body: { name: "x", design: design({ id: s.vaccines.id }) } });
  assert.deepEqual([wrong.status, wrong.message], [400, "Vaccinations is a Pharmacy service, so it cannot be added to a Dentist template"]);
  assert.match((await s.call("POST", s.at(), { body: { name: "x", design: design(null) } })).message, /Pick a service/);
  assert.match((await s.call("POST", s.at(), { body: { name: "x", design: design({ id: "gone" }) } })).message, /Pick a service/);
  const t = await s.made(s.at(), { name: "x", design: design({ id: s.clean.id, icon: "dentistry" }) }, "dentist");
  assert.deepEqual(t.design.service, { id: s.clean.id, icon: "dentistry", label: "Check-up and clean" });
  assert.equal((await s.call("DELETE", `/api/admin/services/${s.clean.id}`, { as: "hq" })).status, 200);
  const kept = await s.call("PATCH", `${s.at()}/${t.id}`, { body: { design: { ...t.design, text: { headline: { text: "New words" } } } } });
  assert.deepEqual([kept.status, kept.body.design.service.label], [200, "Check-up and clean"]);
});

test("at most 20 templates a location, however they are made", async () => {
  const s = await setup();
  const body = await s.full();
  let last;
  for (let i = 0; i < MAX_TEMPLATES; i++) last = await s.made(s.at(), { ...body, name: `T${i}` }, "dentist");
  for (const r of [await s.call("POST", s.at(), { body }), await s.call("POST", `${s.at()}/${last.id}/duplicate`)]) {
    assert.deepEqual([r.status, r.message], [409, "A location can have up to 20 local promos. Delete one to make room."]);
  }
  await s.call("DELETE", `${s.at()}/${last.id}`);
  assert.equal((await s.call("POST", s.at(), { body })).status, 201);
});

test("an image no template uses is removed: replaced at once, never saved after a day; all go with the location", async () => {
  const s = await setup();
  const t = await s.made(s.at(), await s.full(), "dentist");
  const next = (await s.upload(images.png(8, 8))).body;
  assert.equal(s.blobs.objects.size, 2);
  await s.call("PATCH", `${s.at()}/${t.id}`, { body: { design: { ...t.design, images: { landscape: { imageId: next.imageId } } } } });
  assert.deepEqual([...s.blobs.objects.keys()], [`pharmacyScreen/media/own/${s.dentist.id}/${next.imageId}.png`]);
  const unsaved = (await s.upload(images.png(9, 9))).body;
  await s.call("PATCH", `${s.at()}/${t.id}`, { body: { name: "Still here" } });
  assert.equal(s.blobs.objects.size, 2, "an image waiting in an open form is left alone");
  s.clock.t += 25 * 3600 * 1000;
  await s.call("PATCH", `${s.at()}/${t.id}`, { body: { name: "Next day" } });
  assert.ok(![...s.blobs.objects.keys()].some((k) => k.includes(unsaved.imageId)));
  assert.equal((await s.call("DELETE", `/api/admin/pharmacies/${s.dentist.id}`, { as: "hq" })).status, 200);
  assert.equal(s.blobs.objects.size, 0);
  assert.equal(await s.store.get("ownTemplates", s.dentist.id), null);
});

test("Download MP4: the job carries the saved draft, which no page address names", async () => {
  const s = await setup();
  const t = await s.made(s.at(), await s.full("Summer smiles"), "dentist");
  const body = { pharmacyId: s.dentist.id, templateId: t.id, orientation: "portrait" };
  assert.equal((await s.call("POST", "/api/admin/videos", { as: "hq", body })).status, 409, "no logo yet");
  await s.store.transaction(async (tx) => { const { id, ...rec } = await tx.get("pharmacies", s.dentist.id); tx.set("pharmacies", s.dentist.id, { ...rec, logo: { path: "l.png", url: "https://media.example/l.png", contentType: "image/png" } }); });
  assert.equal((await s.call("POST", "/api/admin/videos", { body })).status, 403, "administrators only, as for every video");
  assert.equal((await s.call("POST", "/api/admin/videos", { as: "hq", body: { ...body, templateId: "nope" } })).status, 404);
  const r = await s.call("POST", "/api/admin/videos", { as: "hq", body });
  assert.equal(r.status, 201, r.message);
  assert.ok(!("template" in r.body));
  const job = await s.store.get("videoJobs", r.body.id);
  assert.equal(job.pageUrl, "https://screens.example.com/pharmacy-screen.html?orientation=portrait&capture=1");
  assert.deepEqual([job.promotionName, job.template.design], ["Summer smiles", t.design]);
});

// ── local promos (REQUIREMENTS.md items 50 and 55) ─────────────────────

/** A location with `n` promos, A, B, C…, and shortcuts to switch and read them, and what its screens are sent. */
async function promos(n, on) {
  const s = await setup();
  const ids = [];
  for (let i = 0; i < n; i++) ids.push((await s.made(s.at(), await s.full("ABCDEF"[i]), "dentist")).id);
  const state = (id, active, as = "dentist") => s.call("PUT", `${s.at()}/${id}/state`, { as, body: { active } });
  const list = async () => (await s.call("GET", s.at())).body.templates;
  const active = async () => (await list()).filter((t) => t.active).map((t) => t.id);
  const screen = async (query = {}) => (await s.api.handle({ method: "GET", path: "/api/screens/VIC-DN-001", query, headers: {} })).body;
  const plays = async () => { const p = (await screen()).localPromo; return p ? p.id : null; };
  const stored = () => s.store.get("ownTemplates", s.dentist.id);
  /** As a record from before 30 Dec 2026: these on, in this order. */
  const old = (actives) => s.store.transaction(async (tx) => {
    const rec = await tx.get("ownTemplates", s.dentist.id), { id, ...ph } = await tx.get("screens", "VIC-DN-001");
    for (const t of rec.templates) t.active = actives.includes(t.id);
    tx.set("ownTemplates", s.dentist.id, rec);
    const { localPromoOf } = require("../src/own-templates");
    tx.set("screens", "VIC-DN-001", { ...ph, localPromo: localPromoOf(rec) });
  });
  const log = async () => (await s.call("GET", "/api/admin/audit", { as: "hq" })).body.filter((e) => e.entity === "own-template" && e.action !== "create");
  if (on !== undefined) assert.equal((await state(ids[on], true)).status, 200);
  return { ...s, ids, state, list, active, screen, plays, stored, old, log };
}

test("local promos: one is active at a time; switching one on switches the other off, and it is what the screens play", async () => {
  const s = await promos(3), [a, b, c] = s.ids;
  assert.deepEqual((await s.list()).map((t) => [t.name, t.active]), [["C", false], ["B", false], ["A", false]], "newest first, Inactive");
  assert.equal(await s.plays(), null);
  let was = null;
  for (const [id, name] of [[c, "C"], [a, "A"], [b, "B"]]) {
    const r = await s.state(id, true);
    assert.deepEqual([r.status, r.body.active, r.body.switchedOff, r.body.activeName], [200, true, was, name]);
    assert.deepEqual([await s.active(), await s.plays()], [[id], id]);
    was = name;
  }
  // Off: none is active, and nothing else comes on.
  const off = await s.state(b, false);
  assert.deepEqual([off.body.active, off.body.switchedOff, off.body.activeName], [false, null, null]);
  assert.deepEqual([await s.active(), await s.plays(), "localPromo" in (await s.screen())], [[], null, false]);

  // A new one and a copy of the active one start Inactive, first in the list; deleting the active one leaves none active.
  await s.state(c, true);
  const d = await s.made(s.at(), { ...(await s.full("D")), active: true }, "dentist");
  const copy = await s.made(`${s.at()}/${c}/duplicate`, undefined, "dentist");
  assert.deepEqual([d.active, copy.active, await s.active(), await s.plays()], [false, false, [c], c]);
  assert.deepEqual((await s.list()).map((t) => t.id), [copy.id, d.id, c, b, a]);
  assert.equal((await s.call("DELETE", `${s.at()}/${c}`)).status, 200);
  assert.deepEqual([await s.active(), await s.plays()], [[], null]);
});

test("local promos: two people switching two on at the same moment leave exactly one active", async () => {
  const s = await promos(4), [a, b, c, d] = s.ids;
  for (const pair of [[a, b], [c, d], [b, a]]) {
    assert.deepEqual((await Promise.all([s.state(pair[0], true), s.state(pair[1], true, "hq")])).map((r) => r.status), [200, 200]);
    const on = await s.active();
    assert.ok(on.length === 1 && pair.includes(on[0]), JSON.stringify(on));
    assert.equal(await s.plays(), on[0]);
    assert.equal((await s.stored()).templates.filter((t) => t.active).length, 1);
  }
});

test("local promos: a location stored with three active keeps the one that plays, and its screens do not change", async () => {
  const s = await promos(4), [a, b, c, d] = s.ids;
  await s.old([b, c, d]);
  const before = await s.screen();
  assert.equal(before.localPromo.id, b);
  assert.deepEqual([await s.active(), (await s.call("GET", `${s.at()}/${c}`)).body.active], [[b], false]);
  // Any change to the location's promos, or head office publishing every location again, leaves it so.
  await s.call("PATCH", `${s.at()}/${a}`, { body: { name: "Renamed" } });
  assert.deepEqual((await s.stored()).templates.map((t) => t.active === true), [false, true, false, false]);
  assert.deepEqual(await s.screen(), before);
  await s.old([b, c, d]);
  await s.made("/api/admin/promotions", { name: "Lunch", promoId: "lunch", templateId: "builtin-promotion-scenes" });
  assert.equal(await s.plays(), b);
  // Switching it off, or deleting it, does not bring on another that was stored as active.
  await s.state(b, false);
  assert.deepEqual([await s.active(), await s.plays()], [[], null]);
  await s.old([b, c, d]);
  await s.call("DELETE", `${s.at()}/${b}`);
  assert.deepEqual([await s.active(), await s.plays()], [[], null]);
  // One that reads Inactive can be switched on.
  await s.old([c, d]);
  assert.deepEqual([(await s.state(d, true)).body.switchedOff, await s.active()], ["C", [d]]);
});

test("local promos: saving the active one publishes it at once; nothing else about it, or about the others, is public", async () => {
  const s = await promos(2, 0), [a, b] = s.ids;
  const before = await s.screen();
  assert.deepEqual(Object.keys(before.localPromo).sort(), ["design", "id"]);
  const im = (await s.upload(images.jpeg)).body;
  // Switching it on did not change its version: a form opened before can still be saved.
  const saved = await s.call("PATCH", `${s.at()}/${a}`, { body: { design: { layout: "full-image", showLogo: false, images: { landscape: { imageId: im.imageId } } } }, headers: { "if-match": '"1"' } });
  assert.deepEqual([saved.status, saved.body.active], [200, true]);
  const after = await s.screen();
  assert.deepEqual(after.localPromo, { id: a, design: saved.body.design });
  assert.ok(after.localPromo.design.images.landscape.url && after.publishedAt > before.publishedAt);
  assert.ok(s.blobs.objects.has(`pharmacyScreen/media/own/${s.dentist.id}/${im.imageId}.jpg`));
  // A name, or an Inactive one: the screens' config stays as it was.
  await s.call("PATCH", `${s.at()}/${a}`, { body: { name: "Private name" } });
  await s.call("PATCH", `${s.at()}/${b}`, { body: { name: "Other" } });
  assert.deepEqual(await s.screen(), after);
  assert.doesNotMatch(JSON.stringify(after), /Private name|u-dentist/);
  // Head office's changes publish every location again, with its promo; so does a new store code.
  await s.made("/api/admin/promotions", { name: "Lunch", promoId: "lunch", templateId: "builtin-promotion-scenes" });
  assert.equal(await s.plays(), a);
  assert.deepEqual([Object.keys((await s.screen({ promo: "local-promo" })).promotions), (await s.screen({ promo: "local-promo" })).localPromo.id, "localPromo" in (await s.screen({ promo: "lunch" }))], [[], a, false]);
  assert.equal((await s.call("PATCH", `/api/admin/pharmacies/${s.dentist.id}`, { as: "hq", body: { storeCode: "VIC-DN-009" } })).status, 200);
  assert.equal((await s.call("GET", "/api/screens/VIC-DN-009", { as: null })).body.localPromo.id, a);
  assert.ok(!("localPromo" in (await s.call("GET", "/api/screens/VIC-MP-001", { as: null })).body), "another location has none of it");
});

test("local promos: what is refused, and what the audit log keeps", async () => {
  const s = await promos(2), [a, b] = s.ids;
  for (const body of [{}, { active: "yes" }, { active: 1 }]) assert.equal((await s.call("PUT", `${s.at()}/${a}/state`, { body })).status, 400);
  assert.equal((await s.state("nope", true)).status, 404);
  // Every save is checked, so an incomplete one can only come from elsewhere; it still can't go on, and the other stays on.
  await s.state(a, true);
  await s.store.transaction(async (tx) => { const rec = await tx.get("ownTemplates", s.dentist.id); rec.templates[1].design.images = { portrait: null, landscape: null }; tx.set("ownTemplates", s.dentist.id, rec); });
  const no = await s.state(b, true);
  assert.deepEqual([no.status, no.body.error.code, await s.active()], [409, "template-incomplete", [a]]);
  // The same state again is not a change.
  await s.state(a, true); await s.state(b, false);
  assert.deepEqual((await s.log()).map((e) => [e.action, e.entityId, e.changedFields, e.actorUid, e.pharmacyId]), [["activate", a, ["active"], "u-dentist", s.dentist.id]]);
  // The order of a page still open from before: accepted, and nothing changes.
  const old = await s.call("PUT", `/api/admin/pharmacies/${s.dentist.id}/template-order`, { body: { order: [b, a] } });
  assert.deepEqual([old.status, old.body.templates.map((t) => t.id), (await s.stored()).templates.map((t) => t.id)], [200, [b, a], [a, b]]);
  assert.equal((await s.log()).length, 1);
  // No schedules, and no promotion can take the code.
  assert.equal((await s.call("POST", `${s.at()}/${a}/schedules`, { body: { name: "x", mode: "all-day" } })).status, 404);
  const taken = await s.call("POST", "/api/admin/promotions", { as: "hq", body: { name: "Mine", promoId: "Local-Promo", templateId: "builtin-promotion-scenes" } });
  assert.deepEqual([taken.status, taken.body.error.code], [409, "reserved-promo-id"]);
});

test("local promos: switching one on is logged for both", async () => {
  const s = await promos(2, 0), [a, b] = s.ids;
  await s.state(b, true, "hq");
  const entries = (await s.log()).filter((e) => e.actorUid === "u-hq");
  assert.deepEqual(entries.map((e) => [e.action, e.entityId, e.before.active, e.after.active]).sort(), [["activate", b, false, true], ["deactivate", a, true, false]]);
});

test("Sales promo: the location's own headline, brands, offer and end date, checked; it plays like any other", async () => {
  const s = await setup();
  const sale = { headline1: "Winter", headline2: "Clearance", brands: [" Oral-B ", "", "Colgate"], lead: "UP TO", value: 25, suffix: "OFF", caption: "While stocks last", endDate: "2027-01-31", panelLabel: "SALE FINISHES" };
  const post = (over = {}, name = "Sale") => s.call("POST", s.at(), { body: { name, design: { layout: "sales-promo", sale: { ...sale, ...over } } } });
  for (const [over, message] of [
    [{ headline1: " " }, "Enter a headline line 1"], [{ brands: [] }, "Add at least one brand"], [{ brands: ["", " "] }, "Add at least one brand"],
    [{ brands: Array(7).fill("B") }, "A sale can show up to 6 brands"], [{ brands: ["B".repeat(31)] }, "Brand is longer than 30 characters"],
    [{ value: undefined }, "Enter an offer value from 1 to 99"], [{ value: 100 }, "Enter an offer value from 1 to 99"], [{ value: "25" }, "Enter an offer value from 1 to 99"],
    [{ endDate: "" }, "Pick an end date"], [{ endDate: "2027-02-30" }, "sale.endDate must be a date, YYYY-MM-DD"],
  ]) { const r = await post(over); assert.deepEqual([r.status, r.message], [400, message]); }
  assert.equal((await s.call("POST", s.at(), { body: { name: "x", design: { layout: "sales-promo" } } })).status, 400);

  const made = await post({ s1: 60, brandDetails: { x: 1 }, footer: { custom: false, line1: "x" } });
  assert.equal(made.status, 201, made.message);
  assert.deepEqual([made.body.active, made.body.design.images], [false, { portrait: null, landscape: null }]);
  assert.deepEqual(made.body.design.sale, { ...sale, brands: ["Oral-B", "Colgate"] }, "its scenes keep the design's own seconds, and nothing else is stored");
  assert.equal((await s.call("PUT", `${s.at()}/${made.body.id}/state`, { body: { active: true } })).status, 200);
  const plays = async () => (await s.call("GET", "/api/screens/VIC-DN-001", { as: null })).body.localPromo;
  assert.deepEqual((await plays()).design.sale.brands, ["Oral-B", "Colgate"]);
  await s.call("PATCH", `${s.at()}/${made.body.id}`, { body: { design: { layout: "sales-promo", sale: { ...sale, value: 50, footer: { custom: true, line1: "Ours", line2: "" } } } } });
  assert.deepEqual([(await plays()).design.sale.value, (await plays()).design.sale.footer], [50, { custom: true, line1: "Ours", line2: "" }]);
});

test("a template saved before local promos is Inactive until it is switched on", async () => {
  const s = await promos(1);
  await s.store.transaction(async (tx) => { const rec = await tx.get("ownTemplates", s.dentist.id); delete rec.templates[0].active; tx.set("ownTemplates", s.dentist.id, rec); });
  assert.deepEqual([(await s.list())[0].active, await s.plays()], [false, null]);
  await s.state(s.ids[0], true);
  assert.equal(await s.plays(), s.ids[0]);
});

// ── the free design (REQUIREMENTS.md item 58) ───────────────────────────
const freeLine = (id, over = {}) => ({ id, kind: "heading", text: "Winter vaccinations", ...over });
const free = (over = {}) => ({ layout: "free", background: { type: "colour", colours: ["#0F1050", "#2426c0"] }, lines: [freeLine("h")], ...over });

test("a free design is stored with every choice filled in, in one order, and plays on the location's screens", async () => {
  const s = await setup();
  const up = async (w, h) => (await s.upload(images.png(w, h))).body;
  const [back, front, logo] = [await up(9, 16), await up(8, 6), await up(20, 5)];
  const design = free({
    lines: [freeLine("h", { text: " Hi,\n${Suburb} ", animation: "typewriter", speed: -100 }), freeLine("o", { kind: "offer", text: "<b>20%</b> <script>x</script>", highlight: "#FFCC00", size: "L", colour: "#112233", zone: "bottom", side: "right", dx: 12.4, dy: -7 }), freeLine("blank", { text: "  " })],
    logo: { image: { imageId: logo.imageId }, panel: "on" }, image: { imageId: front.imageId, url: "https://elsewhere.example/x.png", size: 250, front: true }, order: ["image", "h", "blank", "logo", "o"],
  });
  const t = await s.made(s.at(), { name: "Free", design }, "dentist"), at = { zone: "middle", side: "centre", dx: 0, dy: 0, animation: "fade", speed: 0 };
  assert.deepEqual(t.design, {
    schemaVersion: 1, layout: "free", layoutVersion: 1,
    background: { type: "colour", colours: ["#0f1050", "#2426c0"], movement: "drift" },
    lines: [
      { id: "h", kind: "heading", text: "Hi, ${Suburb}", size: "M", colour: "auto", highlight: "none", ...at, animation: "typewriter", speed: -100 },
      { id: "o", kind: "offer", text: "<b>20%</b> <script>x</script>", size: "L", colour: "#112233", highlight: "#ffcc00", ...at, zone: "bottom", side: "right", dx: 12, dy: -7 },
    ],
    logo: { show: true, size: "M", panel: "on", image: { imageId: logo.imageId, url: logo.url, width: 20, height: 5 }, ...at, zone: "top" },
    image: { imageId: front.imageId, url: front.url, width: 8, height: 6, fill: false, size: 250, front: true, ...at, zone: "bottom", animation: "slide" },
    order: ["image", "h", "logo", "o"],
  });
  // What the API returned saves again as it is (the form sends it back whole).
  const again = await s.call("PATCH", `${s.at()}/${t.id}`, { body: { design: t.design } });
  assert.deepEqual([again.status, again.body.design], [200, t.design]);
  await s.call("PUT", `${s.at()}/${t.id}/state`, { body: { active: true } });
  const plays = async () => (await s.call("GET", "/api/screens/VIC-DN-001", { as: null })).body.localPromo.design;
  assert.deepEqual(await plays(), t.design);
  // Saved while it plays: on the screens in the same write.
  const photo = await s.call("PATCH", `${s.at()}/${t.id}`, { body: { design: { ...t.design, background: { type: "image", image: { imageId: back.imageId }, darken: 0 }, lines: [], image: null, order: undefined } } });
  assert.deepEqual([photo.status, (await plays()).background, (await plays()).order], [200, { type: "image", image: { imageId: back.imageId, url: back.url, width: 9, height: 16 }, darken: 0 }, ["logo"]]);
  // The image it no longer has is gone; the others stay, also for a copy once the original is deleted.
  assert.equal(s.blobs.objects.size, 2);
  const copy = await s.call("POST", `${s.at()}/${t.id}/duplicate`);
  assert.deepEqual([copy.status, copy.body.active, copy.body.design], [201, false, photo.body.design]);
  await s.call("DELETE", `${s.at()}/${t.id}`);
  assert.equal(s.blobs.objects.size, 2);
  await s.call("DELETE", `${s.at()}/${copy.body.id}`);
  assert.equal(s.blobs.objects.size, 0);
  const log = (await s.call("GET", "/api/admin/audit", { as: "hq" })).body;
  assert.deepEqual((Array.isArray(log) ? log : log.entries).filter((x) => x.entity === "own-template").map((x) => x.action).sort(), ["activate", "create", "delete", "delete", "duplicate", "update", "update"]);
});

test("a free design: anything it cannot be is refused in plain words, and nothing is stored", async () => {
  const s = await setup();
  const mine = (await s.upload(images.png(8, 8))).body, theirs = (await s.upload(images.png(7, 7), "other", s.pharmacy)).body;
  const h = (over) => free({ lines: [freeLine("h", over)] }), im = (over) => free({ image: { imageId: mine.imageId, ...over } }), bg = (background) => free({ background });
  for (const [what, design, message] of [
    ["7 lines", free({ lines: Array.from({ length: 7 }, (_, i) => freeLine(`l${i}`)) }), /up to 6 lines/],
    ["nothing to show", free({ lines: [freeLine("h", { text: " " })] }), /^Enter a heading, or add an image\.$/],
    ["animation", h({ animation: "spin" }), /^Heading animation must be one of none, fade, slide, pop, typewriter$/],
    ["built-in name", h({ animation: "constructor" }), /animation/], ["kind", h({ kind: "toString" }), /kind must be one of/],
    ["too long", h({ text: "H".repeat(61) }), /^Heading is longer than 60 characters$/], ["offer too long", h({ kind: "offer", text: "H".repeat(31) }), /^Offer is longer than 30/],
    ["text", h({ text: { html: "<b>" } }), /must be text/], ["size", h({ size: "XL" }), /size/], ["zone", h({ zone: "left" }), /zone/], ["side", h({ side: ["left"] }), /side/],
    ["colour", h({ colour: "red;background:url(x)" }), /colour/], ["highlight", h({ highlight: "yellow" }), /colour|characters/], ["speed", h({ speed: 101 }), /from -100 to 100/], ["speed text", h({ speed: "0" }), /speed/], ["offset", h({ dx: 5000 }), /dx/],
    ["same id", free({ lines: [freeLine("h"), freeLine("h")] }), /id of its own/], ["reserved id", free({ lines: [freeLine("logo")] }), /id of its own/], ["markup id", free({ lines: [freeLine("a\"><script>")] }), /id of its own/],
    ["no background", free({ background: undefined }), /background/], ["background kind", bg({ type: "video" }), /a colour or an image/], ["three colours", bg({ type: "colour", colours: ["#000000", "#111111", "#222222"] }), /one or two/],
    ["movement", bg({ type: "colour", colours: ["#000000"], movement: "spin" }), /movement must be one of/], ["darken", bg({ type: "image", image: { imageId: mine.imageId }, darken: 81 }), /from 0 to 80/],
    ["lost background", bg({ type: "image", image: { imageId: "gone" } }), /background image is no longer here/], ["another location's image", im({ imageId: theirs.imageId }), /image is no longer here/],
    ["another location's logo", free({ logo: { image: { imageId: theirs.imageId } } }), /logo is no longer here/], ["built-in id", im({ imageId: "constructor" }), /no longer here/],
    ["logo typewriter", free({ logo: { animation: "typewriter" } }), /Logo animation/], ["panel", free({ logo: { panel: true } }), /panel/], ["show", free({ logo: { show: "no" } }), /true or false/],
    ["image size", im({ size: 401 }), /from 15 to 400/], ["fill size", im({ fill: true, size: 40 }), /from 50 to 400/], ["order", free({ order: ["h", "h"] }), /order/], ["order unknown", free({ order: ["x"] }), /order/], ["lines", free({ lines: "x" }), /list/],
  ]) {
    const r = await s.call("POST", s.at(), { body: { name: "x", design } });
    assert.deepEqual([what, r.status, message.test(r.message)], [what, 400, true], r.message);
  }
  assert.equal((await s.call("GET", s.at())).body.templates.length, 0);
  assert.equal((await s.call("POST", s.at(), { as: "other", body: { name: "x", design: free() } })).status, 403);
  const t = await s.made(s.at(), { name: "x", design: free() }, "dentist");
  assert.match((await s.call("PATCH", `${s.at()}/${t.id}`, { body: { design: (await s.full()).design } })).message, /layout can't be changed/);
  assert.match((await s.call("POST", "/api/admin/videos", { as: "hq", body: { pharmacyId: s.dentist.id, templateId: (await s.made(s.at(), { name: "Hours", design: free({ lines: [freeLine("h", { text: "Until ${CloseTime}" })] }) }, "dentist")).id, orientation: "portrait" } })).message, /opening hours/);
});
