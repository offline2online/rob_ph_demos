"use strict";

// A template's schedules at one location: who may read and change them, and who manages them (docs/SCHEDULE-CONTRACT.md).
// Works through the providers' one interface (providers.js), so nothing here knows where a schedule is kept.

const { ApiError } = require("../validate");
const { CONTRACT_VERSION, APP, PH_CORE, normaliseSchedule, canHaveSchedules, setIdOf } = require("./contract");
const { createAppProvider, createPhCoreMock, setManager, managedByPhCore } = require("./providers");

// svc: the config service (service.js). phCore: "mock" turns the mock PH Core provider on; anything else is off.
function createSchedules({ store, svc, now = () => new Date().toISOString(), phCore = "" }) {
  const providers = { [APP]: createAppProvider({ store, write: svc.write }) };
  if (phCore === "mock") providers[PH_CORE] = createPhCoreMock({ store, now });

  // getPharmacy refuses a store user another store's pharmacy (403), before anything else is looked at.
  async function open(actor, pharmacyId, templateId) {
    const pharmacy = await svc.getPharmacy(pharmacyId, actor);
    // Today a location's template is a promotion other than the five standard ones. Templates a location makes itself
    // are looked up here too once they exist; their id is all a schedule needs.
    const template = await svc.getPromotion(templateId).catch((e) => {
      if (e instanceof ApiError && e.status === 404) throw new ApiError(404, "not-found", `Template ${templateId} does not exist`);
      throw e;
    });
    if (!canHaveSchedules(template)) throw new ApiError(409, "schedules-not-supported", `${template.name} is scheduled by Personalisation Hub or by its own dates, so it has no schedules here.`);
    const ref = { pharmacyId, storeCode: pharmacy.storeCode, templateId };
    const set = await store.get("scheduleSets", setIdOf(pharmacyId, templateId));
    return { ref, managedBy: (set && set.managedBy) || APP };
  }

  function providerOf(managedBy) {
    const p = providers[managedBy];
    if (!p) throw new ApiError(503, "ph-core-unavailable", "Personalisation Hub's schedules can't be read on this deployment.");
    return p;
  }

  async function view({ ref, managedBy }) {
    const schedules = await providerOf(managedBy).list(ref);
    return { contractVersion: CONTRACT_VERSION, ...ref, managedBy, readOnly: managedBy !== APP, managers: Object.keys(providers), count: schedules.length, schedules };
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
      if (to !== at.managedBy) {
        const target = providerOf(to);
        const schedules = await providerOf(at.managedBy).list(at.ref);
        await target.replaceAll(actor, at.ref, schedules);
        if (to === PH_CORE) await setManager(svc.write, actor, at.ref, PH_CORE, schedules, schedules);
      }
      return view({ ref: at.ref, managedBy: to });
    },
  };
}

module.exports = { createSchedules };
