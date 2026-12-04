"use strict";

// Promo Performance, the back end (README.md → "Promo Performance"):
//
//   Brand campaigns   head office's partner-brand campaigns: brand, campaign line, the text thumbnail (label and
//                     headline), an optional 330 × 400 px thumbnail image and a sort order. HQ administrators
//                     create, edit and remove them; store users read them. Nothing about screens, stores or
//                     scheduling is kept here: that stays in Personalisation Hub.
//   Taps              a store's staff tap "Log an enquiry" or "Log a sale" against a brand campaign
//                     (promoKind "brand", promoId = the brand campaign's id) or one of the pharmacy's own
//                     promotions (promoKind "own", promoId = the promotion record's id). One event per tap,
//                     { storeCode, promoKind, promoId, kind, at, userId }; no product, quantity or value.
//   Undo last         removes the store's most recent enquiry (or sale) for one promotion, today only.
//   Totals            enquiries and sales per promotion for Today, This week (from Monday) and Totals to date,
//                     Australia/Sydney days, for one store or all stores.
//
// Storage, on the same five-method store contract as everything else (no queries):
//   brandCampaigns/{id}             the campaign records (version, created/updated stamps, like other records)
//   promoTaps/{eventId}             one document per tap: the log the counters can be rebuilt from
//   promoTapCounts/{storeCode}      one counter document per store, written in the same transaction as the
//                                   tap: total (to date), days (the last DAYS_KEPT Sydney days) and today's
//                                   undo stacks (event ids, newest last), plus each promotion's name as it
//                                   was at its last tap, for a promotion that has since been removed.
// So a total for one store is one read and for all stores one list of a document per store, however many taps
// there have been. A store user is held to their own store codes (actor.stores) here, whatever the browser sends.

const crypto = require("node:crypto");
const { ApiError, bad } = require("./validate");
const { MEDIA_PREFIX } = require("./adapters/blobs");

const TIME_ZONE = "Australia/Sydney";
const DAYS_KEPT = 14; // a week needs 7; the rest is margin
const STACK_MAX = 500; // undoable taps per promotion, kind and day
const PROMO_KINDS = ["brand", "own"];
const TAP_KINDS = ["enquiry", "sale"];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const STORE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,31}$/;

const THUMBNAIL = { width: 330, height: 400, maxBytes: 2 * 1024 * 1024 };
const LIMITS = { brand: 80, campaign: 160, thumbnailLabel: 24, thumbnailHeadline: 60 };

const notFound = (what, id) => new ApiError(404, "not-found", `${what} ${id} does not exist`);
const forbidden = (msg) => new ApiError(403, "forbidden", msg);

// ── Sydney calendar ─────────────────────────────────────────────────────

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const weekdayFmt = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, weekday: "short" });
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// "YYYY-MM-DD" of an instant, in Sydney.
function sydneyDay(iso) {
  return dayFmt.format(new Date(iso));
}

