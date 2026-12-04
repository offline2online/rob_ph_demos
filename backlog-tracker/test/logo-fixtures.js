// Logo images for the Company logo standard's tests (functions/logo-standard.js):
// real PNG files drawn in memory, so the checks run on pixels with no image
// library and no network.
"use strict";
const std = require("../functions/logo-standard");

// A w x h image: a transparent (or `bg`) background with the artwork in
// `colours` (vertical bands) inside a `margin` (fraction of each side).
// The artwork is 21 bars with transparent gaps, like letters (bars: false fills it).
function draw({ w, h, colours = [[200, 16, 46]], bg = null, margin = 0, bars = true }) {
  const rgba = new Uint8Array(w * h * 4);
  const mx = Math.round(w * margin), my = Math.round(h * margin);
  const barW = Math.max(1, (w - 2 * mx) / 21);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const inside = x >= mx && x < w - mx && y >= my && y < h - my && (!bars || Math.floor((x - mx) / barW) % 2 === 0 || x === w - mx - 1);
    if (inside) { const band = colours[Math.min(colours.length - 1, Math.floor(((x - mx) / Math.max(1, w - 2 * mx)) * colours.length))]; rgba.set([...band, 255], i); }
    else if (bg) rgba.set([...bg, 255], i);
  }
  return rgba;
}
// The same, with every pixel a different colour: a photo.
function photo(w, h) {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([(i * 37) & 255, (i * 91) & 255, (i * 13 + (i >> 8)) & 255, 255], i * 4);
  return rgba;
}
const png = (opts) => std.encodePng(opts.w, opts.h, opts.rgba || draw(opts));
// A candidate as checkLogo takes it, decoded from a real PNG.
const pngCandidate = (opts) => std.inspectPure(png(opts));
// An SVG candidate as lead-enrich.js's sharp render would hand it over (drawn at w x h).
const svgCandidate = (opts) => ({ format: "svg", size: 2400, width: opts.w, height: opts.h, rgba: draw(opts), rw: opts.w, rh: opts.h });
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]);
const SVG = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><rect width="300" height="100" fill="#c8102e"/></svg>');

module.exports = { draw, photo, png, pngCandidate, svgCandidate, JPEG, SVG };
