"use strict";

// Input validation for the config API. Every write goes through one of the
// normalise* functions below: they take the merged record (stored fields
// overlaid with the request's fields), check it, and return a clean copy
// holding only the fields this entity has. Anything else in the request is
// dropped, so a client can never smuggle an extra field into the store or,
// from there, into the public screen config.

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

const bad = (message, details) => new ApiError(400, "invalid-request", message, details);
const { SECTION_IDS } = require("./inherit");
const { TYPE_IDS, DEFAULT_TYPE, defaultAvailableTo } = require("./business-types");
const { RESERVED_CODES } = require("./builtins");

const STORE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,31}$/;
const PROMO_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
// Plays each location's own local promo (src/own-templates.js, js/own-templates.js), so no promotion can have it.
const LOCAL_PROMO_ID = "local-promo";
const COLOUR_RE = /^#[0-9a-fA-F]{6}$/;
const TEMPLATE_KINDS = ["promotion-scenes", "opening-hours"];
const ORIENTATIONS = ["portrait", "landscape"];

const LIMITS = {
  name: 120,
  html: 100 * 1024,
  css: 100 * 1024,
  content: 200 * 1024, // one pharmacy's content for one promotion, as JSON
  serviceText: 400,
  offeredBy: 500,
  depth: 12,
  tokens: 50, // hand-set token values per pharmacy
  tokenValue: 200,
};

// Token values a pharmacy sets by hand (Admin → Settings → Tokens): names as js/tokens.js isSettableToken() —
// letters, digits and underscores, starting with a letter, never one of the template slots the render engine
// fills with layout (js/tokens.js SLOT_TOKENS; test/tokens.test.mjs checks the two lists agree).
const TOKEN_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
// Data tokens filled live, never set by hand (js/tokens.js LIVE_TOKENS): ${StoreName} is the store name and
// ${CloseTime} / ${OpenTime} are today's hours. A value stored for one before that rule is dropped on the next save.
const LIVE_TOKENS = Object.freeze(["StoreName", "CloseTime", "OpenTime"]);
const SLOT_TOKENS = Object.freeze(["Logo", "Headline", "AccentLine", "Content", "Icon", "ServiceLabel", "Line1", "Line2", "Tiles", "Footer", "OpenToday", "Chevron", "ViewBox", "EdgePath", "HoursCard", "HolidayNote", "ContactLine", "Decor"]);

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}

function str(value, field, { max = LIMITS.name, required = true, allowEmpty = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw bad(`${field} is required`);
    return "";
  }
  if (typeof value !== "string") throw bad(`${field} must be a string`);
  const v = value.trim();
  if (!v && !allowEmpty && required) throw bad(`${field} must not be empty`);
  if (v.length > max) throw bad(`${field} is longer than ${max} characters`);
  return v;
}

