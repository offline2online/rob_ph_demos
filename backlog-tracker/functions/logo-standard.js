"use strict";
// The Company logo standard (REQUIREMENTS.md → "Company logo standard"): what a
// logo the console keeps for a prospect or a lead must be, so it works in the
// branded walkthrough on personalisationhub.com (ph-website tour.html: brandImg,
// logoPick). Pure: no network, no storage, no image library. The caller decodes
// the file (functions/lead-enrich.js uses sharp; inspectPure below reads a PNG
// on its own) and hands checkLogo the pixels.
//
//   checkLogo(candidate, slot) -> { ok, reasons: [plain sentences], measured }
//     candidate { format: "svg"|"png"|"webp"|"jpeg"|"gif"|"ico"|"avif"|"unknown",
//                 size (bytes of the file), width, height (the file's own pixels;
//                 for an SVG the size it was drawn at), rgba (Uint8Array, rw*rh*4),
//                 rw, rh (the size of rgba, which may be a smaller render) }
//     slot "light" (full logo for a white or light background), "dark" (full
//     logo for a dark background, the walkthrough's #1c2026 sidebar) or "icon"
//     (the square mark).
//   logoStatusOf({light, dark, icon}) -> { status: "complete"|"partial"|"missing", missing: [...] }
//     each argument is a stored check ({ok, singleColour, ...}) or null.
//
// Rules 2 to 5 of the standard are checked here; where a logo comes from (rule
// 6) and that it is copied into the console's storage (rule 7) are the
// caller's. The measures follow the advice recorded on the ticket that added
// this (4 Dec 2026): legibility is the share of visible pixels (alpha >= 0.5) at
// WCAG contrast 3:1 or more against the slot's background (at least 75%); a
// logo is single colour when 90% of its visible pixels are within Delta-E 12
// (CIE Lab) of its dominant colour; pixel minimums apply to raster files only;
// an icon may be an opaque square tile (an apple-touch-icon is one).
const zlib = require("zlib");

const STANDARD = {
  maxBytes: 512 * 1024,
  full: { minHeight: 96, minWidth: 240, minRatio: 1, maxRatio: 6, maxMargin: 0.08 },
  icon: { minSide: 128, squareTolerance: 0.05 },
  legibleShare: 0.75, contrast: 3, singleColourShare: 0.9, deltaE: 12,
  backgrounds: { light: [255, 255, 255], dark: [0x1c, 0x20, 0x26] },
  accepted: ["svg", "png", "webp"],
};
const SLOTS = ["light", "dark", "icon"];
const SLOT_LABEL = { light: "logo for light backgrounds", dark: "logo for dark backgrounds", icon: "square icon" };
const FORMAT_LABEL = { jpeg: "a JPEG", gif: "a GIF", ico: "an ICO icon file", avif: "an AVIF", unknown: "not an image file this console can read" };

