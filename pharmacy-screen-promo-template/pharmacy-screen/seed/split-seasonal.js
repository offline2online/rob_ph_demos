"use strict";

// The Seasonal promotion becomes six templates (28 Dec 2026), each its own promotion with its own code: christmas,
// new-years, australia-day, valentines-day, easter, anzac-day. seedConfig() (seed.js) runs this first, so Firebase and
// AWS move the same way. What was stored under Seasonal (content.occasions[<season>]) goes to the matching template:
//
//   master     each business type's saved copy becomes that type's master of the template; none saved: the fixture's
//              (Pharmacy) or the type's starting one (config-api/src/business-types.js)
//   location   edited copy stays the location's own (managed separately), its seconds on screen included; copy equal to
//              its type's master, or still the default nobody edited, is inherited from now on
//   fallback   a location's edited Fallback copy moves to pharmacy.fallback; unedited copy follows the business type
//   the rest   season dates, the old Season pick and "Activate on display" are not carried: the URL's code says what
//              plays, Personalisation Hub Core says when
//
// Then the Seasonal promotion is deleted; what a location had stored under it stays on its record, unpublished, as
// after any deleted promotion. Safe to run twice, and to run again after a run that stopped part-way: a template
// already there, and copy a location already has for one, are never written over; with no Seasonal promotion left
// there is nothing to do.

const path = require("node:path");

