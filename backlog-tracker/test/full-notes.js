// The automation stores a long note short and its full text in the ticket's
// context history, in the same :commit (functions/ticket-context.js). These
// suites check what the automation SAYS, so requiring this file puts the full
// text back into every :commit before a suite's own fetch stub sees it, and
// takes the history write out. A short note whose full text is not in the
// commit throws here, so a lost text fails the suite. What is really stored is
// checked by test/ticket-context.test.js, which does not use this.
"use strict";
const HISTORY = /\/contextHistory\/(n-[0-9a-f]+)(?:-p\d+)?$/;
const texts = new Map(); // contextId -> full text

function expandNote(v) {
  const f = v && v.mapValue && v.mapValue.fields;
  if (!f || !f.contextId) return v;
  const { contextId, fullHash, signals, ...rest } = f;
  const id = contextId.stringValue;
  if (!texts.has(id)) throw new Error(`a shortened note's full text was not stored with it (${id}): ${f.text.stringValue}`);
  return { mapValue: { fields: { ...rest, text: { stringValue: texts.get(id) } } } };
}
function expandCommit(body) {
  const fresh = new Map();
  for (const w of body.writes || []) {
    const m = w.update && HISTORY.exec(w.update.name);
    if (m) fresh.set(m[1], (fresh.get(m[1]) || "") + w.update.fields.text.stringValue);
  }
  for (const [id, t] of fresh) texts.set(id, t);
  const writes = (body.writes || []).filter((w) => !(w.update && HISTORY.test(w.update.name)));
  for (const w of writes) {
    for (const t of w.updateTransforms || (w.transform && w.transform.fieldTransforms) || []) {
      for (const op of ["appendMissingElements", "removeAllFromArray"]) if (t[op]) t[op].values = t[op].values.map(expandNote);
    }
  }
  return { ...body, writes };
}

let inner = global.fetch;
const wrapped = (url, opts) => (opts && opts.body && String(url).endsWith(":commit")
  ? inner(url, { ...opts, body: JSON.stringify(expandCommit(JSON.parse(opts.body))) }) : inner(url, opts));
Object.defineProperty(global, "fetch", { configurable: true, get: () => wrapped, set: (f) => { inner = f; } });
module.exports = { expandCommit };
