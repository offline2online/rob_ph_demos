"use strict";

// Promo Performance, the back end (README.md → "Promo Performance"):
//
//   Brand campaigns   head office's partner-brand campaigns: brand, campaign line, the text thumbnail (label and
//                     headline), an optional 330 × 400 px thumbnail image and a sort order. HQ administrators
//                     create, edit and remove them; store users read them. Nothing about screens, stores or
//                     scheduling is kept here: that stays in Personalisation Hub.
//   Taps              a store's staff tap "Log an enquiry" or "Log a sale" against a brand campaign
//                     (promoKind "brandCampaign", itemId = the brand campaign's id) or against what the pharmacy's
//                     own active promotions promote: a service (promoKind "service", itemId = the library service's
//                     id or a key made from its label) or a brand of its Sales Promos (promoKind "brand", itemId = a
//                     key made from the brand's name), each with its name and the promotions featuring it at the
//                     time of the tap (REQUIREMENTS.md item 38). Never against a promotion itself: the earlier
//                     promotion-level taps (promoKind "own") are kept and read as history ("legacyPromotion") only.
//                     One event per tap, { storeCode, promoKind, itemId, name?, featuredIn?, kind, at, userId,
//                     sku, rrp, category }; no product, quantity or value. sku, rrp and category are the item's as at
//                     the tap (item 42), so editing them later never rewrites history: a brand campaign's and a
//                     library service's are read here from the stored record, a pharmacy brand's are sent by the
//                     browser (its Sales Promos copy) and kept when they check out; none is null, and a tap is never
//                     refused over them.
//   Undo last         takes back the store's most recent enquiry (or sale) for one item, today only: the counters go
//                     down as before, but the tap's event is kept (marked undoneAt / undoneBy) and an undo event
//                     {kind: "undo", undoes, undoneKind, ...the item's fields} is added, so HQ's Activity log can count
//                     the mistakes per store (REQUIREMENTS.md item 43).
//   Activity          every tap and undo event across the stores, newest first, filtered by store, Sydney days, event
//                     and campaign or promotion, paged (HQ's Activity log tab and its Excel export; administrators only),
//                     with each sale's (and undo's) Transaction API publish status.
//   Publishing        a sale is published to the PH Transaction API (src/transaction-api.js, REQUIREMENTS.md item 44):
//                     its outbox row and publish status are written in the tap's transaction, and the tap's answer waits
//                     briefly for a first attempt. An undo of a sale still pending cancels it; of a sale already sent,
//                     it is recorded as not corrected (or queues a void, only with sendVoids on). Never a RETURN.
//   Totals            enquiries and sales per item for Today, This week (from Monday) and Totals to date,
//                     Australia/Sydney days, for one store or all stores.
//   Series            per-day enquiries or sales per item over a range of up to 28 Sydney days and the previous range
//                     of the same length (the Results tab's chart, tiles and table; REQUIREMENTS.md item 39).
//   Records           per store, each promotion's best day and best week (Monday to Sunday) of sales, and the logging
//                     streak: days in a row with at least one enquiry or sale (REQUIREMENTS.md item 40). A sale counts
//                     towards the promotion it belongs to (RECORD_GROUPS); a tap's answer says when it set a record.
//
// Storage, on the same five-method store contract as everything else (no queries):
//   brandCampaigns/{id}             the campaign records (version, created/updated stamps, like other records)
//   promoTaps/{eventId}             one document per tap or undo: the log the counters can be rebuilt from (a tap
//                                   marked undoneAt counts for nothing; an undo event counts for nothing either)
//   txOutbox/{eventId}              a sale (or void) still to publish to the Transaction API (src/transaction-api.js)
//   promoTapCounts/{storeCode}      one counter document per store, written in the same transaction as the
//                                   tap: total (to date), days (the last DAYS_KEPT Sydney days) and today's
//                                   undo stacks (event ids, newest last), plus each item's name (and, for a
//                                   service or brand, the promotions featuring it) as at its last tap, so a
//                                   renamed or removed item keeps its history; and records (per promotion:
//                                   this day's and this week's sales, the best earlier day and week, when a
//                                   record was last set and celebrated) and streak ({from, last} Sydney days).
// Counter keys are "<prefix>:<itemId>": "brand:" a brand campaign (the prefix it has always had, so its history
// keeps counting), "svc:" a service, "pbrand:" a pharmacy brand and "own:" an earlier promotion-level tap.
// So a total for one store is one read and for all stores one list of a document per store, however many taps
// there have been. A store user is held to their own store codes (actor.stores) here, whatever the browser sends.

const crypto = require("node:crypto");
const { ApiError, bad } = require("./validate");
const { MEDIA_PREFIX } = require("./adapters/blobs");
const { normaliseSku, normaliseRrp, normaliseCategory, skuSnapshot, lenientSnapshot } = require("./sku");

