"use strict";

// Download MP4's job service (src/video/jobs.js) and format rules (src/video/format.js), with no browser: the
// renders themselves are in ../test/e2e/video.test.mjs (real Chromium and ffmpeg, checked with ffprobe).

const test = require("node:test");
const assert = require("node:assert/strict");
const { createConfigApi } = require("../src/api");
const { createMemoryStore } = require("../src/adapters/memory-store");
const { createMemoryBlobs } = require("../src/adapters/blobs");
const { createStaticAuth } = require("../src/adapters/auth");
const { runVideoJob, LEASE_MS } = require("../src/video/jobs");
const { VideoError } = require("../src/video/render");
const { videoFileName, ffmpegArgs, frameCount, MAX_SECONDS } = require("../src/video/format");

const USERS = { a: { uid: "a", email: "admin@example.com", admin: true }, v: { uid: "v", email: "viewer@example.com", admin: false } };

const DETAILS = { suburb: "Brighton", phone: "03 9000 0006" };

// With the Open today bar hidden: a design that shows opening hours has no video.
const SCENES = { greeting: "Hello", slots: [{ label: "A", icon: "pill", title: "A" }], close: { title: "Bye" } };

async function setup({ video } = {}) {
  const store = createMemoryStore();
  let t = Date.parse("2026-11-26T00:00:00Z");
  const clock = { now: () => t, add: (ms) => { t += ms; } };
  const dispatched = [];
  const api = createConfigApi({
    store, blobs: createMemoryBlobs({ baseUrl: "/media/" }), auth: createStaticAuth(USERS),
    video: video === null ? {} : { screenPageUrl: "https://screens.example.com/pharmacy-screen.html", dispatch: async (id) => { dispatched.push(id); }, now: clock.now, ...(video || {}) },
  });
  const call = async (method, path, body, token = "a", query = {}) => {
    const out = await api.handle({ method, path, query, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? Buffer.from(JSON.stringify(body)) : undefined });
    return { status: out.status, body: out.body };
  };
  const promo = (await call("POST", "/api/admin/promotions", { name: "Sales Promos copy", promoId: "summer", templateId: "builtin-promotion-scenes", master: { ...SCENES, footer: { show: false } } })).body;
  const ph = (await call("POST", "/api/admin/pharmacies", { businessType: "pharmacy", storeCode: "VIC-MP-009", name: "Brighton Pharmacy", colours: { primary: "#000000", accent: "#ffffff" }, details: DETAILS })).body;
  await store.transaction(async (tx) => { const { id, ...rec } = ph; tx.set("pharmacies", id, { ...rec, logo: { path: "l.png", url: "https://media.example/l.png", contentType: "image/png" } }); });
  return { store, clock, dispatched, call, promo, ph };
}

test("start: the job names the real screen page and carries head office's details, and dispatches once", async () => {
  const { call, ph, promo, dispatched, store } = await setup();
  const r = await call("POST", "/api/admin/videos", { pharmacyId: ph.id, promotionId: promo.id, orientation: "portrait" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body).sort(), ["error", "fileName", "id", "orientation", "progress", "seconds", "status", "url"]);
  assert.equal(r.body.status, "queued");
  assert.deepEqual(dispatched, [r.body.id]);
  const job = await store.get("videoJobs", r.body.id);
  assert.equal(job.pageUrl, "https://screens.example.com/pharmacy-screen.html?promo=summer&orientation=portrait&capture=1");
  assert.deepEqual(job.campaign.store_location, { store_code: "VIC-MP-009", store_name: "Brighton Pharmacy", store_timezone: "" });
  assert.equal(job.campaign.store_info.address_info.suburb, "Brighton");
  assert.deepEqual(job.campaign.store_info.opening_hours, []);
  assert.equal(job.createdBy, "admin@example.com");
  // What the editor reads back never shows who asked or the page it loads.
  const got = await call("GET", `/api/admin/videos/${r.body.id}`);
  assert.ok(!JSON.stringify(got.body).includes("9000 0006") && !JSON.stringify(got.body).includes("admin@example.com"));
});