function addDays(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// The Monday (Sydney) of the week holding this instant.
function sydneyWeekStart(iso) {
  return addDays(sydneyDay(iso), -WEEKDAYS.indexOf(weekdayFmt.format(new Date(iso))));
}

// ── thumbnail images ────────────────────────────────────────────────────

const IMAGE_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

// Width and height read from the file's own header, or null if it is not a well-formed image of that type.
function imageSize(type, b) {
  try {
    if (type === "image/png") {
      if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a || b.toString("ascii", 12, 16) !== "IHDR") return null;
      return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    }
    if (type === "image/jpeg") {
      if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return null;
        const marker = b[i + 1];
        if (marker === 0xff) {
          i += 1;
          continue;
        }
        const len = b.readUInt16BE(i + 2);
        // Start of frame (baseline, progressive, …), not DHT (C4), JPG (C8) or DAC (CC).
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
      return null;
    }
    if (type === "image/webp") {
      if (b.length < 30 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WEBP") return null;
      const chunk = b.toString("ascii", 12, 16);
      if (chunk === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
      if (chunk === "VP8L") {
        const bits = b.readUInt32LE(21);
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
      }
      if (chunk === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      return null;
    }
  } catch {
    return null;
  }
  return null;
}

function checkThumbnail(contentType, buffer) {
  const type = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (!IMAGE_TYPES[type]) throw new ApiError(415, "unsupported-media-type", "The thumbnail must be image/png, image/jpeg or image/webp");
  if (!buffer || !buffer.length) throw bad("The upload is empty");
  if (buffer.length > THUMBNAIL.maxBytes) throw new ApiError(413, "too-large", `The thumbnail must be at most ${THUMBNAIL.maxBytes / 1024 / 1024} MB`);
  const size = imageSize(type, buffer);
  if (!size) throw bad(`The file is not a valid ${type} image`);
  if (size.width !== THUMBNAIL.width || size.height !== THUMBNAIL.height) {
    throw bad(`The thumbnail must be ${THUMBNAIL.width} × ${THUMBNAIL.height} px (this one is ${size.width} × ${size.height})`);
  }
  return { type, ext: IMAGE_TYPES[type], hash: crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 20) };
}

// ── validation ──────────────────────────────────────────────────────────

function text(value, field, max, required) {
  if (value === undefined || value === null) {
    if (required) throw bad(`${field} is required`);
    return "";
  }
  if (typeof value !== "string") throw bad(`${field} must be a string`);
  const v = value.trim();
  if (required && !v) throw bad(`${field} is required`);
  if (v.length > max) throw bad(`${field} must be at most ${max} characters`);
  if (/[\u0000-\u001f\u007f<>]/.test(v)) throw bad(`${field} must be plain text on one line`);
  return v;
}

// The merged record (stored fields overlaid with the request's) → only this entity's fields, checked.
function normaliseBrandCampaign(input, stored = {}) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw bad("Request body must be a JSON object");
  const m = { ...stored, ...input };
  let sortOrder = m.sortOrder;
  if (sortOrder === undefined || sortOrder === null) sortOrder = 0;
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) throw bad("sortOrder must be a whole number from 0 to 100000");
  return {
    brand: text(m.brand, "brand", LIMITS.brand, true),
    campaign: text(m.campaign, "campaign", LIMITS.campaign, true),
    thumbnailLabel: text(m.thumbnailLabel, "thumbnailLabel", LIMITS.thumbnailLabel, false),
    thumbnailHeadline: text(m.thumbnailHeadline, "thumbnailHeadline", LIMITS.thumbnailHeadline, false),
    sortOrder,
    // Only the thumbnail upload routes set this; a JSON body cannot.
    thumbnail: stored.thumbnail || null,
  };
}

function tapInput(body, actor) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw bad("Request body must be a JSON object");
  const stores = (actor && actor.stores) || [];
  let storeCode = body.storeCode;
  if ((storeCode === undefined || storeCode === null || storeCode === "") && actor && actor.admin !== true && stores.length === 1) storeCode = stores[0];
  if (typeof storeCode !== "string" || !STORE_CODE_RE.test(storeCode.trim().toUpperCase())) throw bad("storeCode is required");
  storeCode = storeCode.trim().toUpperCase();
  if (!PROMO_KINDS.includes(body.promoKind)) throw bad(`promoKind must be one of ${PROMO_KINDS.join(", ")}`);
  if (typeof body.promoId !== "string" || !ID_RE.test(body.promoId)) throw bad("promoId is required");
  if (!TAP_KINDS.includes(body.kind)) throw bad(`kind must be one of ${TAP_KINDS.join(", ")}`);
  return { storeCode, promoKind: body.promoKind, promoId: body.promoId, kind: body.kind };
}

// ── counters ────────────────────────────────────────────────────────────

