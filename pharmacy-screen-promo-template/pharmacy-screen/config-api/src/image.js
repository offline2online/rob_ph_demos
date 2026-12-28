"use strict";

// An uploaded picture, checked by its content and cleaned: cleanImage(buffer) returns {bytes, type, ext, width, height}
// or throws an ApiError with a message a person can act on. What the request calls the file is never trusted.
//
// The container is read piece by piece and written out again with only the pieces that draw the picture (an allow-list),
// so camera data, location, comments, embedded thumbnails and anything appended to the file never reach a screen. The
// pixels are not decoded, so it needs no native module and runs the same on Cloud Functions and AWS Lambda. A JPEG's
// orientation is the one value kept: without it a phone photo would show on its side.

const { ApiError, bad } = require("./validate");

const MAX_SIDE = 8192;
const MAX_PIXELS = 40e6;

const notAnImage = () => new ApiError(415, "unsupported-media-type", "This file is not a PNG, JPEG or WebP image. Choose another file.");
const damaged = () => bad("This image file is damaged or incomplete. Choose another file.");
const animated = () => bad("Animated images can't be used. Choose a still PNG, JPEG or WebP image.");

// ── PNG ──────────────────────────────────────────────────────────────────

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT"]);
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function cleanPng(b) {
  const keep = [PNG_SIG];
  let at = 8, size = null, data = false;
  for (;;) {
    if (at + 12 > b.length) throw damaged();
    const len = b.readUInt32BE(at), type = b.toString("latin1", at + 4, at + 8), end = at + 12 + len;
    if (end > b.length || crc32(b.subarray(at + 4, end - 4)) !== b.readUInt32BE(end - 4)) throw damaged();
    if (!size) {
      if (type !== "IHDR" || len !== 13) throw damaged();
      size = { width: b.readUInt32BE(at + 8), height: b.readUInt32BE(at + 12) };
    }
    if (type === "acTL") throw animated();
    if (type === "IDAT") data = true;
    if (PNG_KEEP.has(type)) keep.push(b.subarray(at, end));
    at = end;
    if (type === "IEND") break;
  }
  if (!data) throw damaged();
  return { ...size, bytes: Buffer.concat(keep) };
}

// ── JPEG ─────────────────────────────────────────────────────────────────

// The orientation (1 to 8) in an Exif segment's data ("Exif\0\0" and a TIFF header); 1 when it has none.
function exifOrientation(d) {
  const t = d.subarray(6);
  if (t.length < 14) return 1;
  const le = t.toString("latin1", 0, 2) === "II";
  const u16 = (o) => (o + 2 <= t.length ? (le ? t.readUInt16LE(o) : t.readUInt16BE(o)) : 0);
  const ifd = le ? t.readUInt32LE(4) : t.readUInt32BE(4);
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const o = ifd + 2 + i * 12;
    if (o + 12 > t.length) break;
    if (u16(o) === 0x0112) { const v = u16(o + 8); return v >= 1 && v <= 8 ? v : 1; }
  }
  return 1;
}
// An Exif segment holding the orientation and nothing else.
const orientationSegment = (v) => Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, v, 0, 0, 0, 0, 0, 0]);

// The application segments that say how to read the colours, cut to their own fields: a JFIF segment can carry a thumbnail
// after them. null for any other segment, which is left behind.
function colourSegment(m, d) {
  const is = (name) => d.toString("latin1", 0, name.length) === name;
  if (m === 0xe0 && is("JFIF\0") && d.length >= 14) return Buffer.concat([Buffer.from([0xff, m, 0, 16]), d.subarray(0, 12), Buffer.from([0, 0])]);
  if (m === 0xee && is("Adobe") && d.length >= 12) return Buffer.concat([Buffer.from([0xff, m, 0, 14]), d.subarray(0, 12)]);
  if (m === 0xe2 && is("ICC_PROFILE\0")) return Buffer.concat([Buffer.from([0xff, m, (d.length + 2) >> 8, (d.length + 2) & 0xff]), d]);
  return null;
}

const isSof = (m) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