test("a template that is not for the location's business type has no video, and the answer says why", async () => {
  const { call, ph, promo, dispatched } = await setup();
  assert.equal((await call("PATCH", `/api/admin/promotions/${promo.id}`, { availableTo: ["dentist"] })).status, 200);
  const r = await call("POST", "/api/admin/videos", { pharmacyId: ph.id, promotionId: promo.id, orientation: "portrait" });
  assert.deepEqual([r.status, r.body.error.code, dispatched.length], [409, "template-not-available", 0]);
  assert.match(r.body.error.message, /not available for this location's business type/);
});

test("one at a time: a second start is 429 until the first ends, or its lease runs out", async () => {
  const { call, ph, promo, clock, store } = await setup();
  const body = { pharmacyId: ph.id, promotionId: promo.id, orientation: "landscape" };
  const first = await call("POST", "/api/admin/videos", body);
  assert.equal((await call("POST", "/api/admin/videos", body)).status, 429);
  // A worker that died: past the lease the job reads as failed and a new render may start.
  clock.add(LEASE_MS + 1000);
  const stale = await call("GET", `/api/admin/videos/${first.body.id}`);
  assert.equal(stale.body.status, "failed");
  assert.match(stale.body.error, /took too long/);
  const second = await call("POST", "/api/admin/videos", body);
  assert.equal(second.status, 201);
  // The worker finishing releases it at once.
  await runVideoJob(second.body.id, { store, now: clock.now, render: async () => ({ file: "/tmp/x.mp4", seconds: 10 }), upload: async () => ({ url: "https://files.example/x.mp4" }) });
  const done = (await call("GET", `/api/admin/videos/${second.body.id}`)).body;
  assert.equal(done.status, "done");
  assert.equal(done.fileName, "brighton-pharmacy-sales-promos-copy-landscape-10s_android.mp4");
  assert.equal(done.url, "https://files.example/x.mp4");
  assert.equal((await call("POST", "/api/admin/videos", body)).status, 201);
});

test("failures: a plain message from the renderer is shown as it is; anything else is generic; the lease is released", async () => {
  const { call, ph, promo, store, clock } = await setup();
  const body = { pharmacyId: ph.id, promotionId: promo.id, orientation: "portrait" };
  const a = (await call("POST", "/api/admin/videos", body)).body;
  await runVideoJob(a.id, { store, now: clock.now, render: async () => { throw new VideoError("too-long", `This promotion runs 200 seconds; a video can be at most ${MAX_SECONDS} seconds.`); }, upload: async () => ({}) });
  assert.match((await call("GET", `/api/admin/videos/${a.id}`)).body.error, /runs 200 seconds/);
  const b = (await call("POST", "/api/admin/videos", body)).body;
  await runVideoJob(b.id, { store, now: clock.now, render: async () => { throw new Error("spawn /tmp/chromium ENOENT"); }, upload: async () => ({}) });
  const failed = (await call("GET", `/api/admin/videos/${b.id}`)).body;
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "The video could not be made. Try again.");
  // A job is run once: a second delivery of the same task does nothing.
  assert.deepEqual(await runVideoJob(b.id, { store, render: async () => assert.fail("rendered twice"), upload: async () => ({}) }), { skipped: true });
});

test("refused: a required field missing, bad input, non-admin, not set up, dispatch failing", async () => {
  const { call, ph, promo } = await setup();
  const details = (body) => call("PUT", `/api/admin/pharmacies/${ph.id}/details`, body);
  await details({ suburb: "", phone: "" });
  const none = await call("POST", "/api/admin/videos", { pharmacyId: ph.id, promotionId: promo.id, orientation: "portrait" });
  assert.equal(none.status, 409);
  assert.equal(none.body.error.code, "details-missing");
  assert.equal(none.body.error.message, "Add this pharmacy's suburb and phone in Settings first.");
  assert.deepEqual(none.body.error.details, { missing: ["suburb", "phone"] });
  await details(DETAILS);
  assert.equal((await call("POST", "/api/admin/videos", { pharmacyId: ph.id, promotionId: promo.id, orientation: "square" })).status, 400);
  assert.equal((await call("POST", "/api/admin/videos", { pharmacyId: "nope", promotionId: promo.id, orientation: "portrait" })).status, 404);
  assert.equal((await call("POST", "/api/admin/videos", { pharmacyId: ph.id, promotionId: promo.id, orientation: "portrait" }, "v")).status, 403);
  assert.equal((await call("GET", "/api/admin/videos/abc", undefined, "v")).status, 403);
  assert.equal((await call("GET", "/api/admin/videos/does-not-exist")).status, 404);
  const off = await setup({ video: null });
  const r = await off.call("POST", "/api/admin/videos", { pharmacyId: off.ph.id, promotionId: off.promo.id, orientation: "portrait" });
  assert.equal(r.status, 503);
  const broken = await setup({ video: { dispatch: async () => { throw new Error("queue down"); } } });
  const b = await broken.call("POST", "/api/admin/videos", { pharmacyId: broken.ph.id, promotionId: broken.promo.id, orientation: "portrait" });
  assert.equal(b.status, 503);
  // The failed start released the lease.
  const again = await broken.call("POST", "/api/admin/videos", { pharmacyId: broken.ph.id, promotionId: broken.promo.id, orientation: "portrait" });
  assert.equal(again.status, 503);
});

