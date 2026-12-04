"use strict";
// The walkthrough brand (REQUIREMENTS.md → "Walkthrough brand logo"; ticket
// uZLpuqwUUL1EsMjiglyQ): a company whose own corporate logo is not what its
// people or customers recognise can be given the consumer brand whose logos the
// guided walkthrough on personalisationhub.com shows for it instead (Yum! Brands
// shows KFC's, CP Group shows 7-Eleven's). Every other company is unchanged.
//
// Stored as a top-level field on both the Prospects (TAM) record and its lead,
// `walkthroughBrand` (null or absent when none), the same on each side:
//   { name (up to 80), website ("" or an http(s) address, up to 300),
//     logoRule (3, the Company logo standard), logoCheck {light, dark, icon}
//     (each slot's check as logo-standard.js / lead-enrich.js write it),
//     logoStatus {status, missing[], notes[], checkedAt}, logoLeads (candidate links),
//     copiedFrom {collection, id, name, at} | null (when "Use this company's logos" made the set),
//     sameAs [{collection, id, name}] (records in the TAM or Leads with the brand's name),
//     request {id, kind: "find", status: "queued", at, by} | null (an automatic capture,
//     queued by the MCP tools and run by the enrichment trigger), lastRun {status, message, at},
//     setAt, setByEmail }
// Top-level rather than inside the lead's `company`: the lead form, update_lead
// and the website ingest all rewrite `company` from a fixed key list.
//
// Pure: no Firestore, no network. Used by lead-ingest.js (the logo lookup),
// lead-enrich.js (capture), leads.js and prospects.js (the MCP tools).
const std = require("./logo-standard");

const LIMITS = { name: 80, website: 300 };
const STORED = "https://firebasestorage.googleapis.com/v0/b/backlog-tracker-e4ed2.firebasestorage.app/o/brand%2F";
const str = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n);

function normaliseWebsite(v) {
  const s = str(v, LIMITS.website + 20);
  if (!s) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!/\./.test(u.hostname)) return null;
    const out = u.href.replace(/\/$/, "");
    return out.length <= LIMITS.website ? out : null;
  } catch { return null; }
}

// What a person or an agent sends: a brand name, {name, website}, or null / "" /
// {name: ""} to remove it. -> {value: {name, website} | null, error}
function brandInput(v) {
  if (v == null || v === "" || v === false) return { value: null, error: "" };
  let name, website = "";
  if (typeof v === "string") name = v;
  else if (typeof v === "object" && !Array.isArray(v)) {
    const extra = Object.keys(v).filter((k) => k !== "name" && k !== "website");
    if (extra.length) return { value: null, error: `walkthroughBrand takes only name and website (not ${extra.join(", ")}).` };
    if (v.name != null && typeof v.name !== "string") return { value: null, error: "walkthroughBrand.name must be text." };
    if (v.website != null && typeof v.website !== "string") return { value: null, error: "walkthroughBrand.website must be text." };
    name = v.name; website = v.website;
  } else return { value: null, error: "walkthroughBrand is a brand name, {name, website}, or null to remove it." };
  const raw = String(name == null ? "" : name).replace(/\s+/g, " ").trim();
  if (!raw) return { value: null, error: "" };
  if (raw.length > LIMITS.name) return { value: null, error: `The walkthrough brand's name can be ${LIMITS.name} characters at most.` };
  if (/[<>]/.test(raw)) return { value: null, error: "The walkthrough brand's name can't contain < or >." };
  const site = normaliseWebsite(website);
  if (site === null) return { value: null, error: "The walkthrough brand's website must be a web address, e.g. https://www.kfc.com." };
  return { value: { name: raw, website: site }, error: "" };
}

