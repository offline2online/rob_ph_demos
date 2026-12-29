// An in-memory Firestore behind global.fetch, for suites that drive the real
// sweeps of scripts/run-backlog-automation.js: dotted masks, note transforms,
// EQUAL / IN / GREATER_THAN / LESS_THAN_OR_EQUAL / ARRAY_CONTAINS / AND filters, 404 for a missing document, and the
// currentDocument.updateTime precondition. No network or credentials.
// Used by routine-starts.test.js, start-hold.test.js, deploy-retry.test.js and auto-build-off.test.js.
"use strict";
require("./full-notes"); // long notes are stored short: check their full text
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "firestore-stub-"));
const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
process.env.GOOGLE_APPLICATION_CREDENTIALS = path.join(dir, "sa.json");
fs.writeFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));

const docs = new Map();  // "collection/id" -> encoded fields
const times = new Map(); // "collection/id" -> updateTime
let clock = 0;
const hooks = { beforePatch: null }; // called with (name) before a PATCH is applied
const touch = (name) => times.set(name, `2026-01-01T00:00:00.${String(++clock).padStart(6, "0")}Z`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const at = (fields, p) => p.split(".").reduce((v, k) => { const f = v && (v.mapValue ? v.mapValue.fields : v); return f ? f[k] : undefined; }, fields);
function put(fields, p, value) {
  const keys = p.split("."), last = keys.pop();
  let to = fields;
  for (const k of keys) { to[k] = to[k] && to[k].mapValue ? to[k] : { mapValue: { fields: {} } }; to = to[k].mapValue.fields; }
  if (value === undefined) delete to[last]; else to[last] = value;
}
const matches = (fields, w) => {
  if (!w) return true;
  if (w.compositeFilter) return w.compositeFilter.filters.every((f) => matches(fields, f));
  const { field, op, value } = w.fieldFilter, v = at(fields, field.fieldPath);
  if (op === "EQUAL") return same(v, value);
  if (op === "IN") return value.arrayValue.values.some((x) => same(x, v));
  if (op === "GREATER_THAN") return !!v && !!v.timestampValue && Date.parse(v.timestampValue) > Date.parse(value.timestampValue);
  if (op === "LESS_THAN_OR_EQUAL") return !!v && !!v.timestampValue && Date.parse(v.timestampValue) <= Date.parse(value.timestampValue);
  if (op === "ARRAY_CONTAINS") return !!v && ((v.arrayValue && v.arrayValue.values) || []).some((x) => same(x, value));
  throw new Error(`stub: filter ${op}`);
};
global.fetch = async (url, o = {}) => {
  const reply = (status, body = {}) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (url.includes("oauth2")) return reply(200, { access_token: "t", expires_in: 3600 });
  const body = o.body ? JSON.parse(o.body) : null;
  if (url.endsWith(":runQuery")) {
    const q = body.structuredQuery, c = q.from[0].collectionId;
    return reply(200, [...docs].filter(([n, f]) => n.split("/")[0] === c && matches(f, q.where)).map(([n, fields]) => {
      // Only the selected fields, as Firestore answers: a sweep that forgets one fails here.
      const kept = q.select ? Object.fromEntries(q.select.fields.filter((x) => x.fieldPath in fields).map((x) => [x.fieldPath, fields[x.fieldPath]])) : fields;
      return { document: { name: `x/documents/${n}`, fields: kept } };
    }));
  }
  if (url.endsWith(":commit")) {
    for (const w of body.writes) {
      const name = (w.update ? w.update.name : w.transform.document).split("/documents/")[1];
      const d = docs.get(name);
      if (!d) return reply(404);
      touch(name);
      if (w.update) for (const p of w.updateMask.fieldPaths) put(d, p, at(w.update.fields, p));
      for (const t of w.updateTransforms || (w.transform && w.transform.fieldTransforms) || []) {
        const have = (d[t.fieldPath] && d[t.fieldPath].arrayValue && d[t.fieldPath].arrayValue.values) || [];
        d[t.fieldPath] = { arrayValue: { values: t.removeAllFromArray ? have.filter((h) => !t.removeAllFromArray.values.some((v) => same(v, h))) : [...have, ...t.appendMissingElements.values.filter((v) => !have.some((h) => same(h, v)))] } };
      }
    }
    return reply(200, { writeResults: [{}] });
  }
  const [name, query = ""] = url.split("/documents/")[1].split("?");
  if ((o.method || "GET") === "GET") return docs.has(name) ? reply(200, { fields: docs.get(name), updateTime: times.get(name) }) : reply(404);
  if (o.method !== "PATCH") throw new Error(`stub: ${o.method} ${name}`);
  if (hooks.beforePatch) hooks.beforePatch(name);
  const must = new URLSearchParams(query).get("currentDocument.updateTime");
  if (must && must !== times.get(name)) return reply(400, { error: { status: "FAILED_PRECONDITION" } });
  if (!docs.has(name)) docs.set(name, {});
  for (const p of new URLSearchParams(query).getAll("updateMask.fieldPaths")) put(docs.get(name), p, at(body.fields || {}, p));
  touch(name);
  return reply(200, { fields: docs.get(name) });
};

const auto = require("../scripts/run-backlog-automation.js");
// Seeds or patches a document with plain values (undefined removes a field).
function set(name, fields) {
  if (!docs.has(name)) docs.set(name, {});
  for (const [k, v] of Object.entries(fields)) put(docs.get(name), k, v === undefined ? undefined : auto.tv(v));
  touch(name);
}
const get = (name) => (docs.has(name) ? auto.fdoc(docs.get(name)) : null);
module.exports = { docs, hooks, auto, set, get, clear: () => { docs.clear(); times.clear(); hooks.beforePatch = null; } };