test("a design that shows opening hours is refused, whatever is filled in; the location's own details fill no gap", async () => {
  const { call, ph, promo, dispatched } = await setup();
  const start = (body) => call("POST", "/api/admin/videos", { pharmacyId: ph.id, orientation: "portrait", ...body });
  const add = async (promoId, templateId, master) => (await call("POST", "/api/admin/promotions", { name: promoId, promoId, templateId, master })).body.id;
  const closed = await add("closed", "builtin-opening-hours", { headlines: ["Closed", "", ""] });
  const bar = await add("morning", "builtin-promotion-scenes", SCENES);
  for (const promotionId of [closed, bar]) {
    const r = await start({ promotionId });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "hours-from-ph");
    assert.match(r.body.error.message, /come from Personalisation Hub/);
  }
  const service = (await call("POST", "/api/admin/services", { label: "Scripts", icon: "pill" })).body.id;
  const own = async (text) => (await call("POST", `/api/admin/pharmacies/${ph.id}/templates`, { name: text, design: { layout: "service-spotlight", service: { id: service }, text: { headline: { text } } } })).body.id;
  assert.equal((await start({ templateId: await own("Open until ${CloseTime}") })).body.error.code, "hours-from-ph");
  assert.deepEqual(dispatched, []);
  // What the location filled in for its previews is not head office's record.
  await call("PUT", `/api/admin/pharmacies/${ph.id}/details`, { suburb: "" });
  await call("PUT", `/api/admin/pharmacies/${ph.id}/details`, { suburb: "Preview only" }, "a", { for: "previews" });
  assert.deepEqual((await start({ promotionId: promo.id })).body.error.details, { missing: ["suburb"] });
  await call("PUT", `/api/admin/pharmacies/${ph.id}/details`, DETAILS);
  assert.equal((await start({ promotionId: promo.id })).status, 201);
});

test("file name: <pharmacy>-<promotion>-<orientation>-<seconds>s_android.mp4, lower case and hyphenated", () => {
  assert.equal(videoFileName({ pharmacy: "Beaumaris Pharmacy", promotion: "Sales Promos", orientation: "portrait", seconds: 10 }), "beaumaris-pharmacy-sales-promos-portrait-10s_android.mp4");
  assert.equal(videoFileName({ pharmacy: "St. Kilda's  Chemist & Co", promotion: "Valentine's Day", orientation: "landscape", seconds: 7.4 }), "st-kilda-s-chemist-and-co-valentine-s-day-landscape-7s_android.mp4");
  assert.equal(videoFileName({ pharmacy: "Pharmacie Café", promotion: "Morning", orientation: "portrait", seconds: 11 }), "pharmacie-cafe-morning-portrait-11s_android.mp4");
});

test("format: the encoder arguments are the Android 12 signage format, and a loop is whole frames at 25 fps", () => {
  const a = ffmpegArgs("landscape", "/tmp/o.mp4").join(" ");
  for (const want of ["-an", "scale=1920:1080:out_color_matrix=bt709:out_range=tv,fps=25,format=yuv420p,setsar=1", "-c:v libx264", "-profile:v main", "-level:v 4.0", "-crf 18", "-maxrate 6M", "-bufsize 12M", "-g 50", "-keyint_min 50", "-sc_threshold 0", "-bf 3", "-colorspace bt709", "-color_range tv", "-bsf:v filter_units=remove_types=6", "-fps_mode cfr", "-video_track_timescale 12800", "-map_metadata -1", "-movflags +faststart", "-brand mp42"]) {
    assert.ok(a.includes(want), want);
  }
  assert.match(ffmpegArgs("portrait", "/tmp/o.mp4").join(" "), /scale=1080:1920:/);
  assert.equal(frameCount(10), 250);
  assert.equal(frameCount(10.65), 266);
  assert.equal(frameCount(11), 275);
});

