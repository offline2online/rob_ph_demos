// Download MP4, end to end on the local stack (admin/tools/dev-server.mjs): POST /api/admin/videos renders the real
// screen page (capture=1) with head office's details of a seeded pharmacy in headless Chromium, stepped at 25 fps, through
// ffmpeg; the test downloads the file and checks it with ffprobe against the Android 12 signage format
// (config-api/src/video/format.js, README.md → "Download MP4"). Also: the file name, one render at a time, admin
// only, a pharmacy with a detail missing, a design that shows opening hours, and that the frames are the pharmacy's own (its store name, not the master's).
//
// Needs Playwright's Chromium, and ffmpeg and ffprobe: FFMPEG_PATH / FFPROBE_PATH, else on the PATH, else the npm
// builds `npm run test:e2e` installs into tools/.ffmpeg/ (tools/ffmpeg-bin.mjs). With neither, before() fails at once
// with "ffmpeg/ffprobe not found" instead of every render waiting at 0%.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startDevServer } from '../../admin/tools/dev-server.mjs';
import { createRequire } from 'node:module';
import { requireFfmpeg } from '../../tools/ffmpeg-bin.mjs';

const require = createRequire(import.meta.url);
const { png } = require('../../config-api/test/images.js');
const { chromium } = require('playwright');

let FFPROBE;
let FFMPEG;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-video-'));
let dev;
before(async () => {
  ({ ffmpeg: FFMPEG, ffprobe: FFPROBE } = requireFfmpeg());
  process.env.FFMPEG_PATH = FFMPEG; // the dev server's renders use the same one
  dev = await startDevServer({ quiet: true });
  const r = await api('PUT', '/api/settings/ph-api', { body: { baseUrls: ['https://ph-primary.example'], token: 'ph-video-test-Zq7W1234' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
});
after(async () => {
  if (dev) await dev.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

async function api(method, p, { token = 'dev-admin', body } = {}) {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) };
  const r = await fetch(dev.base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: r.status, body: json };
}

async function pharmacy(storeCode) {
  const r = await api('GET', '/api/admin/pharmacies');
  return r.body.find((p) => p.storeCode === storeCode);
}
async function promotion(promoId) {
  const r = await api('GET', '/api/admin/promotions');
  return r.body.find((p) => p.promoId === promoId);
}

/** Poll a job until it ends, at most 240 s (a render here takes well under a minute). */
async function waitForJob(job) {
  const until = Date.now() + 240000;
  while ((job.status === 'queued' || job.status === 'rendering') && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 500));
    job = (await api('GET', `/api/admin/videos/${job.id}`)).body;
  }
  return job;
}

/** Start a video, wait for it, download it; returns {job, file}. */
async function makeVideo(body) {
  const start = await api('POST', '/api/admin/videos', { body });
  assert.equal(start.status, 201, JSON.stringify(start.body));
  const job = await waitForJob(start.body);
  assert.equal(job.status, 'done', JSON.stringify(job));
  const res = await fetch(dev.base + job.url);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), new RegExp(`attachment; filename="${job.fileName.replace(/\./g, '\\.')}"`));
  const file = path.join(TMP, job.fileName);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return { job, file };
}

function probe(file) {
  const out = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).toString());
  // JSON, not csv: newer ffprobe (9, Homebrew) prints csv lines as "1," / "0," (a trailing comma), which broke an exact '1' check.
  const keys = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=key_frame', '-of', 'json', file], { maxBuffer: 64 * 1024 * 1024 }).toString()).frames.map((f) => Number(f.key_frame) === 1);
  const bytes = fs.readFileSync(file);
  const top = []; // top-level boxes in order
  for (let at = 0; at + 8 <= bytes.length;) {
    let size = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (size === 1) size = Number(bytes.readBigUInt64BE(at + 8));
    top.push(type);
    if (size < 8) break;
    at += size;
  }
  return { ...out, keys, top };
}

