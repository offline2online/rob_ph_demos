// The Company logo standard (functions/logo-standard.js, REQUIREMENTS.md →
// "Company logo standard"): what it accepts and what it turns down, each with
// a plain reason. Real PNG files drawn in memory (test/logo-fixtures.js); no
// network, no image library.
"use strict";
const assert = require("assert");
const std = require("../functions/logo-standard");
const fx = require("./logo-fixtures");

let n = 0;
function test(name, fn) { fn(); n++; console.log(`  ok  ${name}`); }
const BLUE = [0, 120, 215], RED = [200, 16, 46], WHITE = [255, 255, 255], GREEN = [0, 128, 80], ORANGE = [243, 112, 33];
const says = (r, re) => assert.ok(r.reasons.some((x) => re.test(x)), `expected a reason matching ${re}, got ${JSON.stringify(r.reasons)}`);

test("format is read from the bytes, not the name", () => {
  assert.equal(std.sniffFormat(fx.png({ w: 4, h: 4 })), "png");
  assert.equal(std.sniffFormat(fx.JPEG), "jpeg");
  assert.equal(std.sniffFormat(fx.SVG), "svg");
  assert.equal(std.sniffFormat(Buffer.from("GIF89a....")), "gif");
  assert.equal(std.sniffFormat(Buffer.from("<html><body>logo</body></html>")), "unknown");
});

test("the PNG reader and writer agree", () => {
  const rgba = fx.draw({ w: 30, h: 10, colours: [RED, GREEN], margin: 0.1 });
  const back = std.decodePng(std.encodePng(30, 10, rgba));
  assert.equal(back.width, 30); assert.equal(back.height, 10);
  assert.deepEqual(Array.from(back.rgba), Array.from(rgba));
});

test("accepts a transparent SVG for the light slot", () => {
  const r = std.checkLogo(fx.svgCandidate({ w: 300, h: 100, colours: [RED] }), "light");
  assert.ok(r.ok, JSON.stringify(r.reasons)); assert.equal(r.singleColour, true);
});

test("accepts a 600 x 200 transparent PNG", () => {
  const r = std.checkLogo(fx.pngCandidate({ w: 600, h: 200, colours: [RED] }), "light");
  assert.ok(r.ok, JSON.stringify(r.reasons)); assert.equal(r.measured.ratio, 3);
});

