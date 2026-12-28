"use strict";

// A store as a deployment from before 28 Dec 2026 holds it: one Seasonal promotion (code `occasions`) in place of the
// six day templates, each season's copy under content.occasions, and every location marked as owning its copy.
// Written straight to the store, since the config API no longer makes such records.

const { DAY_CODES, FALLBACK_OCCASION } = require("../../config-api/src/builtins");
const { fallbackCopy } = require("../../config-api/src/business-types");
const { ids } = require("../seed");

const SEASONAL = ids.promotion("occasions");
const seasonOf = (code) => (code === "new-years" ? "new-year" : code);
const copy = (v) => JSON.parse(JSON.stringify(v));

/** Turn a freshly seeded `store` back into the old shape. `edit(records)` may change {seasonal, pharmacies} first. */
async function makeSeasonal(store, edit = () => {}) {
  const promotions = await store.list("promotions"), days = promotions.filter((p) => DAY_CODES.includes(p.promoId));
  const seasons = (of) => ({ occasions: Object.fromEntries(days.map((p) => [seasonOf(p.promoId), copy(of(p))])) });
  const { id: _i, promoId: _p, templateId: _t, name: _n, master: _m, ...meta } = days.find((p) => p.promoId === "christmas");
  const seasonal = { ...meta, name: "Seasonal", promoId: "occasions", templateId: "builtin-occasion-christmas", master: seasons((p) => p.master) };
  const pharmacies = (await store.list("pharmacies")).map((ph) => {
    const content = Object.fromEntries(Object.entries(ph.content || {}).filter(([id]) => !days.some((p) => p.id === id)));
    content[SEASONAL] = { ...seasons((p) => p.master), season: "christmas" };
    content[SEASONAL].occasions[FALLBACK_OCCASION] = fallbackCopy(ph);
    return { ...copy(ph), content, detached: { ...(ph.detached || {}), [SEASONAL]: ["occasions"] } };
  });
  edit({ seasonal, pharmacies });
  for (const p of days) await store.transaction(async (tx) => tx.delete("promotions", p.id));
  await store.transaction(async (tx) => tx.set("promotions", SEASONAL, seasonal));
  for (const { id, ...rec } of pharmacies) await store.transaction(async (tx) => tx.set("pharmacies", id, rec));
}

module.exports = { makeSeasonal, SEASONAL };
