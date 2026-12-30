"use strict";

// The templates a location makes itself, its local promos (REQUIREMENTS.md items 48 and 50, docs/DATA-CONTRACT.md → "A
// location's own templates"): pick a layout, fill it in, save it and switch one on. One is active at a time: it is in the
// location's published screen config (localPromoOf), which promo=local-promo plays, written in the same transaction as the
// change, so there is no separate publish step. There are no schedules: Personalisation Hub
// Core decides when the campaign plays.
//
// One record per location (collection ownTemplates, id = the pharmacy's id), so a store user's save reads and locks only
// their own location's:
//   { templates: [{id, version, name, active, design, createdAt, …}], media: {<image id>: {path, url, contentType, width, height, at}} }
// At most one is `active`: switching one on switches the other off in the same write. A record from before 30 Dec 2026 can
// hold several, and played the first of them: that one is the active one (activeOf), and the next write stores the others
// as Inactive. `active` is missing on one saved before local promos: Inactive.
// `design` is versioned data, never HTML:
//   { schemaVersion: 1, layout, layoutVersion: 1, showLogo,
//     images: {portrait: {imageId, crop: {x, y, w, h} | null} | null, landscape: …},
//     service: {id, icon, label},                      Service spotlight only
//     sale: {headline1, headline2, brands, lead, value, suffix, caption, endDate, panelLabel, footer?},   Sales promo only
//     text: {<block>: {text, effect, order}} }         one object per text block, so a block can gain settings later;
//                                                      saved before effects: neither, read as Fade in the layout's order
// or, for the free design (item 58; freeOf below, drawn by js/free-design.js):
//   { schemaVersion: 1, layout: "free", layoutVersion: 1, background, lines, logo, image, order }
// A layout added later is one more entry in LAYOUTS and its drawing in js/own-templates.js; saved designs are not touched.
//
// Who may do what: svc.getPharmacy refuses a store user another location (403) before anything else is read.

const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { ApiError, bad, colour, ORIENTATIONS, SALE_LIMITS, saleValue } = require("./validate");
const { typeIdOf, typeOf } = require("./business-types");
const { cleanImage } = require("./image");
const { MEDIA_PREFIX } = require("./adapters/blobs");

const SCHEMA_VERSION = 1;
const MAX_TEMPLATES = 20;
const SECONDS = 8; // how long each template plays (js/own-templates.js OWN_SECONDS); a Sales promo has its own length
// What one upload request may hold: AWS Lambda takes no more, and both deployments keep the same rule. The editor
// accepts files up to 20 MB and sends a copy sized for a screen (admin/js/image-prep.js).
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
// Images uploaded and not (yet) in a saved template: kept a day for the form they were uploaded in, and at most this many.
const PENDING_MS = 24 * 3600 * 1000;
const MAX_PENDING = 40;
const NAME_MAX = 80;

const COLLECTION = "ownTemplates";

// How a text block comes on (drawn and timed by js/own-templates.js, whose list has the same ids).
const EFFECTS = Object.freeze(["none", "fade", "slide", "pop", "typewriter"]);
const DEFAULT_EFFECT = "fade";

// A sale's wording: the longest each line may be, so ordinary wording fits the design in both orientations.
const SALE_MAX = Object.freeze({ headline1: 24, headline2: 24, lead: 16, suffix: 16, caption: 80, panelLabel: 30, footer: 60 });

// What a free design may hold (js/free-design.js FREE is the screen's copy): the longest copy of each kind of line, the
// choices, and the ranges of the numbers. Sizes are per cent; offsets are pixels on the 1080x1920 / 1920x1080 screen.
const FREE = Object.freeze({
  maxLines: 6,
  kinds: { heading: 60, subheading: 100, offer: 30, smallPrint: 160 },
  sizes: ["S", "M", "L"], zones: ["top", "middle", "bottom"], sides: ["left", "centre", "right"],
  movements: ["still", "drift", "blend", "glow"], panels: ["auto", "on", "off"],
  animations: ["none", "fade", "slide", "pop"], lineAnimations: ["none", "fade", "slide", "pop", "typewriter"],
  imageSize: [15, 400], fillSize: [50, 400], darken: [0, 80], speed: [-100, 100], offset: [-1920, 1920],
});