function assertSignageFormat(p, { w, h }) {
  const v = p.streams.filter((s) => s.codec_type === 'video');
  assert.equal(v.length, 1, 'one video stream');
  assert.equal(p.streams.filter((s) => s.codec_type === 'audio').length, 0, 'no audio stream at all');
  assert.equal(p.streams.length, 1, 'nothing but the video stream');
  const s = v[0];
  assert.equal(s.codec_name, 'h264');
  assert.equal(s.profile, 'Main');
  assert.equal(s.level, 40);
  assert.equal(s.pix_fmt, 'yuv420p');
  assert.equal(s.width, w);
  assert.equal(s.height, h);
  assert.equal(s.sample_aspect_ratio || '1:1', '1:1');
  assert.equal(s.r_frame_rate, '25/1');
  assert.equal(s.avg_frame_rate, '25/1');
  assert.equal(s.time_base, '1/12800');
  assert.equal(s.color_space, 'bt709');
  assert.equal(s.color_range, 'tv');
  assert.equal(p.format.tags.major_brand, 'mp42');
  assert.ok(p.top.indexOf('moov') >= 0 && p.top.indexOf('moov') < p.top.indexOf('mdat'), `moov before mdat (${p.top.join(',')})`);
  // A keyframe exactly every 50 frames (2 s), and nowhere else.
  p.keys.forEach((k, i) => assert.equal(k, i % 50 === 0, `frame ${i} ${k ? 'is' : 'is not'} a keyframe`));
  // No SEI NAL units (type 6) left in the stream.
  const trace = execFileSync(FFMPEG, ['-v', 'error', '-i', p.format.filename, '-c', 'copy', '-bsf:v', 'trace_headers', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  assert.ok(!/Supplemental Enhancement Information/.test(trace), 'no SEI NAL units');
  // No metadata tags beyond what the container itself needs.
  const tags = Object.keys(p.format.tags || {}).filter((k) => !['major_brand', 'minor_version', 'compatible_brands'].includes(k));
  assert.deepEqual(tags, [], 'no metadata');
}

test('portrait: Beaumaris Pharmacy, Sales Promos, 1080x1920 in the signage format', async () => {
  const ph = await pharmacy('VIC-MP-001');
  const pr = await promotion('sale');
  const { job, file } = await makeVideo({ pharmacyId: ph.id, promotionId: pr.id, orientation: 'portrait' });
  assert.match(job.fileName, /^beaumaris-pharmacy-sales-promos-portrait-\d+s_android\.mp4$/);
  const p = probe(file);
  assertSignageFormat(p, { w: 1080, h: 1920 });
  // One whole loop: the promotion's seconds at 25 fps, frame for frame.
  assert.equal(p.keys.length, Math.round(job.seconds * 25));
  assert.equal(job.fileName, `beaumaris-pharmacy-sales-promos-portrait-${Math.round(job.seconds)}s_android.mp4`);
});

test('landscape: Edithvale, Morning with its Open today bar hidden, 1920x1080', async () => {
  const rows = (await api('GET', '/api/admin/pharmacies')).body;
  const ph = rows.find((p) => /edithvale/i.test(p.name)) || rows[1];
  const pr = await promotion('morning');
  assert.equal((await api('PUT', `/api/admin/pharmacies/${ph.id}/content/${pr.id}`, { body: { ...ph.content?.[pr.id], footer: { show: false } } })).status, 200);
  assert.equal((await api('PATCH', `/api/admin/pharmacies/${ph.id}`, { body: { detached: { [pr.id]: ['footer'] } } })).status, 200);
  const { job, file } = await makeVideo({ pharmacyId: ph.id, promotionId: pr.id, orientation: 'landscape' });
  assert.match(job.fileName, /-morning-landscape-\d+s_android\.mp4$/);
  const p = probe(file);
  assertSignageFormat(p, { w: 1920, h: 1080 });
  assert.equal(p.keys.length, Math.round(job.seconds * 25));
});

test('a day template downloads as its own video', async () => {
  const ph = await pharmacy('VIC-MP-001');
  const pr = (await api('GET', '/api/admin/promotions')).body.find((p) => p.promoId === 'christmas');
  const { job, file } = await makeVideo({ pharmacyId: ph.id, promotionId: pr.id, orientation: 'portrait' });
  assert.match(job.fileName, /^beaumaris-pharmacy-christmas-portrait-\d+s_android\.mp4$/);
  assertSignageFormat(probe(file), { w: 1080, h: 1920 });
});

test('a template a location made itself: its saved draft, exactly 8 seconds, both ways up', async () => {
  const ph = await pharmacy('VIC-MP-001');
  const up = await fetch(`${dev.base}/api/admin/pharmacies/${ph.id}/template-images`, { method: 'POST', headers: { Authorization: 'Bearer dev-admin' }, body: png(300, 200, { rgb: [230, 30, 30] }) });
  const im = await up.json();
  const made = await api('POST', `/api/admin/pharmacies/${ph.id}/templates`, { body: { name: 'Red poster', design: { layout: 'full-image', showLogo: false, images: { portrait: { imageId: im.imageId } } } } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  for (const [orientation, w, h] of [['portrait', 1080, 1920], ['landscape', 1920, 1080]]) {
    const { job, file } = await makeVideo({ pharmacyId: ph.id, templateId: made.body.id, orientation });
    assert.equal(job.fileName, `beaumaris-pharmacy-red-poster-${orientation}-8s_android.mp4`);
    const p = probe(file);
    assertSignageFormat(p, { w, h });
    assert.equal(p.keys.length, 200);
    // The image itself is in the middle of the first and the last frame.
    for (const t of ['0', '7.96']) {
      const [r, g, b] = execFileSync(FFMPEG, ['-v', 'error', '-ss', t, '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${w / 2}:${h / 2},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      assert.ok(r > 200 && g < 70 && b < 70, `${orientation} at ${t}s: ${r},${g},${b}`);
    }
  }
  // Nothing about it is served to the public.
  const pub = await (await fetch(`${dev.base}/api/screens/VIC-MP-001`)).text();
  assert.ok(!pub.includes(made.body.id) && !pub.includes(im.imageId));
});

test('text effects are in the video as the screen plays them, all copy on by 3 seconds and there to the end', async () => {
  const ph = await pharmacy('VIC-MP-001');
  const up = await fetch(`${dev.base}/api/admin/pharmacies/${ph.id}/template-images`, { method: 'POST', headers: { Authorization: 'Bearer dev-admin' }, body: png(300, 200, { rgb: [30, 90, 60] }) });
  const { imageId } = await up.json();
  const text = { headline: { text: 'Winter vaccinations for ${Suburb}', effect: 'typewriter', order: 2 }, offer: { text: 'Book today', effect: 'slide', order: 1 }, smallPrint: { text: 'Terms apply', effect: 'pop', order: 3 } };
  const made = await api('POST', `/api/admin/pharmacies/${ph.id}/templates`, { body: { name: 'Moves', design: { layout: 'image-headline', images: { portrait: { imageId } }, text } } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const { file } = await makeVideo({ pharmacyId: ph.id, templateId: made.body.id, orientation: 'portrait' });
  // Where the bright copy is, on this dark template (video encoding shifts the colours a little, never the shapes).
  const small = (args) => [...execFileSync(FFMPEG, ['-v', 'error', ...args, '-frames:v', '1', '-vf', 'scale=108:192,format=gray', '-f', 'rawvideo', '-'])].map((v) => (v > 100 ? 1 : 0));
  const frame = (t) => small(['-ss', String(t), '-i', file]);
  const apart = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0);

  // The screen itself in real Chromium, its effects held at a moment, with no stepped clock.
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    const page = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
    await page.addInitScript((t) => { window.pharmacyScreenTemplate = t; }, made.body);
    await page.goto(`${dev.base}/pharmacy-screen.html?device=DEVICE-VIC-MP-001&orientation=portrait&capture=1`);
    await page.waitForFunction(() => window.pharmacyScreen && window.pharmacyScreen.ready);
    await page.evaluate(() => { window.pharmacyScreen.capture(); window.held = document.getElementById('screen').getAnimations({ subtree: true }); window.held.forEach((a) => a.pause()); });
    const frames = {};
    for (const t of [0, 0.4, 1.2, 1.8, 3, 7.6]) {
      await page.evaluate((ms) => window.held.forEach((a) => { a.currentTime = ms; }), t * 1000);
      const shot = path.join(TMP, 'held.png');
      await page.screenshot({ path: shot });
      frames[t] = frame(t);
      const held = small(['-i', shot]), d = apart(frames[t], held);
      // Encoding blurs the letters' edges a little; the frame for this moment is still nearer than those 3 before and after.
      const near = [t - 0.12, t + 0.12].filter((x) => x >= 0).map((x) => apart(frame(x.toFixed(2)), held));
      assert.ok(d <= 40 && near.every((n) => d <= n), `at ${t}s the video and the screen differ in ${d} of ${held.length} points; the frames around it: ${near}`);
    }
    assert.ok(apart(frames[3], frames[7.6]) <= 5, 'nothing changes after 3 seconds');
    const gone = [0, 0.4, 1.2, 1.8].map((t) => apart(frames[t], frames[7.6]));
    assert.ok(gone.every((d, i) => i === 0 || d < gone[i - 1]) && gone[0] > 300, `the copy builds up: ${gone}`);
  } finally { await browser.close(); }
});

test('refused: opening hours in the design, a detail missing, a second render at once, a non-admin, a bad body', async () => {
  const ph = await pharmacy('VIC-MP-002');
  for (const promoId of ['closed', 'morning']) {
    const r = await api('POST', '/api/admin/videos', { body: { pharmacyId: ph.id, promotionId: (await promotion(promoId)).id, orientation: 'portrait' } });
    assert.deepEqual([r.status, r.body.error.code], [409, 'hours-from-ph'], promoId);
  }
  const pr = await promotion('christmas');
  const suburb = (value) => api('PUT', `/api/admin/pharmacies/${ph.id}/details`, { body: { suburb: value } });
  assert.equal((await suburb('')).status, 200);
  const none = await api('POST', '/api/admin/videos', { body: { pharmacyId: ph.id, promotionId: pr.id, orientation: 'portrait' } });
  assert.equal(none.status, 409);
  assert.equal(none.body.error.message, "Add this pharmacy's suburb in Settings first.");
  assert.equal((await suburb('Aspendale')).status, 200);
  // Non-admin and anonymous: refused like every other admin route.
  assert.equal((await api('POST', '/api/admin/videos', { token: 'dev-viewer', body: { pharmacyId: ph.id, promotionId: pr.id, orientation: 'portrait' } })).status, 403);
  assert.equal((await api('POST', '/api/admin/videos', { token: null, body: { pharmacyId: ph.id, promotionId: pr.id, orientation: 'portrait' } })).status, 401);
  assert.equal((await api('POST', '/api/admin/videos', { body: { pharmacyId: ph.id, promotionId: pr.id, orientation: 'sideways' } })).status, 400);
  // One at a time: a second request while one renders gets 429.
  const first = await api('POST', '/api/admin/videos', { body: { pharmacyId: ph.id, promotionId: pr.id, orientation: 'portrait' } });
  assert.equal(first.status, 201);
  const second = await api('POST', '/api/admin/videos', { body: { pharmacyId: ph.id, promotionId: pr.id, orientation: 'landscape' } });
  assert.equal(second.status, 429);
  assert.match(second.body.error.message, /already being made/);
  let job = first.body;
  job = await waitForJob(job);
  assert.equal(job.status, 'done');
  // Free again once it is done.
  const third = await api('POST', '/api/admin/videos', { body: { pharmacyId: ph.id, promotionId: pr.id, orientation: 'landscape' } });
  assert.equal(third.status, 201);
  job = third.body;
  job = await waitForJob(job);
  assert.equal(job.status, 'done');
});

test('a free design is filmed as it plays: 8 seconds, its typed highlight growing, all copy on by 4.5 seconds', async () => {
  const ph = await pharmacy('VIC-MP-001');
  const line = { id: 'a', kind: 'offer', text: 'Save 20% today', highlight: '#ffffff', animation: 'typewriter', speed: -100 };
  const made = await api('POST', `/api/admin/pharmacies/${ph.id}/templates`, { body: { name: 'Free', design: { layout: 'free', background: { type: 'colour', colours: ['#000000'] }, logo: { show: false }, lines: [line] } } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const { job, file } = await makeVideo({ pharmacyId: ph.id, templateId: made.body.id, orientation: 'landscape' });
  assert.equal(job.fileName, 'beaumaris-pharmacy-free-landscape-8s_android.mp4');
  assert.equal(probe(file).keys.length, 200);
  const white = (t) => [...execFileSync(FFMPEG, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=192:108,format=gray', '-f', 'rawvideo', '-'])].filter((v) => v > 200).length;
  const [none, some, more, all, last] = [0, 0.9, 1.5, 4.5, 7.9].map(white);
  assert.ok(none === 0 && some > 0 && some < more && more < all && Math.abs(all - last) <= 5, `${[none, some, more, all, last]}`);
});