const TIME_ZONE = "Australia/Sydney";
// A week needs 7; the Results tab's longest range (28 days) and the previous 28 days to compare it with need 56.
const DAYS_KEPT = 56;
const SERIES_MAX_DAYS = DAYS_KEPT / 2;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const STACK_MAX = 500; // undoable taps per item, kind and day
// promoKind (the API's name) → counter key prefix, and back. "own" is history only: read, never written.
const PREFIX = { brandCampaign: "brand", service: "svc", brand: "pbrand" };
const KIND_OF_PREFIX = { brand: "brandCampaign", svc: "service", pbrand: "brand", own: "legacyPromotion" };
const PROMO_KINDS = Object.keys(PREFIX);
const ITEM_KINDS = ["service", "brand"]; // what a pharmacy's own promotions promote
const TAP_KINDS = ["enquiry", "sale"];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ITEM_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const ITEM_NAME_MAX = 80;
const FEATURED_MAX = 12; // promotions listed as featuring one item
const ITEMS_PER_STORE_MAX = 300; // distinct services and brands one store can have counts for
const STORE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,31}$/;
// The Activity log (item 43): events per page, the longest custom range and how many events one request reads at most
// (newest first; past it the answer says truncated).
const ACTIVITY_PAGE_MAX = 200;
const ACTIVITY_RANGE_MAX = 92;
const ACTIVITY_SCAN_MAX = 50000;
const ACTIVITY_EVENTS = ["all", "sale", "enquiry", "undo"];
// Campaign or promotion: a tap's record group (recordGroupOf) and the label the log shows for it.
const ACTIVITY_PROMOS = { brandCampaigns: "Brand campaigns", salesPromos: "Sales Promos", morning: "Morning", afternoon: "Afternoon" };
const EMAIL_MAX = 254;
// Records are kept per promotion (item 40), in this order: brand campaigns, Sales Promos (its brands), Morning and
// Afternoon (their services). A service featured in both counts towards whichever runs at the tap: Morning before
// 12:00 Sydney time, Afternoon from 12:00. A service only a clone of them features counts towards neither.
const RECORD_GROUPS = [
  { id: "brandCampaigns", name: "Brand campaigns" },
  { id: "salesPromos", name: "Sales Promos" },
  { id: "morning", name: "Morning" },
  { id: "afternoon", name: "Afternoon" },
];
const NOON = 12;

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

// Whole days from a to b ("YYYY-MM-DD"), b - a.
function daysBetween(a, b) {
  const t = (d) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd); };
  return Math.round((t(b) - t(a)) / 86400000);
}

// A "YYYY-MM-DD" query value, checked (a real calendar day), or the fallback when none was given.
function dayParam(value, field, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const v = String(value).trim();
  if (!DAY_RE.test(v) || addDays(v, 0) !== v) throw bad(`${field} must be a day as YYYY-MM-DD`);
  return v;
}

const hourFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" });
// The hour (0-23) of an instant, in Sydney.
function sydneyHour(iso) {
  return Number(hourFmt.format(new Date(iso))) % 24;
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
    // Item 42: one SKU (optional to save; a campaign without one shows "No SKU" and its sales cannot be matched), an
    // optional RRP and a category.
    sku: normaliseSku(m.sku),
    rrp: normaliseRrp(m.rrp),
    category: normaliseCategory(m.category),
    sortOrder,
    // Only the thumbnail upload routes set this; a JSON body cannot.
    thumbnail: stored.thumbnail || null,
  };
}

// A tap's (or an undo's) body, checked. For a service or brand tap (not an undo), also its name and the ids of
// the promotions featuring it; the promotions are looked up in the transaction.
function tapInput(body, actor, { undo = false } = {}) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw bad("Request body must be a JSON object");
  const stores = (actor && actor.stores) || [];
  let storeCode = body.storeCode;
  if ((storeCode === undefined || storeCode === null || storeCode === "") && actor && actor.admin !== true && stores.length === 1) storeCode = stores[0];
  if (typeof storeCode !== "string" || !STORE_CODE_RE.test(storeCode.trim().toUpperCase())) throw bad("storeCode is required");
  storeCode = storeCode.trim().toUpperCase();
  if (!PROMO_KINDS.includes(body.promoKind)) throw bad(`promoKind must be one of ${PROMO_KINDS.join(", ")} (logging against a promotion itself ended with item 38)`);
  const itemId = body.itemId;
  if (typeof itemId !== "string" || !(body.promoKind === "brandCampaign" ? ID_RE : ITEM_ID_RE).test(itemId)) throw bad("itemId is required");
  if (!TAP_KINDS.includes(body.kind)) throw bad(`kind must be one of ${TAP_KINDS.join(", ")}`);
  const out = { storeCode, promoKind: body.promoKind, itemId, kind: body.kind };
  if (undo || body.promoKind === "brandCampaign") return out;
  // A pharmacy brand's SKU, RRP and category come from its Sales Promos copy, sent by the browser (item 42).
  if (body.promoKind === "brand") out.detail = lenientSnapshot(body);
  out.name = text(body.name, "name", ITEM_NAME_MAX, true);
  if (!Array.isArray(body.featuredIn) || !body.featuredIn.length) throw bad("featuredIn must list the promotions featuring it");
  if (body.featuredIn.length > FEATURED_MAX) throw bad(`featuredIn lists at most ${FEATURED_MAX} promotions`);
  out.featuredIn = [...new Set(body.featuredIn.filter((id) => typeof id === "string" && ID_RE.test(id)))];
  return out;
}

// ── counters ────────────────────────────────────────────────────────────

const keyOf = (promoKind, itemId) => `${PREFIX[promoKind] || promoKind}:${itemId}`;
// A counter key → {promoKind, itemId}, or null for a key this version does not know.
function parseKey(key) {
  const i = key.indexOf(":");
  const promoKind = KIND_OF_PREFIX[key.slice(0, i)];
  return i > 0 && promoKind ? { promoKind, itemId: key.slice(i + 1) } : null;
}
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

// ── records and streak (item 40) ────────────────────────────────────────

/**
 * The promotion a tap's sale counts towards, or null: a brand campaign → brandCampaigns, a Sales Promos brand →
 * salesPromos, a service → Morning or Afternoon (the one featuring it; featured in both, the one running at `at`).
 * `featured` is the tap's promotions as stored ({id, name, promoId?}).
 */
function recordGroupOf(promoKind, featured, at) {
  if (promoKind === "brandCampaign") return "brandCampaigns";
  if (promoKind === "brand") return "salesPromos";
  if (promoKind !== "service") return null;
  const ids = new Set((featured || []).map((f) => f && f.promoId).filter(Boolean));
  const running = sydneyHour(at) < NOON ? "morning" : "afternoon";
  if (ids.has(running)) return running;
  if (ids.has("morning")) return "morning";
  if (ids.has("afternoon")) return "afternoon";
  return null;
}

