"use strict";

// The published screen config: what a screen needs to render one pharmacy,
// and nothing else. Built by allow-list — every field below is copied by
// name — so audit metadata, who-edited-what, versions, storage paths and any
// field a later ticket adds to the admin records stay out of the public view
// unless someone adds them here on purpose. The PH API token never lives in
// these records at all (it has its own encrypted settings store), and this
// view could not carry it even if it did.

const { BUILTIN_BY_ID, builtInFor, occasionTemplateId, FALLBACK_OCCASION } = require("./builtins");
const { seasonOfPromotion, cleanActivation } = require("./seasonal");
const { effectiveContent } = require("./inherit");
const { masterFor, typeIdOf, typeOf, DEFAULT_TYPE } = require("./business-types");
const { PH_CORE, canHaveSchedules, publicSchedule } = require("./schedules/contract");

const PUBLISHED_SCHEMA_VERSION = 1;
// The standing campaign that plays the templates a location launched itself (promo=own, js/own-rotation.js). Never a
// promotion's promo ID.
const OWN_PROMO_ID = "own";

function mediaUrl(m) {
  return m && typeof m.url === "string" ? m.url : null;
}

function tokensOf(pharmacy) {
  const t = pharmacy.tokens;
  if (!t || typeof t !== "object" || Array.isArray(t)) return null;
  const out = {};
  for (const [k, v] of Object.entries(t)) if (typeof v === "string" && v) out[k] = v;
  return Object.keys(out).length ? out : null;
}

function resolveTemplate(templateId, templatesById) {
  const t = templatesById.get(templateId) || BUILTIN_BY_ID.get(templateId) || builtInFor("promotion-scenes");
  return {
    id: t.id,
    name: t.name,
    kind: t.kind,
    // Occasion templates say which occasion the screen plays (js/render.js OCCASIONS).
    ...(t.kind === "occasion" ? { occasion: t.occasion } : {}),
    builtIn: Boolean(t.builtIn),
    html: t.html || "",
    css: t.css || "",
    backgrounds: {
      portrait: mediaUrl(t.backgrounds && t.backgrounds.portrait),
      landscape: mediaUrl(t.backgrounds && t.backgrounds.landscape),
    },
  };
}

// The old Season pick (content.season, from before the fallback) is not published: outside every season's dates
// the screen plays the fallback. An "Activate on display" (content.activation) is published only when well formed.
function withoutSeason(content) {
  const { season: _season, activation, ...rest } = content;
  const a = cleanActivation(activation);
  return a ? { ...rest, activation: a } : rest;
}

// The season a Seasonal promotion is published as: the season of this pharmacy's
// "Activate on display" while it runs (its `until` day not yet over, by the UTC date
// of the publish), else the fallback. Screens on the current player don't depend on
// it (they read content.activation against the store's own date); it is what a
// screen still on an older player, which plays the template's season, shows. Such a
// screen keeps the season after `until` until the pharmacy is next published.
function publishedSeason(own, publishedAt) {
  const a = cleanActivation(own && own.activation);
  const today = String(publishedAt || new Date().toISOString()).slice(0, 10);
  return a && today <= a.until ? a.occasion : FALLBACK_OCCASION;
}

// This pharmacy's schedules for a promotion (docs/SCHEDULE-CONTRACT.md), which the screen follows (js/schedule.js):
// left out when there are none (it then plays whenever its campaign does). Schedules Personalisation Hub Core manages
// are not sent: PH Core restricts its own campaign, so the screen must not do it a second time from a copy.
function schedulesOf(p, set) {
  if (!set || !canHaveSchedules(p)) return {};
  if (set.managedBy === PH_CORE) return { schedulesManagedBy: PH_CORE };
  return set.schedules && set.schedules.length ? { schedules: set.schedules.map(publicSchedule) } : {};
}

// The templates this location launched (src/own-templates.js), in the order it launched them, for promo=own: the copy made
// at launch, never the draft. Its design holds only what normaliseDesign() lets through. Schedules as for a promotion.
function ownOf(launches, scheduleSets) {
  if (!launches || !launches.length) return {};
  return {
    own: launches.map((l) => {
      const set = scheduleSets.find((x) => x.templateId === l.id);
      return { id: l.id, orientations: l.orientations, design: l.design, ...(set && set.schedules && set.schedules.length ? { schedules: set.schedules.map(publicSchedule) } : {}) };
    }),
  };
}

// pharmacy: a stored pharmacy record (with id); promotions: every promotion
// (with id); templates: every custom template (with id). Returns the public
// document for pharmacy.storeCode. scheduleSets: this pharmacy's own schedules,
// one record per template (src/schedules/). launches: its own templates on its screens (ownOf).
function buildScreenConfig(pharmacy, promotions, templates, publishedAt, scheduleSets = [], launches = []) {
  const templatesById = new Map(templates.map((t) => [t.id, t]));
  const content = pharmacy.content || {};
  const detached = pharmacy.detached || {};
  const promos = {};
  for (const p of [...promotions].sort((a, b) => a.promoId.localeCompare(b.promoId))) {
    // A Seasonal promotion is published as the season of a running "Activate on
    // display", else the fallback (publishedSeason). The screen itself plays a running
    // activation (content.activation), else the season whose dates hold the store's
    // date, else the fallback (js/render.js liveOccasion); the template is what a
    // player from before 23 Nov 2026 plays, as it does not read content.activation.
    const season = seasonOfPromotion(p) ? publishedSeason(content[p.id], publishedAt) : null;
    promos[p.promoId] = {
      promoId: p.promoId,
      name: p.name,
      template: resolveTemplate(season ? occasionTemplateId(season) : p.templateId, templatesById),
      // An annual schedule ({type, from, to}, "MM-DD", inclusive) when the
      // promotion has one; left out for no schedule (the default).
      ...(p.schedule && p.schedule.type === "annual" ? { schedule: { type: "annual", from: p.schedule.from, to: p.schedule.to } } : {}),
      ...schedulesOf(p, scheduleSets.find((x) => x.templateId === p.id)),
      // The master template's sections, except those this pharmacy manages
      // itself (src/inherit.js); the pharmacy's own content when the
      // promotion has no master. The master is the one of the pharmacy's
      // business type (src/business-types.js).
      content: withoutSeason(effectiveContent(masterFor(p, typeIdOf(pharmacy)), content[p.id], detached[p.id])),
    };
  }
  return {
    schemaVersion: PUBLISHED_SCHEMA_VERSION,
    storeCode: pharmacy.storeCode,
    name: pharmacy.name,
    // What the screen calls the location where it has to ("Practice logo"); left out for a Pharmacy, the default.
    ...(typeIdOf(pharmacy) === DEFAULT_TYPE ? {} : { businessLabel: typeOf(pharmacy).label }),
    colours: { primary: pharmacy.colours.primary, accent: pharmacy.colours.accent },
    logo: mediaUrl(pharmacy.logo),
    // Token values set by hand on the pharmacy (Admin → Settings → Tokens): text only, by name.
    ...(tokensOf(pharmacy) ? { tokens: tokensOf(pharmacy) } : {}),
    promotions: promos,
    ...ownOf(launches, scheduleSets),
    publishedAt,
  };
}

module.exports = { buildScreenConfig, publishedSeason, PUBLISHED_SCHEMA_VERSION, OWN_PROMO_ID };
