"use strict";

// The published screen config: what a screen needs to render one pharmacy,
// and nothing else. Built by allow-list — every field below is copied by
// name — so audit metadata, who-edited-what, versions, storage paths and any
// field a later ticket adds to the admin records stay out of the public view
// unless someone adds them here on purpose. The PH API token never lives in
// these records at all (it has its own encrypted settings store), and this
// view could not carry it even if it did.

const { BUILTIN_BY_ID, builtInFor } = require("./builtins");
const { effectiveContent } = require("./inherit");
const { masterFor, typeIdOf, typeOf, fallbackCopy, DEFAULT_TYPE } = require("./business-types");
const { PH_CORE, canHaveSchedules, publicSchedule } = require("./schedules/contract");
const { localPromoOf } = require("./own-templates");

const PUBLISHED_SCHEMA_VERSION = 1;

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

// The location's Fallback copy ("Thank you"), which a screen plays when there is nothing to play: its own, carried over
// from before the day templates, else its business type's. Left out where the screen's own default says the same.
function fallbackOf(pharmacy) {
  if (pharmacy.fallback) return { fallback: { beats: pharmacy.fallback.beats.map(({ text }) => ({ text })) } };
  return typeIdOf(pharmacy) === DEFAULT_TYPE ? {} : { fallback: fallbackCopy(pharmacy) };
}

// This pharmacy's schedules for a promotion (docs/SCHEDULE-CONTRACT.md), which the screen follows (js/schedule.js):
// left out when there are none (it then plays whenever its campaign does). Schedules Personalisation Hub Core manages
// are not sent: PH Core restricts its own campaign, so the screen must not do it a second time from a copy.
function schedulesOf(p, set) {
  if (!set || !canHaveSchedules(p)) return {};
  if (set.managedBy === PH_CORE) return { schedulesManagedBy: PH_CORE };
  return set.schedules && set.schedules.length ? { schedules: set.schedules.map(publicSchedule) } : {};
}

// pharmacy: a stored pharmacy record (with id); promotions: every promotion
// (with id); templates: every custom template (with id). Returns the public
// document for pharmacy.storeCode. scheduleSets: this pharmacy's own schedules,
// one record per template (src/schedules/). own: the record of the templates it
// made itself (src/own-templates.js); of those only the one its screens play is
// published, as localPromo {id, design}, left out when none is active.
function buildScreenConfig(pharmacy, promotions, templates, publishedAt, scheduleSets = [], own = null) {
  const localPromo = localPromoOf(own);
  const templatesById = new Map(templates.map((t) => [t.id, t]));
  const content = pharmacy.content || {};
  const detached = pharmacy.detached || {};
  const promos = {};
  for (const p of [...promotions].sort((a, b) => a.promoId.localeCompare(b.promoId))) {
    // A day template plays only under its own code, or the code of a copy head office made of it: the old Seasonal promotion, until the seed has split it
    // (../../seed/split-seasonal.js), is an unknown code to a screen, never one of the designs.
    const t = BUILTIN_BY_ID.get(p.templateId);
    if (p.templateId.startsWith("builtin-occasion-") && !(t && t.occasion === p.promoId) && !p.basedOn) continue;
    promos[p.promoId] = {
      promoId: p.promoId,
      name: p.name,
      template: resolveTemplate(p.templateId, templatesById),
      // An annual schedule ({type, from, to}, "MM-DD", inclusive) when the
      // promotion has one; left out for no schedule (the default).
      ...(p.schedule && p.schedule.type === "annual" ? { schedule: { type: "annual", from: p.schedule.from, to: p.schedule.to } } : {}),
      ...schedulesOf(p, scheduleSets.find((x) => x.templateId === p.id)),
      // The master template's sections, except those this pharmacy manages
      // itself (src/inherit.js); the pharmacy's own content when the
      // promotion has no master. The master is the one of the pharmacy's
      // business type (src/business-types.js).
      content: effectiveContent(masterFor(p, typeIdOf(pharmacy)), content[p.id], detached[p.id]),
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
    ...fallbackOf(pharmacy),
    promotions: promos,
    ...(localPromo ? { localPromo } : {}),
    publishedAt,
  };
}

module.exports = { buildScreenConfig, PUBLISHED_SCHEMA_VERSION };