// Script-bearing markup is refused anywhere it could reach a public screen.
// Templates and copy are authored by admins, but they are rendered on
// unattended screens in shops, so one compromised admin account must not be
// able to run code there. The screen page also scopes and sanitises what it
// renders; this is the server-side half of that.
const TAG = /<[a-zA-Z/!][^"'>]*(?:(?:"[^"]*"?|'[^']*'?)[^"'>]*)*/g;
function hasEventHandler(text) {
  for (const tag of String(text).match(TAG) || []) {
    if (/[\s/"']on[a-z]+\s*=/i.test(tag)) return true;
  }
  return false;
}
const UNSAFE_MARKUP = [
  { re: /<\s*(script|iframe|object|embed|frame|frameset|base|meta|link)\b/i, why: "a <script>, <iframe>, <object>, <embed>, <frame>, <base>, <meta> or <link> element" },
  // Only inside a tag, so copy such as "Buy one = get one" is fine. A tag is
  // read the way a browser reads it: a ">" inside a quoted attribute value
  // does not end it (<img title=">" onerror=…> is one tag).
  { test: hasEventHandler, why: "an inline event handler (on…=)" },
  { re: /(javascript|vbscript)\s*:/i, why: "a javascript: or vbscript: URL" },
  { re: /data\s*:\s*text\/html/i, why: "a data:text/html URL" },
];
const UNSAFE_CSS = [
  { re: /<\s*\/\s*style/i, why: "a closing </style> tag" },
  { re: /@import/i, why: "@import" },
  { re: /expression\s*\(/i, why: "expression()" },
  { re: /(javascript|vbscript)\s*:/i, why: "a javascript: or vbscript: URL" },
  { re: /-moz-binding|behavior\s*:/i, why: "-moz-binding or behavior:" },
];

function assertSafe(text, field, rules) {
  for (const { re, test, why } of rules) {
    if (test ? test(text) : re.test(text)) throw bad(`${field} contains ${why}, which is not allowed`);
  }
}

function safeMarkup(value, field, max) {
  const v = str(value, field, { max, required: false, allowEmpty: true });
  assertSafe(v, field, UNSAFE_MARKUP);
  return v;
}

function safeCss(value, field, max) {
  const v = str(value, field, { max, required: false, allowEmpty: true });
  assertSafe(v, field, UNSAFE_CSS);
  return v;
}

// Pharmacy content is free-form JSON owned by the editor and the screen
// (scenes, greeting, open-today bar messages, opening-hours headlines…).
// The API does not fix its shape, so the editor can evolve without a back-end
// change; it bounds its size and depth, refuses unsafe markup in any string,
// and keeps only plain JSON values.
function safeJson(value, field, depth = 0) {
  if (depth > LIMITS.depth) throw bad(`${field} is nested too deeply`);
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw bad(`${field} must hold finite numbers only`);
    return value;
  }
  if (typeof value === "string") {
    assertSafe(value, field, UNSAFE_MARKUP);
    return value;
  }
  if (Array.isArray(value)) return value.map((v, i) => safeJson(v, `${field}[${i}]`, depth + 1));
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") throw bad(`${field} has a reserved key "${k}"`);
      out[k] = safeJson(v, `${field}.${k}`, depth + 1);
    }
    return out;
  }
  throw bad(`${field} must be JSON`);
}

// Head office's details of a location besides its name, colours and logo (src/details.js): {suburb, phone}. Blank values
// are dropped. Never published to a screen, which reads its store's own from Personalisation Hub. RETIRED_DETAILS were
// ones until 30 Dec 2026: ignored when sent, and what is stored (`stored`) is kept as it is.
const RETIRED_DETAILS = Object.freeze(["address", "state", "hours"]);
function normaliseDetails(value, stored) {
  const input = value === undefined || value === null ? {} : value;
  if (!isPlainObject(input)) throw bad("details must be an object");
  const text = (k, max) => str(input[k], k, { max, required: false, allowEmpty: true });
  const out = { suburb: text("suburb", 80), phone: text("phone", 40) };
  const kept = isPlainObject(stored) ? RETIRED_DETAILS.filter((k) => stored[k] !== undefined).map((k) => [k, stored[k]]) : [];
  return { ...Object.fromEntries(Object.entries(out).filter(([, v]) => v)), ...Object.fromEntries(kept) };
}

// `saved` {<field>: {at, by}} and `preview` (the location's own details): kept as the service wrote them (src/details.js),
// never from a request.
const keepWritten = (value) => (isPlainObject(value) && Object.keys(value).length ? value : null);

function normaliseStoreCode(value) {
  const v = str(value, "storeCode", { max: 32 }).toUpperCase();
  if (!STORE_CODE_RE.test(v)) throw bad("storeCode must be 2-32 characters: letters, digits and hyphens (e.g. VIC-MP-001)");
  return v;
}

function normalisePromoId(value) {
  const v = str(value, "promoId", { max: 40 }).toLowerCase();
  if (!PROMO_ID_RE.test(v)) throw bad("promoId must be 1-40 characters: lower-case letters, digits and hyphens (it is used as promo=<id> in the screen URL)");
  if (RESERVED_CODES.includes(v)) throw new ApiError(409, "reserved-promo-id", `Code ${v} is reserved, so choose another`);
  return v;
}

function colour(value, field) {
  const v = str(value, field, { max: 7 });
  if (!COLOUR_RE.test(v)) throw bad(`${field} must be a hex colour like #0a7d5a`);
  return v.toLowerCase();
}

// A stored media reference ({path, url, contentType}) is only ever written by
// the upload endpoints. Clients cannot set one through a normal update.
function keepMedia(stored) {
  if (!isPlainObject(stored) || typeof stored.path !== "string" || typeof stored.url !== "string") return null;
  return { path: stored.path, url: stored.url, contentType: String(stored.contentType || "") };
}

/** A business type id (src/business-types.js); blank or missing is Pharmacy. */
function normaliseBusinessType(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_TYPE;
  if (!TYPE_IDS.includes(value)) throw bad(`businessType must be one of ${TYPE_IDS.join(", ")}`);
  return value;
}

