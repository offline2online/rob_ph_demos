"use strict";

// Firestore config store (our test environment, Firebase project
// rob-ph-demos). Everything lives under one top-level collection, the
// pharmacyScreen/ namespace, so it shares the database with the menu-board
// demo without touching its collections:
//
//   pharmacyScreen/config/pharmacies/{id}      admin only (rules: no client access)
//   pharmacyScreen/config/promotions/{id}      admin only
//   pharmacyScreen/config/templates/{id}       admin only (custom templates)
//   pharmacyScreen/config/services/{id}        admin only (service library)
//   pharmacyScreen/config/scheduleSets/{id}    admin only (a location's schedules for one template)
//   pharmacyScreen/config/ownTemplates/{id}    admin only (the templates a location makes itself; id = pharmacy id)
//   pharmacyScreen/config/ownLaunches/{id}     admin only (which of them are on the location's screens, as launched)
//   pharmacyScreen/config/phCoreMockSchedules/{id}  admin only (the mock PH Core schedule provider; empty unless it is on)
//   pharmacyScreen/config/brandCampaigns/{id}  admin only (Promo Performance brand campaigns)
//   pharmacyScreen/performance/taps/{id}       server only (one enquiry or sale tap each)
//   pharmacyScreen/performance/counts/{code}   server only (per-store tap counters)
//   pharmacyScreen/transactions/outbox/{id}    server only (sales still to publish to the PH Transaction API)
//   pharmacyScreen/private/settings/transactionApi  server only (Transaction API address and encrypted token;
//                                              beside ph-proxy's phApi settings doc)
//   pharmacyScreen/video/jobs/{id}             server only (Download MP4 jobs)
//   pharmacyScreen/video/locks/render          server only (one render at a time)
//   pharmacyScreen/audit/entries/{id}          admin only (audit log)
//   pharmacyScreen/published/screens/{code}    public read (rules), the screen config
//
// Same contract as memory-store.js. An AWS deployment swaps this file for a
// DynamoDB (or other) adapter with the same five methods; the API does not
// change.

const crypto = require("node:crypto");

const PATHS = {
  pharmacies: ["config", "pharmacies"],
  promotions: ["config", "promotions"],
  templates: ["config", "templates"],
  services: ["config", "services"],
  // A location's schedules (src/schedules/). Server only: the rules deny every client.
  scheduleSets: ["config", "scheduleSets"],
  phCoreMockSchedules: ["config", "phCoreMockSchedules"],
  // The templates a location makes itself (src/own-templates.js), drafts included: server only.
  ownTemplates: ["config", "ownTemplates"],
  ownLaunches: ["config", "ownLaunches"],
  // Promo Performance (src/promo-performance.js). Server only: the rules deny every client.
  brandCampaigns: ["config", "brandCampaigns"],
  promoTaps: ["performance", "taps"],
  promoTapCounts: ["performance", "counts"],
  // The PH Transaction API (src/transaction-api.js). Server only: the rules deny every client.
  txOutbox: ["transactions", "outbox"],
  settings: ["private", "settings"],
  audit: ["audit", "entries"],
  screens: ["published", "screens"],
  // Download MP4 (src/video/jobs.js): the jobs and the one-render-at-a-time lease. Server only.
  videoJobs: ["video", "jobs"],
  videoLocks: ["video", "locks"],
};

function createFirestoreStore(db, { root = "pharmacyScreen" } = {}) {
  const ref = (name) => {
    const p = PATHS[name];
    if (!p) throw new Error(`firestore-store: unknown collection ${name}`);
    return db.collection(root).doc(p[0]).collection(p[1]);
  };
  const row = (snap) => ({ id: snap.id, ...snap.data() });

  async function transaction(fn) {
    return db.runTransaction(async (t) => {
      const writes = [];
      const tx = {
        get: async (name, id) => {
          if (writes.length) throw new Error("firestore-store: read after write in a transaction");
          const snap = await t.get(ref(name).doc(id));
          return snap.exists ? snap.data() : null;
        },
        list: async (name) => {
          if (writes.length) throw new Error("firestore-store: read after write in a transaction");
          const snap = await t.get(ref(name));
          return snap.docs.map(row);
        },
        set: (name, id, data) => writes.push({ name, id, data }),
        delete: (name, id) => writes.push({ name, id, data: null }),
      };
      const result = await fn(tx);
      for (const w of writes) {
        if (w.data === null) t.delete(ref(w.name).doc(w.id));
        else t.set(ref(w.name).doc(w.id), w.data);
      }
      return result;
    });
  }

  return {
    kind: "firestore",
    transaction,
    get: async (name, id) => {
      const snap = await ref(name).doc(id).get();
      return snap.exists ? snap.data() : null;
    },
    list: async (name, { orderBy, desc = false, limit } = {}) => {
      let q = ref(name);
      if (orderBy) q = q.orderBy(orderBy, desc ? "desc" : "asc");
      if (limit) q = q.limit(limit);
      const snap = await q.get();
      return snap.docs.map(row);
    },
    newId: () => crypto.randomBytes(10).toString("hex"),
  };
}

module.exports = { createFirestoreStore, PATHS };