// The layouts. `offered: false`: no new one is made from it in the editor, which makes a free design (js/promo-editor.js); saved ones
// keep playing and keep their form. The editor reads this list from the API (names, blocks, limits).
const LAYOUTS = Object.freeze([
  { id: "full-image", version: 1, name: "Full-screen image", about: "One image that fills the screen.", image: "required", logoOptional: true, offered: false, blocks: [] },
  {
    id: "image-headline", version: 1, name: "Image with headline and offer", about: "An image with your headline and offer beside it.", image: "required", offered: false,
    blocks: [
      { id: "headline", label: "Headline", max: 120, required: true },
      { id: "offer", label: "Offer line", max: 100, required: true },
      { id: "smallPrint", label: "Small print", max: 240 },
    ],
  },
  {
    id: "service-spotlight", version: 1, name: "Service spotlight", about: "One of your services, with its icon and wording filled in.", image: "optional", service: true, offered: false,
    blocks: [
      { id: "headline", label: "Headline", max: 120, required: true },
      { id: "accent", label: "Accent line", max: 120 },
      { id: "line1", label: "Line 1", max: 160 },
      { id: "line2", label: "Line 2", max: 160 },
    ],
  },
  // The Sales Promos design (js/render.js renderSale) with the location's own sale: two scenes, no image, no text blocks.
  { id: "sales-promo", version: 1, name: "Sales promo", about: "Your brands, your offer and when it ends.", image: "none", sale: SALE_MAX, offered: false, blocks: [] },
  { id: "free", version: 1, name: "Free design", about: "Your own mix of text, logo, image and background.", image: "none", free: FREE, blocks: [] },
]);
const LAYOUT_BY_ID = new Map(LAYOUTS.map((l) => [l.id, l]));

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** One line of plain text: whatever is typed is shown as typed (the screen escapes it), never read as markup. */
function line(value, label, { max, required = false }) {
  if (value !== undefined && value !== null && typeof value !== "string") throw bad(`${label} must be text`);
  const v = String(value || "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();
  if (!v && required) throw bad(`Enter ${/^[aeiou]/i.test(label) ? "an" : "a"} ${label.toLowerCase()}`);
  if (v.length > max) throw bad(`${label} is longer than ${max} characters`);
  return v;
}
const nameOf = (value) => line(value, "Name", { max: NAME_MAX, required: true });

/** The location's sale (Sales promo): the fields of a pharmacy's sale copy (validate.js saleValue), each filled in here or
 *  refused, so a screen never falls back to another store's brands or date. Its scenes always last the design's seconds. */
const SALE_TEXT = [["headline1", "Headline line 1"], ["headline2", "Headline line 2"], ["lead", "Lead-in"], ["suffix", "Suffix"], ["caption", "Caption"], ["panelLabel", "Panel label"]];
function saleOf(body) {
  const s = isObj(body) ? body : {}, out = {};
  for (const [k, label] of SALE_TEXT) out[k] = line(s[k], label, { max: SALE_MAX[k], required: k === "headline1" });
  out.brands = (Array.isArray(s.brands) ? s.brands : []).map((b) => line(b, "Brand", { max: SALE_LIMITS.brand })).filter(Boolean);
  if (!out.brands.length) throw bad("Add at least one brand");
  if (out.brands.length > SALE_LIMITS.brands) throw bad(`A sale can show up to ${SALE_LIMITS.brands} brands`);
  if (!(Number.isInteger(s.value) && s.value >= 1 && s.value <= 99)) throw bad("Enter an offer value from 1 to 99");
  out.value = s.value;
  if (!s.endDate) throw bad("Pick an end date");
  out.endDate = s.endDate;
  if (isObj(s.footer) && s.footer.custom === true) out.footer = { custom: true, line1: line(s.footer.line1, "Footer line 1", { max: SALE_MAX.footer }), line2: line(s.footer.line2, "Footer line 2", { max: SALE_MAX.footer }) };
  saleValue(out, "sale");
  return out;
}

/** The part of an image shown, as fractions of it; null: as much of its middle as fits. */
function cropOf(value, label) {
  if (value === undefined || value === null) return null;
  const n = (k) => (isObj(value) && typeof value[k] === "number" && Number.isFinite(value[k]) ? value[k] : NaN);
  const c = { x: n("x"), y: n("y"), w: n("w"), h: n("h") }, e = 1e-6;
  if (!(c.x >= 0 && c.y >= 0 && c.w >= 0.01 && c.h >= 0.01 && c.x + c.w <= 1 + e && c.y + c.h <= 1 + e)) throw bad(`The ${label} image's crop must lie inside the image`);
  for (const k of Object.keys(c)) c[k] = Math.round(c[k] * 1e6) / 1e6;
  return c;
}

// ── the free design ─────────────────────────────────────────────────────
const oneOf = (value, list, fallback, label) => {
  if (value === undefined || value === null) return fallback;
  if (!list.includes(value)) throw bad(`${label} must be one of ${list.join(", ")}`);
  return value;
};
const within = (value, [min, max], fallback, label) => {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw bad(`${label} must be a number from ${min} to ${max}`);
  return Math.round(value);
};
const flag = (value, fallback, label) => {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw bad(`${label} must be true or false`);
  return value;
};
const part = (value, label) => { if (!isObj(value)) throw bad(`${label} must be an object`); return value; };
/** An image already uploaded for this location: only its own are in `media`. */
function imageRef(value, media, label) {
  const id = isObj(value) ? value.imageId : null;
  if (typeof id !== "string" || !Object.hasOwn(media, id)) throw bad(`The ${label} is no longer here. Upload it again.`);
  return id;
}
/** Where an element is and how it comes on: the same for a line, the logo and the image. */
const placeOf = (v, label, animations, zone, animation) => ({
  zone: oneOf(v.zone, FREE.zones, zone, `${label} zone`), side: oneOf(v.side, FREE.sides, "centre", `${label} side`),
  dx: within(v.dx, FREE.offset, 0, `${label} dx`), dy: within(v.dy, FREE.offset, 0, `${label} dy`),
  animation: oneOf(v.animation, animations, animation, `${label} animation`), speed: within(v.speed, FREE.speed, 0, `${label} speed`),
});
const KIND_NAME = { heading: "Heading", subheading: "Subheading", offer: "Offer", smallPrint: "Small print" };

/** The free design in `body`, every value checked. A line with no copy is left out: it would show nothing. */
function freeOf(body, media) {
  const bg = part(body.background, "background");
  let background;
  if (bg.type === "image") background = { type: "image", image: { imageId: imageRef(bg.image, media, "background image") }, darken: within(bg.darken, FREE.darken, 40, "darken") };
  else if (bg.type === "colour") {
    if (!Array.isArray(bg.colours) || bg.colours.length < 1 || bg.colours.length > 2) throw bad("A background has one or two colours");
    const movement = oneOf(bg.movement, FREE.movements, "drift", "movement"), colours = bg.colours.map((c) => colour(c, "background colour"));
    background = { type: "colour", colours, ...(colours.length > 1 ? { movement } : {}) };
  } else throw bad("The background must be a colour or an image");

  if (body.lines !== undefined && !Array.isArray(body.lines)) throw bad("lines must be a list");
  const asked = body.lines || [], ids = new Set();
  if (asked.length > FREE.maxLines) throw bad(`A local promo can have up to ${FREE.maxLines} lines of text`);
  const all = asked.map((l) => {
    part(l, "Each line");
    if (typeof l.id !== "string" || !/^[a-z0-9]{1,20}$/i.test(l.id) || l.id === "logo" || l.id === "image" || ids.has(l.id)) throw bad("Each line needs an id of its own: letters and digits, not logo or image");
    ids.add(l.id);
    if (typeof l.kind !== "string" || !Object.hasOwn(FREE.kinds, l.kind)) throw bad(`A line's kind must be one of ${Object.keys(FREE.kinds).join(", ")}`);
    const label = KIND_NAME[l.kind];
    return {
      id: l.id, kind: l.kind, text: line(l.text, label, { max: FREE.kinds[l.kind] }), size: oneOf(l.size, FREE.sizes, "M", `${label} size`),
      colour: l.colour === undefined || l.colour === "auto" ? "auto" : colour(l.colour, `${label} colour`),
      highlight: l.highlight === undefined || l.highlight === "none" ? "none" : colour(l.highlight, `${label} background`),
      ...placeOf(l, label, FREE.lineAnimations, "middle", "fade"),
    };
  });
  const lines = all.filter((l) => l.text);

  const g = body.logo === undefined ? {} : part(body.logo, "logo");
  const logo = {
    show: flag(g.show, true, "Logo show"), size: oneOf(g.size, FREE.sizes, "M", "Logo size"), panel: oneOf(g.panel, FREE.panels, "auto", "Logo panel"),
    image: g.image ? { imageId: imageRef(g.image, media, "logo") } : null, ...placeOf(g, "Logo", FREE.animations, "top", "fade"),
  };
  let image = null;
  if (body.image !== undefined && body.image !== null) {
    const im = part(body.image, "image"), fill = flag(im.fill, false, "Image fill");
    image = {
      imageId: imageRef(im, media, "image"), fill, size: within(im.size, fill ? FREE.fillSize : FREE.imageSize, fill ? 100 : 65, "Image size"),
      front: flag(im.front, false, "Image front"), ...placeOf(im, "Image", FREE.animations, "bottom", "slide"),
    };
  }
  if (!lines.length && !image && background.type !== "image") throw bad("Enter a heading, or add an image.");

  // One order for everything, top to bottom. Whatever is not in it comes last, in the order logo, lines, image.
  if (body.order !== undefined && !Array.isArray(body.order)) throw bad("order must be a list");
  const wanted = body.order || [], known = ["logo", ...ids, "image"];
  if (wanted.some((id, i) => !known.includes(id) || wanted.indexOf(id) !== i)) throw bad("order must name each line, logo and image once");
  const kept = new Set(["logo", ...lines.map((l) => l.id), ...(image ? ["image"] : [])]);
  return { background, lines, logo, image, order: [...new Set([...wanted, ...known])].filter((id) => kept.has(id)) };
}

/** `body` checked and reduced to the fields a design has. media: the location's images; service: the picked service's record. */
function normaliseDesign(body, { media, service, typeId, stored }) {
  if (!isObj(body)) throw bad("design must be an object");
  const layout = LAYOUT_BY_ID.get(body.layout);
  if (!layout) throw bad(`layout must be one of ${LAYOUTS.map((l) => l.id).join(", ")}`);
  if (stored && stored.layout !== layout.id) throw bad("A local promo's layout can't be changed. Make a new one instead.");
  if (layout.free) return { schemaVersion: SCHEMA_VERSION, layout: layout.id, layoutVersion: layout.version, ...freeOf(body, media) };
  const images = {};
  for (const o of ORIENTATIONS) {
    const im = layout.image !== "none" && isObj(body.images) ? body.images[o] : null;
    if (!im) { images[o] = null; continue; }
    const id = isObj(im) ? im.imageId : null;
    if (typeof id !== "string" || !Object.hasOwn(media, id)) throw bad(`The ${o} image is no longer here. Upload it again.`);
    images[o] = { imageId: id, crop: cropOf(im.crop, o) };
  }
  if (layout.image === "required" && !images.portrait && !images.landscape) throw bad("Add an image");
  const out = { schemaVersion: SCHEMA_VERSION, layout: layout.id, layoutVersion: layout.version, showLogo: layout.logoOptional ? body.showLogo !== false : true, images };
  if (layout.service) {
    const s = isObj(body.service) ? body.service : {};
    const kept = stored && stored.service && stored.service.id === s.id; // its library entry may have gone since
    if (!s.id || (!service && !kept)) throw bad("Pick a service");
    // As in a promotion: only services of the location's own type can be added; one already there stays.
    if (service && !kept && typeIdOf(service) !== typeId) throw bad(`${service.label} is a ${typeOf(service).name} service, so it cannot be added to a ${typeOf({ businessType: typeId }).name} template`);
    const icon = s.icon || (service && service.icon) || "medical_services";
    if (typeof icon !== "string" || !/^[a-z0-9_]{1,60}$/.test(icon)) throw bad("icon must be a Material Symbols name");
    out.service = { id: s.id, icon, label: kept ? stored.service.label : service.label };
  }
  if (layout.sale) out.sale = saleOf(body.sale);
  out.text = {};
  for (const b of layout.blocks) {
    const t = isObj(body.text) ? body.text[b.id] : null;
    out.text[b.id] = { text: line(isObj(t) ? t.text : t, b.label, b), effect: isObj(t) && EFFECTS.includes(t.effect) ? t.effect : DEFAULT_EFFECT };
  }
  // The order the blocks appear in, stored as 1, 2, 3…: a missing or repeated one falls back to the layout's order.
  const asked = (b, i) => (isObj(body.text) && isObj(body.text[b.id]) && Number.isFinite(body.text[b.id].order) ? body.text[b.id].order : i + 1);
  layout.blocks.map((b, i) => ({ id: b.id, i, n: asked(b, i) })).sort((a, b) => a.n - b.n || a.i - b.i).forEach((b, i) => { out.text[b.id].order = i + 1; });
  return out;
}

/** The ids of the images a design uses, whether they show or not. */
const imagesOf = (d) => (d.layout === "free" ? [d.background.image, d.logo.image, d.image] : ORIENTATIONS.map((o) => d.images && d.images[o])).filter(Boolean).map((im) => im.imageId);
const usedImages = (templates) => new Set(templates.flatMap((t) => imagesOf(t.design)));

/** A saved design with the address and size its images are drawn with: what the API returns and a screen plays. */
function drawnDesign(rec, t) {
  if (t.design.layout === "free") {
    const d = t.design, drawn = (im) => { const m = im && rec.media[im.imageId]; return m ? { ...im, url: m.url, width: m.width, height: m.height } : null; };
    return { ...d, background: d.background.image ? { ...d.background, image: drawn(d.background.image) } : d.background, logo: { ...d.logo, image: drawn(d.logo.image) }, image: drawn(d.image) };
  }
  const images = {};
  for (const o of ORIENTATIONS) {
    const im = t.design.images && t.design.images[o], m = im && rec.media[im.imageId];
    images[o] = m ? { imageId: im.imageId, url: m.url, width: m.width, height: m.height, crop: im.crop } : null;
  }
  return { ...t.design, images };
}

/** The active one of a location's templates: the first marked so (see the header). */
const activeOf = (templates) => templates.find((x) => x.active === true);

/** The local promo a location's screens play, {id, design}: its active one; null when none is. rec: its record. */
function localPromoOf(rec) {
  const t = rec && activeOf(rec.templates || []);
  return t ? { id: t.id, design: drawnDesign({ media: {}, ...rec }, t) } : null;
}

/** Whether a saved template has everything its layout needs to play. */
function isComplete(rec, t) {
  const layout = LAYOUT_BY_ID.get(t.design.layout);
  if (!layout) return false;
  if (layout.free) { const d = drawnDesign(rec, t); return Boolean(d.lines.length || d.image || d.background.image); }
  const { images } = drawnDesign(rec, t);
  return (layout.image !== "required" || Boolean(images.portrait || images.landscape))
    && (!layout.sale || Boolean(t.design.sale))
    && layout.blocks.every((b) => !b.required || Boolean(((t.design.text || {})[b.id] || {}).text));
}

function createOwnTemplates({ store, blobs, svc, now = () => new Date().toISOString(), log = () => {} }) {
  const imageView = (id, m) => ({ imageId: id, url: m.url, width: m.width, height: m.height });
  /** A template as the API returns it. */
  const view = (rec, t) => ({ ...t, active: t === activeOf(rec.templates), design: drawnDesign(rec, t) });
  const newestFirst = (templates) => [...templates].reverse().sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  const listView = (rec) => ({ limit: MAX_TEMPLATES, seconds: SECONDS, layouts: LAYOUTS, templates: newestFirst(rec.templates).map((t) => view(rec, t)) });

  async function read(actor, pharmacyId) {
    const pharmacy = await svc.getPharmacy(pharmacyId, actor);
    const rec = await store.get(COLLECTION, pharmacyId);
    return { pharmacy, rec: { templates: [], media: {}, ...rec } };
  }
  const find = (rec, id) => {
    const t = rec.templates.find((x) => x.id === id);
    if (!t) throw new ApiError(404, "not-found", "This local promo no longer exists. Reload the page.");
    return t;
  };

  const sha = (v) => `sha256:${crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16)}`;
  const forAudit = (t) => (t ? { name: t.name, active: t.active === true, layout: t.design.layout, design: sha(t.design) } : null);

  /**
   * One change to a location's record, all or nothing, with its audit entry. fn({rec, pharmacy, tx, at}) edits `rec` in
   * place and returns {result(rec), action, before, after, entityId}, or {result(rec), unchanged: true} to write nothing;
   * `also` is a second entry, {action, before, after, entityId}. Images no saved template uses any more go with it, and
   * when what the location's screens play has changed, its published config is written with it.
   */
  async function change(actor, pharmacyId, fn) {
    await svc.getPharmacy(pharmacyId, actor);
    const at = now();
    let gone = [];
    const result = await store.transaction(async (tx) => {
      const pharmacy = await tx.get("pharmacies", pharmacyId);
      if (!pharmacy) throw new ApiError(404, "not-found", `Pharmacy ${pharmacyId} does not exist`);
      const [stored, screen] = await Promise.all([tx.get(COLLECTION, pharmacyId), tx.get("screens", pharmacy.storeCode)]);
      const rec = { templates: [], media: {}, ...stored };
      const had = usedImages(rec.templates), active = activeOf(rec.templates);
      for (const t of rec.templates) if (t.active && t !== active) t.active = false;
      const out = await fn({ rec, pharmacy, tx, at });
      if (out.unchanged) return out.result(rec);
      const used = usedImages(rec.templates);
      const pending = Object.keys(rec.media).filter((id) => !used.has(id)).sort((a, b) => rec.media[b].at.localeCompare(rec.media[a].at));
      const drop = pending.filter((id, i) => had.has(id) || i >= MAX_PENDING || Date.parse(at) - Date.parse(rec.media[id].at) > PENDING_MS);
      gone = drop.map((id) => rec.media[id].path);
      for (const id of drop) delete rec.media[id];
      tx.set(COLLECTION, pharmacyId, rec);
      const plays = localPromoOf(rec);
      if (screen && !isDeepStrictEqual(screen.localPromo || null, plays)) {
        const { localPromo: _was, ...rest } = screen;
        tx.set("screens", pharmacy.storeCode, { ...rest, ...(plays ? { localPromo: plays } : {}), publishedAt: at });
      }
      for (const x of [out, out.also]) {
        if (!x || !x.action) continue;
        const before = forAudit(x.before), after = forAudit(x.after);
        tx.set("audit", `${at.replace(/[^0-9]/g, "")}-${store.newId()}`, {
          at, actorUid: actor.uid, actorEmail: actor.email || null, action: x.action, entity: "own-template", entityId: x.entityId, pharmacyId,
          changedFields: ["name", "active", "layout", "design"].filter((k) => !isDeepStrictEqual((before || {})[k], (after || {})[k])), before, after,
        });
      }
      return out.result(rec);
    });
    for (const p of gone) await blobs.delete(p).catch((e) => log("warn", `could not delete unreferenced media ${p}: ${e.message}`));
    return result;
  }

  function assertRoom(rec) {
    if (rec.templates.length >= MAX_TEMPLATES) throw new ApiError(409, "too-many-templates", `A location can have up to ${MAX_TEMPLATES} local promos. Delete one to make room.`);
  }
  function checkVersion(t, expected) {
    if (expected === undefined || expected === null || expected === "") return;
    if (Number(expected) !== t.version) throw new ApiError(409, "version-conflict", "Someone else changed this local promo. Reload the page and try again.");
  }
  async function designOf(body, { rec, pharmacy, tx }, stored) {
    const sid = isObj(body) && isObj(body.service) ? body.service.id : null;
    const service = typeof sid === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(sid) ? await tx.get("services", sid) : null;
    return normaliseDesign(body, { media: rec.media, service, typeId: typeIdOf(pharmacy), stored });
  }
  // A new one is Inactive.
  const added = (actor, rec, at, name, design) => {
    const t = { id: store.newId(), version: 1, name, active: false, design, createdAt: at, createdBy: actor.uid, updatedAt: at, updatedBy: actor.uid };
    rec.templates.push(t);
    return t;
  };

  return {
    async list(actor, pharmacyId) {
      const { rec } = await read(actor, pharmacyId);
      return listView(rec);
    },
    async get(actor, pharmacyId, id) {
      const { rec } = await read(actor, pharmacyId);
      return view(rec, find(rec, id));
    },
    create: (actor, pharmacyId, body) => change(actor, pharmacyId, async (at) => {
      assertRoom(at.rec);
      const t = added(actor, at.rec, at.at, nameOf(isObj(body) ? body.name : ""), await designOf(body && body.design, at, null));
      return { action: "create", entityId: t.id, before: null, after: t, result: (rec) => view(rec, t) };
    }),
    // {name} renames; {design} replaces the design; both together is the editor's Save, which changes the screen
    // when this is the one that plays.
    update: (actor, pharmacyId, id, body, version) => change(actor, pharmacyId, async (at) => {
      if (!isObj(body) || (body.name === undefined && body.design === undefined)) throw bad("Send a name or a design");
      const t = find(at.rec, id), before = { ...t };
      checkVersion(t, version);
      if (body.name !== undefined) t.name = nameOf(body.name);
      if (body.design !== undefined) t.design = await designOf(body.design, at, t.design);
      Object.assign(t, { version: t.version + 1, updatedAt: at.at, updatedBy: actor.uid });
      return { action: "update", entityId: id, before, after: t, result: (rec) => view(rec, t) };
    }),
    duplicate: (actor, pharmacyId, id) => change(actor, pharmacyId, async ({ rec, at }) => {
      const src = find(rec, id);
      assertRoom(rec);
      const t = added(actor, rec, at, `${src.name.slice(0, NAME_MAX - 7)} (copy)`, structuredClone(src.design));
      return { action: "duplicate", entityId: t.id, before: null, after: t, result: (r) => view(r, t) };
    }),
    // {active}: switch it on, and the one that was on off, or switch it off. switchedOff: the name of the other one, or null;
    // activeName: the one active now, or null.
    // Versions stay, so a form open on either can still be saved.
    setState: (actor, pharmacyId, id, body) => change(actor, pharmacyId, async ({ rec }) => {
      if (!isObj(body) || typeof body.active !== "boolean") throw bad("active must be true or false");
      const t = find(rec, id), was = activeOf(rec.templates), other = body.active && was !== t ? was : null;
      const result = (r) => ({ ...view(r, t), switchedOff: other ? other.name : null, activeName: (activeOf(r.templates) || { name: null }).name });
      if ((t === was) === body.active) return { unchanged: true, result };
      if (body.active && !isComplete(rec, t)) throw new ApiError(409, "template-incomplete", `${t.name} is not complete. Fill in what is missing and save it, then switch it on.`);
      const set = (x, active) => { const before = { ...x }; x.active = active; return { action: active ? "activate" : "deactivate", entityId: x.id, before, after: x }; };
      return { ...set(t, body.active), also: other && set(other, false), result };
    }),
    remove: (actor, pharmacyId, id, version) => change(actor, pharmacyId, async ({ rec }) => {
      const t = find(rec, id);
      checkVersion(t, version);
      rec.templates = rec.templates.filter((x) => x !== t);
      return { action: "delete", entityId: id, before: t, after: null, result: () => ({ id, deleted: true }) };
    }),
    // An image for a template being filled in. It joins a template when that is saved, or goes after a day.
    async upload(actor, pharmacyId, buffer) {
      await svc.getPharmacy(pharmacyId, actor);
      const img = cleanImage(buffer, { maxBytes: MAX_UPLOAD_BYTES });
      const id = store.newId(), path = `${MEDIA_PREFIX}own/${pharmacyId}/${id}.${img.ext}`;
      const saved = await blobs.put(path, img.bytes, img.type);
      try {
        return await change(actor, pharmacyId, async ({ rec, at }) => {
          rec.media[id] = { path: saved.path, url: saved.url, contentType: img.type, width: img.width, height: img.height, at };
          return { result: (r) => imageView(id, r.media[id]) };
        });
      } catch (e) {
        await blobs.delete(path).catch(() => {});
        throw e;
      }
    },
  };
}

/** Every stored image of a location's record, for when the location is deleted. */
const mediaPathsOf = (rec) => Object.values((rec && rec.media) || {}).map((m) => m.path);

module.exports = { createOwnTemplates, mediaPathsOf, localPromoOf, LAYOUTS, FREE, EFFECTS, MAX_TEMPLATES, MAX_UPLOAD_BYTES, SECONDS, SCHEMA_VERSION, COLLECTION };