test("a cloud worker whose Chromium or ffmpeg cannot load writes the failure on the job, not a job stuck queued", async () => {
  const { cloudRender } = require("../src/video/worker");
  // Making the renderer loads nothing: @sparticuz/chromium and ffmpeg-static are not installed here, and this must
  // not throw before runVideoJob() can catch it.
  const render = cloudRender();
  assert.equal(typeof render, "function");
  const { call, ph, promo, store, clock } = await setup();
  const job = (await call("POST", "/api/admin/videos", { pharmacyId: ph.id, promotionId: promo.id, orientation: "portrait" })).body;
  assert.deepEqual(await runVideoJob(job.id, { store, now: clock.now, render, upload: async () => assert.fail("nothing to upload") }), { ok: false });
  const failed = (await call("GET", `/api/admin/videos/${job.id}`)).body;
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "The video could not be made. Try again.");
  // ...and the lease is released, so the next one can start.
  assert.equal((await call("POST", "/api/admin/videos", { pharmacyId: ph.id, promotionId: promo.id, orientation: "portrait" })).status, 201);
});

test("ffmpeg that cannot start fails the job within seconds with that reason, frees the slot, and never launches a browser", async () => {
  const { cloudRender } = require("../src/video/worker");
  const logs = [];
  let launched = false;
  const render = cloudRender({ launch: async () => { launched = true; throw new Error("no browser in this test"); }, ffmpegPath: "/nonexistent/ffmpeg-missing" });
  const { call, ph, promo, store, clock } = await setup();
  const job = (await call("POST", "/api/admin/videos", { pharmacyId: ph.id, promotionId: promo.id, orientation: "portrait" })).body;
  const t0 = Date.now();
  const out = await runVideoJob(job.id, { store, now: clock.now, render, upload: async () => assert.fail("nothing to upload"), log: (level, msg) => logs.push(`${level} ${msg}`) });
  assert.deepEqual(out, { ok: false });
  assert.ok(Date.now() - t0 < 5000, `failed in ${Date.now() - t0} ms`);
  assert.equal(launched, false, "no browser is started when ffmpeg cannot start");
  const failed = (await call("GET", `/api/admin/videos/${job.id}`)).body;
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /video encoder could not start/);
  assert.ok(!/ffmpeg/i.test(failed.error), "no internal names in the editor's copy (ph-designer)");
  assert.ok(!/ENOENT|nonexistent/.test(failed.error), "the editor's message holds no internals");
  assert.match((await store.get("videoJobs", job.id)).errorDetail, /^ffmpeg could not start: .*ENOENT/);
  assert.ok(logs.some((l) => /ffmpeg could not start: .*ENOENT/.test(l)), logs.join("\n"));
  assert.equal((await call("POST", "/api/admin/videos", { pharmacyId: ph.id, promotionId: promo.id, orientation: "portrait" })).status, 201, "the slot is free again");
});

test("ffmpeg that starts and then exits: a pending frame write rejects at once instead of waiting for ever", async () => {
  const { startFfmpeg } = require("../src/video/render");
  // `node -e "process.exit(3)"` stands in for an ffmpeg that dies straight away (a bad argument, a broken build).
  const ff = await startFfmpeg(process.execPath, ["-e", "setTimeout(() => process.exit(3), 50)"]);
  const big = Buffer.alloc(4 * 1024 * 1024, 0xff); // larger than any pipe buffer, like a 1080x1920 JPEG
  const t0 = Date.now();
  await assert.rejects(Promise.race([ff.write(big).then(() => ff.write(big)), new Promise((_, r) => setTimeout(() => r(new Error("write still pending after 5 s")), 5000))]), /ffmpeg exited with 3/);
  assert.ok(Date.now() - t0 < 5000);
  await assert.rejects(ff.done, /ffmpeg exited with 3/);
  await assert.rejects(ff.write(big), /ffmpeg exited with 3/, "later writes fail straight away too");
});

