"use strict";

// The templates a location makes itself (REQUIREMENTS.md item 48, docs/DATA-CONTRACT.md → "A location's own templates"):
// pick a layout, fill it in, save it as a draft; then launch it to the location's screens (item 50).
//
// One record per location (collection ownTemplates, id = the pharmacy's id), so a store user's save reads and locks only
// their own location's:
//   { templates: [{id, version, name, design, createdAt, …}], media: {<image id>: {path, url, contentType, width, height, at}} }
// `design` is versioned data, never HTML:
//   { schemaVersion: 1, layout, layoutVersion: 1, showLogo,
//     images: {portrait: {imageId, crop: {x, y, w, h} | null} | null, landscape: …},
//     service: {id, icon, label},                      Service spotlight only
//     text: {<block>: {text, effect, order}} }         one object per text block, so a block can gain settings later;
//                                                      saved before effects: neither, read as Fade in the layout's order
// A layout added later is one more entry in LAYOUTS and its drawing in js/own-templates.js; saved designs are not touched.
//
// What is on the screens is a copy, in its own record (collection ownLaunches, id = the pharmacy's id), so a saved draft
// changes no screen until it is launched, or sent with Update on screens:
//   { templates: [{id, orientations, design, launchedAt, launchedBy, updatedAt, updatedBy}] }   in the order launched
// `design` there carries its images' addresses and sizes, ready to publish (src/publish.js, promo=own). Launches go
// through service.js write(): published and audit-logged in the same transaction. An image stays while the draft or the
// launched copy uses it. Schedules are src/schedules/'s, by the template's id, and take effect as they are saved.
//
// Who may do what: svc.getPharmacy refuses a store user another location (403) before anything else is read.

const crypto = require("node:crypto");
const { ApiError, bad, ORIENTATIONS } = require("./validate");
const { typeIdOf, typeOf } = require("./business-types");
const { cleanImage } = require("./image");
const { MEDIA_PREFIX } = require("./adapters/blobs");
const { setIdOf } = require("./schedules/contract");

const SCHEMA_VERSION = 1;
const MAX_TEMPLATES = 20;
const SECONDS = 10; // how long each template plays (js/own-templates.js OWN_SECONDS)
// What one upload request may hold: AWS Lambda takes no more, and both deployments keep the same rule. The editor
// accepts files up to 20 MB and sends a copy sized for a screen (admin/js/image-prep.js).
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
// Images uploaded and not (yet) in a saved template: kept a day for the form they were uploaded in, and at most this many.
const PENDING_MS = 24 * 3600 * 1000;
const MAX_PENDING = 40;
const NAME_MAX = 80;

const COLLECTION = "ownTemplates";
const LAUNCHES = "ownLaunches";

// How a text block comes on (drawn and timed by js/own-templates.js, whose list has the same ids).
const EFFECTS = Object.freeze(["none", "fade", "slide", "pop", "typewriter"]);
const DEFAULT_EFFECT = "fade";

