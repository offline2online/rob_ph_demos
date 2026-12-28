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
  const dentist = await made("/api/admin/pharmacies", { storeCode: "VIC-DN-001", name: "Bayside Dental", businessType: "dentist", device: "DEVICE-1", colours });
  const pharmacy = await made("/api/admin/pharmacies", { storeCode: "VIC-MP-001", name: "Beaumaris Pharmacy", colours });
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

test("a store user makes, changes, duplicates and deletes a template; nothing is published", async () => {
  const s = await setup();
  const before = (await s.call("GET", "/api/screens/VIC-DN-001", { as: null })).body;
  const empty = (await s.call("GET", s.at())).body;
  assert.deepEqual([empty.limit, empty.seconds, empty.templates], [20, 10, []]);
  assert.deepEqual(empty.layouts.map((l) => l.id), ["full-image", "image-headline", "service-spotlight"]);

  const im = (await s.upload(images.jpeg)).body;
  assert.deepEqual(Object.keys(im).sort(), ["height", "imageId", "url", "width"]);
  const t = await s.made(s.at(), { name: " Summer  ", design: { layout: "image-headline", html: "<b>x</b>", images: { portrait: { imageId: im.imageId, url: "https://evil.example/x.png", crop: { x: 0.1, y: 0, w: 0.5, h: 0.5 } } }, text: { headline: { text: "Smile, ${Suburb}\n<b>now</b>" }, offer: { text: "Book today" }, extra: { text: "dropped" } } } }, "dentist");
  assert.deepEqual(t.design, {
    schemaVersion: 1, layout: "image-headline", layoutVersion: 1, showLogo: true,
    images: { portrait: { ...im, crop: { x: 0.1, y: 0, w: 0.5, h: 0.5 } }, landscape: null },
    text: { headline: { text: "Smile, ${Suburb} <b>now</b>", effect: "fade", order: 1 }, offer: { text: "Book today", effect: "fade", order: 2 }, smallPrint: { text: "", effect: "fade", order: 3 } },
  });
  assert.deepEqual([t.name, t.version, t.status], ["Summer", 1, "draft"]);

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

  assert.deepEqual((await s.call("GET", "/api/screens/VIC-DN-001", { as: null })).body, before, "drafts never reach the published config");
  const audit = (await s.call("GET", "/api/admin/audit", { as: "hq" })).body.filter((e) => e.entity === "own-template");
  assert.deepEqual(audit.map((e) => e.action), ["delete", "delete", "duplicate", "update", "create"]);
  assert.ok(audit.every((e) => e.actorUid === "u-dentist" && e.pharmacyId === s.dentist.id));
});