/** One promotion's record entry, moved on to `day` and `weekStart`: a finished day or week becomes the best if it beat
 *  it. Returns a new object; the stored one is not changed. */
function rollRecord(r, day, weekStart) {
  const x = {
    day: { on: null, n: 0 }, week: { from: null, n: 0 }, bestDay: { on: null, n: 0 }, bestWeek: { from: null, n: 0 },
    setOn: null, dayCelebrated: null, weekCelebrated: null, ...(r || {}),
  };
  if (x.day.on !== day) {
    if (x.day.on && x.day.n > x.bestDay.n) x.bestDay = { on: x.day.on, n: x.day.n };
    x.day = { on: day, n: 0 };
  }
  if (x.week.from !== weekStart) {
    if (x.week.from && x.week.n > x.bestWeek.n) x.bestWeek = { from: x.week.from, n: x.week.n };
    x.week = { from: weekStart, n: 0 };
  }
  return x;
}

/**
 * A sale (by +1) or an undone sale (by -1) for promotion `group` on `day`: the counter document's records changed in
 * place. Returns what a sale newly set, week first: [{group, name, period 'week' | 'day', count, best}] — only when
 * there was an earlier best of at least 1 to beat, and only once per promotion per day (or week), even after an undo.
 */
function recordSale(c, group, day, weekStart, by) {
  if (!group) return [];
  c.records = c.records || {};
  const r = rollRecord(c.records[group], day, weekStart);
  r.day.n = Math.max(0, r.day.n + by);
  r.week.n = Math.max(0, r.week.n + by);
  const set = [];
  if (by > 0) {
    const name = (RECORD_GROUPS.find((g) => g.id === group) || {}).name || group;
    if (r.bestWeek.n > 0 && r.week.n > r.bestWeek.n && r.weekCelebrated !== weekStart) {
      r.weekCelebrated = weekStart;
      set.push({ group, name, period: "week", count: r.week.n, best: r.bestWeek.n });
    }
    if (r.bestDay.n > 0 && r.day.n > r.bestDay.n && r.dayCelebrated !== day) {
      r.dayCelebrated = day;
      set.push({ group, name, period: "day", count: r.day.n, best: r.bestDay.n });
    }
    if (set.length) r.setOn = day;
  }
  c.records[group] = r;
  return set;
}

/** The streak after a tap on `day`: {from, last}. Logging on the day after `last` carries it on; a gap starts again. */
function streakAfterTap(streak, day) {
  if (streak && streak.last === day) return streak;
  if (streak && streak.last && addDays(streak.last, 1) === day) return { from: streak.from, last: day };
  return { from: day, last: day };
}

/** Whether anything (an enquiry or a sale, for any item) is logged on `day` in this counter document. */
function anyOn(c, day) {
  return Object.values((c.days || {})[day] || {}).some((m) => (m.enquiry || 0) + (m.sale || 0) > 0);
}

/** A counter document with no stored streak yet (taps before item 40): the run of days with taps up to `day`, read
 *  from the day maps (so at most DAYS_KEPT days). */
function derivedStreak(c, day) {
  let last = anyOn(c, day) ? day : anyOn(c, addDays(day, -1)) ? addDays(day, -1) : null;
  if (!last) return null;
  let from = last;
  while (anyOn(c, addDays(from, -1))) from = addDays(from, -1);
  return { from, last };
}

/** Days in a row, counting today if something is logged today, else up to yesterday; 0 once a day is missed. */
function streakDays(streak, today) {
  if (!streak || !streak.last || (streak.last !== today && streak.last !== addDays(today, -1))) return 0;
  return daysBetween(streak.from, streak.last) + 1;
}

/**
 * Two counter documents of the same pharmacy as one, under `storeCode` (the seed's store code move, seed/README.md →
 * "Promo Performance history"): `from` holds the older taps (logged under the code it had before), `into` any logged
 * under its new code since. Totals and day counts add up; each item's name is the newer one; today's undo stacks are
 * joined (older first) when both are for the same day, else the newer day's are kept; per promotion, this day's and
 * this week's sales add up when they are the same day or week, and the best day and week are the higher; the streak
 * runs from the earlier start when the two runs meet. Either may be null. Returns a new document.
 */