// ── What a file is, from its first bytes (never from its name or its server's word) ──
function sniffFormat(bytes) {
  const b = bytes && bytes.length ? Buffer.from(bytes.buffer ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) : bytes) : Buffer.alloc(0);
  if (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 6 && b.slice(0, 3).toString("latin1") === "GIF") return "gif";
  if (b.length >= 12 && b.slice(0, 4).toString("latin1") === "RIFF" && b.slice(8, 12).toString("latin1") === "WEBP") return "webp";
  if (b.length >= 12 && b.slice(4, 8).toString("latin1") === "ftyp" && /avi[fs]/.test(b.slice(8, 12).toString("latin1"))) return "avif";
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return "ico";
  const head = b.slice(0, 2048).toString("utf8").replace(/^﻿/, "").trimStart();
  if (/^(<\?xml[\s\S]*?\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return "svg";
  return "unknown";
}

// ── A small PNG reader and writer (8-bit and 16-bit, not interlaced) ──
// Enough for the console's own tests and for a server with no image library;
// production capture decodes with sharp.
function decodePng(bytes) {
  const b = Buffer.from(bytes);
  if (sniffFormat(b) !== "png") throw new Error("not a PNG");
  let p = 8, width = 0, height = 0, depth = 8, type = 6, interlace = 0, palette = null, trns = null;
  const idat = [];
  while (p + 8 <= b.length) {
    const len = b.readUInt32BE(p), kind = b.slice(p + 4, p + 8).toString("latin1"), data = b.slice(p + 8, p + 8 + len);
    if (kind === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (kind === "PLTE") palette = data;
    else if (kind === "tRNS") trns = data;
    else if (kind === "IDAT") idat.push(data);
    else if (kind === "IEND") break;
    p += 12 + len;
  }
  if (!width || !height) throw new Error("PNG has no size");
  if (interlace) throw new Error("interlaced PNG");
  if (depth !== 8 && depth !== 16) throw new Error(`PNG bit depth ${depth}`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!channels) throw new Error(`PNG colour type ${type}`);
  const bpp = channels * (depth / 8), stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = out.slice(y * stride, (y + 1) * stride), prev = y ? out.slice((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = src[i];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const pa = Math.abs(up - c), pb = Math.abs(a - c), pc = Math.abs(a + up - 2 * c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      row[i] = v & 255;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  const at = (i, ch) => (depth === 16 ? out[i * bpp + ch * 2] : out[i * bpp + ch]);
  for (let i = 0; i < width * height; i++) {
    let r, g, bl, al = 255;
    if (type === 0) { r = g = bl = at(i, 0); if (trns && depth === 8 && trns.length >= 2 && trns.readUInt16BE(0) === r) al = 0; }
    else if (type === 2) { r = at(i, 0); g = at(i, 1); bl = at(i, 2); }
    else if (type === 3) { const k = out[i]; r = palette[k * 3]; g = palette[k * 3 + 1]; bl = palette[k * 3 + 2]; al = trns && k < trns.length ? trns[k] : 255; }
    else if (type === 4) { r = g = bl = at(i, 0); al = at(i, 1); }
    else { r = at(i, 0); g = at(i, 1); bl = at(i, 2); al = at(i, 3); }
    rgba.set([r, g, bl, al], i * 4);
  }
  return { width, height, rgba };
}
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function encodePng(width, height, rgba) {
  const chunk = (kind, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const kd = Buffer.concat([Buffer.from(kind, "latin1"), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(kd)); return Buffer.concat([len, kd, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// A candidate from a file, with no image library: a PNG is decoded, anything
// else is described by its format alone (checkLogo then says why it fails, or,
// for an SVG or WebP, that it could not be drawn here).
function inspectPure(bytes) {
  const format = sniffFormat(bytes);
  const size = bytes ? bytes.length : 0;
  if (format !== "png") return { format, size };
  const { width, height, rgba } = decodePng(bytes);
  return { format, size, width, height, rgba, rw: width, rh: height };
}

// ── The artwork's box: the pixels that are not (nearly) fully transparent ──
const VISIBLE = 128, ARTWORK = 16;
function artworkBox(c) {
  const w = c.rw, h = c.rh, px = c.rgba;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (px[(y * w + x) * 4 + 3] > ARTWORK) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}
// The same candidate cut to its artwork (fully transparent margins only, never
// a colour): what capture and a manual upload store. Returns the candidate and
// the cut as fractions of the image, so the caller can cut the file the same way.
function trimCandidate(c) {
  if (!c || !c.rgba) return { candidate: c, crop: null };
  const box = artworkBox(c);
  if (!box || (box.width === c.rw && box.height === c.rh)) return { candidate: c, crop: null };
  const rgba = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) rgba.set(c.rgba.subarray(((box.top + y) * c.rw + box.left) * 4, ((box.top + y) * c.rw + box.left + box.width) * 4), y * box.width * 4);
  const sx = c.width / c.rw, sy = c.height / c.rh;
  const crop = { x0: box.left / c.rw, y0: box.top / c.rh, x1: (box.left + box.width) / c.rw, y1: (box.top + box.height) / c.rh };
  return { candidate: { ...c, rgba, rw: box.width, rh: box.height, width: Math.max(1, Math.round(box.width * sx)), height: Math.max(1, Math.round(box.height * sy)) }, crop };
}

// ── Colour ──
const lin = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
function lab([r, g, b]) {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const X = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047), Y = f(R * 0.2126 + G * 0.7152 + B * 0.0722), Z = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}
const deltaE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// The pixels a check looks at: every one on a small image, an even sample of a large one.
function samples(c) {
  const n = c.rw * c.rh, step = Math.max(1, Math.ceil(Math.sqrt(n / 160000)));
  const out = [];
  for (let y = 0; y < c.rh; y += step) for (let x = 0; x < c.rw; x += step) { const i = (y * c.rw + x) * 4; out.push([c.rgba[i], c.rgba[i + 1], c.rgba[i + 2], c.rgba[i + 3]]); }
  return out;
}
// How much of the logo stands out against a background: the share of visible
// pixels, drawn over it, at contrast 3:1 or more.
function legibleShare(px, bg) {
  let seen = 0, ok = 0;
  for (const [r, g, b, a] of px) {
    if (a < VISIBLE) continue;
    seen++;
    const k = a / 255, over = [r * k + bg[0] * (1 - k), g * k + bg[1] * (1 - k), b * k + bg[2] * (1 - k)];
    if (contrast(over, bg) >= STANDARD.contrast) ok++;
  }
  return seen ? ok / seen : 0;
}
// Is the logo one colour (so it can be shown in white on a dark background)?
function singleColourShare(px) {
  const vis = px.filter((p) => p[3] >= VISIBLE);
  if (!vis.length) return 0;
  const bins = new Map();
  for (const p of vis) { const k = (p[0] >> 4) << 8 | (p[1] >> 4) << 4 | (p[2] >> 4); const e = bins.get(k) || [0, 0, 0, 0]; e[0] += p[0]; e[1] += p[1]; e[2] += p[2]; e[3]++; bins.set(k, e); }
  let top = null; for (const e of bins.values()) if (!top || e[3] > top[3]) top = e;
  const dom = lab([top[0] / top[3], top[1] / top[3], top[2] / top[3]]);
  return vis.filter((p) => deltaE(lab(p), dom) <= STANDARD.deltaE).length / vis.length;
}
// Opaque everywhere, edge to edge: a logo on a solid rectangle (or a tile).
function opaqueShare(px) { return px.length ? px.filter((p) => p[3] >= 250).length / px.length : 0; }
// Many distinct colours on an opaque image: a photo or a screenshot.
function distinctColours(px) { const s = new Set(); for (const p of px) if (p[3] >= VISIBLE) s.add((p[0] >> 4) << 8 | (p[1] >> 4) << 4 | (p[2] >> 4)); return s.size; }

const pct = (x) => `${Math.round(x * 100)}%`;
const kb = (n) => `${Math.round(n / 1024)} KB`;

function checkLogo(candidate, slot) {
  const c = candidate || {};
  const reasons = [];
  const measured = { format: c.format || "unknown", bytes: c.size || 0, width: c.width || 0, height: c.height || 0 };
  const full = slot === "light" || slot === "dark";
  if (!SLOTS.includes(slot)) return { ok: false, reasons: [`"${slot}" is not a logo slot (light, dark or icon).`], measured };
  // Rule 2: format.
  if (!STANDARD.accepted.includes(c.format)) {
    reasons.push(`It's ${FORMAT_LABEL[c.format] || FORMAT_LABEL.unknown}. A logo must be an SVG, or a PNG or WebP with a transparent background.`);
  }
  // Rule 3: size of the file.
  if (c.size > STANDARD.maxBytes) reasons.push(`The file is ${kb(c.size)}; a logo file can be 512 KB at most.`);
  if (reasons.length && !STANDARD.accepted.includes(c.format)) return { ok: false, reasons, measured };
  if (!c.rgba || !c.rw || !c.rh) return { ok: false, reasons: [...reasons, "The file couldn't be drawn, so it couldn't be checked."], measured };
  const box = artworkBox(c);
  if (!box) return { ok: false, reasons: [...reasons, "The image is empty: there is no visible artwork in it."], measured };
  const raster = c.format !== "svg";
  // Rule 3: pixel minimums (raster files only).
  if (raster && full) {
    if (c.height < STANDARD.full.minHeight) reasons.push(`It's only ${c.height} px high; a full logo needs at least ${STANDARD.full.minHeight} px (an SVG has no minimum).`);
    if (c.width < STANDARD.full.minWidth) reasons.push(`It's only ${c.width} px wide; a full logo needs at least ${STANDARD.full.minWidth} px (an SVG has no minimum).`);
  }
  if (raster && slot === "icon" && Math.min(c.width, c.height) < STANDARD.icon.minSide) reasons.push(`The icon is ${c.width} × ${c.height} px; it needs at least ${STANDARD.icon.minSide} × ${STANDARD.icon.minSide} px.`);
  if (slot === "icon" && Math.abs(c.width - c.height) / Math.max(c.width, c.height) > STANDARD.icon.squareTolerance) reasons.push(`The icon isn't square (${c.width} × ${c.height} px); width and height must be within 5% of each other.`);
  const px = samples(c);
  const opaque = opaqueShare(px);
  measured.opaqueShare = Math.round(opaque * 100) / 100;
  const tile = opaque >= 0.98;
  // Rule 2: transparent background, no photo or screenshot.
  if (tile && distinctColours(px) >= 512) reasons.push("It looks like a photo or a screenshot, not a logo.");
  else if (tile && full) reasons.push("It sits on a solid background (a rectangle) instead of a transparent one.");
  // Rule 4: shape and margin (full logos).
  if (full) {
    const ratio = box.width / box.height;
    measured.ratio = Math.round(ratio * 10) / 10;
    if (ratio > STANDARD.full.maxRatio) reasons.push(`It's ${ratio.toFixed(1)} times as wide as it is high; a full logo can be ${STANDARD.full.maxRatio} times at most, or it can't be read in the walkthrough.`);
    if (ratio < STANDARD.full.minRatio) reasons.push("It's taller than it is wide; a full logo is at least as wide as it is high.");
    const margin = Math.max(1 - box.width / c.rw, 1 - box.height / c.rh);
    measured.margin = Math.round(margin * 100) / 100;
    if (margin > STANDARD.full.maxMargin) reasons.push(`It has ${pct(margin)} empty space around the artwork; trim it to ${pct(STANDARD.full.maxMargin)} at most.`);
  }
  // Rule 5: legibility on the slot's background.
  const vis = px.filter((p) => p[3] >= VISIBLE);
  if (!(slot === "icon" && tile)) {
    const bgs = slot === "icon" ? ["light", "dark"] : [slot];
    for (const bg of bgs) {
      const share = legibleShare(vis, STANDARD.backgrounds[bg]);
      measured[`legible_${bg}`] = Math.round(share * 100) / 100;
      if (share < STANDARD.legibleShare) reasons.push(`Only ${pct(share)} of it stands out against a ${bg === "light" ? "white" : "dark (#1c2026)"} background; at least ${pct(STANDARD.legibleShare)} must, at contrast 3:1.`);
    }
  }
  const single = singleColourShare(vis);
  measured.singleColourShare = Math.round(single * 100) / 100;
  return { ok: reasons.length === 0, reasons, measured, singleColour: single >= STANDARD.singleColourShare };
}

// ── The company's status, from its three checks ──
// complete: light and dark, or a single-colour light (rule 5), plus icon.
function logoStatusOf(checks) {
  const k = checks && typeof checks === "object" ? checks : {};
  const ok = (s) => Boolean(k[s] && k[s].ok && k[s].url);
  const missing = [];
  if (!ok("light")) missing.push("light");
  if (!ok("dark") && !(ok("light") && k.light.singleColour)) missing.push("dark");
  if (!ok("icon")) missing.push("icon");
  const any = SLOTS.some(ok);
  return { status: !missing.length ? "complete" : any ? "partial" : "missing", missing };
}
// A line for each missing asset, saying why a candidate was turned down when one was.
function missingText(checks, missing) {
  const k = checks && typeof checks === "object" ? checks : {};
  return (missing || []).map((s) => {
    const why = k[s] && Array.isArray(k[s].rejected) && k[s].rejected.length ? ` Turned down: ${k[s].rejected[0].reason}` : "";
    const extra = s === "dark" && k.light && k.light.ok && !k.light.singleColour ? " (the light logo has more than one colour, so it can't simply be shown in white)" : "";
    return `No ${SLOT_LABEL[s]}${extra}.${why}`;
  });
}
const LOGO_STATUSES = ["complete", "partial", "missing"];
// The rule a record's logos were captured under (enrichment.logoRule): 3 is this standard.
const RULE = 3;
// A record's logo status as read back (MCP tools, the backfill): its stored
// status, or "unchecked" for logos captured before the standard.
function recordLogoStatus(e) {
  const x = e && typeof e === "object" ? e : {};
  if (x.logoRule === RULE && x.logoStatus && x.logoStatus.status) return { status: x.logoStatus.status, missing: Array.isArray(x.logoStatus.missing) ? x.logoStatus.missing : [], notes: Array.isArray(x.logoStatus.notes) ? x.logoStatus.notes : [] };
  const has = Boolean(x.logoUrl || (x.logos && (x.logos.light || x.logos.dark)));
  return has ? { status: "unchecked", missing: [], notes: ["These logos were captured before the Company logo standard and have not been checked yet."] } : { status: "missing", missing: [...SLOTS], notes: [] };
}
// The logoStatus filter: one status, or "incomplete" for every company that still needs logos.
const LOGO_FILTERS = ["complete", "partial", "missing", "unchecked", "incomplete"];
const logoStatusMatches = (st, want) => !want || (want === "incomplete" ? st.status !== "complete" : st.status === want);
const STATUS_LABEL = { complete: "Logos complete", partial: "Logos incomplete", missing: "No logos" };

module.exports = {
  STANDARD, SLOTS, SLOT_LABEL, LOGO_STATUSES, STATUS_LABEL, RULE, recordLogoStatus, LOGO_FILTERS, logoStatusMatches,
  sniffFormat, decodePng, encodePng, inspectPure, artworkBox, trimCandidate,
  contrast, luminance, lab, deltaE, legibleShare, singleColourShare,
  checkLogo, logoStatusOf, missingText,
};
