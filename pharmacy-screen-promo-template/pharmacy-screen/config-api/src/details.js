"use strict";

// A location's details (REQUIREMENTS.md items 53, 54 and 56), all optional. They are kept twice, apart from each other:
//   head office's, on the location's record (Settings):
//     name, colours, logo                 published to screens, which use Personalisation Hub's own name and logo first
//     details {suburb, phone}             for head office's previews and Download MP4, never published
//     saved {<field>: {at, by}}           when each was last changed and by whom: "hq", or "store" (before 30 Dec 2026)
//   the location's own (its page → Settings), in `preview` on the same record, in the same shape and with only what it has
//     filled in: drawn in the previews on its own page, over head office's, and nowhere else. Never published.
// The address, state and opening hours were details until 30 Dec 2026. What is stored of them stays in the store, unread:
// it is kept by every save (src/validate.js) and left out of every answer (withoutRetired), and one that is sent is ignored.
// admin/js/details.js holds the same list and the same campaignOf() for the browser (test/admin-model.test.mjs checks
// that the two agree).

const { bad, isPlainObject, str, colour, normaliseDetails, RETIRED_DETAILS } = require("./validate");

const FIELDS = Object.freeze([
  { id: "name", label: "Name" },
  { id: "suburb", label: "Suburb" },
  { id: "phone", label: "Phone" },
  { id: "primary", label: "Primary colour" },
  { id: "accent", label: "Accent colour" },
  { id: "logo", label: "Logo" },
]);
const DETAILS = ["suburb", "phone"];
const COLOURS = ["primary", "accent"];

const valueOf = (ph, id) => {
  if (id === "name") return ph.name || "";
  if (id === "logo") return (ph.logo && ph.logo.url) || "";
  if (COLOURS.includes(id)) return (ph.colours && ph.colours[id]) || "";
  return (ph.details || {})[id] || "";
};

/** The fields `ph` has no value for, in the order the form shows them. */
const missingFields = (ph) => FIELDS.filter((f) => !valueOf(ph, f.id));

/** "suburb, phone and logo" */
function listOf(fields) {
  const names = fields.map((f) => f.label.toLowerCase());
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** `ph` with the fields in `body` changed and everything else as it is: {name, colours, details}. A blank value clears a
 *  field; head office's colours always have one, the location's own (`own`) need not. */
function applyFields(ph, body, { own = false } = {}) {
  if (!isPlainObject(body)) throw bad("Request body must be a JSON object");
  const out = { name: ph.name, colours: { ...ph.colours }, details: { ...ph.details } };
  for (const [k, v] of Object.entries(body)) {
    if (k === "name") out.name = str(v, "name", { required: false, allowEmpty: true });
    else if (COLOURS.includes(k)) { if (own && (v === "" || v === null)) delete out.colours[k]; else out.colours[k] = colour(v, k); }
    else if (DETAILS.includes(k)) out.details[k] = v;
    else if (!RETIRED_DETAILS.includes(k)) throw bad(`${String(k).slice(0, 40)} is not one of ${FIELDS.filter((f) => f.id !== "logo").map((f) => f.id).join(", ")}`);
  }
  return out;
}

/** The location's own details (`ph.preview`) with the fields in `body` changed: only what is filled in is kept. */
function applyOwnFields(preview, body) {
  const was = preview || {}, { name, colours, details } = applyFields(was, body, { own: true });
  return tidy({ ...was, name, colours, details: normaliseDetails(details) });
}
/** `preview` without its empty parts. */
const tidy = (preview) => Object.fromEntries(Object.entries(preview).filter(([, v]) => v && (typeof v !== "object" || Object.keys(v).length)));

/** `after` (a record about to be stored) with `saved` brought up to date for every field that differs from `before`. */
function stampSaved(before, after, by, at) {
  const saved = { ...((before && before.saved) || {}) };
  for (const { id } of FIELDS) {
    if (valueOf(before || {}, id) !== valueOf(after, id)) saved[id] = { at, by };
  }
  const { saved: _was, ...rest } = after;
  return Object.keys(saved).length ? { ...rest, saved } : rest;
}

/** `ph` as it is answered and logged: without the details that are no longer any. */
function withoutRetired(ph) {
  const out = { ...ph };
  for (const k of ["details", "saved"]) {
    if (!isPlainObject(out[k])) continue;
    out[k] = Object.fromEntries(Object.entries(out[k]).filter(([id]) => !RETIRED_DETAILS.includes(id)));
    if (!Object.keys(out[k]).length) delete out[k];
  }
  return out;
}

/** Head office's details in the shape of a Location API answer, which is what the screen page draws a video from. There
 *  are no opening hours in it: a design that shows them has no video (video/jobs.js). */
function campaignOf(ph) {
  const d = ph.details || {};
  return {
    store_location: { store_code: ph.storeCode, store_name: ph.name || "", store_timezone: "" },
    store_info: { opening_hours: [], address_info: { suburb: d.suburb || "", phone_number: d.phone || "" } },
  };
}

module.exports = { FIELDS, missingFields, listOf, applyFields, applyOwnFields, tidy, stampSaved, withoutRetired, campaignOf };
