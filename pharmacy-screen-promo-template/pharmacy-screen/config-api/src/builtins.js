"use strict";

// The built-in templates (requirement 11): "Promotion scenes", "Opening hours",
// "Sales promo" (the Sales Promos promotion's), the six day templates and the Fallback (kind "occasion"). They are read-only: the API
// refuses to change or delete them, and they live here in code rather than
// in the store, so a fresh environment always has them and no admin can
// remove the fallback that a deleted custom template's promotions return to.
//
// A built-in's html and css are empty on purpose: the screen page renders a
// built-in with its own engine (the "Promotion scenes" and "Opening hours"
// renderers ported from the prototype). A custom template starts as a clone
// of one, so its `kind` says which built-in it falls back to.
//
// The occasion templates (kind "occasion", with `occasion` naming which one)
// are drawn entirely by the screen page (js/render.js OCCASIONS): the
// approved standalone designs in js/occasions.js, with their fonts and the
// Christmas background photo self-hosted beside the page (css/occasion-*.css),
// so their html, css and backgrounds here stay empty, and they can't be
// cloned (an occasion has no editable HTML version).
//
// The six day templates (28 Dec 2026) are each their own built-in promotion: the promotion's code (promoId, the
// campaign URL's promo=) IS the occasion's id, its template is reserved for that code, and it cannot be deleted
// (src/service.js). Personalisation Hub Core decides when each plays; no date here ever picks one.

// "fallback" is the branded "Thank you" design a screen shows when there is nothing to play (js/render.js
// fallbackPlay). It is internal: no promotion can use its template, so it has no code.
const FALLBACK_OCCASION = "fallback";
const OCCASIONS = Object.freeze([
  [FALLBACK_OCCASION, "Fallback"],
  ["christmas", "Christmas"],
  ["new-years", "New Year's"],
  ["australia-day", "Australia Day"],
  ["valentines-day", "Valentine's Day"],
  ["easter", "Easter"],
  ["anzac-day", "Anzac Day"],
]);
const OCCASION_KIND = "occasion";
// "Sales Promos" (26 Nov 2026): the sale template, drawn by the screen page (js/render.js renderSale) from each
// pharmacy's content.sale. Reserved for the built-in Sales Promos promotion (promo ID `sale`), which plays it, is
// listed first and cannot be deleted (src/service.js); it has no editable HTML, so it can't be cloned either.
const SALE_KIND = "sale";
const SALE_TEMPLATE_ID = "builtin-sale";
const SALE_PROMO_ID = "sale";
const occasionTemplateId = (occasion) => `builtin-occasion-${occasion}`;
/** The six day templates' codes: each promotion's promo ID and its occasion. */
const DAY_CODES = Object.freeze(OCCASIONS.map(([id]) => id).filter((id) => id !== FALLBACK_OCCASION));
/** Code -> the built-in template reserved for it. The promotion with that code is built in: it can't be deleted. */
const BUILTIN_PROMOTIONS = new Map([[SALE_PROMO_ID, SALE_TEMPLATE_ID], ...DAY_CODES.map((code) => [code, occasionTemplateId(code)])]);
/** The codes of the templates every installation has: none of them can be deleted. */
const PERMANENT_CODES = Object.freeze([SALE_PROMO_ID, "morning", "afternoon", "closed", ...DAY_CODES]);
/** Codes kept for something this app plays itself, so no promotion can be created with one. */
const RESERVED_CODES = Object.freeze(["local-promo"]);

const BUILTIN_TEMPLATES = Object.freeze([
  Object.freeze({
    id: "builtin-promotion-scenes",
    name: "Promotion scenes",
    kind: "promotion-scenes",
    builtIn: true,
    basedOn: null,
    html: "",
    css: "",
    backgrounds: Object.freeze({ portrait: null, landscape: null }),
  }),
  Object.freeze({
    id: "builtin-opening-hours",
    name: "Opening hours",
    kind: "opening-hours",
    builtIn: true,
    basedOn: null,
    html: "",
    css: "",
    backgrounds: Object.freeze({ portrait: null, landscape: null }),
  }),
  Object.freeze({
    id: SALE_TEMPLATE_ID,
    name: "Sales promo",
    kind: SALE_KIND,
    builtIn: true,
    basedOn: null,
    html: "",
    css: "",
    backgrounds: Object.freeze({ portrait: null, landscape: null }),
  }),
  ...OCCASIONS.map(([occasion, name]) =>
    Object.freeze({
      id: occasionTemplateId(occasion),
      name,
      kind: OCCASION_KIND,
      occasion,
      builtIn: true,
      basedOn: null,
      html: "",
      css: "",
      backgrounds: Object.freeze({ portrait: null, landscape: null }),
    }),
  ),
]);

const BUILTIN_BY_ID = new Map(BUILTIN_TEMPLATES.map((t) => [t.id, t]));

function builtInFor(kind) {
  return BUILTIN_TEMPLATES.find((t) => t.kind === kind) || BUILTIN_TEMPLATES[0];
}

function isBuiltInId(id) {
  return BUILTIN_BY_ID.has(id);
}

// A plain (unfrozen) copy, safe to hand to a response.
function builtInView(t) {
  return { ...t, backgrounds: { ...t.backgrounds } };
}

module.exports = { BUILTIN_TEMPLATES, BUILTIN_BY_ID, OCCASIONS, FALLBACK_OCCASION, OCCASION_KIND, SALE_KIND, SALE_TEMPLATE_ID, SALE_PROMO_ID, DAY_CODES, BUILTIN_PROMOTIONS, PERMANENT_CODES, RESERVED_CODES, occasionTemplateId, builtInFor, isBuiltInId, builtInView };
