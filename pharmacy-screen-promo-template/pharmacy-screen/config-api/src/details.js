"use strict";

// A location's details, which its previews show (REQUIREMENTS.md items 53 and 54), filled in by head office (Settings) or by
// the location itself (its page → Settings). All optional: only Download MP4 needs every one. Both edit the same record:
//   name, colours, logo                   where they always were, published to screens as before
//   details {suburb, state, address, phone, hours {mon: {open: "08:30", close: "19:00"}, …}}
//                                         for the previews and Download MP4 only, never published: a screen reads its
//                                         store's own from Personalisation Hub (a day left out of `hours` is closed)
//   saved {<field>: {at, by}}             when each field was last changed and by whom: "hq" or "store"
// admin/js/details.js holds the same list and the same campaignOf() for the browser (test/admin-model.test.mjs checks
// that the two agree).

const { bad, isPlainObject, str, colour } = require("./validate");

const FIELDS = Object.freeze([
  { id: "name", label: "Name" },
  { id: "address", label: "Address" },
  { id: "suburb", label: "Suburb" },
  { id: "state", label: "State" },
  { id: "phone", label: "Phone" },
  { id: "hours", label: "Opening hours" },
  { id: "primary", label: "Primary colour" },
  { id: "accent", label: "Accent colour" },
  { id: "logo", label: "Logo" },
]);
const DETAILS = ["address", "suburb", "state", "phone", "hours"];
const COLOURS = ["primary", "accent"];

const valueOf = (ph, id) => {
  if (id === "name") return ph.name || "";
  if (id === "logo") return (ph.logo && ph.logo.url) || "";
  if (COLOURS.includes(id)) return (ph.colours && ph.colours[id]) || "";
  const v = (ph.details || {})[id];
  return id === "hours" ? (v && Object.keys(v).length ? v : "") : v || "";
};

/** The fields `ph` has no value for, in the order the form shows them. */
const missingFields = (ph) => FIELDS.filter((f) => !valueOf(ph, f.id));

/** "suburb, phone and logo" */
function listOf(fields) {
  const names = fields.map((f) => f.label.toLowerCase());
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** `ph` with the fields in `body` changed and everything else as it is: {name, colours, details}. A blank value clears a
 *  field; a colour always has one. */
function applyFields(ph, body) {
  if (!isPlainObject(body)) throw bad("Request body must be a JSON object");
  const out = { name: ph.name, colours: { ...ph.colours }, details: { ...ph.details } };
  for (const [k, v] of Object.entries(body)) {
    if (k === "name") out.name = str(v, "name", { required: false, allowEmpty: true });
    else if (COLOURS.includes(k)) out.colours[k] = colour(v, k);
    else if (DETAILS.includes(k)) out.details[k] = v;
    else throw bad(`${String(k).slice(0, 40)} is not one of ${FIELDS.filter((f) => f.id !== "logo").map((f) => f.id).join(", ")}`);
  }
  return out;
}

/** `after` (a record about to be stored) with `saved` brought up to date for every field that differs from `before`. */
function stampSaved(before, after, by, at) {
  const saved = { ...((before && before.saved) || {}) };
  for (const { id } of FIELDS) {
    if (JSON.stringify(valueOf(before || {}, id)) !== JSON.stringify(valueOf(after, id))) saved[id] = { at, by };
  }
  const { saved: _was, ...rest } = after;
  return Object.keys(saved).length ? { ...rest, saved } : rest;
}

const DAYS = { mon: "MONDAY", tue: "TUESDAY", wed: "WEDNESDAY", thu: "THURSDAY", fri: "FRIDAY", sat: "SATURDAY", sun: "SUNDAY" };

/** The location's fields in the shape of a Location API answer, which is what the screen page draws from. The state's
 *  name gives the time zone (js/hours.js tzOf). */
function campaignOf(ph) {
  const d = ph.details || {}, hours = d.hours || {};
  return {
    store_location: { store_code: ph.storeCode, store_name: ph.name || "", store_timezone: d.state || "" },
    store_info: {
      opening_hours: Object.keys(DAYS).filter((k) => hours[k]).map((k) => ({
        open_day: DAYS[k], open_time: `${hours[k].open}:00`, close_day: DAYS[k], close_time: `${hours[k].close}:00`, is_active: true,
      })),
      address_info: { address: d.address || "", suburb: d.suburb || "", state: d.state || "", postcode: "", phone_number: d.phone || "" },
    },
  };
}

module.exports = { FIELDS, missingFields, listOf, applyFields, stampSaved, campaignOf };
