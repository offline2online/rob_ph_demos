"use strict";

// A template's schedules at one location: who may read and change them, and who manages them (docs/SCHEDULE-CONTRACT.md).
// Works through the providers' one interface (providers.js), so nothing here knows where a schedule is kept.

const { ApiError } = require("../validate");
const { CONTRACT_VERSION, APP, PH_CORE, normaliseSchedule, canHaveSchedules, setIdOf } = require("./contract");
const { createAppProvider, createPhCoreMock, setManager, managedByPhCore } = require("./providers");

// svc: the config service (service.js). own: the templates a location makes itself (own-templates.js). phCore: "mock" turns the mock PH Core provider on; anything else is off.
function createSchedules({ store, svc, own, now = () => new Date().toISOString(), phCore = "" }) {
  const providers = { [APP]: createAppProvider({ store, write: svc.write }) };
  if (phCore === "mock") providers[PH_CORE] = createPhCoreMock({ store, now });

  // getPharmacy refuses a store user another store's pharmacy (403), before anything else is looked at.
  async function open(actor, pharmacyId, templateId) {
    const pharmacy = await svc.getPharmacy(pharmacyId, actor);
    // A promotion other than the five standard ones, or a template the location made itself.
    const missing = (e) => {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    };
    const promotion = await svc.getPromotion(templateId).catch(missing);
    const template = promotion || (await own.get(actor, pharmacyId, templateId).catch(missing));
    if (!template) throw new ApiError(404, "not-found", `Template ${templateId} does not exist`);
    if (promotion && !canHaveSchedules(promotion)) throw new ApiError(409, "schedules-not-supported", `${template.name} is scheduled by Personalisation Hub or by its own dates, so it has no schedules here.`);
    const ref = { pharmacyId, storeCode: pharmacy.storeCode, templateId };
    const set = await store.get("scheduleSets", setIdOf(pharmacyId, templateId));
    return { ref, managedBy: (set && set.managedBy) || APP, isOwn: !promotion };
  }

  function providerOf(managedBy) {
    const p = providers[managedBy];
    if (!p) throw new ApiError(503, "ph-core-unavailable", "Personalisation Hub's schedules can't be read on this deployment.");
    return p;
  }

  // A location's own templates share one campaign (promo=own), which Personalisation Hub cannot schedule template by
  // template, so their schedules stay with this app.
  async function view({ ref, managedBy, isOwn }) {
    const schedules = await providerOf(managedBy).list(ref);
    return { contractVersion: CONTRACT_VERSION, ...ref, managedBy, readOnly: managedBy !== APP, managers: isOwn ? [APP] : Object.keys(providers), count: schedules.length, schedules };
  }

  async function writable(actor, pharmacyId, templateId) {
    const at = await open(actor, pharmacyId, templateId);
    if (at.managedBy !== APP) throw managedByPhCore();
    return at.ref;
  }

  return {
    providers,
    list: async (actor, pharmacyId, templateId) => view(await open(actor, pharmacyId, templateId)),
    async get(actor, pharmacyId, templateId, id) {
      const { schedules } = await view(await open(actor, pharmacyId, templateId));
      const s = schedules.find((x) => x.id === id);
      if (!s) throw new ApiError(404, "not-found", `Schedule ${id} does not exist`);
      return s;
    },
    async create(actor, pharmacyId, templateId, body) {
      const ref = await writable(actor, pharmacyId, templateId);
      return providers[APP].create(actor, ref, normaliseSchedule(body));
    },
    async update(actor, pharmacyId, templateId, id, body, version) {
      const ref = await writable(actor, pharmacyId, templateId);
      return providers[APP].update(actor, ref, id, normaliseSchedule(body), version);
    },
    async remove(actor, pharmacyId, templateId, id, version) {
      const ref = await writable(actor, pharmacyId, templateId);
      return providers[APP].remove(actor, ref, id, version);
    },
    // Hand-over, either way: the new manager takes the schedules as they are (ids and all), then becomes the manager.
    // The app keeps its last copy, unread, while Personalisation Hub manages them.
    async setManagedBy(actor, pharmacyId, templateId, body) {
      const to = body && body.managedBy;
      if (to !== APP && to !== PH_CORE) throw new ApiError(400, "invalid-request", `managedBy must be "${APP}" or "${PH_CORE}"`);
      const at = await open(actor, pharmacyId, templateId);
      if (at.isOwn && to !== APP) throw new ApiError(409, "managed-in-this-app", "This template plays in the location's one standing campaign, so its schedules are managed here.");
      if (to !== at.managedBy) {
        const target = providerOf(to);
        const schedules = await providerOf(at.managedBy).list(at.ref);
        await target.replaceAll(actor, at.ref, schedules);
        if (to === PH_CORE) await setManager(svc.write, actor, at.ref, PH_CORE, schedules, schedules);
      }
      return view({ ...at, managedBy: to });
    },
  };
}

module.exports = { createSchedules };
