// A location's details, which its previews show (REQUIREMENTS.md items 53 and 54), and what a preview draws from them. All
// optional: only Download MP4 needs every one. No DOM: runs under `node --test`. The config API holds the same list and mapping (config-api/src/details.js, which says how they are
// stored); test/admin-model.test.mjs checks that the two agree.

import { DAYS } from '../../js/hours.js';

export const FIELDS = [
  { id: 'name', label: 'Name' },
  { id: 'address', label: 'Address' },
  { id: 'suburb', label: 'Suburb' },
  { id: 'state', label: 'State' },
  { id: 'phone', label: 'Phone' },
  { id: 'hours', label: 'Opening hours' },
  { id: 'primary', label: 'Primary colour' },
  { id: 'accent', label: 'Accent colour' },
  { id: 'logo', label: 'Logo' },
];
export const STATES = ['Australian Capital Territory', 'New South Wales', 'Northern Territory', 'Queensland', 'South Australia', 'Tasmania', 'Victoria', 'Western Australia'];
const COLOURS = ['primary', 'accent'];

/** What `ph` has for a field; '' for nothing. */
export function valueOf(ph, id) {
  if (id === 'name') return String(ph.name || '').trim();
  if (id === 'logo') return (ph.logo && ph.logo.url) || '';
  if (COLOURS.includes(id)) return (ph.colours && ph.colours[id]) || '';
  const v = (ph.details || {})[id];
  if (id === 'hours') return v && Object.keys(v).length ? v : '';
  return String(v || '').trim();
}
/** `value` for a field put on `ph`, in place. */
export function setValue(ph, id, value) {
  if (id === 'name') ph.name = value;
  else if (COLOURS.includes(id)) ph.colours = { ...ph.colours, [id]: value };
  else ph.details = { ...ph.details, [id]: value };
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
  for (const k of ['name', 'colours', 'logo', 'details', 'saved']) ph[k] = rec[k];
}

const API_DAYS = { mon: 'MONDAY', tue: 'TUESDAY', wed: 'WEDNESDAY', thu: 'THURSDAY', fri: 'FRIDAY', sat: 'SATURDAY', sun: 'SUNDAY' };

/** The location's fields in the shape of a Location API answer, which js/render.js storeModel() takes. The state's name
 *  gives the time zone (js/hours.js tzOf). */
export function campaignOf(ph) {
  const d = ph.details || {}, hours = d.hours || {};
  return {
    store_location: { store_code: ph.storeCode, store_name: ph.name || '', store_timezone: d.state || '' },
    store_info: {
      opening_hours: DAYS.filter((k) => hours[k]).map((k) => ({
        open_day: API_DAYS[k], open_time: `${hours[k].open}:00`, close_day: API_DAYS[k], close_time: `${hours[k].close}:00`, is_active: true,
      })),
      address_info: { address: d.address || '', suburb: d.suburb || '', state: d.state || '', postcode: '', phone_number: d.phone || '' },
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