// The stored field, tolerant of anything an older writer left out; null when none.
function brandOf(data) {
  const w = data && data.walkthroughBrand;
  if (!w || typeof w !== "object" || Array.isArray(w)) return null;
  const name = str(w.name, LIMITS.name);
  if (!name) return null;
  return { ...w, name, website: typeof w.website === "string" ? w.website : "" };
}
const sameBrandName = (a, b) => String(a || "").toLowerCase().replace(/[^a-z0-9]+/g, "") === String(b || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

// The logos a brand carries that meet the Company logo standard and are in the
// console's own storage (the same test lead-ingest.js applies to a company's).
function brandLogosOf(w) {
  const x = w && typeof w === "object" ? w : {};
  const checks = x.logoRule === std.RULE && x.logoCheck && typeof x.logoCheck === "object" ? x.logoCheck : {};
  const ok = (k) => { const c = checks[k]; return c && c.ok === true && typeof c.url === "string" && c.url.startsWith(STORED) ? c.url : ""; };
  const logos = { light: ok("light"), dark: ok("dark"), icon: ok("icon") };
  return { logos, lightSingle: Boolean(logos.light && checks.light.singleColour === true), any: Boolean(logos.light || logos.dark || logos.icon) };
}

// The brand's status as read back: complete, partial or missing, with notes.
function brandStatus(w) {
  if (!w) return null;
  if (w.logoRule === std.RULE && w.logoStatus && w.logoStatus.status) {
    return { status: w.logoStatus.status, missing: Array.isArray(w.logoStatus.missing) ? w.logoStatus.missing : [], notes: Array.isArray(w.logoStatus.notes) ? w.logoStatus.notes : [] };
  }
  return { status: "missing", missing: [...std.SLOTS], notes: ["No logos captured for this brand yet."] };
}

const iso = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : v instanceof Date ? v.toISOString() : (typeof v === "string" ? v : null));
// What the MCP tools return (get_lead, list_prospects, update_lead, upsert_prospects): null when none.
function brandView(data) {
  const w = brandOf(data);
  if (!w) return null;
  const got = brandLogosOf(w);
  const checks = w.logoRule === std.RULE && w.logoCheck && typeof w.logoCheck === "object" ? w.logoCheck : {};
  const req = w.request && typeof w.request === "object" ? w.request : null;
  return {
    name: w.name,
    website: w.website || null,
    logos: got.logos,
    logoSources: Object.fromEntries(std.SLOTS.filter((k) => got.logos[k]).map((k) => [k, { source: checks[k].source || null, capturedAt: iso(checks[k].capturedAt) }])),
    logoStatus: brandStatus(w),
    usedInWalkthrough: got.any,
    copiedFrom: w.copiedFrom && typeof w.copiedFrom === "object" ? { collection: w.copiedFrom.collection || null, id: w.copiedFrom.id || null, name: w.copiedFrom.name || null, at: iso(w.copiedFrom.at) } : null,
    capture: req && (req.status === "queued" || req.status === "running") ? "pending" : (w.lastRun && w.lastRun.status) || null,
    captureMessage: w.lastRun && w.lastRun.message ? String(w.lastRun.message) : null,
    setAt: iso(w.setAt),
    setBy: w.setByEmail || null,
  };
}

// A newly named brand (or a renamed one): no logos yet, so the company's own
// are used until one of the brand's passes the standard.
function freshBrand(input, by, at, request) {
  return {
    name: input.name, website: input.website || "",
    logoRule: std.RULE, logoCheck: {}, logoStatus: { status: "missing", missing: [...std.SLOTS], notes: ["No logos captured for this brand yet."], checkedAt: null },
    logoLeads: null, copiedFrom: null, sameAs: [], request: request || null, lastRun: null,
    setAt: at, setByEmail: str(by, 200),
  };
}

// What an MCP write does to the stored field: {value (the new field, null to
// remove), changed (false when nothing differs), queue (a capture is needed)}.
function planBrandWrite(current, input, by, at, requestId) {
  const cur = current && current.name ? current : null;
  if (!input) return { value: null, changed: Boolean(cur), queue: false };
  if (cur && sameBrandName(cur.name, input.name)) {
    const site = input.website || cur.website || "";
    if (site === (cur.website || "") && cur.name === input.name) return { value: cur, changed: false, queue: false };
    // Same brand: keep its logos, take the new spelling or website. A capture is
    // queued only when it has no logo yet and now has a website to look at.
    const queue = !brandLogosOf(cur).any && Boolean(input.website && input.website !== cur.website);
    return { value: { ...cur, name: input.name, website: site, ...(queue ? { request: { id: requestId, kind: "find", status: "queued", at, by: str(by, 200) } } : {}) }, changed: true, queue };
  }
  return { value: freshBrand(input, by, at, { id: requestId, kind: "find", status: "queued", at, by: str(by, 200) }), changed: true, queue: true };
}

// A brand named like the company itself is refused (its own logos are used
// already), on the board and over MCP alike. -> "" or the reason.
const OWN_BRAND_ERROR = "The walkthrough brand is a different brand from the company itself; its own logos are used already.";
const ownBrandError = (value, companyName) => (value && value.name && companyName && sameBrandName(value.name, companyName) ? OWN_BRAND_ERROR : "");

module.exports = { LIMITS, STORED, brandInput, brandOf, brandLogosOf, brandStatus, brandView, freshBrand, planBrandWrite, sameBrandName, normaliseWebsite, ownBrandError, OWN_BRAND_ERROR };