// `nameOptional`: a new location needs only its store code and business type (service.js createPharmacy).
function normalisePharmacy(input, stored = {}, { nameOptional = false } = {}) {
  if (!isPlainObject(input)) throw bad("Request body must be a JSON object");
  const merged = { ...stored, ...input };
  const coloursIn = isPlainObject(merged.colours) ? { ...(stored.colours || {}), ...merged.colours } : merged.colours;
  if (!isPlainObject(coloursIn)) throw bad("colours is required: {primary, accent}");
  const content = merged.content === undefined ? {} : merged.content;
  if (!isPlainObject(content)) throw bad("content must be an object keyed by promotion id");
  const cleanContent = {};
  for (const [promotionId, value] of Object.entries(content)) cleanContent[promotionId] = contentValue(value, `content.${promotionId}`);
  const detached = normaliseDetached(merged.detached);
  const tokens = normaliseTokens(merged.tokens);
  const details = normaliseDetails(merged.details, stored.details);
  const saved = keepWritten(stored.saved);
  const preview = keepWritten(stored.preview);
  const businessType = normaliseBusinessType(merged.businessType);
  // Never from a request body: only the service's setPromotionState writes it (it passes it as `stored`).
  const promotionStates = normalisePromotionStates(stored.promotionStates);
  const fallback = keepFallback(stored.fallback);
  return {
    storeCode: normaliseStoreCode(merged.storeCode),
    // Blank only where it was cleared (src/details.js); never sent blank here.
    name: str(merged.name, "name", nameOptional || (input.name === undefined && stored.storeCode) ? { required: false, allowEmpty: true } : {}),
    // Only when it is not a Pharmacy, so every record from before business types keeps its shape.
    ...(businessType === DEFAULT_TYPE ? {} : { businessType }),
    colours: { primary: colour(coloursIn.primary, "colours.primary"), accent: colour(coloursIn.accent, "colours.accent") },
    logo: keepMedia(stored.logo),
    content: cleanContent,
    // Only when the pharmacy manages a section itself, so a record that
    // inherits everything keeps its earlier shape.
    ...(Object.keys(detached).length ? { detached } : {}),
    // Only when the pharmacy sets a token by hand.
    ...(Object.keys(tokens).length ? { tokens } : {}),
    // Only once one is filled in: head office's, and the location's own for its previews (src/details.js).
    ...(Object.keys(details).length ? { details } : {}),
    ...(saved ? { saved } : {}),
    ...(preview ? { preview } : {}),
    // Only once the pharmacy has marked a promotion Active or Inactive (Promo Performance, the editor's switch).
    ...(Object.keys(promotionStates).length ? { promotionStates } : {}),
    // Its own Fallback copy, {beats: [{text}] x 3}, carried over from before the day templates; never from a request.
    ...(fallback ? { fallback } : {}),
  };
}

function keepFallback(value) {
  if (!isPlainObject(value) || !Array.isArray(value.beats) || !value.beats.length) return null;
  return { beats: value.beats.map((b) => ({ text: isPlainObject(b) && typeof b.text === "string" ? b.text : "" })) };
}

// {<promotion id>: {active, since, by}}: which of its own promotions a pharmacy says are running on its screens
// (Promo Performance, REQUIREMENTS.md item 37). A promotion with no entry is Active, unless it was created with
// startsInactive (a promotion an administrator adds after this shipped starts Inactive until the pharmacy switches it
// on). Nothing here is published to a screen: Personalisation Hub still schedules what plays.
const RESERVED_KEYS = ["__proto__", "constructor", "prototype"];
function normalisePromotionStates(value) {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) throw bad("promotionStates must be an object keyed by promotion id");
  const out = {};
  for (const [promotionId, st] of Object.entries(value)) {
    if (RESERVED_KEYS.includes(promotionId) || !/^[A-Za-z0-9_-]{1,64}$/.test(promotionId)) throw bad(`promotionStates has an invalid promotion id "${promotionId}"`);
    if (!isPlainObject(st) || typeof st.active !== "boolean") throw bad(`promotionStates.${promotionId}.active must be true or false`);
    out[promotionId] = {
      active: st.active,
      since: typeof st.since === "string" ? st.since.slice(0, 40) : null,
      by: typeof st.by === "string" ? st.by.slice(0, 128) : null,
    };
  }
  return out;
}