test("rejects a JPEG, with the reason", () => {
  const r = std.checkLogo(std.inspectPure(fx.JPEG), "light");
  assert.equal(r.ok, false); says(r, /It's a JPEG\. A logo must be an SVG, or a PNG or WebP with a transparent background/);
});

test("rejects a 60 px high PNG", () => {
  const r = std.checkLogo(fx.pngCandidate({ w: 240, h: 60 }), "light");
  assert.equal(r.ok, false); says(r, /only 60 px high; a full logo needs at least 96 px/);
});

test("rejects a logo on a white rectangle", () => {
  const r = std.checkLogo(fx.pngCandidate({ w: 600, h: 200, colours: [RED], bg: WHITE, margin: 0.2 }), "light");
  assert.equal(r.ok, false); says(r, /solid background \(a rectangle\) instead of a transparent one/);
});

test("rejects a 10:1 wordmark for the full slot", () => {
  const r = std.checkLogo(fx.pngCandidate({ w: 1000, h: 100 }), "light");
  assert.equal(r.ok, false); says(r, /10\.0 times as wide as it is high; a full logo can be 6 times at most/);
});

test("rejects a non-square icon", () => {
  const r = std.checkLogo(fx.pngCandidate({ w: 300, h: 200, colours: [ORANGE] }), "icon");
  assert.equal(r.ok, false); says(r, /icon isn't square \(300 × 200 px\)/);
});

test("rejects a file over 512 KB", () => {
  const c = { ...fx.pngCandidate({ w: 600, h: 200 }), size: 600 * 1024 };
  const r = std.checkLogo(c, "light");
  assert.equal(r.ok, false); says(r, /The file is 600 KB; a logo file can be 512 KB at most/);
});

test("rejects a photo, a small icon and an untrimmed logo", () => {
  says(std.checkLogo(fx.pngCandidate({ w: 400, h: 200, rgba: fx.photo(400, 200) }), "light"), /photo or a screenshot/);
  says(std.checkLogo(fx.pngCandidate({ w: 64, h: 64, colours: [ORANGE] }), "icon"), /The icon is 64 × 64 px; it needs at least 128 × 128 px/);
  says(std.checkLogo(fx.pngCandidate({ w: 600, h: 200, margin: 0.15 }), "light"), /empty space around the artwork; trim it to 8% at most/);
});

test("trimming transparent margins makes an untrimmed logo pass", () => {
  const c = fx.pngCandidate({ w: 800, h: 300, margin: 0.1 });
  const { candidate, crop } = std.trimCandidate(c);
  assert.ok(crop && crop.x0 > 0.09 && crop.x1 < 0.91);
  assert.ok(std.checkLogo(candidate, "light").ok);
});

test("legibility: a white logo fails the light slot and passes the dark one", () => {
  const white = fx.pngCandidate({ w: 600, h: 200, colours: [WHITE] });
  says(std.checkLogo(white, "light"), /stands out against a white background/);
  assert.ok(std.checkLogo(white, "dark").ok);
  const black = fx.pngCandidate({ w: 600, h: 200, colours: [[0, 0, 0]] });
  says(std.checkLogo(black, "dark"), /stands out against a dark \(#1c2026\) background/);
});

test("icons: an opaque square tile passes; a transparent icon must read on both backgrounds", () => {
  assert.ok(std.checkLogo(fx.pngCandidate({ w: 180, h: 180, colours: [RED], bg: RED }), "icon").ok);
  assert.ok(std.checkLogo(fx.pngCandidate({ w: 180, h: 180, colours: [BLUE], margin: 0.1 }), "icon").ok);
  says(std.checkLogo(fx.pngCandidate({ w: 180, h: 180, colours: [RED], margin: 0.1 }), "icon"), /dark \(#1c2026\)/);
  says(std.checkLogo(fx.pngCandidate({ w: 180, h: 180, colours: [[0, 0, 0]], margin: 0.1 }), "icon"), /dark \(#1c2026\)/);
});

test("single colour: one colour yes, three colours no", () => {
  assert.equal(std.checkLogo(fx.pngCandidate({ w: 600, h: 200, colours: [RED] }), "light").singleColour, true);
  assert.equal(std.checkLogo(fx.pngCandidate({ w: 600, h: 200, colours: [RED, GREEN, [0, 0, 0]] }), "light").singleColour, false);
});

test("status: complete, partial, missing, and dark from a single-colour light", () => {
  const ok = (extra) => ({ ok: true, url: "https://x/y.png", ...extra });
  assert.deepEqual(std.logoStatusOf({ light: ok(), dark: ok(), icon: ok() }), { status: "complete", missing: [] });
  assert.deepEqual(std.logoStatusOf({ light: ok({ singleColour: true }), icon: ok() }), { status: "complete", missing: [] });
  assert.deepEqual(std.logoStatusOf({ light: ok({ singleColour: false }), icon: ok() }), { status: "partial", missing: ["dark"] });
  assert.deepEqual(std.logoStatusOf({ icon: ok() }), { status: "partial", missing: ["light", "dark"] });
  assert.deepEqual(std.logoStatusOf({}), { status: "missing", missing: ["light", "dark", "icon"] });
  const text = std.missingText({ light: { ok: true, url: "u", singleColour: false }, icon: { ok: false, rejected: [{ url: "u", reason: "The icon isn't square." }] } }, ["dark", "icon"]);
  assert.match(text[0], /No logo for dark backgrounds \(the light logo has more than one colour/);
  assert.match(text[1], /No square icon\. Turned down: The icon isn't square\./);
});

console.log(`${n} passed`);