function mergeCounts(into, from, storeCode) {
  if (!from) return into ? { ...structuredClone(into), storeCode } : emptyCounts(storeCode);
  if (!into) return { ...structuredClone(from), storeCode };
  const a = structuredClone(from);
  const b = structuredClone(into);
  const sumMap = (x = {}, y = {}) => {
    const out = { ...x };
    for (const [k, v] of Object.entries(y)) out[k] = add(add(zero(), out[k] || {}), v || {});
    return out;
  };
  const out = { ...a, ...b, storeCode };
  out.total = sumMap(a.total, b.total);
  out.days = {};
  for (const d of new Set([...Object.keys(a.days || {}), ...Object.keys(b.days || {})])) out.days[d] = sumMap((a.days || {})[d], (b.days || {})[d]);
  out.names = { ...(a.names || {}), ...(b.names || {}) };
  const ta = a.today || { day: null, stacks: {} };
  const tb = b.today || { day: null, stacks: {} };
  if (ta.day && ta.day === tb.day) {
    const stacks = {};
    for (const key of new Set([...Object.keys(ta.stacks || {}), ...Object.keys(tb.stacks || {})])) {
      const sa = (ta.stacks || {})[key] || {};
      const sb = (tb.stacks || {})[key] || {};
      stacks[key] = Object.fromEntries(TAP_KINDS.map((k) => [k, [...(sa[k] || []), ...(sb[k] || [])].slice(-STACK_MAX)]));
    }
    out.today = { day: ta.day, stacks };
  } else out.today = String(ta.day || "") > String(tb.day || "") ? ta : tb;
  if (a.records || b.records) {
    out.records = {};
    for (const g of new Set([...Object.keys(a.records || {}), ...Object.keys(b.records || {})])) {
      const ra = (a.records || {})[g];
      const rb = (b.records || {})[g];
      if (!ra || !rb) { out.records[g] = ra || rb; continue; }
      const later = (x, y) => (String(x || "") > String(y || "") ? x : y);
      const period = (x, y, at) => (x[at] === y[at] ? { ...y, n: (x.n || 0) + (y.n || 0) } : String(x[at] || "") > String(y[at] || "") ? x : y);
      const best = (x, y) => ((x.n || 0) > (y.n || 0) ? x : y);
      out.records[g] = {
        ...ra, ...rb,
        day: period(ra.day || {}, rb.day || {}, "on"),
        week: period(ra.week || {}, rb.week || {}, "from"),
        bestDay: best(ra.bestDay || {}, rb.bestDay || {}),
        bestWeek: best(ra.bestWeek || {}, rb.bestWeek || {}),
        setOn: later(ra.setOn, rb.setOn) || null,
        dayCelebrated: later(ra.dayCelebrated, rb.dayCelebrated) || null,
        weekCelebrated: later(ra.weekCelebrated, rb.weekCelebrated) || null,
      };
    }
  }
  if (a.streak || b.streak) {
    const [s1, s2] = [a.streak, b.streak].filter(Boolean).sort((x, y) => String(x.from).localeCompare(String(y.from)));
    out.streak = !s2 ? s1 : s2.from <= addDays(s1.last, 1) ? { from: s1.from, last: s1.last > s2.last ? s1.last : s2.last } : s2;
  }
  out.updatedAt = String(a.updatedAt || "") > String(b.updatedAt || "") ? a.updatedAt : b.updatedAt;
  return out;
}

// ── the service ─────────────────────────────────────────────────────────

