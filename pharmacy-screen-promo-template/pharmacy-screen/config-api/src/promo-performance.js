"use strict";

// The stored history of Promo Performance, read only (README.md → "Logged history"; REQUIREMENTS.md item 47).
//
// Until 28 Dec 2026 store staff logged enquiries and sales here by hand and head office managed brand campaigns here.
// The Transaction API now monitors performance, so nothing is written any more: the write routes answer 410
// (src/api.js → RETIRED) and the editor reads none of this. What was logged stays in the store, untouched, and an
// administrator (or a store user, for their own store) can still read it over the API:
//
//   Brand campaigns   head office's partner-brand campaigns as they were last saved
//   Totals            enquiries and sales per item for Today, This week (from Monday) and Totals to date,
//                     Australia/Sydney days, for one store or all stores
//   Series            per-day enquiries or sales per item over a range of up to 28 Sydney days and the previous range
//   Records           per store, each promotion's best day and best week of sales, and the logging streak
//   Activity          every tap and undo event across the stores, newest first, filtered and paged, with each sale's
//                     Transaction API publish status (administrators only): how a sale that was still waiting in the
//                     outbox when logging ended was settled is read here
//
// Storage, on the same five-method store contract as everything else (no queries). Never deleted by the API:
//   brandCampaigns/{id}             the campaign records
//   promoTaps/{eventId}             one document per tap or undo (a tap marked undoneAt counts for nothing). Its
//                                   publish status is the one field still written, by the outbox drain
//                                   (src/transaction-api.js)
//   promoTapCounts/{storeCode}      one counter document per store: total (to date), days (the last DAYS_KEPT Sydney
//                                   days with taps), today's undo stacks as they last were, each item's name (and, for
//                                   a service or brand, the promotions featuring it) as at its last tap, records and
//                                   streak ({from, last} Sydney days)
// Counter keys are "<prefix>:<itemId>": "brand:" a brand campaign, "svc:" a service, "pbrand:" a pharmacy brand and
// "own:" a promotion-level tap from before item 38. The seed's store code move (../seed/seed.js) uses mergeCounts.
// A store user is held to their own store codes (actor.stores) here, whatever the browser sends.

const { ApiError, bad } = require("./validate");
const { skuSnapshot } = require("./sku");

const TIME_ZONE = "Australia/Sydney";
// A series is at most 28 days, with the previous 28 days to compare it with.
const DAYS_KEPT = 56;
const SERIES_MAX_DAYS = DAYS_KEPT / 2;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const STACK_MAX = 500; // tap ids in an undo stack, per item, kind and day
// promoKind (the API's name) → counter key prefix, and back. "own" is history only: read, never written.
const PREFIX = { brandCampaign: "brand", service: "svc", brand: "pbrand" };
const KIND_OF_PREFIX = { brand: "brandCampaign", svc: "service", pbrand: "brand", own: "legacyPromotion" };
const ITEM_KINDS = ["service", "brand"]; // what a pharmacy's own promotions promote
const TAP_KINDS = ["enquiry", "sale"];
const STORE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,31}$/;
// The Activity log (item 43): events per page, the longest custom range and how many events one request reads at most
// (newest first; past it the answer says truncated).
const ACTIVITY_PAGE_MAX = 200;
const ACTIVITY_RANGE_MAX = 92;
const ACTIVITY_SCAN_MAX = 50000;
const ACTIVITY_EVENTS = ["all", "sale", "enquiry", "undo"];
// Campaign or promotion: a tap's record group and the label the log shows for it.
const ACTIVITY_PROMOS = { brandCampaigns: "Brand campaigns", salesPromos: "Sales Promos", morning: "Morning", afternoon: "Afternoon" };
// Records are kept per promotion (item 40), in this order: brand campaigns, Sales Promos (its brands), Morning and
// Afternoon (their services). A service featured in both counts towards whichever runs at the tap: Morning before
// 12:00 Sydney time, Afternoon from 12:00. A service only a clone of them features counts towards neither.
const RECORD_GROUPS = [
  { id: "brandCampaigns", name: "Brand campaigns" },
  { id: "salesPromos", name: "Sales Promos" },
  { id: "morning", name: "Morning" },
  { id: "afternoon", name: "Afternoon" },
];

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

// The Monday (Sydney) of the week holding this instant.
function sydneyWeekStart(iso) {
  return addDays(sydneyDay(iso), -WEEKDAYS.indexOf(weekdayFmt.format(new Date(iso))));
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

// ── records and streak (item 40) ────────────────────────────────────────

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

function createPromoPerformance({ store, now = () => new Date().toISOString() }) {
  const narrowed = (actor) => !!actor && actor.admin !== true;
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

  function assertStore(actor, storeCode) {
    // Same answer for another store as for one that does not exist, so codes cannot be probed.
    if (narrowed(actor) && !(actor.stores || []).includes(storeCode)) throw forbidden("This pharmacy is not one of yours");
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

  // Totals per item: Today, This week (Monday to today) and To date, Sydney days. storeCode: one store, or "all" (or
  // none) for every store the caller may see: every store for HQ, their own for a store user. byStore: also each of
  // those stores' own rows with any activity to date.
  //   rows      every current brand campaign (zeros until tapped) and every removed one, service, brand and earlier
  //             promotion-level tap ("legacyPromotion") that has counts, under its name (and featuredIn) as at its
  //             last tap; with sku, rrp and category (item 42): a current brand campaign's as it is now, anything
  //             else's as at its last tap (null where there is none)
  //   summary   per promoKind, plus "pharmacy": services and brands together (promotion-level history excluded)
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
    // documents already read above.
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

  // Per-day series (REQUIREMENTS.md item 39): for one store or "all" (or none: every store the caller
  // may see; a store user only their own, and another store's code is refused as in totals), each item's enquiries or
  // sales (metric) per Sydney day from `from` to `to` (at most SERIES_MAX_DAYS days; default the last 14 days to
  // today) and per day of the previous range of the same length, aligned day for day. Read from the counter documents'
  // day maps, so days before keptFrom (older than DAYS_KEPT) read as 0.
  //   series    every current brand campaign (zeros until tapped), and every removed one, service and brand with an
  //             enquiry or sale in either range, under its name (and featuredIn) as at its last tap; earlier
  //             promotion-level taps (history) are left out
  //             with storeCount, how many of the stores read logged it in either range,
  //             and sku, rrp and category as in totals
  //   summary   enquiries and sales together for both ranges per promoKind, plus "pharmacy" (services and brands)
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

  // The Activity log (REQUIREMENTS.md item 43). Administrators only. Every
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

  // One store's records and logging streak (item 40). A store user only their own store; head office
  // may read any. For each promotion in RECORD_GROUPS:
  //   bestDay / bestWeek   the best day and week (Monday to Sunday, Sydney) of sales, today and this week included
  //   today / week         sales today and this week
  //   recordThisWeek       a record (day or week) was set this week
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

  return { listBrandCampaigns, getBrandCampaign, totals, series, records, activity };
}

module.exports = {
  createPromoPerformance, mergeCounts, sydneyDay, sydneyWeekStart, addDays, emptyCounts, keyOf, zero, rollRecord, anyOn, derivedStreak, streakDays,
  TIME_ZONE, DAYS_KEPT, STACK_MAX, SERIES_MAX_DAYS, RECORD_GROUPS, ACTIVITY_RANGE_MAX, ACTIVITY_PAGE_MAX,
};