const CONFIG_API = path.join(__dirname, "..", "config-api");
const { DAY_CODES, FALLBACK_OCCASION, occasionTemplateId } = require(path.join(CONFIG_API, "src", "builtins"));
const { typeIdOf, masterFor, fallbackCopy, DEFAULT_TYPE } = require(path.join(CONFIG_API, "src", "business-types"));
const { normalisePharmacy } = require(path.join(CONFIG_API, "src", "validate"));

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const canon = (v) => (Array.isArray(v) ? v.map(canon) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
/** Equal as data, whatever order the store returns object keys in (Firestore maps are unordered). */
const sameData = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

/** The season id a template's copy was stored under. */
const oldKey = (code) => (code === "new-years" ? "new-year" : code);
const OLD_TEMPLATE = /^builtin-occasion-/;
/** A promotion of the old kind: a season template under a code that is not that template's own, and not a copy head
 *  office made of one of the six (basedOn). */
const isSeasonal = (p) => OLD_TEMPLATE.test(p.templateId) && !p.basedOn && !(DAY_CODES.includes(p.promoId) && p.templateId === occasionTemplateId(p.promoId));

const timed = (b) => isObj(b) && b.dur !== undefined && b.dur !== null;

/**
 * One season's stored copy as a template's {beats}: a missing line from `fresh` (the default copy), seconds on screen
 * as they were saved. The old three-scene shape becomes beats (never edited, `legacy`: the default copy), as the
 * screen used to draw it. `seeded`: a record the seed made, whose untimed copy gets the default seconds. Null: none.
 */
function toBeats(saved, fresh, legacy, seeded) {
  if (!isObj(saved)) return null;
  const str = (v, d) => (typeof v === "string" ? v : d);
  if (Array.isArray(saved.beats)) {
    const untimed = seeded && saved.beats.length === fresh.beats.length && !saved.beats.some(timed);
    return { beats: fresh.beats.map((d, i) => {
      const v = isObj(saved.beats[i]) ? saved.beats[i] : {};
      return { ...("label" in d ? { label: str(v.label, d.label) } : {}), text: str(v.text, d.text), ...(timed(v) ? { dur: v.dur } : untimed && timed(d) ? { dur: d.dur } : {}) };
    }) };
  }
  if (!Array.isArray(saved.scenes)) return null;
  if (legacy && sameData(saved, legacy)) return JSON.parse(JSON.stringify(fresh));
  return { beats: fresh.beats.map((d, i) => {
    const v = isObj(saved.scenes[i]) ? saved.scenes[i] : {};
    return { ...("label" in d ? { label: str(v.sub, d.label) } : {}), text: str(v.title, d.text) };
  }) };
}

/** The copy a location played for the old promotion `p`: its own, or its type's saved master's where it had none. */
function playedCopy(pharmacy, p) {
  const type = typeIdOf(pharmacy);
  const own = (pharmacy.content && pharmacy.content[p.id]) || {};
  const marked = own.season !== undefined || ((pharmacy.detached && pharmacy.detached[p.id]) || []).includes("occasions");
  const saved = type === DEFAULT_TYPE ? p.master : (p.typeMasters || {})[type];
  const master = isObj(saved) && isObj(saved.occasions) ? saved.occasions : null;
  // The old rule: copy on a location was its own once marked so (its season kept, or the section detached). Unmarked
  // copy was a leftover the master played over, unless there was no master to play.
  if (isObj(own.occasions) && (marked || (!master && type === DEFAULT_TYPE))) return own.occasions;
  return master || {};
}

/**
 * Split every Seasonal promotion in the store. `fixtures`: seed.js loadFixtures(); `ids`: its record ids. Returns
 * {templates: [codes created], pharmacies: [store codes with copy of their own kept], removed: [codes of the promotions deleted]}.
 */
async function splitSeasonal({ store, svc, fixtures, ids, actor, log }) {
  const done = { templates: [], pharmacies: [], removed: [] };
  const olds = (await store.list("promotions")).filter(isSeasonal)
    // The default one first: where two hold copy for the same season, its copy is the one carried.
    .sort((a, b) => (b.promoId === "occasions") - (a.promoId === "occasions") || a.promoId.localeCompare(b.promoId));
  if (!olds.length) return done;
  const masterPharmacy = fixtures.pharmacies.find((ph) => ph.storeCode === fixtures.masterFrom);
  const days = DAY_CODES.map((code) => {
    const { name, templateId } = fixtures.promotions.find((p) => p.promoId === code);
    return { code, name, templateId, was: oldKey(code), fresh: masterPharmacy.content[code], legacy: fixtures.legacyOccasions[oldKey(code)] };
  });

  // 1. The six templates, with the masters saved on Seasonal.
  for (const d of days) {
    const rows = await store.list("promotions");
    if (rows.some((r) => r.promoId === d.code)) continue;
    const from = (pick) => {
      for (const p of olds) {
        const m = pick(p);
        const beats = isObj(m) && isObj(m.occasions) && toBeats(m.occasions[d.was], d.fresh, d.legacy, p.id === ids.promotion("occasions"));
        if (beats) return beats;
      }
      return null;
    };
    const typeMasters = {};
    for (const type of new Set(olds.flatMap((p) => Object.keys(p.typeMasters || {})))) {
      const m = from((p) => (p.typeMasters || {})[type]);
      if (m) typeMasters[type] = m;
    }
    await svc.createPromotion(actor, { name: d.name, promoId: d.code, templateId: d.templateId, master: from((p) => p.master) || d.fresh, typeMasters }, { id: ids.promotion(d.code) });
    done.templates.push(d.code);
  }

  // 2. Each location's own copy, one location at a time.
  const promotions = await store.list("promotions");
  for (const { id } of await store.list("pharmacies")) {
    const keptAt = await svc.write(actor, (cfg) => {
      const stored = cfg.pharmacies.get(id);
      if (!stored) return { result: false };
      const seeded = fixtures.pharmacies.some((ph) => ids.pharmacy(ph.key) === id);
      const played = olds.map((p) => playedCopy(stored, p));
      const content = { ...(stored.content || {}) }, detached = { ...(stored.detached || {}) };
      let kept = false;
      for (const d of days) {
        const p = promotions.find((x) => x.promoId === d.code);
        if (!p || p.templateId !== occasionTemplateId(d.code) || content[p.id] !== undefined) continue;
        const master = masterFor(p, typeIdOf(stored));
        const inherits = (c) => sameData(c.beats, master && master.beats) || sameData(c.beats, d.fresh.beats);
        const own = played.map((c) => toBeats(c[d.was], d.fresh, d.legacy, seeded)).find((c) => c && !inherits(c));
        if (!own) continue;
        content[p.id] = own;
        detached[p.id] = ["beats"];
        kept = true;
      }
      let fallback = stored.fallback;
      if (!fallback) {
        const standard = fallbackCopy(stored);
        const own = played.map((c) => toBeats(c[FALLBACK_OCCASION], standard, null, false)).find(Boolean);
        const text = own && { beats: own.beats.map((b) => ({ text: b.text })) };
        if (text && !sameData(text, standard)) { fallback = text; kept = true; }
      }
      const marks = olds.filter((p) => detached[p.id]);
      for (const p of marks) delete detached[p.id]; // the old promotion's "its own" mark goes with it
      if (!kept && !marks.length) return { result: false };
      const { id: _id, version, createdAt, createdBy, updatedAt: _ua, updatedBy: _ub, ...fields } = stored;
      const data = normalisePharmacy({ content, detached }, { ...fields, fallback });
      const rec = { ...data, version: (version || 0) + 1, createdAt, createdBy, updatedAt: cfg.at, updatedBy: actor.uid };
      return {
        set: [["pharmacies", id, rec]],
        republish: [id],
        audit: { action: "split-seasonal", entity: "pharmacy", entityId: id, before: stored, after: rec },
        result: kept && stored.storeCode,
      };
    });
    if (keptAt) done.pharmacies.push(keptAt);
  }

  // 3. Seasonal itself, last: until it is gone, another run picks up where this one stopped.
  for (const p of olds) {
    for (const d of days) {
      const now = promotions.find((x) => x.promoId === d.code);
      if (now && now.templateId !== occasionTemplateId(d.code)) log("warn", `Seed: code ${d.code} belongs to "${now.name}", so ${d.name} was not added`);
    }
    if (p.promoId !== "occasions") log("warn", `Seed: the seasonal promotion "${p.name}" (${p.promoId}) was removed: each template now has its own code`);
    await svc.deletePromotion(actor, p.id);
    done.removed.push(p.promoId);
  }
  return done;
}

module.exports = { splitSeasonal, toBeats };