// transactions: src/transaction-api.js createTransactionApi(...), or null (nothing is published).
function createPromoPerformance({ store, blobs, now = () => new Date().toISOString(), log = () => {}, transactions = null }) {
  const narrowed = (actor) => !!actor && actor.admin !== true;
  // Who logged a tap, as the Activity log shows it: the sign-in's email when there is one (runtime data only).
  const emailOf = (actor) => {
    const e = actor && typeof actor.email === "string" ? actor.email.trim().slice(0, EMAIL_MAX) : "";
    return e ? { userEmail: e } : {};
  };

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
    const hit = all.find((p) => p.storeCode === storeCode);
    if (!hit) throw notFound("Pharmacy with store code", storeCode);
    return hit;
  }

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
    const pharmacy = await assertPharmacy(input.storeCode);
    const at = now();
    const day = sydneyDay(at);
    const key = keyOf(input.promoKind, input.itemId);
    const out = await store.transaction(async (tx) => {
      let snap;
      if (input.promoKind === "brandCampaign") {
        // In the same transaction, so a campaign removed at the same moment cannot gain a tap.
        const campaign = await tx.get("brandCampaigns", input.itemId);
        if (!campaign) throw notFound("Brand campaign", input.itemId);
        snap = { name: campaign.brand, detail: campaign.campaign, ...skuSnapshot(campaign) };
      } else {
        // The promotions featuring it, as they are named now; ids that are not promotions are dropped.
        const featured = [];
        for (const id of input.featuredIn) {
          const p = await tx.get("promotions", id);
          if (p) featured.push({ id, name: p.name, ...(p.promoId ? { promoId: p.promoId } : {}) });
        }
        if (!featured.length) throw bad("featuredIn names no promotion");
        input.featuredIn = featured;
        // A library service's SKU and category are head office's, read here; a hand-typed one has none.
        let sku = skuSnapshot();
        if (input.promoKind === "service") {
          const svc = await tx.get("services", input.itemId);
          if (svc) sku = skuSnapshot({ sku: svc.sku, category: svc.category });
        } else sku = input.detail || skuSnapshot();
        delete input.detail;
        snap = { name: input.name, featuredIn: featured.map(({ id, name }) => ({ id, name })), ...sku };
      }
      const stored = await tx.get("promoTapCounts", input.storeCode);
      // The Transaction API settings, read before the first write (a sale is published, item 44).
      const prep = transactions && input.kind === "sale" ? await transactions.prepare(tx) : null;
      const c = freshCounts(stored, input.storeCode, day);
      if (ITEM_KINDS.includes(input.promoKind) && !c.total[key]) {
        const items = Object.keys(c.total).filter((k) => /^(svc|pbrand):/.test(k)).length;
        if (items >= ITEMS_PER_STORE_MAX) throw new ApiError(409, "too-many-items", `This pharmacy already has counts for ${ITEMS_PER_STORE_MAX} services and brands`);
      }
      const id = `${input.storeCode}-${at.replace(/[^0-9]/g, "")}-${store.newId().slice(0, 8)}`;
      const weekStart = sydneyWeekStart(at);
      const group = recordGroupOf(input.promoKind, input.featuredIn, at);
      if (input.featuredIn) input.featuredIn = input.featuredIn.map(({ id: fid, name }) => ({ id: fid, name }));
      // The brand campaign's name as at the tap, and who logged it (their sign-in email, for the Activity log).
      const event = { ...input, ...(input.promoKind === "brandCampaign" ? { name: snap.name } : {}), at, userId: actor.uid, ...emailOf(actor), day, sku: snap.sku, rrp: snap.rrp, category: snap.category, ...(group ? { group } : {}) };
      // The streak: a counter document from before item 40 starts from its day maps, so a run in progress carries on.
      const streak = streakAfterTap(c.streak || (stored ? derivedStreak(stored, day) : null), day);
      bump(c.total, key, input.kind, 1);
      c.days[day] = c.days[day] || {};
      bump(c.days[day], key, input.kind, 1);
      c.streak = streak;
      const records = input.kind === "sale" ? recordSale(c, group, day, weekStart, 1) : [];
      const stacks = c.today.stacks[key] || { enquiry: [], sale: [] };
      stacks[input.kind] = [...(stacks[input.kind] || []), id].slice(-STACK_MAX);
      c.today.stacks[key] = stacks;
      c.names[key] = snap;
      c.updatedAt = at;
      // A sale: its publish status and, when it is to be sent, its outbox row, in this same transaction.
      const pub = prep ? transactions.forSale(prep, { id, ...event }, pharmacy.name || null, at) : null;
      if (pub) event.publish = pub.publish;
      if (pub && pub.row) tx.set("txOutbox", id, pub.row);
      tx.set("promoTaps", id, event);
      tx.set("promoTapCounts", input.storeCode, c);
      return { event: { id, ...event }, counts: countsFor(c, key, day, weekStart), records, streak: { days: streakDays(c.streak, day) } };
    });
    // A first attempt now, bounded; whatever is not sent yet is retried by the scheduled drain.
    if (transactions && out.event.publish && out.event.publish.status === "pending") {
      const r = await transactions.sendNow([out.event.id]);
      if (r) {
        const fresh = await store.get("promoTaps", out.event.id);
        if (fresh && fresh.publish) out.event.publish = fresh.publish;
      }
    }
    return out;
  }

  // The store's most recent tap of this kind for this item today, taken back. Works for an item no longer featured (or
  // a removed brand campaign) too, so a mis-tap just before a change can still be taken back. Nothing to undo: no-op.
  // The tap's event stays, marked undoneAt / undoneBy, and an undo event referencing it is added (item 43).
  async function undoLast(actor, body) {
    const input = tapInput(body, actor, { undo: true });
    assertStore(actor, input.storeCode);
    const at = now();
    const day = sydneyDay(at);
    const key = keyOf(input.promoKind, input.itemId);
    return store.transaction(async (tx) => {
      const doc = await tx.get("promoTapCounts", input.storeCode);
      const c = freshCounts(doc, input.storeCode, day);
      const stack = (c.today.stacks[key] || {})[input.kind] || [];
      if (!doc || !stack.length) return { undone: null, counts: countsFor(c, key, day, sydneyWeekStart(at)) };
      const id = stack[stack.length - 1];
      const event = await tx.get("promoTaps", id);
      // A sale being taken back: what the Transaction API side needs (read before the first write, item 44).
      const prep = transactions && event && input.kind === "sale" ? await transactions.prepare(tx) : null;
      const outboxRow = prep ? await tx.get("txOutbox", id) : null;
      c.today.stacks[key] = { enquiry: [], sale: [], ...c.today.stacks[key], [input.kind]: stack.slice(0, -1) };
      bump(c.total, key, input.kind, -1);
      c.days[day] = c.days[day] || {};
      bump(c.days[day], key, input.kind, -1);
      // The undone sale comes off its promotion's day and week (a record it set stays celebrated).
      if (event && event.group && input.kind === "sale") recordSale(c, event.group, day, sydneyWeekStart(at), -1);
      // Nothing left logged today: today no longer counts towards the streak.
      if (c.streak && c.streak.last === day && !anyOn(c, day)) {
        c.streak = c.streak.from === day ? null : { from: c.streak.from, last: addDays(day, -1) };
      }
      c.updatedAt = at;
      const undoId = `${input.storeCode}-${at.replace(/[^0-9]/g, "")}-${store.newId().slice(0, 8)}`;
      if (event) {
        // Never a RETURN: a pending sale is cancelled; a sent one is recorded as not corrected (or, with sendVoids on, a
        // void is queued).
        const fix = prep ? transactions.forUndo(prep, { id, ...event }, outboxRow, undoId, at) : {};
        tx.set("promoTaps", id, { ...event, undoneAt: at, undoneBy: actor.uid, undoId, ...(fix.salePublish ? { publish: fix.salePublish } : {}) });
        if (fix.deleteRow) tx.delete("txOutbox", id);
        if (fix.voidRow) tx.set("txOutbox", undoId, fix.voidRow);
        const copy = Object.fromEntries(["name", "featuredIn", "sku", "rrp", "category", "group"].filter((k) => event[k] !== undefined).map((k) => [k, event[k]]));
        tx.set("promoTaps", undoId, { storeCode: input.storeCode, promoKind: input.promoKind, itemId: input.itemId, ...copy, kind: "undo", undoes: id, undoneKind: input.kind, at, userId: actor.uid, ...emailOf(actor), day, ...(fix.undoPublish ? { publish: fix.undoPublish } : {}) });
      }
      tx.set("promoTapCounts", input.storeCode, c);
      return { undone: { id, ...input }, undoId: event ? undoId : null, counts: countsFor(c, key, day, sydneyWeekStart(at)) };
    });
  }

  // Totals per item: Today, This week (Monday to today) and To date, Sydney days. storeCode: one store, or "all" (or
  // none) for every store the caller may see: every store for HQ, their own for a store user. byStore: also each of
  // those stores' own rows with any activity to date.
  //   rows      every current brand campaign (zeros until tapped) and every removed one, service, brand and earlier
  //             promotion-level tap ("legacyPromotion") that has counts, under its name (and featuredIn) as at its
  //             last tap; with sku, rrp and category (item 42): a current brand campaign's as it is now, anything
  //             else's as at its last tap (null where there is none)
  //   summary   per promoKind, plus "pharmacy": services and brands together (the Pharmacy tiles; history excluded)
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
    const promotionById = new Map(promotions.map((p) => [p.id, p]));

    // The newest snapshot of an item across the stores read (the counter documents' updatedAt).
    const snapOf = (key) => {
      let best = null, when = "";
      for (const d of docs) {
        const s = (d.names || {})[key];
        if (s && (!best || String(d.updatedAt || "") > when)) { best = s; when = String(d.updatedAt || ""); }
      }
      return best || {};
    };
    const rows = new Map();
    for (const c of sortCampaigns(campaigns)) rows.set(keyOf("brandCampaign", c.id), { promoKind: "brandCampaign", itemId: c.id, name: c.brand, detail: c.campaign, removed: false, ...skuSnapshot(c) });
    const counted = [...new Set(docs.flatMap((d) => Object.keys(d.total || {})))].sort();
    for (const key of counted) {
      if (rows.has(key)) continue;
      const k = parseKey(key);
      if (!k) continue;
      const snap = snapOf(key);
      if (k.promoKind === "brandCampaign") rows.set(key, { ...k, name: snap.name || null, detail: snap.detail || null, removed: true, ...skuSnapshot(snap) });
      else if (k.promoKind === "legacyPromotion") {
        const p = promotionById.get(k.itemId);
        rows.set(key, { ...k, name: (p && p.name) || snap.name || null, detail: (p && p.promoId) || snap.detail || null, removed: !p });
      } else rows.set(key, { ...k, name: snap.name || null, featuredIn: Array.isArray(snap.featuredIn) ? snap.featuredIn : [], removed: false, ...skuSnapshot(snap) });
    }
    const periods = () => ({ today: zero(), week: zero(), toDate: zero() });
    const summary = { brandCampaign: periods(), service: periods(), brand: periods(), pharmacy: periods(), legacyPromotion: periods() };
    const out = [...rows.entries()].map(([key, row]) => {
      let t = periods();
      for (const d of docs) {
        const c = countsFor(d, key, today, weekStart);
        t = { today: add(t.today, c.today), week: add(t.week, c.week), toDate: add(t.toDate, c.toDate) };
      }
      for (const name of [row.promoKind, ITEM_KINDS.includes(row.promoKind) ? "pharmacy" : null]) {
        const s = name && summary[name];
        if (s) for (const p of ["today", "week", "toDate"]) s[p] = add(s[p], t[p]);
      }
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
    // documents already read above (HQ's Brand Campaigns page builds its Pharmacy services & brands table from it).
    // A service's or brand's name and featuredIn are that store's own, as at its last tap there.
    if (query.byStore) {
      result.byStore = [...docs]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((d) => ({
          storeCode: d.id,
          rows: [...rows.entries()]
            .map(([key, row]) => {
              const own = ITEM_KINDS.includes(row.promoKind) && (d.names || {})[key];
              const mine = own ? { name: own.name || row.name, featuredIn: Array.isArray(own.featuredIn) ? own.featuredIn : [], ...skuSnapshot(own) } : {};
              return { ...row, ...mine, ...countsFor(d, key, today, weekStart) };
            })
            .filter((r) => r.toDate.enquiry > 0 || r.toDate.sale > 0),
        }));
    }
    return result;
  }

  // Per-day series (the Results tab, REQUIREMENTS.md item 39): for one store or "all" (or none: every store the caller
  // may see; a store user only their own, and another store's code is refused as in totals), each item's enquiries or
  // sales (metric) per Sydney day from `from` to `to` (at most SERIES_MAX_DAYS days; default the last 14 days to
  // today) and per day of the previous range of the same length, aligned day for day. Read from the counter documents'
  // day maps, so days before keptFrom (older than DAYS_KEPT) read as 0.
  //   series    every current brand campaign (zeros until tapped), and every removed one, service and brand with an
  //             enquiry or sale in either range, under its name (and featuredIn) as at its last tap; earlier
  //             promotion-level taps (history) are left out
  //             with storeCount, how many of the stores read logged it in either range (HQ's Pharmacies column),
  //             and sku, rrp and category as in totals (the Results tables' SKU column)
  //   summary   enquiries and sales together for both ranges per promoKind, plus "pharmacy" (services and brands):
  //             the Results tiles
  async function series(actor, query = {}) {
    const at = now();
    const today = sydneyDay(at);
    const metric = query.metric === undefined || query.metric === null || query.metric === "" ? "sale" : String(query.metric);
    if (!TAP_KINDS.includes(metric)) throw bad(`metric must be one of ${TAP_KINDS.join(", ")}`);
    const to = dayParam(query.to, "to", today);
    if (to > today) throw bad("to cannot be after today");
    const from = dayParam(query.from, "from", addDays(to, -13));
    const span = daysBetween(from, to) + 1;
    if (span < 1) throw bad("from must not be after to");
    if (span > SERIES_MAX_DAYS) throw bad(`A range is at most ${SERIES_MAX_DAYS} days`);
    const days = Array.from({ length: span }, (_, i) => addDays(from, i));
    const previousDays = days.map((d) => addDays(d, -span));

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
    const campaigns = sortCampaigns(await store.list("brandCampaigns"));

    // One day's count for a key, summed across the stores read.
    const dayCount = (day, key, kind) => docs.reduce((n, d) => n + ((((d.days || {})[day] || {})[key] || {})[kind] || 0), 0);
    const snapOf = (key) => {
      let best = null, when = "";
      for (const d of docs) {
        const s = (d.names || {})[key];
        if (s && (!best || String(d.updatedAt || "") > when)) { best = s; when = String(d.updatedAt || ""); }
      }
      return best || {};
    };

    const rows = new Map();
    for (const c of campaigns) rows.set(keyOf("brandCampaign", c.id), { promoKind: "brandCampaign", itemId: c.id, name: c.brand, detail: c.campaign, removed: false, ...skuSnapshot(c) });
    const inRange = new Set();
    for (const d of docs) for (const day of [...days, ...previousDays]) for (const key of Object.keys((d.days || {})[day] || {})) inRange.add(key);
    for (const key of [...inRange].sort()) {
      if (rows.has(key)) continue;
      const k = parseKey(key);
      if (!k || k.promoKind === "legacyPromotion") continue;
      const snap = snapOf(key);
      if (k.promoKind === "brandCampaign") rows.set(key, { ...k, name: snap.name || null, detail: snap.detail || null, removed: true, ...skuSnapshot(snap) });
      else rows.set(key, { ...k, name: snap.name || null, featuredIn: Array.isArray(snap.featuredIn) ? snap.featuredIn : [], removed: false, ...skuSnapshot(snap) });
    }

    const both = () => ({ current: zero(), previous: zero() });
    const summary = { brandCampaign: both(), service: both(), brand: both(), pharmacy: both() };
    const out = [];
    for (const [key, row] of rows) {
      const current = days.map((d) => dayCount(d, key, metric));
      const previous = previousDays.map((d) => dayCount(d, key, metric));
      const sums = both();
      for (const kind of TAP_KINDS) {
        sums.current[kind] = days.reduce((n, d) => n + dayCount(d, key, kind), 0);
        sums.previous[kind] = previousDays.reduce((n, d) => n + dayCount(d, key, kind), 0);
      }
      const drop = row.removed || ITEM_KINDS.includes(row.promoKind);
      if (drop && !(sums.current.enquiry || sums.current.sale || sums.previous.enquiry || sums.previous.sale)) continue;
      for (const name of [row.promoKind, ITEM_KINDS.includes(row.promoKind) ? "pharmacy" : null]) {
        const s = name && summary[name];
        if (s) for (const p of ["current", "previous"]) s[p] = add(s[p], sums[p]);
      }
      // How many of the stores read logged it (an enquiry or a sale) in either range: Brand Campaigns' Pharmacies.
      const storeCount = docs.filter((d) => [...days, ...previousDays].some((day) => { const c = (((d.days || {})[day] || {})[key]) || {}; return (c.enquiry || 0) + (c.sale || 0) > 0; })).length;
      out.push({ ...row, current, previous, total: sums.current[metric], previousTotal: sums.previous[metric], storeCount });
    }
    return {
      storeCode: asked,
      stores: docs.map((d) => d.id).sort(),
      timeZone: TIME_ZONE,
      today,
      metric,
      from,
      to,
      previousFrom: previousDays[0],
      previousTo: previousDays[previousDays.length - 1],
      keptFrom: addDays(today, -(DAYS_KEPT - 1)),
      days,
      previousDays,
      series: out,
      summary,
    };
  }

  // The Activity log (HQ's Brand Campaigns → Activity log, REQUIREMENTS.md item 43). Administrators only. Every
  // enquiry, sale and undo event (an undo is its own row, referencing the tap it took back, which stays), newest first:
  //   storeCode   one store code, or "all" (the default)
  //   from / to   Sydney days, YYYY-MM-DD; default the last 3 days to today; at most ACTIVITY_RANGE_MAX days
  //   event       all (default) | sale | enquiry | undo
  //   promo       all (default) | brandCampaigns | salesPromos | morning | afternoon (the tap's promotion group; a
  //               service only a cloned promotion featured has none and shows under all only)
  //   offset, limit   the page (limit 1-ACTIVITY_PAGE_MAX, default 25); all=1 returns every matching row (the export)
  // Each row: {id, at, date, time (Sydney "YYYY-MM-DD" and "HH:MM"), storeCode, pharmacy, event, undoes?, undone?,
  // promoKind, itemId, name, sku, category, promotion, group, loggedBy, publish?}. publish (item 44): a sale's (or an
// undo's) Transaction API status {status, reason?, code?, apiEventId?, duplicate?, attempts?, at?, op?}; none on an
// enquiry or on a sale logged before publishing existed. Reads the newest ACTIVITY_SCAN_MAX events at
  // most; past that, truncated is true.
  async function activity(actor, query = {}) {
    if (!actor || actor.admin !== true) throw forbidden("The Activity log is for administrators only");
    const at = now();
    const today = sydneyDay(at);
    const to = dayParam(query.to, "to", today);
    if (to > today) throw bad("to cannot be after today");
    const from = dayParam(query.from, "from", addDays(to, -2));
    const span = daysBetween(from, to) + 1;
    if (span < 1) throw bad("from must not be after to");
    if (span > ACTIVITY_RANGE_MAX) throw bad(`A range is at most ${ACTIVITY_RANGE_MAX} days`);
    const asked = query.storeCode === undefined || query.storeCode === null || query.storeCode === "" || String(query.storeCode).toLowerCase() === "all" ? null : String(query.storeCode).trim().toUpperCase();
    if (asked && !STORE_CODE_RE.test(asked)) throw bad("storeCode must be a store code or all");
    const event = query.event === undefined || query.event === null || query.event === "" ? "all" : String(query.event);
    if (!ACTIVITY_EVENTS.includes(event)) throw bad(`event must be one of ${ACTIVITY_EVENTS.join(", ")}`);
    const promo = query.promo === undefined || query.promo === null || query.promo === "" ? "all" : String(query.promo);
    if (promo !== "all" && !ACTIVITY_PROMOS[promo]) throw bad(`promo must be one of all, ${Object.keys(ACTIVITY_PROMOS).join(", ")}`);
    const all = ["1", "true"].includes(String(query.all || "").toLowerCase());
    const limit = query.limit === undefined || query.limit === null || query.limit === "" ? 25 : Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > ACTIVITY_PAGE_MAX) throw bad(`limit must be a whole number from 1 to ${ACTIVITY_PAGE_MAX}`);
    const offset = query.offset === undefined || query.offset === null || query.offset === "" ? 0 : Number(query.offset);
    if (!Number.isInteger(offset) || offset < 0) throw bad("offset must be a whole number from 0");

    const [events, pharmacies, campaigns, counts] = await Promise.all([
      store.list("promoTaps", { orderBy: "at", desc: true, limit: ACTIVITY_SCAN_MAX }),
      store.list("pharmacies"),
      store.list("brandCampaigns"),
      store.list("promoTapCounts"),
    ]);
    const pharmacyName = new Map(pharmacies.map((p) => [p.storeCode, p.name || null]));
    const campaignName = new Map(campaigns.map((c) => [c.id, c.brand]));
    const countsByStore = new Map(counts.map((c) => [c.id, c]));
    // A brand campaign tap from before names were kept on the event: the campaign's name now, else as at its last tap.
    const nameOf = (e) => {
      if (e.name) return e.name;
      if (e.promoKind === "brandCampaign") {
        const snap = ((countsByStore.get(e.storeCode) || {}).names || {})[keyOf("brandCampaign", e.itemId)];
        return campaignName.get(e.itemId) || (snap && snap.name) || null;
      }
      return null;
    };
    const promotionOf = (e) => {
      if (e.group && ACTIVITY_PROMOS[e.group]) return ACTIVITY_PROMOS[e.group];
      if (e.promoKind === "brandCampaign") return ACTIVITY_PROMOS.brandCampaigns;
      if (e.promoKind === "brand") return ACTIVITY_PROMOS.salesPromos;
      const f = Array.isArray(e.featuredIn) ? e.featuredIn.find((x) => x && x.name) : null;
      return f ? f.name : "Other promotion";
    };
    const groupOf = (e) => e.group || (e.promoKind === "brandCampaign" ? "brandCampaigns" : e.promoKind === "brand" ? "salesPromos" : null);
    const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const kindOk = (k) => ["enquiry", "sale", "undo"].includes(k);
    const publishView = (p) => Object.fromEntries(["status", "reason", "code", "apiEventId", "duplicate", "attempts", "at", "op", "nextAttemptAt"].filter((k) => p[k] !== undefined && p[k] !== null).map((k) => [k, p[k]]));
    const matched = [];
    for (const e of events) {
      if (!e || !kindOk(e.kind) || typeof e.at !== "string") continue;
      const day = sydneyDay(e.at);
      if (day < from || day > to) continue;
      if (asked && e.storeCode !== asked) continue;
      if (event !== "all" && e.kind !== event) continue;
      if (promo !== "all" && groupOf(e) !== promo) continue;
      matched.push(e);
    }
    matched.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : String(b.id).localeCompare(String(a.id))));
    const page = all ? matched : matched.slice(offset, offset + limit);
    const rows = page.map((e) => ({
      id: e.id,
      at: e.at,
      date: sydneyDay(e.at),
      time: timeFmt.format(new Date(e.at)),
      storeCode: e.storeCode,
      pharmacy: pharmacyName.get(e.storeCode) || null,
      event: e.kind,
      ...(e.kind === "undo" ? { undoes: e.undoes || null, undoneKind: e.undoneKind || null } : { undone: !!e.undoneAt }),
      promoKind: e.promoKind,
      itemId: e.itemId,
      name: nameOf(e),
      sku: e.sku || null,
      category: e.category || null,
      promotion: promotionOf(e),
      group: groupOf(e),
      loggedBy: e.userEmail || (e.userId ? `User ${String(e.userId).slice(0, 8)}` : null),
      ...(e.publish && typeof e.publish === "object" ? { publish: publishView(e.publish) } : {}),
    }));
    return {
      storeCode: asked,
      timeZone: TIME_ZONE,
      today,
      from,
      to,
      event,
      promo,
      total: matched.length,
      offset: all ? 0 : offset,
      limit: all ? matched.length : limit,
      truncated: events.length >= ACTIVITY_SCAN_MAX,
      rows,
    };
  }

  // One store's records and logging streak (the Results tab's Your records, item 40). A store user only their own
  // store; head office may read any (its own Results show neither). For each promotion in RECORD_GROUPS:
  //   bestDay / bestWeek   the best day and week (Monday to Sunday, Sydney) of sales, today and this week included
  //   today / week         sales today and this week
  //   recordThisWeek       a record (day or week) was set this week: the tile's trophy
  async function records(actor, query = {}) {
    const at = now();
    const today = sydneyDay(at);
    const weekStart = sydneyWeekStart(at);
    const asked = String(query.storeCode || "").trim().toUpperCase();
    if (!asked || !STORE_CODE_RE.test(asked)) throw bad("storeCode is required");
    assertStore(actor, asked);
    const doc = (await store.get("promoTapCounts", asked)) || null;
    const streak = doc ? doc.streak || derivedStreak(doc, today) : null;
    const out = RECORD_GROUPS.map((g) => {
      const r = rollRecord(((doc && doc.records) || {})[g.id], today, weekStart);
      return {
        group: g.id,
        name: g.name,
        today: r.day.n,
        week: r.week.n,
        bestDay: Math.max(r.bestDay.n, r.day.n),
        bestWeek: Math.max(r.bestWeek.n, r.week.n),
        recordThisWeek: !!(r.setOn && r.setOn >= weekStart),
      };
    });
    return {
      storeCode: asked,
      timeZone: TIME_ZONE,
      today,
      weekStart,
      streak: { days: streakDays(streak, today), from: streak && streakDays(streak, today) ? streak.from : null, loggedToday: !!(streak && streak.last === today) },
      records: out,
    };
  }

  return { listBrandCampaigns, getBrandCampaign, createBrandCampaign, updateBrandCampaign, deleteBrandCampaign, setThumbnail, removeThumbnail, logTap, undoLast, totals, series, records, activity };
}

module.exports = { createPromoPerformance, mergeCounts, normaliseBrandCampaign, imageSize, sydneyDay, sydneyWeekStart, sydneyHour, recordGroupOf, rollRecord, recordSale, streakAfterTap, streakDays, TIME_ZONE, THUMBNAIL, DAYS_KEPT, SERIES_MAX_DAYS, RECORD_GROUPS, ACTIVITY_RANGE_MAX, ACTIVITY_PAGE_MAX };
