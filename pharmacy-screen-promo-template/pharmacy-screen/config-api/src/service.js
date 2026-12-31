"use strict";

// The config service: every read and write the API offers, independent of
// HTTP and of where data is kept (the store, blobs and clock are injected —
// see README.md → "Adapters").
//
// Each write is one store transaction that:
//   1. reads the whole config (pharmacies, promotions, custom templates —
//      small: a few dozen records),
//   2. applies the change and checks it (validation, unique store codes and
//      promo IDs, optimistic version check),
//   3. writes the changed records, rebuilds the published screen config of
//      every pharmacy the change affects, and appends one audit entry.
// So the published config can never disagree with the admin records, and a
// write that fails leaves nothing behind.

const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const {
  ApiError,
  bad,
  isPlainObject,
  normalisePharmacy,
  normalisePromotion,
  normaliseTemplate,
  normaliseService,
  normaliseStoreCode,
  LOCAL_PROMO_ID,
  ORIENTATIONS,
} = require("./validate");
const { BUILTIN_TEMPLATES, BUILTIN_BY_ID, OCCASION_KIND, SALE_KIND, BUILTIN_PROMOTIONS, PERMANENT_CODES, builtInFor, isBuiltInId, builtInView } = require("./builtins");
const { SECTIONS, effectiveContent, secondsSource, keepSeconds } = require("./inherit");
const { DEFAULT_TYPE, typeIdOf, typeOf, masterFor, withTypeMasters, availableTo, isAvailable } = require("./business-types");
const { buildScreenConfig } = require("./publish");
const { MEDIA_PREFIX } = require("./adapters/blobs");
const { serviceSkuFromLabel } = require("./sku");
const { applyFields, applyOwnFields, tidy, stampSaved, withoutRetired } = require("./details");
const { COLLECTION: OWN_TEMPLATES, mediaPathsOf } = require("./own-templates");

const notFound = (what, id) => new ApiError(404, "not-found", `${what} ${id} does not exist`);
const conflict = (code, message) => new ApiError(409, code, message);