test("only the location's own people and administrators reach its templates", async () => {
  const s = await setup();
  const t = await s.made(s.at(), await s.full(), "dentist");
  const one = `${s.at()}/${t.id}`;
  for (const [method, path, body] of [["GET", s.at()], ["POST", s.at(), { name: "x", design: t.design }], ["GET", one], ["PATCH", one, { name: "x" }], ["DELETE", one], ["POST", `${one}/duplicate`], ["POST", `/api/admin/pharmacies/${s.dentist.id}/template-images`, images.png(4, 4)]]) {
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
  assert.deepEqual(await post("x", { ...design, layout: "video" }), [400, "layout must be one of full-image, image-headline, service-spotlight"]);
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
    assert.deepEqual([r.status, r.message], [409, "A location can have up to 20 templates of its own. Delete one to make room."]);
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
  assert.equal((await s.call("POST", "/api/admin/videos", { body })).status, 403, "administrators only, as for every video");
  assert.equal((await s.call("POST", "/api/admin/videos", { as: "hq", body: { ...body, templateId: "nope" } })).status, 404);
  const r = await s.call("POST", "/api/admin/videos", { as: "hq", body });
  assert.equal(r.status, 201, r.message);
  assert.ok(!("template" in r.body));
  const job = await s.store.get("videoJobs", r.body.id);
  assert.equal(job.pageUrl, "https://screens.example.com/pharmacy-screen.html?device=DEVICE-1&orientation=portrait&capture=1");
  assert.deepEqual([job.promotionName, job.template.design], ["Summer smiles", t.design]);
});

// ── on the screens (REQUIREMENTS.md item 50) ─────────────────────────────

const screenOf = async (s, code = "VIC-DN-001") => (await s.call("GET", `/api/screens/${code}`, { as: null })).body;
const LATER = { name: "Later", mode: "all-day", start: { date: "2027-02-01", time: "09:00" }, end: { date: "2027-03-01", time: "23:59" }, repeat: "daily" };

test("launch publishes the saved version; later edits wait for Update on screens; Take off screens removes it", async () => {
  const s = await setup();
  const before = await screenOf(s);
  assert.equal("own" in before, false);
  const t = await s.made(s.at(), await s.full(), "dentist"), path = `${s.at()}/${t.id}`;
  assert.deepEqual([t.status, t.launch], ["draft", null]);

  for (const body of [{}, { orientations: [] }, { orientations: ["sideways"] }, { orientations: "portrait" }]) assert.equal((await s.call("PUT", `${path}/launch`, { body })).status, 400);
  assert.equal((await s.call("POST", `${path}/launch/update`)).body.error.code, "not-launched");
  assert.equal((await s.call("PUT", `${path}/launch`, { body: { orientations: ["portrait"] }, headers: { "if-match": '"9"' } })).status, 409);

  const l = await s.call("PUT", `${path}/launch`, { body: { orientations: ["landscape", "portrait", "portrait"] }, headers: { "if-match": '"1"' } });
  assert.equal(l.status, 200, l.message);
  assert.deepEqual([l.body.status, l.body.launch.orientations, l.body.launch.pending], ["launched", ["portrait", "landscape"], false]);
  let pub = await screenOf(s);
  assert.deepEqual(pub.own, [{ id: t.id, orientations: ["portrait", "landscape"], design: t.design }], "the design with its images' addresses, and no name or author");
  assert.deepEqual(pub.promotions, before.promotions);
  assert.equal("own" in (await screenOf(s, "VIC-MP-001")), false);

  // Edited: the screens keep the launched version, and its image stays though the draft no longer uses it.
  const [first] = [...s.blobs.objects.keys()];
  const second = (await s.upload(images.jpeg)).body;
  const edited = (await s.call("PATCH", path, { body: { design: { layout: "full-image", images: { portrait: { imageId: second.imageId } } } } })).body;
  assert.equal(edited.launch.pending, true);
  assert.deepEqual((await screenOf(s)).own, pub.own);
  assert.equal(s.blobs.objects.has(first), true);
  // Changing the orientation does not send the edit.
  const turned = (await s.call("PUT", `${path}/launch`, { body: { orientations: ["portrait"] } })).body;
  assert.deepEqual([turned.launch.orientations, turned.launch.pending], [["portrait"], true]);
  assert.deepEqual((await screenOf(s)).own[0].design, t.design);

  const updated = (await s.call("POST", `${path}/launch/update`, { headers: { "if-match": `"${edited.version}"` } })).body;
  assert.equal(updated.launch.pending, false);
  pub = await screenOf(s);
  assert.deepEqual([pub.own[0].design.images.portrait.url, pub.own[0].orientations], [second.url, ["portrait"]]);
  assert.equal(s.blobs.objects.has(first), false, "the replaced image goes once no version uses it");

  // A rename is not a change to the screens. On the screens it cannot be deleted.
  assert.equal((await s.call("PATCH", path, { body: { name: "New name" } })).body.launch.pending, false);
  const refused = await s.call("DELETE", path);
  assert.deepEqual([refused.status, refused.body.error.code], [409, "template-on-screens"]);

  const off = (await s.call("DELETE", `${path}/launch`)).body;
  assert.deepEqual([off.status, off.launch], ["draft", null]);
  assert.equal("own" in (await screenOf(s)), false);
  assert.equal(s.blobs.objects.size, 1, "the draft keeps its image");
  assert.equal((await s.call("DELETE", `${path}/launch`)).status, 200, "off already");

  const log = (await s.call("GET", "/api/admin/audit", { as: "hq" })).body.filter((r) => /launch|screens|orientation/.test(r.action));
  assert.deepEqual(log.map((r) => r.action).reverse(), ["launch", "change-orientation", "update-on-screens", "take-off-screens"]);
  assert.ok(log.every((r) => r.actorUid === "u-dentist" && r.entity === "own-template" && r.entityId === t.id && r.pharmacyId === s.dentist.id));
  assert.equal((await s.call("DELETE", path)).status, 200);
});

test("a launched template's schedules are published at once, stay with this app, and go with the template", async () => {
  const s = await setup();
  const t = await s.made(s.at(), await s.full(), "dentist"), path = `${s.at()}/${t.id}`;
  await s.made(`${path}/schedules`, LATER, "dentist");
  assert.equal("own" in (await screenOf(s)), false, "a schedule does not launch it");
  await s.call("PUT", `${path}/launch`, { body: { orientations: ["portrait"] } });
  const [own] = (await screenOf(s)).own;
  assert.deepEqual(own.schedules.map((x) => [x.start.date, x.mode, "name" in x]), [["2027-02-01", "all-day", false]]);
  const set = (await s.call("GET", `${path}/schedules`)).body;
  assert.deepEqual([set.count, set.managers, set.readOnly], [1, ["app"], false]);
  const handed = await s.call("PUT", `${path}/schedules-manager`, { as: "hq", body: { managedBy: "ph-core" } });
  assert.deepEqual([handed.status, handed.body.error.code], [409, "managed-in-this-app"]);
  assert.equal((await s.call("GET", s.at())).body.templates[0].schedules.length, 1);
  await s.call("DELETE", `${path}/schedules/${set.schedules[0].id}`);
  assert.equal("schedules" in (await screenOf(s)).own[0], false);

  await s.made(`${path}/schedules`, LATER, "dentist");
  await s.call("DELETE", `${path}/launch`);
  await s.call("DELETE", path);
  assert.equal((await s.store.list("scheduleSets")).length, 0);
  assert.equal((await s.call("GET", `${path}/schedules`)).status, 404);
});

test("a store user launches only for their own location, and sees only its templates", async () => {
  const s = await setup();
  const t = await s.made(s.at(), await s.full(), "dentist"), path = `${s.at()}/${t.id}`;
  const body = { orientations: ["portrait"] };
  for (const [method, p, b] of [["PUT", "/launch", body], ["POST", "/launch/update"], ["DELETE", "/launch"]]) {
    assert.equal((await s.call(method, path + p, { as: "other", body: b })).status, 403, method);
    assert.equal((await s.call(method, path + p, { as: null, body: b })).status, 401, method);
    assert.equal((await s.call(method, `${s.at(s.pharmacy)}/${t.id}${p}`, { as: "other", body: b })).status, 404, "another location's template under their own");
  }
  assert.equal("own" in (await screenOf(s)), false);
  assert.equal((await s.call("PUT", `${path}/launch`, { as: "hq", body })).status, 200, "an administrator can");
  assert.deepEqual((await s.call("GET", "/api/admin/own-templates", { as: "other" })).body, []);
  for (const as of ["dentist", "hq"]) {
    const all = (await s.call("GET", "/api/admin/own-templates", { as })).body;
    assert.deepEqual(all.map((x) => [x.pharmacyId, x.templates.map((y) => [y.id, y.layout, y.launch.orientations, y.launch.pending, y.schedules])]), [[s.dentist.id, [[t.id, "full-image", ["portrait"], false, []]]]]);
  }
});

test("another change to the location keeps what is launched; deleting the location removes it; promo ID own is reserved", async () => {
  const s = await setup();
  const t = await s.made(s.at(), await s.full(), "dentist");
  await s.call("PUT", `${s.at()}/${t.id}/launch`, { body: { orientations: ["portrait"] } });
  await s.call("PATCH", `/api/admin/pharmacies/${s.dentist.id}`, { as: "hq", body: { name: "Bayside Dentists" } });
  const made = await s.made("/api/admin/promotions", { name: "Lunch", promoId: "lunch", templateId: "builtin-promotion-scenes" });
  assert.deepEqual((await screenOf(s)).own.map((x) => x.id), [t.id]);
  const only = async (promo) => (await s.api.handle({ method: "GET", path: "/api/screens/VIC-DN-001", query: { promo }, headers: {} })).body;
  assert.deepEqual([Object.keys((await only("own")).promotions), (await only("own")).own.length], [[], 1]);
  assert.equal("own" in (await only("lunch")), false);
  for (const [m, p] of [["POST", "/api/admin/promotions"], ["PATCH", `/api/admin/promotions/${made.id}`]]) {
    const r = await s.call(m, p, { as: "hq", body: { name: "Own", promoId: "own", templateId: "builtin-promotion-scenes" } });
    assert.deepEqual([r.status, r.body.error.code], [409, "reserved-promo-id"]);
  }
  assert.equal((await s.call("DELETE", `/api/admin/pharmacies/${s.dentist.id}`, { as: "hq" })).status, 200);
  assert.equal((await s.store.list("ownLaunches")).length, 0);
  assert.equal(s.blobs.objects.size, 0);
});