test("a Chromium that cannot start fails the job with a plain message and stops ffmpeg", async () => {
  const { cloudRender } = require("../src/video/worker");
  const render = cloudRender({ launch: async () => { throw new Error("Executable doesn't exist at /x/chrome"); }, ffmpegPath: process.execPath });
  const { call, ph, promo, store, clock } = await setup();
  const job = (await call("POST", "/api/admin/videos", { pharmacyId: ph.id, promotionId: promo.id, orientation: "portrait" })).body;
  assert.deepEqual(await runVideoJob(job.id, { store, now: clock.now, render, upload: async () => assert.fail("nothing to upload") }), { ok: false });
  const failed = (await call("GET", `/api/admin/videos/${job.id}`)).body;
  assert.match(failed.error, /headless browser could not start/);
  assert.match((await store.get("videoJobs", job.id)).errorDetail, /^Chromium could not start: Executable doesn't exist/);
});

// The shape loading @sparticuz/chromium really returns (an ES module's namespace: the class is its default export).
const chromiumPackage = (over = {}) => ({
  __esModule: true,
  default: { executablePath: async () => "/tmp/chromium", args: ["--no-sandbox"] },
  inflate: async () => "/tmp/al2023",
  setupLambdaEnvironment: () => {},
  ...over,
});

test("a cloud worker starts the Chromium package's default export: the package is an ES module, not the class itself", async () => {
  const { cloudLaunch, chromiumOf } = require("../src/video/worker");
  const launched = [];
  const playwright = { chromium: { launch: async (o) => { launched.push(o); return { browser: true }; } } };
  // As require() and import() return it: calling executablePath() on this namespace was the failure behind
  // "this deployment's headless browser could not start" on every deployment.
  const pkg = chromiumPackage();
  assert.equal(typeof pkg.executablePath, "undefined");
  assert.deepEqual(await cloudLaunch({ loadChromium: async () => pkg, loadPlaywright: () => playwright })(), { browser: true });
  assert.deepEqual(launched, [{ executablePath: "/tmp/chromium", args: ["--no-sandbox"], headless: true }]);
  // A CommonJS build (the class itself) and a doubly wrapped default are accepted too.
  assert.equal(chromiumOf(pkg.default), pkg.default);
  assert.equal(chromiumOf({ default: { default: pkg.default } }), pkg.default);
  // Anything else says what was loaded, for the log and the job's errorDetail.
  assert.throws(() => chromiumOf({ inflate() {} }), /loaded without executablePath\(\) \(exports: inflate\)/);
});

test("a cloud worker's Chromium that lacks a system library is started again with the package's own libraries", async () => {
  const { cloudLaunch } = require("../src/video/worker");
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "ps-chromium-bin-"));
  try {
    fs.writeFileSync(path.join(bin, "al2023.tar.br"), "");
    const missing = new Error("browserType.launch: Target page, context or browser has been closed\n/tmp/chromium: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory");
    const calls = [];
    let attempts = 0;
    const playwright = { chromium: { launch: async () => { attempts += 1; if (attempts === 1) throw missing; return { browser: true }; } } };
    const pkg = chromiumPackage({ inflate: async (f) => { calls.push(`inflate ${path.basename(f)}`); }, setupLambdaEnvironment: (dir) => { calls.push(`libraries ${dir}`); } });
    assert.deepEqual(await cloudLaunch({ loadChromium: async () => pkg, loadPlaywright: () => playwright, binDir: () => bin, tmp: "/scratch" })(), { browser: true });
    assert.equal(attempts, 2);
    assert.deepEqual(calls, ["inflate al2023.tar.br", `libraries ${path.join("/scratch", "al2023", "lib")}`]);
    // Still missing after that: the second failure is the job's reason. Any other failure is not retried.
    attempts = 0;
    const never = { chromium: { launch: async () => { attempts += 1; throw missing; } } };
    await assert.rejects(cloudLaunch({ loadChromium: async () => pkg, loadPlaywright: () => never, binDir: () => bin })(), /libnss3/);
    assert.equal(attempts, 2);
    attempts = 0;
    const other = { chromium: { launch: async () => { attempts += 1; throw new Error("Executable doesn't exist at /tmp/chromium"); } } };
    await assert.rejects(cloudLaunch({ loadChromium: async () => pkg, loadPlaywright: () => other, binDir: () => bin })(), /Executable doesn't exist/);
    assert.equal(attempts, 1);
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
});