// {<token name>: text}: token values the pharmacy sets by hand. Blank values
// are dropped (the token then shows the store's data again).
function normaliseTokens(value) {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) throw bad("tokens must be an object keyed by token name");
  const out = {};
  for (const [name, text] of Object.entries(value)) {
    if (!TOKEN_NAME_RE.test(name)) throw bad(`tokens has an invalid token name "${name}" (letters, digits and underscores, starting with a letter)`);
    if (SLOT_TOKENS.includes(name)) throw bad(`tokens.${name} is a template slot and cannot be set by hand`);
    if (LIVE_TOKENS.includes(name)) continue;
    if (typeof text !== "string") throw bad(`tokens.${name} must be text`);
    const v = text.trim();
    if (v.length > LIMITS.tokenValue) throw bad(`tokens.${name} is longer than ${LIMITS.tokenValue} characters`);
    if (v) out[name] = v;
  }
  if (Object.keys(out).length > LIMITS.tokens) throw bad(`tokens holds more than ${LIMITS.tokens} values`);
  return out;
}

// The Sales Promos copy (content.sale, js/render.js saleCopy): the fields the
// screen reads are checked here, so a bad end date or offer never reaches a
// screen. Missing fields are fine (the screen fills them from its defaults).
const SALE_LIMITS = { brands: 6, brand: 30, text: 200 };
const SALE_DATE_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
function saleValue(sale, field) {
  if (sale === undefined) return;
  if (!isPlainObject(sale)) throw bad(`${field} must be an object`);
  for (const k of ["headline1", "headline2", "lead", "suffix", "caption", "panelLabel"]) {
    if (sale[k] !== undefined && (typeof sale[k] !== "string" || sale[k].length > SALE_LIMITS.text)) throw bad(`${field}.${k} must be text of at most ${SALE_LIMITS.text} characters`);
  }
  if (sale.brands !== undefined) {
    const b = sale.brands;
    if (!Array.isArray(b) || b.length < 1 || b.length > SALE_LIMITS.brands) throw bad(`${field}.brands must list 1 to ${SALE_LIMITS.brands} brands`);
    for (const x of b) if (typeof x !== "string" || x.length > SALE_LIMITS.brand) throw bad(`${field}.brands must be names of at most ${SALE_LIMITS.brand} characters`);
  }
  if (sale.value !== undefined && !(Number.isInteger(sale.value) && sale.value >= 1 && sale.value <= 99)) throw bad(`${field}.value must be a whole number from 1 to 99`);
  if (sale.endDate !== undefined) {
    const m = SALE_DATE_RE.exec(String(sale.endDate));
    const ok = typeof sale.endDate === "string" && m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDate() === +m[3];
    if (!ok) throw bad(`${field}.endDate must be a date, YYYY-MM-DD`);
  }
  for (const k of ["s1", "s2"]) {
    if (sale[k] !== undefined && sale[k] !== null && !(typeof sale[k] === "number" && sale[k] >= 1 && sale[k] <= 60)) throw bad(`${field}.${k} must be 1 to 60 seconds`);
  }
  // Each brand's SKU, RRP and category (item 42), keyed by the brand's item key (its name lower-cased, runs of other
  // characters as one hyphen: admin/js/model.js itemKey). One SKU per brand, never a list.
  if (sale.brandDetails !== undefined && sale.brandDetails !== null) {
    const d = sale.brandDetails;
    if (!isPlainObject(d)) throw bad(`${field}.brandDetails must be an object keyed by brand`);
    if (Object.keys(d).length > SALE_LIMITS.brands * 2) throw bad(`${field}.brandDetails holds more than ${SALE_LIMITS.brands * 2} brands`);
    const { normaliseSku, normaliseRrp, normaliseCategory } = require("./sku");
    for (const [k, v] of Object.entries(d)) {
      if (!/^[a-z0-9-]{1,60}$/.test(k)) throw bad(`${field}.brandDetails has an invalid brand key "${k}"`);
      if (!isPlainObject(v)) throw bad(`${field}.brandDetails.${k} must be {sku, rrp, category}`);
      normaliseSku(v.sku, `${field}.brandDetails.${k}.sku`);
      normaliseRrp(v.rrp, `${field}.brandDetails.${k}.rrp`);
      normaliseCategory(v.category, `${field}.brandDetails.${k}.category`);
    }
  }
  if (sale.footer !== undefined && sale.footer !== null) {
    const f = sale.footer;
    if (!isPlainObject(f) || typeof f.custom !== "boolean") throw bad(`${field}.footer must be {custom, line1, line2}`);
    for (const k of ["line1", "line2"]) if (f[k] !== undefined && (typeof f[k] !== "string" || f[k].length > SALE_LIMITS.text)) throw bad(`${field}.footer.${k} must be text of at most ${SALE_LIMITS.text} characters`);
  }
}

