"use strict";

// SKU, RRP and category (REQUIREMENTS.md item 42): every brand and service staff can log against has exactly one SKU,
// so a logged sale can be matched to campaign data. One SKU per brand campaign, per Sales Promos brand and per library
// service, never a list.
//
//   Brand campaigns and pharmacy brands   sku (optional, upper-cased, letters, digits, ".", "_" and "-", at most 40,
//                                          not starting PHS-), rrp (optional, a dollar amount, 2 dp) and category
//                                          (one of CATEGORIES, blank = Uncategorised)
//   Library services                      our own internal SKU, PHS- plus a short code (PHS-FLU-VACC), set by head
//                                          office when the service is created (made from its label when none is given)
//                                          and never changed afterwards, so renaming a service keeps it
//
// The admin editor keeps the same list in admin/js/model.js (CATEGORIES); test/admin-model.test.mjs checks they match.

const { bad } = require("./validate");

const CATEGORIES = Object.freeze(["Antifungals", "Sun care", "Skincare", "Vitamins", "Oral care", "Cough and cold", "Pain relief", "Uncategorised"]);
const SKU_MAX = 40;
const SKU_RE = /^[A-Z0-9][A-Z0-9._-]*$/;
const SERVICE_SKU_MAX = 32;
const SERVICE_SKU_RE = /^PHS-[A-Z0-9]+(-[A-Z0-9]+)*$/;
const RRP_MAX = 100000;

/** A brand's SKU: '' when none, else trimmed and upper-cased. PHS- is kept for our own service SKUs. */
function normaliseSku(value, field = "sku") {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw bad(`${field} must be text`);
  const v = value.trim().toUpperCase();
  if (!v) return "";
  if (v.length > SKU_MAX) throw bad(`${field} must be at most ${SKU_MAX} characters`);
  if (!SKU_RE.test(v)) throw bad(`${field} must be letters, digits, ".", "_" and "-" only, with no spaces`);
  if (v.startsWith("PHS-")) throw bad(`${field} cannot start with PHS-: that prefix is kept for our own service SKUs`);
  return v;
}

/** An RRP: null when none, else a dollar amount rounded to cents (more than 0, at most RRP_MAX). "$19.99" is accepted. */
function normaliseRrp(value, field = "rrp") {
  if (value === undefined || value === null || value === "") return null;
  let n = value;
  if (typeof n === "string") {
    const t = n.trim().replace(/^\$/, "").trim();
    if (!t) return null;
    if (!/^\d+(\.\d+)?$/.test(t)) throw bad(`${field} must be a dollar amount, like 19.99`);
    n = Number(t);
  }
  if (typeof n !== "number" || !Number.isFinite(n)) throw bad(`${field} must be a dollar amount, like 19.99`);
  const cents = Math.round(n * 100) / 100;
  if (!(cents > 0) || cents > RRP_MAX) throw bad(`${field} must be more than 0 and at most ${RRP_MAX}`);
  return cents;
}

/** A category: '' when none, else one of CATEGORIES (matched without regard to case). */
function normaliseCategory(value, field = "category") {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw bad(`${field} must be text`);
  const v = value.trim();
  if (!v) return "";
  const hit = CATEGORIES.find((c) => c.toLowerCase() === v.toLowerCase());
  if (!hit) throw bad(`${field} must be one of ${CATEGORIES.join(", ")}`);
  return hit;
}

/** A service SKU given by an administrator: checked, upper-cased. */
function normaliseServiceSku(value, field = "sku") {
  if (typeof value !== "string") throw bad(`${field} must be text`);
  const v = value.trim().toUpperCase();
  if (v.length > SERVICE_SKU_MAX || !SERVICE_SKU_RE.test(v)) throw bad(`${field} must be PHS- and a short code of letters and digits in hyphenated parts, at most ${SERVICE_SKU_MAX} characters (e.g. PHS-FLU-VACC)`);
  return v;
}

/** A service SKU made from its label: "Flu vaccine" → PHS-FLU-VACCINE; `taken` (a Set) adds -2, -3 … on a clash. */
function serviceSkuFromLabel(label, taken = new Set()) {
  const code = String(label || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SERVICE_SKU_MAX - 7)
    .replace(/-+$/g, "") || "SERVICE";
  const base = `PHS-${code}`;
  if (!taken.has(base)) return base;
  for (let i = 2; ; i += 1) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** The SKU, RRP and category kept with a tap (and as at its last tap on the counters): nulls where there is none. */
function skuSnapshot({ sku, rrp, category } = {}) {
  return { sku: sku || null, rrp: typeof rrp === "number" && Number.isFinite(rrp) ? rrp : null, category: category || null };
}

/** The same from values a browser sent (a pharmacy's own brand): anything that does not check out is dropped, so a
 *  tap is never refused over it. */
function lenientSnapshot(body = {}) {
  const tryIt = (fn, v) => { try { return fn(v); } catch { return null; } };
  return skuSnapshot({ sku: tryIt(normaliseSku, body.sku), rrp: tryIt(normaliseRrp, body.rrp), category: tryIt(normaliseCategory, body.category) });
}

module.exports = {
  CATEGORIES,
  SKU_MAX,
  SERVICE_SKU_MAX,
  SERVICE_SKU_RE,
  normaliseSku,
  normaliseRrp,
  normaliseCategory,
  normaliseServiceSku,
  serviceSkuFromLabel,
  skuSnapshot,
  lenientSnapshot,
};