const IMAGE_TYPES = {
  "image/png": { ext: "png", magic: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a },
  "image/webp": { ext: "webp", magic: (b) => b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" },
  "image/jpeg": { ext: "jpg", magic: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
};
const UPLOADS = {
  logo: { types: ["image/png", "image/webp"], maxBytes: 2 * 1024 * 1024 },
  background: { types: ["image/png", "image/jpeg", "image/webp"], maxBytes: 5 * 1024 * 1024 },
};

function createConfigService({ store, blobs, now = () => new Date().toISOString(), log = () => {} }) {
  // ── helpers ────────────────────────────────────────────────────────────

  const RECORD_META = ["id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy"];

  function stripMeta(rec) {
    const out = { ...rec };
    for (const k of RECORD_META) delete out[k];
    return out;
  }

  function checkVersion(stored, expectedVersion) {
    if (expectedVersion === undefined || expectedVersion === null || expectedVersion === "") return;
    const want = Number(expectedVersion);
    if (!Number.isInteger(want)) throw bad("expectedVersion must be an integer");
    if ((stored.version || 0) !== want) {
      throw conflict("version-conflict", `This record was changed by someone else (now version ${stored.version || 0}, you had ${want}). Reload it and try again.`);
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

  // For the audit log: the record without bulky content (a short hash per
  // promotion's content instead) and without its bookkeeping fields.
  function auditView(rec) {
    if (!rec) return null;
    const out = withoutRetired(stripMeta(rec));
    if (out.content && typeof out.content === "object") {
      out.content = Object.fromEntries(
        Object.entries(out.content).map(([k, v]) => [k, "sha256:" + crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16)])
      );
    }
    if (out.master && typeof out.master === "object") out.master = "sha256:" + crypto.createHash("sha256").update(JSON.stringify(out.master)).digest("hex").slice(0, 16);
    if (out.typeMasters) out.typeMasters = "sha256:" + crypto.createHash("sha256").update(JSON.stringify(out.typeMasters)).digest("hex").slice(0, 16);
    if (typeof out.html === "string" && out.html.length > 200) out.html = `(${out.html.length} chars) sha256:${crypto.createHash("sha256").update(out.html).digest("hex").slice(0, 16)}`;
    if (typeof out.css === "string" && out.css.length > 200) out.css = `(${out.css.length} chars) sha256:${crypto.createHash("sha256").update(out.css).digest("hex").slice(0, 16)}`;
    return out;
  }

  function changedFields(before, after) {
    const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
    return [...keys].filter((k) => !RECORD_META.includes(k) && k !== "saved" && // who saved each field: the entry says so itself
       JSON.stringify((before || {})[k]) !== JSON.stringify((after || {})[k])).sort();
  }

  function mediaPaths(rec) {
    const out = [];
    if (rec && rec.logo && rec.logo.path) out.push(rec.logo.path);
    if (rec && rec.preview && rec.preview.logo) out.push(rec.preview.logo.path);
    if (rec && rec.backgrounds) for (const o of ORIENTATIONS) if (rec.backgrounds[o] && rec.backgrounds[o].path) out.push(rec.backgrounds[o].path);
    return out;
  }

  // One write transaction (see the header). `mutate(cfg)` gets the current
  // config as Maps keyed by id and returns
  //   { set: [[collection, id, record]], del: [[collection, id]],
  //     audit: { action, entity, entityId, before, after, extra },
  //     result, republish: "all" | [pharmacyIds], unpublish: [storeCodes],
  //     dropMedia: [paths that may now be unreferenced] }
  async function write(actor, mutate, { services = false } = {}) {
    const at = now();
    let orphaned = [];
    const result = await store.transaction(async (tx) => {
      const [pharmacies, promotions, templates, serviceRows, ownRecords] = await Promise.all([
        tx.list("pharmacies"),
        tx.list("promotions"),
        tx.list("templates"),
        services ? tx.list("services") : Promise.resolve([]),
        tx.list(OWN_TEMPLATES),
      ]);
      const cfg = {
        pharmacies: new Map(pharmacies.map((r) => [r.id, r])),
        promotions: new Map(promotions.map((r) => [r.id, r])),
        templates: new Map(templates.map((r) => [r.id, r])),
        services: new Map(serviceRows.map((r) => [r.id, r])),
        at,
      };
      const out = mutate(cfg);
      const sets = out.set || [];
      const dels = out.del || [];

      // The config as it will be after this write, to publish from.
      const next = {
        pharmacies: new Map(cfg.pharmacies),
        promotions: new Map(cfg.promotions),
        templates: new Map(cfg.templates),
      };
      for (const [c, id, rec] of sets) if (next[c]) next[c].set(id, { ...rec, id });
      for (const [c, id] of dels) if (next[c]) next[c].delete(id);

      for (const [c, id, rec] of sets) tx.set(c, id, stripId(rec));
      for (const [c, id] of dels) tx.delete(c, id);

      const toPublish = out.republish === "all" ? [...next.pharmacies.keys()] : out.republish || [];
      const promos = [...next.promotions.values()];
      const customs = [...next.templates.values()];
      for (const pid of new Set(toPublish)) {
        const ph = next.pharmacies.get(pid);
        if (ph) tx.set("screens", ph.storeCode, buildScreenConfig(ph, promos, customs, at, ownRecords.find((x) => x.id === pid)));
      }
      for (const code of out.unpublish || []) {
        if (![...next.pharmacies.values()].some((p) => p.storeCode === code)) tx.delete("screens", code);
      }

      // A write that changes nothing (setPromotionState to the state it already has) leaves no audit entry.
      const a = out.audit;
      if (a) tx.set("audit", `${at.replace(/[^0-9]/g, "")}-${store.newId()}`, {
        at,
        actorUid: actor.uid,
        actorEmail: actor.email || null,
        action: a.action,
        entity: a.entity,
        entityId: a.entityId,
        changedFields: changedFields(a.before, a.after),
        before: auditView(a.before),
        after: auditView(a.after),
        ...(a.extra || {}),
      });

      // Media no record will point at once this commits.
      const stillUsed = new Set([...next.pharmacies.values(), ...next.templates.values()].flatMap(mediaPaths));
      orphaned = (out.dropMedia || []).filter((p) => p && !stillUsed.has(p));
      return out.result;
    });
    for (const p of orphaned) {
      try {
        await blobs.delete(p);
      } catch (err) {
        log("warn", `could not delete unreferenced media ${p}: ${err.message}`);
      }
    }
    return result;
  }

  function stripId(rec) {
    const { id, ...rest } = rec;
    return rest;
  }

  const withId = (id, rec) => ({ id, ...rec });
  /** A location as it is answered (src/details.js withoutRetired). */
  const view = (id, rec) => withId(id, withoutRetired(rec));

  function assertStoreCodeFree(cfg, storeCode, exceptId) {
    for (const p of cfg.pharmacies.values()) {
      if (p.storeCode === storeCode && p.id !== exceptId) throw conflict("duplicate-store-code", `Store code ${storeCode} is already used by ${p.name || "another location"}`);
    }
  }

  function assertPromoIdFree(cfg, promoId) {
    for (const p of cfg.promotions.values()) {
      if (p.promoId === promoId) throw conflict("duplicate-promo-id", `Code ${promoId} is already used by ${p.name}`);
    }
  }

  function assertTemplateExists(cfg, templateId) {
    if (!isBuiltInId(templateId) && !cfg.templates.has(templateId)) throw bad(`templateId ${templateId} is not a built-in or custom template`);
  }

  function templateView(t) {
    return t.builtIn ? builtInView(t) : { ...t, builtIn: false };
  }

  // ── pharmacies ─────────────────────────────────────────────────────────

  // ── store users ────────────────────────────────────────────────────────
  // A store user (actor.admin false, actor.stores = their store codes, from a
  // Personalisation Hub Retail Admin session) sees and edits only the
  // pharmacies with one of those codes, and changes only their own version of
  // head office's templates: its content, but no scene's seconds, and which of
  // its sections are detached from the master. Only head office sets a location's
  // business type, and a template that is not for that type (item 61) is in none
  // of a store user's answers and can't be changed. (Its own details, for the previews on
  // its page only: setPharmacyDetails and the logo. Their local promos: src/own-templates.js.)
  // No actor (the seed, internal calls) and admins are not narrowed.
  const narrowed = (actor) => !!actor && actor.admin !== true;
  function assertOwnPharmacy(actor, rec) {
    if (!narrowed(actor)) return;
    if (!rec || !(actor.stores || []).includes(rec.storeCode)) throw new ApiError(403, "forbidden", "This location is not one of yours");
  }
  // Whose details a save changes (src/details.js): the location's own, always for a store user and for anyone who saves on
  // the location's page (`previews`), else head office's.
  const savesOwn = (actor, { previews } = {}) => narrowed(actor) || previews === true;
  const STORE_USER_FIELDS = new Set(["detached"]);
  const notAvailable = () => new ApiError(403, "template-not-available", "This template is not available for your location, so nothing was saved. Reload the page to see the ones that are.");
  /** The ids of the promotions that are not for the business type of location `rec`. */
  const hiddenAt = (rec, promotions) => new Set([...promotions].filter((p) => !isAvailable(p, typeIdOf(rec))).map((p) => p.id));
  /** A location as `actor` is answered: for a store user without its own versions of the templates hidden from it, which
   *  stay stored. */
  function viewFor(actor, promotions, id, rec) {
    const out = view(id, rec), hidden = narrowed(actor) ? hiddenAt(rec, promotions) : null;
    if (!hidden || !hidden.size) return out;
    for (const k of ["content", "detached", "promotionStates"]) {
      if (!out[k]) continue;
      out[k] = Object.fromEntries(Object.entries(out[k]).filter(([promotionId]) => !hidden.has(promotionId)));
      if (k !== "content" && !Object.keys(out[k]).length) delete out[k];
    }
    return out;
  }
  // The sections a store user asks to manage, of any template it has. What is stored for one that has gone, or is not
  // for its business type, stays.
  function storeDetached(cfg, stored, asked) {
    if (!isPlainObject(asked)) throw bad("detached must be an object keyed by promotion id");
    const was = stored.detached || {}, gone = (id) => !cfg.promotions.has(id), hidden = hiddenAt(stored, cfg.promotions.values());
    if (Object.keys(asked).some((id) => hidden.has(id) && !isDeepStrictEqual(asked[id], was[id]))) throw notAvailable();
    const unknown = Object.keys(asked).find((id) => gone(id) && !isDeepStrictEqual(asked[id], was[id]));
    if (unknown !== undefined) throw notFound("Promotion", unknown);
    return { ...Object.fromEntries(Object.entries(was).filter(([id]) => gone(id) || hidden.has(id))), ...asked };
  }

  async function listPharmacies(actor) {
    const all = await store.list("pharmacies");
    const rows = narrowed(actor) ? all.filter((r) => (actor.stores || []).includes(r.storeCode)) : all;
    const promotions = narrowed(actor) ? await store.list("promotions") : [];
    return rows
      .map((r) => viewFor(actor, promotions, r.id, r))
      .map(({ content, ...rest }) => ({ ...rest, promotionsWithContent: Object.keys(content || {}).sort() }))
      .sort((a, b) => a.storeCode.localeCompare(b.storeCode));
  }

  async function getPharmacy(id, actor) {
    const rec = await store.get("pharmacies", id);
    // A store user gets the same answer for someone else's pharmacy as for
    // one that does not exist, so ids cannot be probed.
    if (narrowed(actor)) assertOwnPharmacy(actor, rec);
    if (!rec) throw notFound("Location", id);
    return viewFor(actor, narrowed(actor) ? await store.list("promotions") : [], id, rec);
  }

  // `opts.id` lets the seed (../seed/) create records under fixed ids so a
  // re-run finds them again; the HTTP API never passes it.
  function newRecordId(cfg, collection, opts) {
    if (!opts || opts.id === undefined) return store.newId();
    const id = String(opts.id);
    if (cfg[collection].has(id)) throw conflict("duplicate-id", `${collection} ${id} already exists`);
    return id;
  }

  // ── business types (src/business-types.js, REQUIREMENTS.md item 45) ─────
  const slotsOf = (content) => (content && Array.isArray(content.slots) ? content.slots : []).filter((x) => x && typeof x === "object");
  const slotServices = (contents) => new Set(contents.flatMap(slotsOf).map((x) => x.svc).filter(Boolean));
  const hasServices = (contents) => slotServices(contents.filter(Boolean)).size > 0;

  // Only services of the location's own type can be added. A slot already there (`had`: the content before, and the
  // master it may have come from) is left alone, so a location that changed type can still edit what it kept.
  function assertServicesOfType(cfg, typeId, contents, had) {
    const known = slotServices(had);
    for (const id of slotServices(contents)) {
      const s = cfg.services.get(id);
      if (s && !known.has(id) && typeIdOf(s) !== typeId) {
        throw bad(`${s.label} is a ${typeOf(s).name} service, so it cannot be added to a ${typeOf({ businessType: typeId }).name} template`);
      }
    }
  }
  const mastersOf = (cfg, typeId) => [...cfg.promotions.values()].map((p) => masterFor(p, typeId));

  // The library services of type `typeId` that `rec`'s screens show, and the promotions showing them. A slot is a
  // service by its id or, typed by hand or seeded without one, by its label. Only a promotion-scenes design draws its
  // slots: the master of another (Closed) may carry some that no screen shows.
  function servicesInUse(cfg, rec, typeId) {
    const names = new Set(), promotions = new Set();
    const key = (v) => String(v || "").trim().toLowerCase();
    const library = [...cfg.services.values()].filter((s) => typeIdOf(s) === typeId);
    for (const p of cfg.promotions.values()) {
      if (!isAvailable(p, typeId)) continue;
      const { kind } = cfg.templates.get(p.templateId) || BUILTIN_BY_ID.get(p.templateId) || {};
      if (kind && kind !== "promotion-scenes") continue;
      const plays = effectiveContent(masterFor(p, typeId), (rec.content || {})[p.id], (rec.detached || {})[p.id]);
      for (const x of slotsOf(plays)) {
        const s = library.find((v) => (x.svc ? v.id === x.svc : key(v.label) === key(x.label)));
        if (s) { names.add(s.label); promotions.add(p.name); }
      }
    }
    return { services: [...names], promotions: [...promotions] };
  }

  // `data` (the location with its new type) with everything that was its own still playing:
  //   - a promotion that had no master played the location's own content, so where the new type has a master, those
  //     sections become managed separately;
  //   - its own Fallback copy keeps its edited lines; the line nobody edited, which names the kind of business,
  //     follows the type.
  // Sections it inherits follow the new type's master.
  function keepOwnContent(cfg, stored, data) {
    const was = typeIdOf(stored), is = typeIdOf(data);
    const content = { ...data.content }, detached = { ...(data.detached || {}) };
    for (const p of cfg.promotions.values()) {
      const own = content[p.id];
      if (!own) continue;
      if (!masterFor(p, was) && masterFor(p, is)) {
        const sections = Object.keys(SECTIONS).filter((s) => SECTIONS[s].some((k) => own[k] !== undefined));
        if (sections.length) detached[p.id] = sections;
      }
    }
    const from = typeOf(stored).thanks, to = typeOf(data).thanks;
    const fallback = data.fallback && { beats: data.fallback.beats.map((b) => (b.text === from ? { text: to } : b)) };
    return normalisePharmacy({ content, detached }, fallback ? { ...data, fallback } : data);
  }

  // A new location needs its store code and its business type, which head office picks: none is ever assumed. (The seed's,
  // under `opts.id`, are the launch pharmacies.) Its name can follow.
  async function createPharmacy(actor, body, opts) {
    return write(actor, (cfg) => {
      const data = normalisePharmacy(body, {}, { nameOptional: true });
      if (!body.businessType && !(opts && opts.id !== undefined)) throw bad("Choose a business type.");
      assertStoreCodeFree(cfg, data.storeCode);
      const typeId = typeIdOf(data);
      assertServicesOfType(cfg, typeId, Object.values(data.content), mastersOf(cfg, typeId));
      const id = newRecordId(cfg, "pharmacies", opts);
      const rec = stamp(stampSaved(null, data, "hq", cfg.at), actor, cfg.at);
      return {
        set: [["pharmacies", id, rec]],
        republish: [id],
        audit: { action: "create", entity: "pharmacy", entityId: id, before: null, after: rec },
        result: view(id, rec),
      };
    }, { services: hasServices(Object.values((body && body.content) || {})) });
  }

  // Changing `businessType` while services of the old type are on the location's screens is refused with 409
  // `services-in-use` (details: which services and promotions) until it is sent again with `confirmServices: true`.
  async function updatePharmacy(actor, id, body, expectedVersion) {
    return write(actor, (cfg) => {
      const stored = cfg.pharmacies.get(id);
      assertOwnPharmacy(actor, stored);
      if (!stored) throw notFound("Location", id);
      checkVersion(stored, expectedVersion ?? (body && body.expectedVersion));
      const { expectedVersion: _ignored, confirmServices, ...fields } = body || {};
      if (narrowed(actor)) {
        if (fields.businessType !== undefined) throw new ApiError(403, "forbidden", "The business type is set by head office, so it was not changed. Contact your administrator to change it, and reload the page.");
        const extra = Object.keys(fields).filter((k) => !STORE_USER_FIELDS.has(k));
        if (extra.length) throw new ApiError(403, "forbidden", "Only an administrator can change this location's details");
        if (fields.detached !== undefined) fields.detached = storeDetached(cfg, stored, fields.detached);
      }
      let data = normalisePharmacy(fields, stripMeta(stored));
      assertStoreCodeFree(cfg, data.storeCode, id);
      const typeId = typeIdOf(data), was = typeIdOf(stored);
      assertServicesOfType(cfg, typeId, Object.values(data.content), [...Object.values(stored.content || {}), ...mastersOf(cfg, typeId)]);
      if (typeId !== was) {
        const used = servicesInUse(cfg, stored, was);
        if (used.services.length && confirmServices !== true) {
          throw new ApiError(409, "services-in-use", `${typeOf(stored).name} services are in use at ${stored.name}: ${used.services.join(", ")}`, used);
        }
        data = keepOwnContent(cfg, stored, data);
      }
      const rec = stamp(stampSaved(stored, data, "hq", cfg.at), actor, cfg.at, stored);
      return {
        set: [["pharmacies", id, rec]],
        republish: [id],
        unpublish: stored.storeCode !== data.storeCode ? [stored.storeCode] : [],
        audit: { action: "update", entity: "pharmacy", entityId: id, before: stored, after: rec },
        result: viewFor(actor, cfg.promotions.values(), id, rec),
      };
    }, { services: Boolean(body && (body.businessType !== undefined || hasServices(Object.values(body.content || {})))) });
  }

  // A location's details (src/details.js): head office's, or the location's own (savesOwn). Only the ones sent change, and
  // the last save of each wins, so there is no version check. Screens are sent a new config only when what they are
  // published changes: head office's name or colours, never the location's own.
  async function setPharmacyDetails(actor, id, body, opts) {
    const mine = savesOwn(actor, opts);
    return write(actor, (cfg) => {
      const stored = cfg.pharmacies.get(id);
      assertOwnPharmacy(actor, stored);
      if (!stored) throw notFound("Location", id);
      const was = stripMeta(stored);
      if (mine) {
        const preview = applyOwnFields(stored.preview, body);
        return isDeepStrictEqual(preview, stored.preview || {}) ? { result: viewFor(actor, cfg.promotions.values(), id, stored) } : ownDetails(cfg, actor, id, stored, preview);
      }
      const data = normalisePharmacy({}, { ...was, ...applyFields(stored, body) });
      if (["name", "colours"].every((k) => isDeepStrictEqual(data[k], stored[k])) && isDeepStrictEqual(data.details || {}, stored.details || {})) return { result: view(id, stored) };
      const rec = stamp(stampSaved(stored, data, "hq", cfg.at), actor, cfg.at, stored);
      return {
        set: [["pharmacies", id, rec]],
        republish: data.name !== stored.name || !isDeepStrictEqual(data.colours, stored.colours) ? [id] : [],
        audit: { action: "update", entity: "pharmacy", entityId: id, before: stored, after: rec },
        result: view(id, rec),
      };
    });
  }

  // The write that stores a location's own details as `preview`. Nothing is published.
  function ownDetails(cfg, actor, id, stored, preview, audit = { action: "update" }) {
    const rec = stamp({ ...stripMeta(stored), preview: stampSaved(stored.preview, preview, "store", cfg.at) }, actor, cfg.at, stored);
    return {
      set: [["pharmacies", id, rec]],
      dropMedia: stored.preview && stored.preview.logo ? [stored.preview.logo.path] : [],
      audit: { entity: "pharmacy", entityId: id, before: stored, after: rec, ...audit },
      result: viewFor(actor, cfg.promotions.values(), id, rec),
    };
  }

  // One promotion's content for one pharmacy, so two admins editing
  // different promotions of the same pharmacy don't overwrite each other.
  async function setPharmacyContent(actor, id, promotionId, body, expectedVersion) {
    return write(actor, (cfg) => {
      const stored = cfg.pharmacies.get(id);
      assertOwnPharmacy(actor, stored);
      if (!stored) throw notFound("Location", id);
      if (!cfg.promotions.has(promotionId)) throw notFound("Promotion", promotionId);
      if (narrowed(actor) && !isAvailable(cfg.promotions.get(promotionId), typeIdOf(stored))) throw notAvailable();
      checkVersion(stored, expectedVersion);
      const data = normalisePharmacy({ content: { ...(stored.content || {}), [promotionId]: body } }, stripMeta(stored));
      const typeId = typeIdOf(stored);
      if (narrowed(actor)) {
        const plays = secondsSource(masterFor(cfg.promotions.get(promotionId), typeId), (stored.content || {})[promotionId], (stored.detached || {})[promotionId]);
        data.content[promotionId] = keepSeconds(data.content[promotionId], plays);
      }
      assertServicesOfType(cfg, typeId, [data.content[promotionId]], [...Object.values(stored.content || {}), ...mastersOf(cfg, typeId)]);
      const rec = stamp(data, actor, cfg.at, stored);
      return {
        set: [["pharmacies", id, rec]],
        republish: [id],
        audit: { action: "update", entity: "pharmacy", entityId: id, before: stored, after: rec, extra: { promotionId } },
        result: viewFor(actor, cfg.promotions.values(), id, rec),
      };
    }, { services: hasServices([body]) });
  }

  // Active / Inactive: whether one of the pharmacy's promotions is marked as running on its screens (REQUIREMENTS.md
  // item 37). Administrators only (src/api.js): a location switches its own local promos (src/own-templates.js). No
  // version check (a tap must not fail because the editor saved meanwhile); the answer carries the new version.
  // Nothing is republished: no screen reads it. Unchanged state is no write (no audit entry, `since` kept).
  async function setPromotionState(actor, id, promotionId, body) {
    if (!body || typeof body.active !== "boolean") throw bad("active must be true or false");
    const active = body.active;
    return write(actor, (cfg) => {
      const stored = cfg.pharmacies.get(id);
      assertOwnPharmacy(actor, stored);
      if (!stored) throw notFound("Location", id);
      const promotion = cfg.promotions.get(promotionId);
      if (!promotion) throw notFound("Promotion", promotionId);
      const states = stored.promotionStates || {};
      const was = states[promotionId] ? states[promotionId].active : promotion.startsInactive !== true;
      if (was === active) return { result: view(id, stored) };
      const next = { ...states, [promotionId]: { active, since: cfg.at, by: actor.uid } };
      const data = normalisePharmacy({}, { ...stripMeta(stored), promotionStates: next });
      const rec = stamp(data, actor, cfg.at, stored);
      return {
        set: [["pharmacies", id, rec]],
        audit: {
          action: "update",
          entity: "pharmacy",
          entityId: id,
          before: stored,
          after: rec,
          extra: { promotionId, promotionState: { before: was ? "active" : "inactive", after: active ? "active" : "inactive" } },
        },
        result: view(id, rec),
      };
    });
  }

  async function deletePharmacy(actor, id, expectedVersion) {
    // The templates it made itself, and their images, go with it.
    const own = await store.get(OWN_TEMPLATES, id);
    return write(actor, (cfg) => {
      const stored = cfg.pharmacies.get(id);
      if (!stored) throw notFound("Location", id);
      checkVersion(stored, expectedVersion);
      return {
        del: [["pharmacies", id], ...(own ? [[OWN_TEMPLATES, id]] : [])],
        unpublish: [stored.storeCode],
        dropMedia: [...mediaPaths(stored), ...mediaPathsOf(own)],
        audit: { action: "delete", entity: "pharmacy", entityId: id, before: stored, after: null },
        result: { id, deleted: true },
      };
    });
  }

  // ── promotions ─────────────────────────────────────────────────────────

  /** A promotion as it is answered: every type's master, and the types it is for, filled in. */
  const promotionView = (p) => ({ ...withTypeMasters(p), availableTo: availableTo(p) });

  /** `promotions` as `actor` may know of them: for a store user, the ones for the business type of a location of theirs. */
  async function shownTo(actor, promotions) {
    if (!narrowed(actor)) return promotions;
    const types = new Set((await store.list("pharmacies")).filter((r) => (actor.stores || []).includes(r.storeCode)).map(typeIdOf));
    return promotions.filter((p) => [...types].some((id) => isAvailable(p, id)));
  }

  async function listPromotions(actor) {
    const rows = await shownTo(actor, await store.list("promotions"));
    return rows.sort((a, b) => a.promoId.localeCompare(b.promoId)).map(promotionView);
  }

  async function getPromotion(id) {
    const rec = await store.get("promotions", id);
    if (!rec) throw notFound("Promotion", id);
    return promotionView(withId(id, rec));
  }

  // Sales Promos and the six day templates (src/builtins.js BUILTIN_PROMOTIONS) are built in: each has its own code
  // and its own template, reserved for each other, and can't be deleted. Any other promotion picks from the rest.
  const isBuiltInPromotion = (p) => Boolean(p) && BUILTIN_PROMOTIONS.get(p.promoId) === p.templateId;
  function assertTemplateForCode(data, stored) {
    if (stored && isBuiltInPromotion(stored) && !isBuiltInPromotion(data)) {
      throw conflict("builtin-promotion", `${stored.name} is a built-in promotion: its code and design can't be changed`);
    }
    const t = BUILTIN_BY_ID.get(data.templateId);
    // A template copied from one of them (createPromotion `from`) keeps the design it was copied with.
    const copied = Boolean(data.basedOn) && (!stored || stored.templateId === data.templateId);
    if (t && (t.kind === OCCASION_KIND || t.kind === SALE_KIND) && !isBuiltInPromotion(data) && !copied) {
      const code = [...BUILTIN_PROMOTIONS].find(([, id]) => id === t.id);
      throw bad(code ? `The ${t.name} template is used only by the promotion with code ${code[0]}` : `The ${t.name} template is what screens show when there is nothing to play, so no promotion can use it`);
    }
    // A new promotion can't take a built-in's code for another design.
    if (!stored && BUILTIN_PROMOTIONS.has(data.promoId) && !isBuiltInPromotion(data)) throw conflict("reserved-promo-id", `Code ${data.promoId} is kept for a built-in template`);
  }

  // What a new template copies from `src` (New template, Duplicate): its design and every business type's master, written
  // out in full, since a type's starting master can depend on the code. A design with HTML of its own is copied too, so
  // editing one template never changes the other; its background images are shared until either is replaced.
  function copyOf(cfg, actor, src, name) {
    const design = cfg.templates.get(src.templateId);
    const id = design ? store.newId() : src.templateId;
    const { master, typeMasters } = withTypeMasters(src);
    return {
      fields: { templateId: id, availableTo: availableTo(src), ...(master ? { master } : {}), ...(typeMasters ? { typeMasters } : {}) },
      basedOn: src.basedOn || src.promoId,
      set: design ? [["templates", id, stamp(normaliseTemplate({ name, kind: design.kind, basedOn: src.templateId, html: design.html, css: design.css }, { backgrounds: design.backgrounds || {} }), actor, cfg.at)]] : [],
    };
  }

  // {name, promoId, templateId, …}, or {name, promoId, from: <promotion id>} to start as a copy of another one. Either may
  // say which business types it is for (`availableTo`); a copy is for the ones its original is for unless it does.
  async function createPromotion(actor, body, opts) {
    return write(actor, (cfg) => {
      // A promotion an administrator creates starts Inactive for every pharmacy until the pharmacy marks it Active
      // (Promo Performance, the editor's switch). The seed (opts.id, never sent over HTTP) creates the launch
      // promotions, which stay Active.
      const seeded = Boolean(opts && opts.id !== undefined);
      const from = body && !seeded ? body.from : undefined;
      if (from !== undefined && !cfg.promotions.has(from)) throw bad("The template to start from no longer exists. Reload the page.");
      const copy = from === undefined ? null : copyOf(cfg, actor, cfg.promotions.get(from), body.name);
      const data = normalisePromotion(copy ? { name: body.name, promoId: body.promoId, ...copy.fields, ...(body.availableTo === undefined ? {} : { availableTo: body.availableTo }) } : body, seeded ? {} : { startsInactive: true, ...(copy ? { basedOn: copy.basedOn } : {}) });
      assertPromoIdFree(cfg, data.promoId);
      if (!copy) assertTemplateExists(cfg, data.templateId);
      assertTemplateForCode(data, null);
      const id = newRecordId(cfg, "promotions", opts);
      const rec = stamp(data, actor, cfg.at);
      return {
        set: [...(copy ? copy.set : []), ["promotions", id, rec]],
        republish: "all",
        audit: { action: "create", entity: "promotion", entityId: id, before: null, after: rec, ...(copy ? { extra: { copiedFrom: from } } : {}) },
        result: promotionView(withId(id, rec)),
      };
    });
  }

  async function updatePromotion(actor, id, body, expectedVersion) {
    return write(actor, (cfg) => {
      const stored = cfg.promotions.get(id);
      if (!stored) throw notFound("Promotion", id);
      checkVersion(stored, expectedVersion ?? (body && body.expectedVersion));
      const { expectedVersion: _ignored, ...fields } = body || {};
      const data = normalisePromotion(fields, stripMeta(stored));
      for (const typeId of fields.master ? [DEFAULT_TYPE, ...Object.keys(fields.typeMasters || {})] : Object.keys(fields.typeMasters || {})) {
        assertServicesOfType(cfg, typeId, [masterFor(data, typeId)], [masterFor(stored, typeId)]);
      }
      assertTemplateExists(cfg, data.templateId);
      assertTemplateForCode(data, stored);
      // The code is in the campaign URLs Personalisation Hub plays, so it is fixed once created.
      if (data.promoId !== stored.promoId) throw conflict("promo-id-fixed", `A promotion's code can't be changed once created (this one is ${stored.promoId})`);
      const rec = stamp(data, actor, cfg.at, stored);
      // Which types it is for: the audit entry spells both lists out, and when nothing else changed only the locations of
      // a type it was added to or taken from are published again.
      const was = availableTo(stored), is = availableTo(rec), moved = [...was, ...is].filter((t) => !(was.includes(t) && is.includes(t)));
      const onlyMoved = moved.length > 0 && changedFields(stored, rec).join() === "availableTo";
      return {
        set: [["promotions", id, rec]],
        republish: onlyMoved ? [...cfg.pharmacies.values()].filter((ph) => moved.includes(typeIdOf(ph))).map((ph) => ph.id) : "all",
        audit: { action: "update", entity: "promotion", entityId: id, before: stored, after: rec, ...(moved.length ? { extra: { availableTo: { before: was, after: is } } } : {}) },
        result: promotionView(withId(id, rec)),
      };
    }, { services: hasServices(Object.values((body && body.typeMasters) || {}).concat((body && body.master) || [])) });
  }

  // A pharmacy's content for a deleted promotion is kept (under the
  // promotion's id) but no longer published; it does no harm and keeps the
  // delete reversible from the audit log.
  async function deletePromotion(actor, id, expectedVersion) {
    return write(actor, (cfg) => {
      const stored = cfg.promotions.get(id);
      if (!stored) throw notFound("Promotion", id);
      checkVersion(stored, expectedVersion);
      if (PERMANENT_CODES.includes(stored.promoId)) throw conflict("builtin-promotion", `${stored.name} is a built-in template and can't be deleted`);
      return {
        del: [["promotions", id]],
        republish: "all",
        audit: { action: "delete", entity: "promotion", entityId: id, before: stored, after: null },
        result: { id, deleted: true },
      };
    });
  }

  // ── templates ──────────────────────────────────────────────────────────

  // A store user is not given a design that only templates hidden from it use.
  async function listTemplates(actor) {
    let hidden = new Set();
    if (narrowed(actor)) {
      const all = await store.list("promotions"), shown = await shownTo(actor, all), used = new Set(shown.map((p) => p.templateId));
      hidden = new Set(all.map((p) => p.templateId).filter((id) => !used.has(id)));
    }
    const customs = (await store.list("templates")).map((t) => ({ ...t, builtIn: false })).sort((a, b) => a.name.localeCompare(b.name));
    return [...BUILTIN_TEMPLATES.map(builtInView), ...customs].filter((t) => !hidden.has(t.id));
  }

  async function getTemplate(id) {
    if (isBuiltInId(id)) return builtInView(BUILTIN_BY_ID.get(id));
    const rec = await store.get("templates", id);
    if (!rec) throw notFound("Template", id);
    return { id, ...rec, builtIn: false };
  }

  const readOnly = (id) => new ApiError(403, "read-only", `${BUILTIN_BY_ID.get(id).name} is a built-in template and cannot be changed. Clone it to make an editable copy.`);

  async function createTemplate(actor, body) {
    return write(actor, (cfg) => {
      const data = normaliseTemplate(body);
      if (data.basedOn) assertTemplateExists(cfg, data.basedOn);
      const id = store.newId();
      const rec = stamp(data, actor, cfg.at);
      return {
        set: [["templates", id, rec]],
        audit: { action: "create", entity: "template", entityId: id, before: null, after: rec },
        result: templateView(withId(id, rec)),
      };
    });
  }

  async function cloneTemplate(actor, sourceId, body) {
    return write(actor, (cfg) => {
      const src = isBuiltInId(sourceId) ? BUILTIN_BY_ID.get(sourceId) : cfg.templates.get(sourceId) && withId(sourceId, cfg.templates.get(sourceId));
      if (!src) throw notFound("Template", sourceId);
      if (src.kind === SALE_KIND) throw bad(`${src.name} is the Sales Promos template: it has no editable HTML to clone. Edit the sale's copy on the Sales Promos tab.`);
      if (src.kind === OCCASION_KIND) throw bad(`${src.name} has no editable HTML to clone. Edit its copy on its own tab.`);
      const name = body && body.name !== undefined ? body.name : `${src.name} (copy)`;
      // The clone shares the source's background objects until either is
      // replaced; a shared object is only deleted once nothing points at it.
      const data = normaliseTemplate(
        { name, kind: src.kind, basedOn: src.id, html: src.html, css: src.css },
        { backgrounds: src.backgrounds || {} }
      );
      const id = store.newId();
      const rec = stamp(data, actor, cfg.at);
      return {
        set: [["templates", id, rec]],
        audit: { action: "clone", entity: "template", entityId: id, before: null, after: rec, extra: { clonedFrom: src.id } },
        result: templateView(withId(id, rec)),
      };
    });
  }

  async function updateTemplate(actor, id, body, expectedVersion) {
    if (isBuiltInId(id)) throw readOnly(id);
    return write(actor, (cfg) => {
      const stored = cfg.templates.get(id);
      if (!stored) throw notFound("Template", id);
      checkVersion(stored, expectedVersion ?? (body && body.expectedVersion));
      const { expectedVersion: _ignored, ...fields } = body || {};
      // A template's kind is fixed once made: it decides which built-in its
      // promotions fall back to, and which renderer the screen uses.
      if (fields.kind !== undefined && fields.kind !== stored.kind) throw bad("kind cannot be changed; clone the matching built-in instead");
      const data = normaliseTemplate(fields, stripMeta(stored));
      const rec = stamp(data, actor, cfg.at, stored);
      return {
        set: [["templates", id, rec]],
        republish: "all",
        audit: { action: "update", entity: "template", entityId: id, before: stored, after: rec },
        result: templateView(withId(id, rec)),
      };
    });
  }

  // Requirement: deleting a custom template falls every promotion that used
  // it back to the matching built-in (same kind).
  async function deleteTemplate(actor, id, expectedVersion) {
    if (isBuiltInId(id)) throw readOnly(id);
    return write(actor, (cfg) => {
      const stored = cfg.templates.get(id);
      if (!stored) throw notFound("Template", id);
      checkVersion(stored, expectedVersion);
      const fallback = builtInFor(stored.kind);
      const set = [];
      for (const p of cfg.promotions.values()) {
        if (p.templateId === id) set.push(["promotions", p.id, stamp({ ...stripMeta(p), templateId: fallback.id }, actor, cfg.at, p)]);
      }
      return {
        set,
        del: [["templates", id]],
        republish: "all",
        dropMedia: mediaPaths(stored),
        audit: {
          action: "delete",
          entity: "template",
          entityId: id,
          before: stored,
          after: null,
          extra: { fallbackTemplateId: fallback.id, promotionsFellBack: set.map(([, pid]) => pid) },
        },
        result: { id, deleted: true, fallbackTemplateId: fallback.id, promotionsFellBack: set.map(([, pid]) => pid) },
      };
    });
  }

  // ── service library ────────────────────────────────────────────────────

  // Each service's SKU (item 42): our own, PHS- and a short code, the same at every pharmacy. Set when the service is
  // created (an administrator's, checked and unique, else made from the label), and never changed afterwards, so a
  // renamed service keeps it. A service stored before SKUs existed shows one made from its label until it is next
  // written (or the seed fills it in), when that one is kept.
  const skusOf = (services, exceptId) => new Set([...services.entries()].filter(([id]) => id !== exceptId).map(([, r]) => r.sku).filter(Boolean));
  function withSku(rows) {
    const taken = new Set(rows.map((r) => r.sku).filter(Boolean));
    return rows.map((r) => {
      if (r.sku) return r;
      const sku = serviceSkuFromLabel(r.label, taken);
      taken.add(sku);
      return { ...r, sku };
    });
  }

  async function listServices() {
    const rows = withSku(await store.list("services")).map((r) => ({ ...r, businessType: typeIdOf(r) }));
    return rows.sort((a, b) => (a.category || "").localeCompare(b.category || "") || a.label.localeCompare(b.label));
  }

  async function getService(id) {
    const rec = await store.get("services", id);
    if (!rec) throw notFound("Service", id);
    if (!rec.sku) return (await listServices()).find((r) => r.id === id) || withId(id, rec);
    return withId(id, rec);
  }

  async function createService(actor, body, opts) {
    return write(
      actor,
      (cfg) => {
        const data = normaliseService(body);
        const taken = skusOf(cfg.services);
        if (data.sku && taken.has(data.sku)) throw conflict("duplicate-sku", `Another service already has SKU ${data.sku}`);
        if (!data.sku) data.sku = serviceSkuFromLabel(data.label, taken);
        const id = newRecordId(cfg, "services", opts);
        const rec = stamp(data, actor, cfg.at);
        return {
          set: [["services", id, rec]],
          audit: { action: "create", entity: "service", entityId: id, before: null, after: rec },
          result: withId(id, rec),
        };
      },
      { services: true }
    );
  }

  async function updateService(actor, id, body, expectedVersion) {
    return write(
      actor,
      (cfg) => {
        const stored = cfg.services.get(id);
        if (!stored) throw notFound("Service", id);
        checkVersion(stored, expectedVersion ?? (body && body.expectedVersion));
        const { expectedVersion: _ignored, ...fields } = body || {};
        // The SKU never changes: the same one may be sent back, a different one is refused. One the record lacks
        // (stored before SKUs) is made from the name it had, so renaming it now keeps the SKU it was shown with.
        // A record without one may be given one once (the seed fills in the library's own codes this way).
        const asked = fields.sku !== undefined && fields.sku !== null && fields.sku !== "" ? normaliseService({ label: "x", sku: fields.sku }).sku : null;
        let before = stored.sku || null;
        if (!before && asked) {
          if (skusOf(cfg.services, id).has(asked)) throw conflict("duplicate-sku", `Another service already has SKU ${asked}`);
          before = asked;
        }
        if (!before) before = serviceSkuFromLabel(stored.label, skusOf(cfg.services, id));
        if (asked && asked !== before) throw bad(`A service's SKU cannot be changed (this one is ${before})`);
        const data = normaliseService({ ...fields, sku: before }, stripMeta(stored));
        const rec = stamp(data, actor, cfg.at, stored);
        return {
          set: [["services", id, rec]],
          audit: { action: "update", entity: "service", entityId: id, before: stored, after: rec },
          result: withId(id, rec),
        };
      },
      { services: true }
    );
  }

  async function deleteService(actor, id, expectedVersion) {
    return write(
      actor,
      (cfg) => {
        const stored = cfg.services.get(id);
        if (!stored) throw notFound("Service", id);
        checkVersion(stored, expectedVersion);
        return {
          del: [["services", id]],
          audit: { action: "delete", entity: "service", entityId: id, before: stored, after: null },
          result: { id, deleted: true },
        };
      },
      { services: true }
    );
  }

  // ── uploads (logo, template backgrounds) ──────────────────────────────

  function checkImage(kind, contentType, buffer) {
    const rule = UPLOADS[kind];
    const type = String(contentType || "").split(";")[0].trim().toLowerCase();
    if (!rule.types.includes(type)) throw new ApiError(415, "unsupported-media-type", `${kind} must be ${rule.types.join(" or ")}`);
    if (!buffer || !buffer.length) throw bad("The upload is empty");
    if (buffer.length > rule.maxBytes) throw new ApiError(413, "too-large", `${kind} must be at most ${rule.maxBytes / 1024 / 1024} MB`);
    if (!IMAGE_TYPES[type].magic(buffer)) throw bad(`The file is not a valid ${type} image`);
    return { type, ext: IMAGE_TYPES[type].ext, hash: crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 20) };
  }

  // Upload first, then point the record at it in a transaction; if the
  // transaction fails the fresh object is removed again.
  async function withUpload(path, buffer, type, run) {
    const media = await blobs.put(path, buffer, type);
    try {
      return await run({ path: media.path, url: media.url, contentType: type });
    } catch (err) {
      await blobs.delete(path).catch(() => {});
      throw err;
    }
  }

  // The logo, as the other details: head office's, or the location's own (savesOwn), which is a file of its own.
  async function setLogo(actor, id, contentType, buffer, opts) {
    const img = checkImage("logo", contentType, buffer), mine = savesOwn(actor, opts);
    await getPharmacy(id, actor);
    const path = `${MEDIA_PREFIX}logos/${id}/${mine ? "preview-" : ""}${img.hash}.${img.ext}`;
    return withUpload(path, buffer, img.type, (media) =>
      write(actor, (cfg) => {
        const stored = cfg.pharmacies.get(id);
        assertOwnPharmacy(actor, stored);
        if (!stored) throw notFound("Location", id);
        if (mine) return ownDetails(cfg, actor, id, stored, { ...stored.preview, logo: media }, { action: "upload", extra: { media: "preview.logo" } });
        const rec = stamp(stampSaved(stored, { ...stripMeta(stored), logo: media }, "hq", cfg.at), actor, cfg.at, stored);
        return {
          set: [["pharmacies", id, rec]],
          republish: [id],
          dropMedia: stored.logo && stored.logo.path !== path ? [stored.logo.path] : [],
          audit: { action: "upload", entity: "pharmacy", entityId: id, before: stored, after: rec, extra: { media: "logo" } },
          result: view(id, rec),
        };
      })
    );
  }

  async function removeLogo(actor, id, opts) {
    const mine = savesOwn(actor, opts);
    return write(actor, (cfg) => {
      const stored = cfg.pharmacies.get(id);
      assertOwnPharmacy(actor, stored);
      if (!stored) throw notFound("Location", id);
      if (mine) {
        if (!stored.preview || !stored.preview.logo) return { result: viewFor(actor, cfg.promotions.values(), id, stored) };
        return ownDetails(cfg, actor, id, stored, tidy({ ...stored.preview, logo: null }), { action: "remove-media", extra: { media: "preview.logo" } });
      }
      const rec = stamp(stampSaved(stored, { ...stripMeta(stored), logo: null }, "hq", cfg.at), actor, cfg.at, stored);
      return {
        set: [["pharmacies", id, rec]],
        republish: [id],
        dropMedia: stored.logo ? [stored.logo.path] : [],
        audit: { action: "remove-media", entity: "pharmacy", entityId: id, before: stored, after: rec, extra: { media: "logo" } },
        result: view(id, rec),
      };
    });
  }

  function orientationOf(o) {
    if (!ORIENTATIONS.includes(o)) throw notFound("Background orientation", o);
    return o;
  }

  async function setBackground(actor, id, orientation, contentType, buffer) {
    if (isBuiltInId(id)) throw readOnly(id);
    const o = orientationOf(orientation);
    const img = checkImage("background", contentType, buffer);
    await getTemplate(id);
    const path = `${MEDIA_PREFIX}backgrounds/${id}/${o}-${img.hash}.${img.ext}`;
    return withUpload(path, buffer, img.type, (media) =>
      write(actor, (cfg) => {
        const stored = cfg.templates.get(id);
        if (!stored) throw notFound("Template", id);
        const old = stored.backgrounds && stored.backgrounds[o];
        const rec = stamp({ ...stripMeta(stored), backgrounds: { ...stored.backgrounds, [o]: media } }, actor, cfg.at, stored);
        return {
          set: [["templates", id, rec]],
          republish: "all",
          dropMedia: old && old.path !== path ? [old.path] : [],
          audit: { action: "upload", entity: "template", entityId: id, before: stored, after: rec, extra: { media: `background.${o}` } },
          result: templateView(withId(id, rec)),
        };
      })
    );
  }

  async function removeBackground(actor, id, orientation) {
    if (isBuiltInId(id)) throw readOnly(id);
    const o = orientationOf(orientation);
    return write(actor, (cfg) => {
      const stored = cfg.templates.get(id);
      if (!stored) throw notFound("Template", id);
      const old = stored.backgrounds && stored.backgrounds[o];
      const rec = stamp({ ...stripMeta(stored), backgrounds: { ...stored.backgrounds, [o]: null } }, actor, cfg.at, stored);
      return {
        set: [["templates", id, rec]],
        republish: "all",
        dropMedia: old ? [old.path] : [],
        audit: { action: "remove-media", entity: "template", entityId: id, before: stored, after: rec, extra: { media: `background.${o}` } },
        result: templateView(withId(id, rec)),
      };
    });
  }

  // ── public read and audit ──────────────────────────────────────────────

  async function getScreenConfig(storeCodeRaw, promoId) {
    let storeCode;
    try {
      storeCode = normaliseStoreCode(storeCodeRaw);
    } catch {
      throw notFound("Screen config for store", String(storeCodeRaw).slice(0, 40));
    }
    const doc = await store.get("screens", storeCode);
    if (!doc) throw notFound("Screen config for store", storeCode);
    if (promoId === undefined || promoId === null || promoId === "") return doc;
    const key = String(promoId).toLowerCase();
    if (key === LOCAL_PROMO_ID) return { ...doc, promotions: {} };
    const promo = doc.promotions && doc.promotions[key];
    // Not for this location's business type: the screen plays its Fallback.
    if (!promo && (doc.fallbackFor || []).includes(key)) { const { localPromo: _none, ...rest } = doc; return { ...rest, promotions: {} }; }
    if (!promo) throw new ApiError(404, "unknown-promo", `No promotion with promo ID ${key}`);
    const { localPromo: _localPromo, ...rest } = doc;
    return { ...rest, promotions: { [key]: promo } };
  }

  /** An audit row as it is answered: one written before 30 Dec 2026 can hold an address, state and hours. The stored row is
   *  left as it is; a location's creation has no `before` and its deletion no `after`. */
  const auditRow = (r) => (r.entity !== "pharmacy" ? r
    : { ...r, before: r.before && withoutRetired(r.before), after: r.after && withoutRetired(r.after) });

  async function listAudit({ limit = 100, entity, entityId } = {}) {
    const n = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
    const filtered = Boolean(entity || entityId);
    const rows = await store.list("audit", { orderBy: "at", desc: true, limit: filtered ? 500 : n });
    return rows.filter((r) => (!entity || r.entity === entity) && (!entityId || r.entityId === entityId)).slice(0, n).map(auditRow);
  }

  return {
    listPharmacies, getPharmacy, createPharmacy, updatePharmacy, setPharmacyDetails, setPharmacyContent, setPromotionState, deletePharmacy, setLogo, removeLogo,
    listPromotions, getPromotion, createPromotion, updatePromotion, deletePromotion,
    listTemplates, getTemplate, createTemplate, cloneTemplate, updateTemplate, deleteTemplate, setBackground, removeBackground,
    listServices, getService, createService, updateService, deleteService,
    getScreenConfig, listAudit,
    write, // for the seed's migration (../seed/split-seasonal.js) only: the same transaction, publishing and audit log
  };
}

module.exports = { createConfigService, UPLOADS };
