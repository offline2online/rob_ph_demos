"use strict";

// Test support only: nothing in src/ may require this file. What the config API wrote for an enquiry, a sale and an undo
// until 28 Dec 2026, when staff stopped logging by hand (REQUIREMENTS.md item 47): the tap events, the per-store
// counters with their records and streak, and the Transaction API outbox rows, exactly as a live store has them. The
// code is the last release's, moved here from src/promo-performance.js and src/transaction-api.js, so the tests of what
// is left (reading the stored history, draining the outbox, the seed's store code move) run on the real shapes.
//
//   const legacy = createLegacyWrites({ store, now });
//   legacy.logTap(actor, body)     {event, counts, records, streak}; with a Transaction API token saved, a sale also gets
//                                  its outbox row, left pending
//   legacy.undoLast(actor, body)
//   legacy.addCampaign(fields)     a stored brand campaign

const { ApiError, bad } = require("../src/validate");
const { normaliseSku, normaliseRrp, normaliseCategory, skuSnapshot } = require("../src/sku");
const {
  sydneyDay, sydneyWeekStart, addDays, emptyCounts, keyOf, zero, rollRecord, anyOn, derivedStreak, streakDays, DAYS_KEPT, STACK_MAX, RECORD_GROUPS, TIME_ZONE,
} = require("../src/promo-performance");

const PROMO_KINDS = ["brandCampaign", "service", "brand"];
const ITEM_KINDS = ["service", "brand"];
const TAP_KINDS = ["enquiry", "sale"];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ITEM_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const ITEM_NAME_MAX = 80;
const FEATURED_MAX = 12;
const ITEMS_PER_STORE_MAX = 300;
const STORE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,31}$/;
const EMAIL_MAX = 254;
const NOON = 12;

const notFound = (what, id) => new ApiError(404, "not-found", `${what} ${id} does not exist`);
const add = (a, b) => ({ enquiry: a.enquiry + (b.enquiry || 0), sale: a.sale + (b.sale || 0) });

const hourFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", hourCycle: "h23" });
// The hour (0-23) of an instant, in Sydney.
function sydneyHour(iso) {
  return Number(hourFmt.format(new Date(iso))) % 24;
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

// ── what is sent ─────────────────────────────────────────────────────────

/** A logged sale (the tap event, with its id) → the Transaction API's transaction. storeName: the pharmacy's name. */
function buildTransaction(event, storeName) {
  const when = sydneyIso(event.at);
  const item = { item_type: "SALE", sku: event.sku, quantity: 1, offer_price_minor_units: 0 };
  if (event.name) item.name = String(event.name).slice(0, 200);
  if (typeof event.rrp === "number" && Number.isFinite(event.rrp) && event.rrp > 0) item.rrp_price_minor_units = Math.round(event.rrp * 100);
  const totals = { subtotal_minor_units: 0, tax_minor_units: 0, total_minor_units: 0 };
  return {
    transaction_id: event.id,
    store_code: event.storeCode,
    ...(storeName ? { store_name: String(storeName).slice(0, 200) } : {}),
    timestamp: when,
    transaction_at: when,
    currency_code: "AUD",
    items: [item],
    ...totals,
    totals: { ...totals },
  };
}

// ── time ──────────────────────────────────────────────────────────────────

const partsFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** An instant as ISO 8601 with the Australia/Sydney offset: "2026-12-05T10:30:00.123+11:00". */
function sydneyIso(at) {
  const d = new Date(at);
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  const ms = d.getTime();
  const localAsUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  const offsetMin = Math.round((localAsUtc - Math.floor(ms / 1000) * 1000) / 60000);
  const sign = offsetMin < 0 ? "-" : "+";
  const abs = Math.abs(offsetMin);
  const off = `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return `${p.year}-${p.month}-${p.day}T${String(+p.hour % 24).padStart(2, "0")}:${p.minute}:${p.second}.${String(ms % 1000).padStart(3, "0")}${off}`;
}


/** The same from values a browser sent (a pharmacy's own brand): anything that does not check out is dropped, so a
 *  tap is never refused over it. */
function lenientSnapshot(body = {}) {
  const tryIt = (fn, v) => { try { return fn(v); } catch { return null; } };
  return skuSnapshot({ sku: tryIt(normaliseSku, body.sku), rrp: tryIt(normaliseRrp, body.rrp), category: tryIt(normaliseCategory, body.category) });
}

function createLegacyWrites({ store, now = () => new Date().toISOString() }) {
  // Who logged a tap, as the Activity log shows it: the sign-in's email when there is one (runtime data only).
  const emailOf = (actor) => {
    const e = actor && typeof actor.email === "string" ? actor.email.trim().slice(0, EMAIL_MAX) : "";
    return e ? { userEmail: e } : {};
  };


  async function addCampaign(fields) {
    const at = now();
    const rec = { campaign: "", thumbnailLabel: "", thumbnailHeadline: "", sku: "", rrp: null, category: "", sortOrder: 0, thumbnail: null, version: 1, createdAt: at, createdBy: "ph-hq-1", updatedAt: at, updatedBy: "ph-hq-1", ...fields };
    const id = store.newId();
    await store.transaction(async (tx) => { tx.set("brandCampaigns", id, rec); });
    return { id, ...rec };
  }

  function assertStore(actor, storeCode) {
    if (actor.admin !== true && !(actor.stores || []).includes(storeCode)) throw new ApiError(403, "forbidden", "This pharmacy is not one of yours");
  }

  async function assertPharmacy(storeCode) {
    const hit = (await store.list("pharmacies")).find((p) => p.storeCode === storeCode);
    if (!hit) throw notFound("Pharmacy with store code", storeCode);
    return hit;
  }

  function countsFor(c, key, today, weekStart) {
    let week = zero();
    for (const [d, m] of Object.entries(c.days || {})) if (d >= weekStart && d <= today && m[key]) week = add(week, m[key]);
    return { today: add(zero(), ((c.days || {})[today] || {})[key] || {}), week, toDate: add(zero(), (c.total || {})[key] || {}) };
  }

  /** Reads what a tap or undo needs to know (call before the transaction's first write). */
  async function prepare(tx) {
    const doc = await tx.get("settings", "transactionApi");
    return { configured: !!(doc && doc.token && true), sendVoids: !!(doc && doc.sendVoids) };
  }

  /**
   * A logged sale's publish state and outbox row: {publish, row | null}. Pure: the caller writes both in the tap's
   * transaction. Enquiries are never sent (null).
   */
  function forSale(prep, event, storeName, at) {
    if (!event || event.kind !== "sale") return null;
    if (!prep || !prep.configured) return { publish: { status: "off", at }, row: null };
    if (!event.sku) return { publish: { status: "skipped", reason: "No SKU: this sale cannot be matched, so it is not sent", at }, row: null };
    const row = { op: "sale", eventId: event.id, transaction: buildTransaction(event, storeName), attempts: 0, nextAttemptAt: at, leaseUntil: null, createdAt: at, lastError: null };
    return { publish: { status: "pending", attempts: 0, at }, row };
  }

  /**
   * An undo of `sale` (the tap event being taken back, with its id) → what changes: {salePublish?, undoPublish?,
   * deleteRow?, voidRow?}. outboxRow: the sale's txOutbox row, if still there. Never a RETURN.
   */
  function forUndo(prep, sale, outboxRow, undoId, at) {
    if (!sale || sale.kind !== "sale") return {};
    const p = sale.publish || null;
    if (outboxRow && p && p.status === "pending") {
      return { deleteRow: true, salePublish: { ...p, status: "cancelled", reason: "Undone before it was sent, so it was never published", at } };
    }
    if (p && p.status === "sent") {
      if (prep && prep.sendVoids && prep.configured) {
        const voidRow = { op: "void", eventId: undoId, void: { transaction_id: sale.id, store_code: sale.storeCode, voided_at: sydneyIso(at), reason: "STAFF_UNDO" }, attempts: 0, nextAttemptAt: at, leaseUntil: null, createdAt: at, lastError: null };
        return { voidRow, undoPublish: { status: "pending", op: "void", attempts: 0, at } };
      }
      return { undoPublish: { status: "not-corrected", reason: "The sale was already sent. The Transaction API has no voids yet, so it is not corrected there.", at } };
    }
    return {};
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
      const prep = input.kind === "sale" ? await prepare(tx) : null;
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
      const pub = prep ? forSale(prep, { id, ...event }, pharmacy.name || null, at) : null;
      if (pub) event.publish = pub.publish;
      if (pub && pub.row) tx.set("txOutbox", id, pub.row);
      tx.set("promoTaps", id, event);
      tx.set("promoTapCounts", input.storeCode, c);
      return { event: { id, ...event }, counts: countsFor(c, key, day, weekStart), records, streak: { days: streakDays(c.streak, day) } };
    });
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
      const prep = event && input.kind === "sale" ? await prepare(tx) : null;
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
        const fix = prep ? forUndo(prep, { id, ...event }, outboxRow, undoId, at) : {};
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

  return { logTap, undoLast, addCampaign };
}

module.exports = { createLegacyWrites };
