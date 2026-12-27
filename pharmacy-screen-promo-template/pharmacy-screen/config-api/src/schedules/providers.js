"use strict";

// Where a template's schedules are kept: one interface, two implementations.
//
//   provider.id                                      "app" | "ph-core"
//   provider.list(ref)                               -> [schedule]
//   provider.create(actor, ref, data)                -> schedule
//   provider.update(actor, ref, id, data, version?)  -> schedule
//   provider.remove(actor, ref, id, version?)        -> { id, deleted: true }
//   provider.replaceAll(actor, ref, schedules)       -> [schedule]   hand-over: takes them as they are, ids kept
//
// ref: {pharmacyId, storeCode, templateId}. data: a checked schedule (contract.js normaliseSchedule). A schedule:
// {id, ...data, version, createdAt, updatedAt}, sorted by when it was added. Errors are the contract's: 404 not-found,
// 409 version-conflict, 409 too-many-schedules. test/schedules.test.js runs the same tests on both.
//
//   app      the config store, collection scheduleSets, one record per pharmacy and template:
//            {pharmacyId, storeCode, templateId, managedBy, schedules}. Written through service.js write(), so each
//            change is audit-logged and republished to the store's screens in the same transaction.
//   ph-core  Personalisation Hub Core, later. Until its API exists this is a MOCK of the contract, off unless
//            PS_PH_CORE_SCHEDULES=mock: records in the shape ph-core-adapter.js gives them, in their own collection.

const { ApiError } = require("../validate");
const { APP, PH_CORE, LIMITS, setIdOf } = require("./contract");
const { toPhCore, fromPhCore } = require("./ph-core-adapter");

const notFound = (id) => new ApiError(404, "not-found", `Schedule ${id} does not exist`);

function checkVersion(stored, expected) {
  if (expected === undefined || expected === null || expected === "") return;
  if (Number(expected) !== stored.version) {
    throw new ApiError(409, "version-conflict", `This schedule was changed by someone else (now version ${stored.version}, you had ${expected}). Reload it and try again.`);
  }
}

// The three changes to a list of schedules, the same for both providers. Each returns {list, before, after}.
const ops = {
  create(list, id, data, at) {
    if (list.length >= LIMITS.perTemplate) throw new ApiError(409, "too-many-schedules", `A template can have at most ${LIMITS.perTemplate} schedules. Delete one first.`);
    const after = { id, ...data, version: 1, createdAt: at, updatedAt: at };
    return { list: [...list, after], before: null, after };
  },
  update(list, id, data, at, expected) {
    const before = list.find((s) => s.id === id);
    if (!before) throw notFound(id);
    checkVersion(before, expected);
    const after = { id, ...data, version: before.version + 1, createdAt: before.createdAt, updatedAt: at };
    return { list: list.map((s) => (s.id === id ? after : s)), before, after };
  },
  remove(list, id, _data, _at, expected) {
    const before = list.find((s) => s.id === id);
    if (!before) throw notFound(id);
    checkVersion(before, expected);
    return { list: list.filter((s) => s.id !== id), before, after: null };
  },
};
const AUDIT = { create: "create", update: "update", remove: "delete" };

// `write` is service.js's one-transaction write; its cfg.scheduleSets is every stored set.
function createAppProvider({ store, write }) {
  const change = (op, actor, ref, id, data, expected) =>
    write(actor, (cfg) => {
      const setId = setIdOf(ref.pharmacyId, ref.templateId);
      const stored = cfg.scheduleSets.get(setId);
      // Checked again inside the transaction: a hand-over may have finished since the request was let through.
      if (stored && stored.managedBy === PH_CORE) throw managedByPhCore();
      const out = ops[op]((stored && stored.schedules) || [], id, data, cfg.at, expected);
      return {
        set: [["scheduleSets", setId, { ...ref, managedBy: APP, schedules: out.list }]],
        republish: [ref.pharmacyId],
        audit: { action: AUDIT[op], entity: "schedule", entityId: id, before: out.before, after: out.after, extra: ref },
        result: out.after || { id, deleted: true },
      };
    });
  return {
    id: APP,
    async list(ref) {
      const doc = await store.get("scheduleSets", setIdOf(ref.pharmacyId, ref.templateId));
      return (doc && doc.schedules) || [];
    },
    create: (actor, ref, data) => change("create", actor, ref, store.newId(), data),
    update: (actor, ref, id, data, expected) => change("update", actor, ref, id, data, expected),
    remove: (actor, ref, id, expected) => change("remove", actor, ref, id, null, expected),
    // Also makes this app the manager: a set it holds the live copy of is its own.
    replaceAll: (actor, ref, schedules) => setManager(write, actor, ref, APP, schedules),
  };
}

const managedByPhCore = () =>
  new ApiError(409, "managed-in-personalisation-hub", "Personalisation Hub manages these schedules, so they can't be changed here.");

// Records who manages a template's schedules, with the schedules this app keeps for it. from: the list the caller read
// before handing over; if it changed meanwhile, nothing is written.
function setManager(write, actor, ref, managedBy, schedules, from) {
  return write(actor, (cfg) => {
    const setId = setIdOf(ref.pharmacyId, ref.templateId);
    const stored = cfg.scheduleSets.get(setId);
    if (from && JSON.stringify((stored && stored.schedules) || []) !== JSON.stringify(from)) {
      throw new ApiError(409, "version-conflict", "The schedules changed while they were being handed over. Try again.");
    }
    const was = (stored && stored.managedBy) || APP;
    return {
      set: [["scheduleSets", setId, { ...ref, managedBy, schedules }]],
      republish: [ref.pharmacyId],
      audit: { action: "change-manager", entity: "schedule-set", entityId: setId, before: { managedBy: was }, after: { managedBy }, extra: { ...ref, scheduleIds: schedules.map((s) => s.id) } },
      result: schedules,
    };
  });
}

function createPhCoreMock({ store, now }) {
  const COLL = "phCoreMockSchedules";
  const read = (doc) => ((doc && doc.records) || []).map(fromPhCore);
  const change = (op, ref, id, data, expected) =>
    store.transaction(async (tx) => {
      const key = setIdOf(ref.pharmacyId, ref.templateId);
      const out = ops[op](read(await tx.get(COLL, key)), id, data, now(), expected);
      tx.set(COLL, key, { ...ref, records: out.list.map(toPhCore) });
      return out.after || { id, deleted: true };
    });
  return {
    id: PH_CORE,
    list: async (ref) => read(await store.get(COLL, setIdOf(ref.pharmacyId, ref.templateId))),
    create: (actor, ref, data) => change("create", ref, store.newId(), data),
    update: (actor, ref, id, data, expected) => change("update", ref, id, data, expected),
    remove: (actor, ref, id, expected) => change("remove", ref, id, null, expected),
    replaceAll: (actor, ref, schedules) =>
      store.transaction(async (tx) => {
        tx.set(COLL, setIdOf(ref.pharmacyId, ref.templateId), { ...ref, records: schedules.map(toPhCore) });
        return schedules;
      }),
  };
}

module.exports = { createAppProvider, createPhCoreMock, setManager, managedByPhCore };