const keyOf = (promoKind, promoId) => `${promoKind}:${promoId}`;
const zero = () => ({ enquiry: 0, sale: 0 });
const add = (a, b) => ({ enquiry: a.enquiry + (b.enquiry || 0), sale: a.sale + (b.sale || 0) });

function emptyCounts(storeCode) {
  return { storeCode, total: {}, days: {}, today: { day: null, stacks: {} }, names: {} };
}

// The counter document ready to change on `day`: old days pruned, yesterday's undo stacks dropped.
function freshCounts(doc, storeCode, day) {
  const c = doc ? structuredClone(doc) : emptyCounts(storeCode);
  c.total = c.total || {};
  c.names = c.names || {};
  const oldest = addDays(day, -(DAYS_KEPT - 1));
  c.days = Object.fromEntries(Object.entries(c.days || {}).filter(([d]) => d >= oldest));
  if (!c.today || c.today.day !== day) c.today = { day, stacks: {} };
  c.today.stacks = c.today.stacks || {};
  return c;
}

function bump(map, key, kind, by) {
  const cur = map[key] || zero();
  map[key] = { ...cur, [kind]: Math.max(0, (cur[kind] || 0) + by) };
}

// ── the service ─────────────────────────────────────────────────────────

function createPromoPerformance({ store, blobs, now = () => new Date().toISOString(), log = () => {} }) {
  const narrowed = (actor) => !!actor && actor.admin !== true;

  function audit(tx, actor, at, entry) {
    tx.set("audit", `${at.replace(/[^0-9]/g, "")}-${store.newId()}`, {
      at,
      actorUid: actor.uid,
      actorEmail: actor.email || null,
      changedFields: [],
      ...entry,
    });
  }

  const META = ["id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy"];
  const strip = (rec) => Object.fromEntries(Object.entries(rec || {}).filter(([k]) => !META.includes(k)));
  const changed = (a, b) =>
    [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].filter((k) => !META.includes(k) && JSON.stringify((a || {})[k]) !== JSON.stringify((b || {})[k])).sort();

  function checkVersion(stored, expected) {
    if (expected === undefined || expected === null || expected === "") return;
    const want = Number(expected);
    if (!Number.isInteger(want)) throw bad("expectedVersion must be an integer");
    if ((stored.version || 0) !== want) {
      throw new ApiError(409, "version-conflict", `This record was changed by someone else (now version ${stored.version || 0}, you had ${want}). Reload it and try again.`);
    }
  }

  function stamp(data, actor, at, stored) {
    return {
      ...data,
      version: ((stored && stored.version) || 0) + 1,
      createdAt: (stored && stored.createdAt) || at,
      createdBy: (stored && stored.createdBy) || actor.uid,
      updatedAt: at,
      updatedBy: actor.uid,
    };
  }

  const sortCampaigns = (rows) => rows.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.brand.localeCompare(b.brand) || a.id.localeCompare(b.id));

  // ── brand campaigns ──────────────────────────────────────────────────

  async function listBrandCampaigns() {
    return sortCampaigns(await store.list("brandCampaigns"));
  }

  async function getBrandCampaign(id) {
    const rec = await store.get("brandCampaigns", id);
    if (!rec) throw notFound("Brand campaign", id);
    return { id, ...rec };
  }

  async function createBrandCampaign(actor, body) {
    const at = now();
    return store.transaction(async (tx) => {
      const all = await tx.list("brandCampaigns");
      const input = { ...(body || {}) };
      // No sort order given: after the last one.
      if (input.sortOrder === undefined || input.sortOrder === null) input.sortOrder = all.reduce((n, r) => Math.max(n, (r.sortOrder || 0) + 1), 0);
      const data = normaliseBrandCampaign(input);
      const id = store.newId();
      const rec = stamp(data, actor, at);
      tx.set("brandCampaigns", id, rec);
      audit(tx, actor, at, { action: "create", entity: "brandCampaign", entityId: id, changedFields: changed(null, rec), before: null, after: strip(rec) });
      return { id, ...rec };
    });
  }

  async function updateBrandCampaign(actor, id, body, expectedVersion) {
    const at = now();
    return store.transaction(async (tx) => {
      const stored = await tx.get("brandCampaigns", id);
      if (!stored) throw notFound("Brand campaign", id);
      checkVersion(stored, expectedVersion ?? (body && body.expectedVersion));
      const { expectedVersion: _ignored, thumbnail: _thumb, ...fields } = body || {};
      const data = normaliseBrandCampaign(fields, strip(stored));
      const rec = stamp(data, actor, at, stored);
      tx.set("brandCampaigns", id, rec);
      audit(tx, actor, at, { action: "update", entity: "brandCampaign", entityId: id, changedFields: changed(stored, rec), before: strip(stored), after: strip(rec) });
      return { id, ...rec };
    });
  }

  async function dropMedia(path) {
    if (!path) return;
    try {
      await blobs.delete(path);
    } catch (err) {
      log("warn", `could not delete unreferenced media ${path}: ${err.message}`);
    }
  }

  // The tap history of a removed campaign is kept: its totals still count, under the name it had.
  async function deleteBrandCampaign(actor, id, expectedVersion) {
    const at = now();
    const stored = await store.transaction(async (tx) => {
      const rec = await tx.get("brandCampaigns", id);
      if (!rec) throw notFound("Brand campaign", id);
      checkVersion(rec, expectedVersion);
      tx.delete("brandCampaigns", id);
      audit(tx, actor, at, { action: "delete", entity: "brandCampaign", entityId: id, changedFields: changed(rec, null), before: strip(rec), after: null });
      return rec;
    });
    await dropMedia(stored.thumbnail && stored.thumbnail.path);
    return { id, deleted: true };
  }

  async function setThumbnail(actor, id, contentType, buffer) {
    const img = checkThumbnail(contentType, buffer);
    await getBrandCampaign(id);
    const path = `${MEDIA_PREFIX}brand-campaigns/${id}/${img.hash}.${img.ext}`;
    const media = await blobs.put(path, buffer, img.type);
    const at = now();
    let out;
    try {
      out = await store.transaction(async (tx) => {
        const stored = await tx.get("brandCampaigns", id);
        if (!stored) throw notFound("Brand campaign", id);
        const thumbnail = { path: media.path, url: media.url, contentType: img.type, width: THUMBNAIL.width, height: THUMBNAIL.height };
        const rec = stamp({ ...strip(stored), thumbnail }, actor, at, stored);
        tx.set("brandCampaigns", id, rec);
        audit(tx, actor, at, { action: "upload", entity: "brandCampaign", entityId: id, changedFields: ["thumbnail"], before: strip(stored), after: strip(rec), media: "thumbnail" });
        return { rec, old: stored.thumbnail && stored.thumbnail.path !== path ? stored.thumbnail.path : null };
      });
    } catch (err) {
      await blobs.delete(path).catch(() => {});
      throw err;
    }
    await dropMedia(out.old);
    return { id, ...out.rec };
  }

  async function removeThumbnail(actor, id) {
    const at = now();
    const out = await store.transaction(async (tx) => {
      const stored = await tx.get("brandCampaigns", id);
      if (!stored) throw notFound("Brand campaign", id);
      const rec = stamp({ ...strip(stored), thumbnail: null }, actor, at, stored);
      tx.set("brandCampaigns", id, rec);
      audit(tx, actor, at, { action: "remove-media", entity: "brandCampaign", entityId: id, changedFields: stored.thumbnail ? ["thumbnail"] : [], before: strip(stored), after: strip(rec), media: "thumbnail" });
      return { rec, old: stored.thumbnail && stored.thumbnail.path };
    });
    await dropMedia(out.old);
    return { id, ...out.rec };
  }

  // ── taps ─────────────────────────────────────────────────────────────

  function assertStore(actor, storeCode) {
    // Same answer for another store as for one that does not exist, so codes cannot be probed.
    if (narrowed(actor) && !(actor.stores || []).includes(storeCode)) throw forbidden("This pharmacy is not one of yours");
  }

  async function assertPharmacy(storeCode) {
    const all = await store.list("pharmacies");
    if (!all.some((p) => p.storeCode === storeCode)) throw notFound("Pharmacy with store code", storeCode);
  }

  const nameOf = (promoKind, rec) => (promoKind === "brand" ? { name: rec.brand, detail: rec.campaign } : { name: rec.name, detail: rec.promoId });

  function countsFor(c, key, today, weekStart) {
    let week = zero();
    for (const [d, m] of Object.entries(c.days || {})) if (d >= weekStart && d <= today && m[key]) week = add(week, m[key]);
    return {
      today: add(zero(), ((c.days || {})[today] || {})[key] || {}),
      week,
      toDate: add(zero(), (c.total || {})[key] || {}),
    };
  }

  async function logTap(actor, body) {
    const input = tapInput(body, actor);
    assertStore(actor, input.storeCode);
    await assertPharmacy(input.storeCode);
    const at = now();
    const day = sydneyDay(at);
    const key = keyOf(input.promoKind, input.promoId);
    return store.transaction(async (tx) => {
      // In the same transaction, so a campaign removed at the same moment cannot gain a tap.
      const promo = await tx.get(input.promoKind === "brand" ? "brandCampaigns" : "promotions", input.promoId);
      if (!promo) throw notFound(input.promoKind === "brand" ? "Brand campaign" : "Promotion", input.promoId);
      const c = freshCounts(await tx.get("promoTapCounts", input.storeCode), input.storeCode, day);
      const id = `${input.storeCode}-${at.replace(/[^0-9]/g, "")}-${store.newId().slice(0, 8)}`;
      const event = { ...input, at, userId: actor.uid, day };
      bump(c.total, key, input.kind, 1);
      c.days[day] = c.days[day] || {};
      bump(c.days[day], key, input.kind, 1);
      const stacks = c.today.stacks[key] || { enquiry: [], sale: [] };
      stacks[input.kind] = [...(stacks[input.kind] || []), id].slice(-STACK_MAX);
      c.today.stacks[key] = stacks;
      c.names[key] = nameOf(input.promoKind, promo);
      c.updatedAt = at;
      tx.set("promoTaps", id, event);
      tx.set("promoTapCounts", input.storeCode, c);
      return { event: { id, ...event }, counts: countsFor(c, key, day, sydneyWeekStart(at)) };
    });
  }

  // The store's most recent tap of this kind for this promotion today, removed. Works for a promotion that has
  // since been removed too, so a mis-tap just before a removal can still be taken back. Nothing to undo: no-op.
  async function undoLast(actor, body) {
    const input = tapInput(body, actor);
    assertStore(actor, input.storeCode);
    const at = now();
    const day = sydneyDay(at);
    const key = keyOf(input.promoKind, input.promoId);
    return store.transaction(async (tx) => {
      const doc = await tx.get("promoTapCounts", input.storeCode);
      const c = freshCounts(doc, input.storeCode, day);
      const stack = (c.today.stacks[key] || {})[input.kind] || [];
      if (!doc || !stack.length) return { undone: null, counts: countsFor(c, key, day, sydneyWeekStart(at)) };
      const id = stack[stack.length - 1];
      c.today.stacks[key] = { enquiry: [], sale: [], ...c.today.stacks[key], [input.kind]: stack.slice(0, -1) };
      bump(c.total, key, input.kind, -1);
      c.days[day] = c.days[day] || {};
      bump(c.days[day], key, input.kind, -1);
      c.updatedAt = at;
      tx.delete("promoTaps", id);
      tx.set("promoTapCounts", input.storeCode, c);
      return { undone: { id, ...input }, counts: countsFor(c, key, day, sydneyWeekStart(at)) };
    });
  }

  // Totals per promotion: Today, This week (Monday to today) and To date, Sydney days. storeCode: one store, or
  // "all" (or none) for every store the caller may see: every store for HQ, their own for a store user. byStore:
  // also each of those stores' own rows with any activity to date.
  async function totals(actor, query = {}) {
    const at = now();
    const today = sydneyDay(at);
    const weekStart = sydneyWeekStart(at);
    const asked = query.storeCode === undefined || query.storeCode === null || query.storeCode === "" || String(query.storeCode).toLowerCase() === "all" ? null : String(query.storeCode).trim().toUpperCase();
    let docs;
    if (asked) {
      if (!STORE_CODE_RE.test(asked)) throw bad("storeCode must be a store code or all");
      assertStore(actor, asked);
      const doc = await store.get("promoTapCounts", asked);
      docs = doc ? [{ id: asked, ...doc }] : [];
    } else {
      docs = await store.list("promoTapCounts");
      if (narrowed(actor)) docs = docs.filter((d) => (actor.stores || []).includes(d.id));
    }
    const [campaigns, promotions] = await Promise.all([store.list("brandCampaigns"), store.list("promotions")]);

    // Every current campaign and promotion has a row (zeros until tapped); a removed one has a row while it
    // has counts, under the name it had at its last tap.
    const rows = new Map();
    for (const c of sortCampaigns(campaigns)) rows.set(keyOf("brand", c.id), { promoKind: "brand", promoId: c.id, ...nameOf("brand", c), removed: false });
    for (const p of [...promotions].sort((a, b) => (a.name || "").localeCompare(b.name || ""))) rows.set(keyOf("own", p.id), { promoKind: "own", promoId: p.id, ...nameOf("own", p), removed: false });
    for (const d of docs) {
      for (const key of Object.keys(d.total || {})) {
        if (rows.has(key)) continue;
        const [promoKind, ...rest] = key.split(":");
        const snap = (d.names || {})[key] || {};
        rows.set(key, { promoKind, promoId: rest.join(":"), name: snap.name || null, detail: snap.detail || null, removed: true });
      }
    }
    const summary = { brand: { today: zero(), week: zero(), toDate: zero() }, own: { today: zero(), week: zero(), toDate: zero() } };
    const out = [...rows.entries()].map(([key, row]) => {
      let t = { today: zero(), week: zero(), toDate: zero() };
      for (const d of docs) {
        const c = countsFor(d, key, today, weekStart);
        t = { today: add(t.today, c.today), week: add(t.week, c.week), toDate: add(t.toDate, c.toDate) };
      }
      const s = summary[row.promoKind];
      if (s) for (const p of ["today", "week", "toDate"]) s[p] = add(s[p], t[p]);
      return { ...row, ...t };
    });
    const result = {
      storeCode: asked,
      stores: docs.map((d) => d.id).sort(),
      timeZone: TIME_ZONE,
      today,
      weekStart,
      rows: out,
      summary,
    };
    // byStore (opt-in): each store's own rows, only those with an enquiry or sale to date, from the counter
    // documents already read above (HQ's Brand Campaigns page lists every pharmacy's promotions from it).
    if (query.byStore) {
      result.byStore = [...docs]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((d) => ({
          storeCode: d.id,
          rows: [...rows.entries()]
            .map(([key, row]) => ({ ...row, ...countsFor(d, key, today, weekStart) }))
            .filter((r) => r.toDate.enquiry > 0 || r.toDate.sale > 0),
        }));
    }
    return result;
  }

  return { listBrandCampaigns, getBrandCampaign, createBrandCampaign, updateBrandCampaign, deleteBrandCampaign, setThumbnail, removeThumbnail, logTap, undoLast, totals };
}

module.exports = { createPromoPerformance, normaliseBrandCampaign, imageSize, sydneyDay, sydneyWeekStart, TIME_ZONE, THUMBNAIL };