// One promotion's content (a pharmacy's, or a promotion's master template).
function contentValue(value, field) {
  if (!isPlainObject(value)) throw bad(`${field} must be an object`);
  const clean = safeJson(value, field);
  saleValue(clean.sale, `${field}.sale`);
  if (JSON.stringify(clean).length > LIMITS.content) throw bad(`${field} is larger than ${LIMITS.content / 1024} KB`);
  return clean;
}

// {<promotion record id>: [section id, …]}: the master template sections a
// pharmacy manages itself (src/inherit.js). Empty lists are dropped.
// "occasions" was the Seasonal promotion's section (until 28 Dec 2026): a record the seed has not moved yet may hold it.
const RETIRED_SECTIONS = ["occasions", "address"];
function normaliseDetached(value) {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) throw bad("detached must be an object keyed by promotion id");
  const out = {};
  for (const [promotionId, list] of Object.entries(value)) {
    if (promotionId === "__proto__" || promotionId === "constructor" || promotionId === "prototype") throw bad(`detached has a reserved key "${promotionId}"`);
    if (!Array.isArray(list)) throw bad(`detached.${promotionId} must be an array of section ids`);
    for (const s of list) if (!SECTION_IDS.includes(s) && !RETIRED_SECTIONS.includes(s)) throw bad(`detached.${promotionId} holds an unknown section "${s}" (one of ${SECTION_IDS.join(", ")})`);
    const clean = SECTION_IDS.filter((s) => list.includes(s)); // drops RETIRED_SECTIONS
    if (clean.length) out[promotionId] = clean;
  }
  return out;
}

/** The business types a template is for (src/business-types.js), at least one: a clean list in the types' own order. */
function normaliseAvailableTo(value) {
  if (!Array.isArray(value)) throw bad("availableTo must be a list of business types");
  for (const id of value) if (!TYPE_IDS.includes(id)) throw bad(`availableTo must hold only ${TYPE_IDS.join(", ")}`);
  if (!value.length) throw bad("Choose at least one business type.");
  return TYPE_IDS.filter((id) => value.includes(id));
}

function normalisePromotion(input, stored = {}) {
  if (!isPlainObject(input)) throw bad("Request body must be a JSON object");
  const merged = { ...stored, ...input };
  const master = merged.master === undefined || merged.master === null ? null : contentValue(merged.master, "master");
  // The masters of the other business types (src/business-types.js), one per type id; a type sent as null goes back
  // to its starting master, and a type not sent is kept.
  const typeMasters = {};
  if (input.typeMasters !== undefined && input.typeMasters !== null && !isPlainObject(input.typeMasters)) throw bad("typeMasters must be an object keyed by business type");
  for (const [type, value] of Object.entries({ ...(stored.typeMasters || {}), ...(input.typeMasters || {}) })) {
    if (type === DEFAULT_TYPE || !TYPE_IDS.includes(type)) throw bad(`typeMasters has an unknown business type "${type}" (${DEFAULT_TYPE}'s master is \`master\`)`);
    if (value !== null) typeMasters[type] = contentValue(value, `typeMasters.${type}`);
  }
  const promoId = normalisePromoId(merged.promoId);
  const availableTo = merged.availableTo === undefined ? null : normaliseAvailableTo(merged.availableTo);
  return {
    name: str(merged.name, "name"),
    promoId,
    templateId: str(merged.templateId, "templateId", { max: 80 }),
    // The master template's content for this promotion (src/inherit.js);
    // left out until one is saved.
    ...(master ? { master } : {}),
    ...(Object.keys(typeMasters).length ? { typeMasters } : {}),
    // Only when it differs from what a template has without it, so every record from before keeps its shape.
    ...(availableTo && availableTo.join() !== defaultAvailableTo({ promoId }).join() ? { availableTo } : {}),
    // A promotion created after Active / Inactive shipped starts Inactive for every pharmacy (service.js
    // createPromotion); the launch promotions don't carry it, so they stay Active.
    // Taken only from what the service passes as stored, never from a request body.
    ...(stored.startsInactive === true ? { startsInactive: true } : {}),
    // The code of the template this one was copied from (service.js createPromotion `from`), never from a request body:
    // it is what lets a copy of a built-in template play that design under its own code.
    ...(stored.basedOn ? { basedOn: stored.basedOn } : {}),
  };
}

