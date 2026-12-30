"use strict";

// The master template: inheritance of promotion content.
//
// Each promotion may carry a `master` — the content every pharmacy uses for
// that promotion by default (greeting, promotion slots, walk-in close, Open
// today bar, opening-hours headlines, a day template's copy). A pharmacy inherits every
// section of it unless its `detached[<promotion record id>]` lists the section,
// in which case the pharmacy's own copy of that section is used and later
// changes to the master no longer reach it. Branding (name, logo, colours) is
// always the pharmacy's own; it is not content and is never inherited.
//
// A promotion without a master behaves as before the master existed: each
// pharmacy's own content is used as it is.
//
// The admin editor holds the same section map (admin/js/model.js →
// MASTER_SECTIONS, effectiveContent); test/admin-model.test.mjs checks the
// two agree.

const SECTIONS = Object.freeze({
  // "landscape": the intro's landscape wording ({introTitle, introSub}); a slot's and the close's landscape wording
  // live inside them (slots[i].landscape, close.landscape), so they inherit and detach with their section.
  greeting: ["greeting", "introTitle", "introSub", "introDur", "landscape"],
  slots: ["slots"],
  close: ["close"],
  headlines: ["headlines", "headlineDurs"],
  address: ["showAddress"],
  beats: ["beats"], // a day template's copy and seconds on screen (Christmas, New Year's, …)
  footer: ["footer"],
});
const SECTION_IDS = Object.keys(SECTIONS);
const SECTION_OF_KEY = Object.fromEntries(SECTION_IDS.flatMap((s) => SECTIONS[s].map((k) => [k, s])));

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const copy = (v) => JSON.parse(JSON.stringify(v));

/**
 * The content a pharmacy plays for one promotion: the master's sections, with
 * the pharmacy's own value for every detached section and for any field that
 * belongs to no section. `own` and `master` are content objects (or missing);
 * `detached` is the list of section ids the pharmacy manages itself.
 */
function effectiveContent(master, own, detached) {
  const mine = isObj(own) ? own : {};
  if (!isObj(master)) return copy(mine);
  const det = new Set(Array.isArray(detached) ? detached : []);
  const out = copy(master);
  for (const s of det) for (const k of SECTIONS[s] || []) delete out[k];
  for (const [k, v] of Object.entries(mine)) {
    const s = SECTION_OF_KEY[k];
    if (!s || det.has(s)) out[k] = copy(v);
  }
  return out;
}

/**
 * The content whose seconds a store user's save keeps (keepSeconds): what the location plays now, with the master's
 * for a section it manages but has nothing of its own stored for yet (`detached` can be saved before the content).
 */
function secondsSource(master, own, detached) {
  const mine = isObj(own) ? own : {};
  const stored = (Array.isArray(detached) ? detached : []).filter((s) => (SECTIONS[s] || []).some((k) => mine[k] !== undefined));
  return effectiveContent(master, mine, stored);
}

const setOrDrop = (obj, key, value) => { if (value === undefined) delete obj[key]; else obj[key] = copy(value); };

/**
 * `content` with every scene's seconds as they are in `plays`
 * (secondsSource), whatever was sent: only head office sets them. A
 * promotion slot keeps its own when it is moved: it is found again by its
 * service, else its label, else (its label was changed) its place. A new one
 * has none, so it takes the design's default.
 */
function keepSeconds(content, plays) {
  const out = copy(content), was = isObj(plays) ? plays : {};
  if (!Object.keys(out).length) return out; // nothing of its own any more
  for (const k of ["introDur", "headlineDurs"]) setOrDrop(out, k, was[k]);
  if (isObj(out.close)) setOrDrop(out.close, "dur", isObj(was.close) ? was.close.dur : undefined);
  if (isObj(out.sale)) for (const k of ["s1", "s2"]) setOrDrop(out.sale, k, isObj(was.sale) ? was.sale[k] : undefined);
  const list = (v) => (Array.isArray(v) ? v : []);
  list(out.beats).forEach((b, i) => { if (isObj(b)) setOrDrop(b, "dur", (list(was.beats)[i] || {}).dur); });
  const slots = list(out.slots), old = list(was.slots), from = new Map(), left = new Set(old.filter(isObj));
  const pair = (same) => slots.forEach((x, i) => {
    if (!isObj(x) || from.has(x)) return;
    const o = [...left].find((y) => same(x, y, i));
    if (o) { from.set(x, o); left.delete(o); }
  });
  pair((x, y) => Boolean(x.svc) && x.svc === y.svc);
  pair((x, y) => x.label === y.label);
  if (slots.length === old.length) pair((x, y, i) => old[i] === y);
  for (const x of slots) if (isObj(x)) setOrDrop(x, "dur", (from.get(x) || {}).dur);
  return out;
}

module.exports = { SECTIONS, SECTION_IDS, effectiveContent, secondsSource, keepSeconds };