// The layouts, in the order offered. The editor reads this list from the API (names, blocks, limits).
const LAYOUTS = Object.freeze([
  { id: "full-image", version: 1, name: "Full-screen image", about: "One image that fills the screen.", image: "required", logoOptional: true, blocks: [] },
  {
    id: "image-headline", version: 1, name: "Image with headline and offer", about: "An image with your headline and offer beside it.", image: "required",
    blocks: [
      { id: "headline", label: "Headline", max: 120, required: true },
      { id: "offer", label: "Offer line", max: 100, required: true },
      { id: "smallPrint", label: "Small print", max: 240 },
    ],
  },
  {
    id: "service-spotlight", version: 1, name: "Service spotlight", about: "One of your services, with its icon and wording filled in.", image: "optional", service: true,
    blocks: [
      { id: "headline", label: "Headline", max: 120, required: true },
      { id: "accent", label: "Accent line", max: 120 },
      { id: "line1", label: "Line 1", max: 160 },
      { id: "line2", label: "Line 2", max: 160 },
    ],
  },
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

/** The part of an image shown, as fractions of it; null: as much of its middle as fits. */
function cropOf(value, label) {
  if (value === undefined || value === null) return null;
  const n = (k) => (isObj(value) && typeof value[k] === "number" && Number.isFinite(value[k]) ? value[k] : NaN);
  const c = { x: n("x"), y: n("y"), w: n("w"), h: n("h") }, e = 1e-6;
  if (!(c.x >= 0 && c.y >= 0 && c.w >= 0.01 && c.h >= 0.01 && c.x + c.w <= 1 + e && c.y + c.h <= 1 + e)) throw bad(`The ${label} image's crop must lie inside the image`);
  for (const k of Object.keys(c)) c[k] = Math.round(c[k] * 1e6) / 1e6;
  return c;
}

/** `body` checked and reduced to the fields a design has. media: the location's images; service: the picked service's record. */
function normaliseDesign(body, { media, service, typeId, stored }) {
  if (!isObj(body)) throw bad("design must be an object");
  const layout = LAYOUT_BY_ID.get(body.layout);
  if (!layout) throw bad(`layout must be one of ${LAYOUTS.map((l) => l.id).join(", ")}`);
  if (stored && stored.layout !== layout.id) throw bad("A template's layout can't be changed. Make a new template instead.");
  const images = {};
  for (const o of ORIENTATIONS) {
    const im = isObj(body.images) ? body.images[o] : null;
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

const usedImages = (templates) => new Set(templates.flatMap((t) => ORIENTATIONS.map((o) => t.design.images && t.design.images[o] && t.design.images[o].imageId)).filter(Boolean));

/** The same text for the same data, whatever order its keys come back from the store in. */
const canonical = (v) => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

function orientationsOf(body) {
  const list = isObj(body) ? body.orientations : null;
  if (!Array.isArray(list) || !list.length || !list.every((o) => ORIENTATIONS.includes(o))) throw bad("Choose portrait, landscape or both");
  return ORIENTATIONS.filter((o) => list.includes(o));
}

function createOwnTemplates({ store, blobs, svc, now = () => new Date().toISOString(), log = () => {} }) {
  const imageView = (id, m) => ({ imageId: id, url: m.url, width: m.width, height: m.height });
  /** A saved design with the address and size its images are drawn with: what the API returns and what a launch copies. */
  function drawn(rec, t) {
    const images = {};
    for (const o of ORIENTATIONS) {
      const im = t.design.images && t.design.images[o], m = im && rec.media[im.imageId];
      images[o] = m ? { ...imageView(im.imageId, m), crop: im.crop } : null;
    }
    return { ...t.design, images };
  }
  /** A template's launch for the API, or null. pending: the saved design is not the one on the screens. */
  function launchView(design, live) {
    if (!live) return null;
    return { orientations: live.orientations, launchedAt: live.launchedAt, updatedAt: live.updatedAt, pending: canonical(design) !== canonical(live.design) };
  }
  /** A template as the API returns it. `launches`: what the location has on its screens. */
  function view(rec, launches, t) {
    const design = drawn(rec, t), live = launches.find((x) => x.id === t.id);
    return { ...t, status: live ? "launched" : "draft", launch: launchView(design, live), design };
  }
  const launchesOf = (row) => (row && row.templates) || [];

  async function read(actor, pharmacyId) {
    const pharmacy = await svc.getPharmacy(pharmacyId, actor);
    const [rec, live] = await Promise.all([store.get(COLLECTION, pharmacyId), store.get(LAUNCHES, pharmacyId)]);
    return { pharmacy, rec: { templates: [], media: {}, ...rec }, launches: launchesOf(live) };
  }
  const find = (rec, id) => {
    const t = rec.templates.find((x) => x.id === id);
    if (!t) throw new ApiError(404, "not-found", "This template no longer exists. Reload the page.");
    return t;
  };

  const sha = (v) => `sha256:${crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16)}`;
  const forAudit = (t) => (t ? { name: t.name, layout: t.design.layout, design: sha(t.design) } : null);

  /**
   * One change to a location's record, all or nothing, with its audit entry. fn({rec, launches, pharmacy, tx, at}) edits
   * `rec` in place and returns {result(rec), action, before, after, entityId}. Images neither a saved template nor a
   * launched one uses any more go with it.
   */
  async function change(actor, pharmacyId, fn) {
    await svc.getPharmacy(pharmacyId, actor);
    const at = now();
    let gone = [];
    const result = await store.transaction(async (tx) => {
      const pharmacy = await tx.get("pharmacies", pharmacyId);
      if (!pharmacy) throw new ApiError(404, "not-found", `Pharmacy ${pharmacyId} does not exist`);
      const stored = await tx.get(COLLECTION, pharmacyId);
      const launches = launchesOf(await tx.get(LAUNCHES, pharmacyId));
      const rec = { templates: [], media: {}, ...stored };
      const had = usedImages(rec.templates);
      const out = await fn({ rec, launches, pharmacy, tx, at });
      const used = usedImages([...rec.templates, ...launches]);
      const pending = Object.keys(rec.media).filter((id) => !used.has(id)).sort((a, b) => rec.media[b].at.localeCompare(rec.media[a].at));
      const drop = pending.filter((id, i) => had.has(id) || i >= MAX_PENDING || Date.parse(at) - Date.parse(rec.media[id].at) > PENDING_MS);
      gone = drop.map((id) => rec.media[id].path);
      for (const id of drop) delete rec.media[id];
      tx.set(COLLECTION, pharmacyId, rec);
      if (out.action) {
        const before = forAudit(out.before), after = forAudit(out.after);
        tx.set("audit", `${at.replace(/[^0-9]/g, "")}-${store.newId()}`, {
          at, actorUid: actor.uid, actorEmail: actor.email || null, action: out.action, entity: "own-template", entityId: out.entityId, pharmacyId,
          changedFields: ["name", "layout", "design"].filter((k) => (before || {})[k] !== (after || {})[k]), before, after,
        });
      }
      return out.result(rec);
    });
    for (const p of gone) await blobs.delete(p).catch((e) => log("warn", `could not delete unreferenced media ${p}: ${e.message}`));
    return result;
  }

  function assertRoom(rec) {
    if (rec.templates.length >= MAX_TEMPLATES) throw new ApiError(409, "too-many-templates", `A location can have up to ${MAX_TEMPLATES} templates of its own. Delete one to make room.`);
  }
  function checkVersion(t, expected) {
    if (expected === undefined || expected === null || expected === "") return;
    if (Number(expected) !== t.version) throw new ApiError(409, "version-conflict", "Someone else changed this template. Reload the page and try again.");
  }
  async function designOf(body, { rec, pharmacy, tx }, stored) {
    const sid = isObj(body) && isObj(body.service) ? body.service.id : null;
    const service = typeof sid === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(sid) ? await tx.get("services", sid) : null;
    return normaliseDesign(body, { media: rec.media, service, typeId: typeIdOf(pharmacy), stored });
  }
  const added = (actor, rec, at, name, design) => {
    const t = { id: store.newId(), version: 1, name, design, createdAt: at, createdBy: actor.uid, updatedAt: at, updatedBy: actor.uid };
    rec.templates.push(t);
    return t;
  };

  const schedulesIn = (sets, pharmacyId, id) => (sets.find((x) => x.id === setIdOf(pharmacyId, id)) || {}).schedules || [];
  const forScreensAudit = (l) => (l ? { orientations: l.orientations, design: sha(l.design) } : null);

  /**
   * One change to what a location has on its screens, published and audit-logged in one transaction (service.js write).
   * fn({t, was, at, design}) returns {action, next}: the launched copy as it will be, or null for off. A change that
   * changes nothing writes nothing.
   */
  async function onScreens(actor, pharmacyId, id, version, fn) {
    await svc.getPharmacy(pharmacyId, actor);
    return svc.write(actor, (cfg) => {
      if (!cfg.pharmacies.has(pharmacyId)) throw new ApiError(404, "not-found", `Pharmacy ${pharmacyId} does not exist`);
      const rec = { templates: [], media: {}, ...cfg.ownTemplates };
      const launches = launchesOf(cfg.ownLaunches.get(pharmacyId));
      const t = find(rec, id), was = launches.find((x) => x.id === id) || null;
      checkVersion(t, version);
      const { action, next } = fn({ t, was, at: cfg.at, design: drawn(rec, t) });
      const same = next && was ? canonical([next.orientations, next.design]) === canonical([was.orientations, was.design]) : !next && !was;
      if (same) return { result: view(rec, launches, t) };
      const after = next ? (was ? launches.map((x) => (x === was ? next : x)) : [...launches, next]) : launches.filter((x) => x !== was);
      // Images only the version that has just gone used.
      const used = usedImages([...rec.templates, ...after]);
      const gone = [...usedImages(launches)].filter((im) => !used.has(im) && rec.media[im]);
      const paths = gone.map((im) => rec.media[im].path);
      for (const im of gone) delete rec.media[im];
      return {
        set: [[LAUNCHES, pharmacyId, { templates: after }], ...(gone.length ? [[COLLECTION, pharmacyId, rec]] : [])],
        republish: [pharmacyId],
        dropMedia: paths,
        audit: { action, entity: "own-template", entityId: id, before: forScreensAudit(was), after: forScreensAudit(next), extra: { pharmacyId, templateName: t.name } },
        result: view(rec, after, t),
      };
    }, { ownTemplatesOf: pharmacyId });
  }

  return {
    async list(actor, pharmacyId) {
      const [{ rec, launches }, sets] = await Promise.all([read(actor, pharmacyId), store.list("scheduleSets")]);
      return { limit: MAX_TEMPLATES, seconds: SECONDS, layouts: LAYOUTS, templates: rec.templates.map((t) => ({ ...view(rec, launches, t), schedules: schedulesIn(sets, pharmacyId, t.id) })) };
    },
    /** Every location the person may see, with its templates and what each has on the screens, for On your screens. */
    async overview(actor) {
      const [pharmacies, recs, live, sets] = await Promise.all([svc.listPharmacies(actor), store.list(COLLECTION), store.list(LAUNCHES), store.list("scheduleSets")]);
      return pharmacies.map(({ id }) => {
        const rec = { templates: [], media: {}, ...recs.find((r) => r.id === id) }, launches = launchesOf(live.find((r) => r.id === id));
        return { pharmacyId: id, templates: rec.templates.map((t) => ({ id: t.id, name: t.name, layout: t.design.layout, launch: launchView(drawn(rec, t), launches.find((x) => x.id === t.id)), schedules: schedulesIn(sets, id, t.id) })) };
      }).filter((r) => r.templates.length);
    },
    async get(actor, pharmacyId, id) {
      const { rec, launches } = await read(actor, pharmacyId);
      return view(rec, launches, find(rec, id));
    },
    create: (actor, pharmacyId, body) => change(actor, pharmacyId, async (at) => {
      assertRoom(at.rec);
      const t = added(actor, at.rec, at.at, nameOf(isObj(body) ? body.name : ""), await designOf(body && body.design, at, null));
      return { action: "create", entityId: t.id, before: null, after: t, result: (rec) => view(rec, at.launches, t) };
    }),
    // {name} renames; {design} replaces the design; both together is the editor's Save. Neither changes a screen.
    update: (actor, pharmacyId, id, body, version) => change(actor, pharmacyId, async (at) => {
      if (!isObj(body) || (body.name === undefined && body.design === undefined)) throw bad("Send a name or a design");
      const t = find(at.rec, id), before = { ...t };
      checkVersion(t, version);
      if (body.name !== undefined) t.name = nameOf(body.name);
      if (body.design !== undefined) t.design = await designOf(body.design, at, t.design);
      Object.assign(t, { version: t.version + 1, updatedAt: at.at, updatedBy: actor.uid });
      return { action: "update", entityId: id, before, after: t, result: (rec) => view(rec, at.launches, t) };
    }),
    duplicate: (actor, pharmacyId, id) => change(actor, pharmacyId, async ({ rec, launches, at }) => {
      const src = find(rec, id);
      assertRoom(rec);
      const t = added(actor, rec, at, `${src.name.slice(0, NAME_MAX - 7)} (copy)`, structuredClone(src.design));
      return { action: "duplicate", entityId: t.id, before: null, after: t, result: (r) => view(r, launches, t) };
    }),
    remove: (actor, pharmacyId, id, version) => change(actor, pharmacyId, async ({ rec, launches, tx }) => {
      const t = find(rec, id);
      checkVersion(t, version);
      if (launches.some((x) => x.id === id)) throw new ApiError(409, "template-on-screens", `${t.name} is on your screens. Take it off the screens first, then delete it.`);
      tx.delete("scheduleSets", setIdOf(pharmacyId, id));
      rec.templates = rec.templates.filter((x) => x !== t);
      return { action: "delete", entityId: id, before: t, after: null, result: () => ({ id, deleted: true }) };
    }),
    // ── on the screens (item 50) ──
    // Launch: the saved version goes on the screens in `orientations`. Already launched: only its orientations change,
    // and the version on the screens stays.
    launch: (actor, pharmacyId, id, body, version) => {
      const orientations = orientationsOf(body);
      return onScreens(actor, pharmacyId, id, version, ({ was, at, design }) => (was
        ? { action: "change-orientation", next: { ...was, orientations, updatedAt: at, updatedBy: actor.uid } }
        : { action: "launch", next: { id, orientations, design, launchedAt: at, launchedBy: actor.uid, updatedAt: at, updatedBy: actor.uid } }));
    },
    // Update on screens: the saved version replaces the one on the screens.
    updateLaunch: (actor, pharmacyId, id, version) => onScreens(actor, pharmacyId, id, version, ({ t, was, at, design }) => {
      if (!was) throw new ApiError(409, "not-launched", `${t.name} is not on your screens. Launch it first.`);
      return { action: "update-on-screens", next: { ...was, design, updatedAt: at, updatedBy: actor.uid } };
    }),
    // Take off screens. The template and its schedules stay.
    takeOff: (actor, pharmacyId, id) => onScreens(actor, pharmacyId, id, undefined, () => ({ action: "take-off-screens", next: null })),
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

module.exports = { createOwnTemplates, mediaPathsOf, LAYOUTS, EFFECTS, MAX_TEMPLATES, MAX_UPLOAD_BYTES, SECONDS, SCHEMA_VERSION, COLLECTION, LAUNCHES };