// Custom templates only — built-ins never reach this (they are read-only and
// live in code, src/builtins.js).
function normaliseTemplate(input, stored = {}) {
  if (!isPlainObject(input)) throw bad("Request body must be a JSON object");
  const merged = { ...stored, ...input };
  const kind = str(merged.kind, "kind", { max: 40 });
  if (!TEMPLATE_KINDS.includes(kind)) throw bad(`kind must be one of ${TEMPLATE_KINDS.join(", ")}`);
  const bgStored = isPlainObject(stored.backgrounds) ? stored.backgrounds : {};
  return {
    name: str(merged.name, "name"),
    kind,
    basedOn: str(merged.basedOn, "basedOn", { max: 80, required: false, allowEmpty: true }) || null,
    html: safeMarkup(merged.html, "html", LIMITS.html),
    css: safeCss(merged.css, "css", LIMITS.css),
    backgrounds: { portrait: keepMedia(bgStored.portrait), landscape: keepMedia(bgStored.landscape) },
  };
}

function normaliseService(input, stored = {}) {
  if (!isPlainObject(input)) throw bad("Request body must be a JSON object");
  const merged = { ...stored, ...input };
  const text = (field, required = false) => {
    const v = str(merged[field], field, { max: LIMITS.serviceText, required, allowEmpty: !required });
    assertSafe(v, field, UNSAFE_MARKUP);
    return v;
  };
  let offeredBy = merged.offeredBy === undefined || merged.offeredBy === null ? [] : merged.offeredBy;
  if (!Array.isArray(offeredBy)) throw bad("offeredBy must be an array of store codes");
  if (offeredBy.length > LIMITS.offeredBy) throw bad(`offeredBy holds more than ${LIMITS.offeredBy} store codes`);
  offeredBy = [...new Set(offeredBy.map(normaliseStoreCode))].sort();
  return {
    businessType: normaliseBusinessType(merged.businessType),
    label: text("label", true),
    icon: str(merged.icon, "icon", { max: 80, required: false, allowEmpty: true }),
    category: text("category"),
    headline: text("headline"),
    accent: text("accent"),
    line1: text("line1"),
    line2: text("line2"),
    offeredBy,
    // Our own internal SKU (item 42), PHS- prefixed and checked here; service.js makes one when none is given and
    // keeps it when the service is renamed.
    ...(merged.sku === undefined || merged.sku === null || merged.sku === "" ? {} : { sku: require("./sku").normaliseServiceSku(merged.sku) }),
    ...serviceLandscape(merged.landscape),
  };
}

// A service's landscape (in-store) wording, used when it is added to a promotion slot (admin/js/model.js
// serviceToSlot): {headline, accent, line1, line2}, each optional. Blank fields are dropped; none left: no key.
const SERVICE_LANDSCAPE_FIELDS = ["headline", "accent", "line1", "line2"];
function serviceLandscape(value) {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) throw bad("landscape must be an object {headline, accent, line1, line2}");
  const out = {};
  for (const k of SERVICE_LANDSCAPE_FIELDS) {
    const v = str(value[k], `landscape.${k}`, { max: LIMITS.serviceText, required: false, allowEmpty: true });
    assertSafe(v, `landscape.${k}`, UNSAFE_MARKUP);
    if (v.trim()) out[k] = v;
  }
  return Object.keys(out).length ? { landscape: out } : {};
}

module.exports = {
  ApiError,
  bad,
  LIMITS,
  LIVE_TOKENS,
  SLOT_TOKENS,
  TEMPLATE_KINDS,
  ORIENTATIONS,
  LOCAL_PROMO_ID,
  isPlainObject,
  str,
  colour,
  RETIRED_DETAILS,
  normaliseDetails,
  SALE_LIMITS,
  saleValue,
  normaliseStoreCode,
  normalisePromoId,
  normalisePharmacy,
  normalisePromotion,
  normalisePromotionStates,
  normaliseTemplate,
  normaliseService,
  safeJson,
};
