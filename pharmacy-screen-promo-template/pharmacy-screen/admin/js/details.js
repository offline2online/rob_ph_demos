// A location's details (REQUIREMENTS.md items 53, 54 and 56), and what a preview draws from them. All optional: only
// Download MP4 needs every one. Head office's are on the location's record; the location's own, for the previews on its own
// page only, are beside them in `preview`, in the same shape. No DOM: runs under `node --test`. The config API holds the
// same list and mapping (config-api/src/details.js, which says how they are stored); test/admin-model.test.mjs checks that
// the two agree.

import { DAYS } from '../../js/hours.js';
import { cleanTokens } from '../../js/tokens.js';

export const FIELDS = [
  { id: 'name', label: 'Name' },
  { id: 'suburb', label: 'Suburb' },
  { id: 'phone', label: 'Phone' },
  { id: 'primary', label: 'Primary colour' },
  { id: 'accent', label: 'Accent colour' },
  { id: 'logo', label: 'Logo' },
];
export const isColour = (id) => id === 'primary' || id === 'accent';

/** What `ph` has for a field; '' for nothing. */
export function valueOf(ph, id) {
  if (id === 'name') return String(ph.name || '').trim();
  if (id === 'logo') return (ph.logo && ph.logo.url) || '';
  if (isColour(id)) return (ph.colours && ph.colours[id]) || '';
  return String((ph.details || {})[id] || '').trim();
}
/** `value` for a field put on `ph`, in place. */
export function setValue(ph, id, value) {
  if (id === 'name') ph.name = value;
  else if (isColour(id)) ph.colours = { ...ph.colours, [id]: value };
  else ph.details = { ...ph.details, [id]: value };
}

const HAND_SET = { suburb: 'Suburb', phone: 'Phone' };
/** What a field shows in the location's previews where it has none of its own: head office's (a token set by hand wins, as
 *  on the screens). */
export const hqValueOf = (ph, id) => cleanTokens(ph.tokens)[HAND_SET[id]] || valueOf(ph, id);

/** `ph` as the previews on the location's own page draw it: its own details over head office's. */
export function withOwnDetails(ph) {
  const own = ph.preview || {}, tokens = { ...ph.tokens }, details = { ...ph.details };
  for (const [id, token] of Object.entries(HAND_SET)) if (valueOf(own, id)) { details[id] = valueOf(own, id); delete tokens[token]; }
  return { ...ph, name: valueOf(own, 'name') || ph.name, colours: { ...ph.colours, ...own.colours }, logo: own.logo || ph.logo, details, tokens };
}

/** The fields `ph` has no value for, in the order the form shows them: Download MP4 waits for them. */
export const missingFields = (ph) => (ph && !ph.isMaster ? FIELDS.filter((f) => !valueOf(ph, f.id)) : []);

/** "suburb, phone and logo" */
export function listOf(fields) {
  const names = fields.map((f) => f.label.toLowerCase());
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The shared fields of a fresh copy of the record put on `ph`, in place. */
export function takeFields(ph, rec) {
  for (const k of ['name', 'colours', 'logo', 'details', 'saved', 'preview']) ph[k] = rec[k];
}

const API_DAYS = { mon: 'MONDAY', tue: 'TUESDAY', wed: 'WEDNESDAY', thu: 'THURSDAY', fri: 'FRIDAY', sat: 'SATURDAY', sun: 'SUNDAY' };

/** The location's fields in the shape of a Location API answer, which js/render.js storeModel() takes. `hours`: the opening
 *  hours to draw it with, {mon: {open: '09:00', close: '17:30'}, …}. */
export function campaignOf(ph, hours = {}) {
  const d = ph.details || {};
  return {
    store_location: { store_code: ph.storeCode, store_name: ph.name || '', store_timezone: '' },
    store_info: {
      opening_hours: DAYS.filter((k) => hours[k]).map((k) => ({
        open_day: API_DAYS[k], open_time: `${hours[k].open}:00`, close_day: API_DAYS[k], close_time: `${hours[k].close}:00`, is_active: true,
      })),
      address_info: { suburb: d.suburb || '', phone_number: d.phone || '' },
    },
  };
}

/** "6:20 pm" today, else "28 Dec, 6:20 pm". */
export function savedAtText(at, now = new Date()) {
  const d = new Date(at);
  if (!at || !Number.isFinite(d.getTime())) return '';
  const time = d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ');
  if (d.toDateString() === now.toDateString()) return time;
  return `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}, ${time}`;
}

/** Who saved a field last and when: "Head office · 6:20 pm", "This pharmacy · 28 Dec, 6:20 pm" (`noun`: the kind of
 *  business). '' for a field nobody has saved since this was recorded. */
export function savedText(ph, id, noun, now = new Date()) {
  const s = ph.saved && ph.saved[id];
  return s ? `${s.by === 'store' ? `This ${noun}` : 'Head office'} · ${savedAtText(s.at, now)}` : '';
}
/** The same for the location's own details: where it has none, whose shows. */
export function ownSavedText(ph, id, noun, now = new Date()) {
  const own = ph.preview || {};
  return valueOf(own, id) ? savedText(own, id, noun, now) : hqValueOf(ph, id) ? 'From head office' : '';
}