function cleanJpeg(b) {
  const keep = [];
  let at = 2, size = null, scan = false, orientation = 1;
  for (;;) {
    if (b[at] !== 0xff) throw damaged();
    while (b[at + 1] === 0xff) at++; // fill bytes
    const m = b[at + 1];
    if (m === 0xd9) break;
    if (m === undefined || m === 0 || (m >= 0xd0 && m <= 0xd8) || at + 4 > b.length) throw damaged();
    const len = b.readUInt16BE(at + 2);
    let end = at + 2 + len;
    if (len < 2 || end > b.length) throw damaged();
    const d = b.subarray(at + 4, end);
    if (isSof(m)) {
      if (size || d.length < 6) throw damaged();
      size = { height: d.readUInt16BE(1), width: d.readUInt16BE(3) };
    }
    if (m === 0xda) {
      if (!size) throw damaged();
      scan = true;
      // The picture data runs to the next marker (a stuffed 00 and the restart markers are part of it).
      while (end < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) end++;
      if (end >= b.length) throw damaged();
    }
    const app = m >= 0xe0 && m <= 0xef;
    if (m === 0xe1 && d.toString("latin1", 0, 6) === "Exif\0\0") orientation = exifOrientation(d);
    const part = app ? colourSegment(m, d) : m === 0xfe ? null : b.subarray(at, end);
    if (part) keep.push(part);
    at = end;
  }
  if (!scan) throw damaged();
  if (orientation >= 5) size = { width: size.height, height: size.width };
  const first = keep.length && keep[0][1] === 0xe0 ? 1 : 0; // JFIF stays first
  if (orientation > 1) keep.splice(first, 0, orientationSegment(orientation));
  return { ...size, bytes: Buffer.concat([Buffer.from([0xff, 0xd8]), ...keep, Buffer.from([0xff, 0xd9])]) };
}

// ── WebP ─────────────────────────────────────────────────────────────────

const WEBP_KEEP = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ICCP"]);

function cleanWebp(b) {
  const stop = 8 + b.readUInt32LE(4), keep = [];
  if (stop > b.length) throw damaged();
  let at = 12, canvas = null, size = null;
  while (at + 8 <= stop) {
    const type = b.toString("latin1", at, at + 4), len = b.readUInt32LE(at + 4), d = b.subarray(at + 8, at + 8 + len);
    if (d.length < len || at + 8 + len > stop) throw damaged();
    if (type === "ANIM" || type === "ANMF") throw animated();
    if (type === "VP8X") {
      if (len < 10) throw damaged();
      canvas = { width: d.readUIntLE(4, 3) + 1, height: d.readUIntLE(7, 3) + 1 };
    } else if (type === "VP8 ") {
      if (len < 10 || d[3] !== 0x9d || d[4] !== 0x01 || d[5] !== 0x2a) throw damaged();
      size = { width: d.readUInt16LE(6) & 0x3fff, height: d.readUInt16LE(8) & 0x3fff };
    } else if (type === "VP8L") {
      if (len < 5 || d[0] !== 0x2f) throw damaged();
      const v = d.readUInt32LE(1);
      size = { width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 };
    }
    if (WEBP_KEEP.has(type)) {
      const chunk = Buffer.alloc(8 + len + (len & 1));
      b.copy(chunk, 0, at, at + 8 + len);
      if (type === "VP8X") chunk[8] &= ~0x0e; // no Exif, no XMP, no animation
      keep.push(chunk);
    }
    at += 8 + len + (len & 1);
  }
  if (!size) throw damaged();
  const body = Buffer.concat(keep), head = Buffer.from("RIFF\0\0\0\0WEBP", "latin1");
  head.writeUInt32LE(4 + body.length, 4);
  return { ...(canvas || size), bytes: Buffer.concat([head, body]) };
}

// ─────────────────────────────────────────────────────────────────────────

const FORMATS = [
  { type: "image/png", ext: "png", is: (b) => b.length > 8 && b.subarray(0, 8).equals(PNG_SIG), clean: cleanPng },
  { type: "image/jpeg", ext: "jpg", is: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, clean: cleanJpeg },
  { type: "image/webp", ext: "webp", is: (b) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP", clean: cleanWebp },
];

function cleanImage(buffer, { maxBytes }) {
  if (!buffer || !buffer.length) throw bad("The upload is empty");
  if (buffer.length > maxBytes) throw new ApiError(413, "too-large", `The image must be at most ${Math.floor(maxBytes / 1024 / 1024)} MB`);
  const format = FORMATS.find((f) => f.is(buffer));
  if (!format) throw notAnImage();
  const { bytes, width, height } = format.clean(buffer);
  if (!width || !height) throw damaged();
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) throw bad(`The image is ${width} × ${height} pixels, which is too large. Use one up to ${MAX_SIDE} pixels a side.`);
  return { bytes, type: format.type, ext: format.ext, width, height };
}

module.exports = { cleanImage, crc32, MAX_SIDE };
