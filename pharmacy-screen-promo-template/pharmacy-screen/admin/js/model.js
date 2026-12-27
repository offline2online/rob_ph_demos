// Admin editor data model. No DOM: runs under `node --test` (test/admin-model.test.mjs).
//
// The editor works on the config API's records (config-api/README.md → "Data model"):
//   pharmacy  {id, storeCode, name, businessType? (none: pharmacy), colours {primary, accent}, logo {url} | null, content {<promotion record id>: {...}},
//              detached? {<promotion record id>: [master section id, …]}, tokens? {<token name>: text}, version}
//   promotion {id, name, promoId, templateId, schedule? {type 'annual', from 'MM-DD', to 'MM-DD'}, master? {...}, typeMasters? {<business type id>: {...}}, version}
//   template  {id, name, kind 'promotion-scenes' | 'opening-hours' | 'occasion' | 'sale', occasion?, builtIn, html, css, backgrounds {portrait, landscape}}
//   service   {id, businessType, label, icon, category, headline, accent, line1, line2, offeredBy [store codes]}
// and maps them to the shape the shared render engine (../js/render.js) takes, so the live preview draws
// exactly what a screen draws.

import { saleCopy, saleSeconds, saleDatePassed as saleDatePassedOn, defaultContent, occasionCopy, OCCASIONS, OCCASION_IDS, DEFAULT_OCCASION, DEFAULT_HTML, footerConfig, beatSeconds, defaultHeadlineSeconds, sceneSeconds, fmtMonthDay, seasonDates, liveOccasion, occasionOf, LANDSCAPE_INTRO, LANDSCAPE_CLOSE } from '../../js/render.js';
import { storeDate, storeNow, parseOpeningHours, weeklyRows } from '../../js/hours.js';
import { DATA_TOKENS, isSettableToken, tokensIn, cleanTokens } from '../../js/tokens.js';

export const BUILTIN_SCENES = 'builtin-promotion-scenes';
export const BUILTIN_HOURS = 'builtin-opening-hours';
// The Sales Promos promotion's template (config-api/src/builtins.js), reserved for promo ID `sale`.
export const BUILTIN_SALE = 'builtin-sale';
export const SALE_PROMO_ID = 'sale';
// The six seasonal templates (config-api/src/builtins.js; internally "occasion"), picked by the Seasonal promotion's
// Season drop-down.
export const occasionTemplateId = (occasion) => 'builtin-occasion-' + occasion;
export const BUILTIN_OCCASION = occasionTemplateId(DEFAULT_OCCASION);
export const OCCASION_CHOICES = OCCASIONS.map((o) => ({ id: o.id, name: o.name, templateId: occasionTemplateId(o.id), signOff: o.beats.some((b) => /\$\{StoreName\}/.test(b.text)) }));
/**
 * A season's line in the Season drop-down: its name, then its start and end dates this year in brackets, as in
 * "Christmas (15 Dec – 27 Dec)" (one date when it starts and ends on the same day: "Australia Day (26 Jan)").
 * The dates are the ones the screen uses (seasonDates): those saved on the season's copy in `occasions`
 * (content.occasions), else its defaults; Easter's are worked out for `year`.
 */
export function seasonOptionLabel(id, occasions, year = new Date().getFullYear()) {
  const o = OCCASIONS.find((x) => x.id === id);
  if (!o) return '';
  // The fallback has no dates: it plays whenever no season is on.
  if (o.fallback) return o.name;
  const r = seasonDates(id, occasions && occasions[id], year), from = fmtMonthDay(r.from), to = fmtMonthDay(r.to);
  return from && to ? `${o.name} (${from}${to !== from ? ' – ' + to : ''})` : o.name;
}
const RENDER_BUILTIN = { [BUILTIN_SCENES]: 't_scenes', [BUILTIN_HOURS]: 't_hours', [BUILTIN_SALE]: 't_sale', ...Object.fromEntries(OCCASION_IDS.map((id) => [occasionTemplateId(id), 't_occ_' + id])) };

/** 'scenes', 'hours', 'occasion' or 'sale' for a template kind. */
export const baseOfKind = (kind) => (kind === 'opening-hours' ? 'hours' : kind === 'occasion' ? 'occasion' : kind === 'sale' ? 'sale' : 'scenes');
export const kindOfBase = (base) => (base === 'hours' ? 'opening-hours' : base === 'occasion' ? 'occasion' : base === 'sale' ? 'sale' : 'promotion-scenes');
export const builtInForKind = (kind) => (kind === 'opening-hours' ? BUILTIN_HOURS : kind === 'occasion' ? BUILTIN_OCCASION : kind === 'sale' ? BUILTIN_SALE : BUILTIN_SCENES);
/** The occasion an occasion template plays ('christmas', …), or '' for any other template. */
export const occasionOfTemplate = (id) => (OCCASION_IDS.find((o) => occasionTemplateId(o) === id) || '');

export const findTemplate = (templates, id) => (templates || []).find((t) => t.id === id) || (templates || []).find((t) => t.id === BUILTIN_SCENES) || null;
export const baseOfTemplate = (templates, id) => {
  if (id === BUILTIN_HOURS) return 'hours';
  if (id === BUILTIN_SALE) return 'sale';
  if (occasionOfTemplate(id)) return 'occasion';
  const t = (templates || []).find((x) => x.id === id);
  return t ? baseOfKind(t.kind) : 'scenes';
};

export const clone = (v) => JSON.parse(JSON.stringify(v));

// ── business types (REQUIREMENTS.md item 45) ──
// The list is the config API's (config-api/src/business-types.js, GET /api/admin/business-types): {id, name, label, noun}.
// `rec` below is a pharmacy (location), a service or the master template; one with no businessType is a Pharmacy.
export const PHARMACY = 'pharmacy';
export const typeIdOf = (rec) => (rec && rec.businessType) || PHARMACY;
export const typeOf = (types, rec) => (types || []).find((t) => t.id === typeIdOf(rec)) || { id: PHARMACY, name: 'Pharmacy', label: 'Pharmacy', noun: 'pharmacy' };
/** The master template `rec` inherits for promotion `p`: its business type's (the API fills in each type's starting one). */
export const masterFor = (p, rec) => (p ? (typeIdOf(rec) !== PHARMACY && p.typeMasters && p.typeMasters[typeIdOf(rec)]) || p.master : undefined);
/** The library services a location can add: its own business type's. */
export const servicesFor = (services, rec) => (services || []).filter((s) => typeIdOf(s) === typeIdOf(rec));
/** Wording written for a pharmacy, for this type: "this pharmacy's own" → "this practice's own". Lower case only
 *  (`label` also changes "Pharmacy name"), so a store's name in the text is left alone. */
export const inType = (text, type, { label = false } = {}) => {
  const t = String(text).replace(/\bpharmacy\b/g, type.noun);
  return label ? t.replace(/\bPharmacy\b/g, type.label) : t;
};
const S = (label, icon, title, sub, line1, line2) => ({ label, icon, title, sub, line1, line2 });
// Each default carries its landscape (in-store) wording too: render.js landscapeContent.
const CLOSE = () => ({ title: 'Walk in today', sub: 'Speak directly with a pharmacist', line1: 'We look forward to seeing you', line2: 'Trusted local care', landscape: LANDSCAPE_CLOSE() });
const L = (slot, landscape) => ({ ...slot, landscape });

// A new pharmacy's starting content, as the prototype's newStore(): morning / afternoon / closed copy for the
// three default promo IDs, the render engine's defaults for anything else.
const NEW_CONTENT = {
  morning: () => ({ greeting: 'Good morning,<br>${Suburb}', introTitle: 'Three reasons to walk in', introSub: 'No fuss. Just ask in store.', landscape: LANDSCAPE_INTRO(), slots: [
    L(S('Blood pressure', 'monitor_heart', 'Blood pressure checks', 'Free, as often as you like', 'Know your numbers', 'Pop in this morning'), { line2: 'Ask us this morning' }),
    S('MedsCheck', 'pill', 'MedsCheck', 'Know your medicines better', 'Sit down with your pharmacist', 'Review your medicines together'),
    S('Medicine packs', 'calendar_month', 'Weekly medicine packs', 'Sorted for you', 'The right dose, every day', 'Ask us to set one up')], close: CLOSE() }),
  afternoon: () => ({ greeting: 'Good afternoon,<br>${Suburb}', introTitle: 'Three reasons to walk in', introSub: 'No fuss. Just ask in store.', landscape: LANDSCAPE_INTRO(), slots: [
    S('Vaccinations', 'vaccines', 'Vaccinations', 'No appointment needed', 'Flu and other vaccines', 'Given by our trained pharmacists'),
    S('Scripts', 'prescriptions', 'Script on File', 'Reorder without the paper', 'We keep your scripts safe', 'Ask us how'),
    L(S('Advice', 'medical_services', 'Ask a pharmacist', 'Free health advice', 'No appointment needed', 'Talk to us on your way home'), { line2: 'Talk to us today' })], close: CLOSE() }),
  closed: () => ({ headlines: ["Sorry, we're closed", 'Serving ${Suburb}', 'Public Holidays:<br><span class="reg">Please call to confirm</span>'], showAddress: false }),
  occasions: () => defaultContent('occasion'),
};

/** Starting content for one promotion of a new pharmacy (`rec`: its business type): the master template when there is one. */
export function newContentFor(promotion, base, rec) {
  const master = masterFor(promotion, rec);
  if (master && typeof master === 'object') return ensureContent(master, base);
  const make = NEW_CONTENT[promotion && promotion.promoId];
  const c = make ? make() : defaultContent(base);
  return ensureContent(c, base);
}

/**
 * Content holding the fields its template needs. A promotion's content keeps the fields of both template
 * kinds once it has had both (scenes: greeting, slots, close, footer; opening hours: headlines, showAddress),
 * so switching a promotion's template and back loses nothing. Returns a new object.
 */
export function ensureContent(content, base) {
  const c = content && typeof content === 'object' ? clone(content) : {};
  const def = defaultContent(base);
  if (base === 'sale') {
    // The sale copy (render.js saleCopy): every field there, missing ones from the defaults.
    c.sale = saleCopy(c.sale);
  } else if (base === 'occasion') {
    // Every occasion's copy is kept, so switching occasion and back loses nothing. Each is {beats: [{label?, text}]}:
    // copy saved in the old three-scene shape becomes beats (render.js occasionCopy: unedited, the new defaults).
    if (!c.occasions || typeof c.occasions !== 'object' || Array.isArray(c.occasions)) c.occasions = {};
    for (const id of OCCASION_IDS) c.occasions[id] = occasionCopy(id, c.occasions[id]);
  } else if (base === 'hours') {
    if (!Array.isArray(c.headlines) || !c.headlines.length) c.headlines = def.headlines;
    while (c.headlines.length < 3) c.headlines.push('');
    if (typeof c.showAddress !== 'boolean') c.showAddress = false;
  } else {
    if (!Array.isArray(c.slots)) { c.slots = def.slots; if (c.greeting === undefined) c.greeting = def.greeting; }
    for (const k of ['greeting', 'introTitle', 'introSub']) if (typeof c[k] !== 'string') c[k] = def[k];
    if (!c.close || typeof c.close !== 'object') c.close = def.close;
  }
  return c;
}

/** Content for every promotion of a new pharmacy, keyed by promotion record id. */
export function newPharmacyContent(promotions, templates, rec) {
  const out = {};
  for (const p of promotions || []) out[p.id] = newContentFor(p, baseOfTemplate(templates, p.templateId), rec);
  return out;
}

// ── master template (requirement 23) ──
// A promotion's `master` is the content every pharmacy inherits; a pharmacy's `detached[promotion id]` lists the
// sections it manages itself. The config API resolves the same way when it publishes a screen
// (config-api/src/inherit.js — keep the two section maps equal; test/admin-model.test.mjs checks they are).

export const MASTER_SECTIONS = {
  greeting: ['greeting', 'introTitle', 'introSub', 'introDur', 'landscape'], // landscape: the intro's landscape wording
  slots: ['slots'],
  close: ['close'],
  headlines: ['headlines', 'headlineDurs'],
  address: ['showAddress'],
  occasions: ['occasions'],
  footer: ['footer'],
};
const SECTION_OF_KEY = Object.fromEntries(Object.entries(MASTER_SECTIONS).flatMap(([s, keys]) => keys.map((k) => [k, s])));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The editor's name for each section, as its card reads. */
export const SECTION_NAMES = { greeting: 'Greeting', slots: 'Promotion slots', close: 'Walk-in close', headlines: 'Headlines', address: 'Address', occasions: 'Seasonal copy and dates', footer: 'Open today bar' };

/** The master sections a template kind shows, in the order the editor draws them. */
// The sale's copy (content.sale) is in no section: a pharmacy's own copy, once saved, always wins, and the master only
// supplies the copy of pharmacies that have none (so there is no Inherited / Managed separately bar on it).
export const sectionsForBase = (base) => (base === 'hours' ? ['headlines', 'address'] : base === 'occasion' ? ['occasions'] : base === 'sale' ? [] : ['greeting', 'slots', 'close', 'footer']);

/** What a pharmacy plays for one promotion: the master's sections, with its own copy of each detached section. */
export function effectiveContent(master, own, detached) {
  const mine = isObj(own) ? own : {};
  if (!isObj(master)) return clone(mine);
  const det = new Set(Array.isArray(detached) ? detached : []);
  const out = clone(master);
  for (const s of det) for (const k of MASTER_SECTIONS[s] || []) delete out[k];
  for (const [k, v] of Object.entries(mine)) { const s = SECTION_OF_KEY[k]; if (!s || det.has(s)) out[k] = clone(v); }
  return out;
}

/** Today's date in this browser, as {y, m, d}. */
export const localToday = (now = new Date()) => ({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() });
/**
 * Today's date at the store, as {y, m, d}: the date the screens go by (js/hours.js storeDate, the store's time zone,
 * Australia/Melbourne when it is not known, as on the screen). The editor uses it for "Activate on display" and for
 * what is on display, so an admin in another time zone, or near midnight, sees and sets what the screens play.
 */
export const storeToday = (tz, now = new Date()) => storeDate(tz, now);
/**
 * What a Seasonal promotion plays on `today` for this content (js/render.js liveOccasion, as the screen works it out):
 * a running "Activate on display" (content.activation), else the season whose dates hold today, else the fallback.
 * The old Season pick (content.season, before 23 Nov 2026) no longer counts. `p` is unused, kept for callers.
 */
export const seasonOf = (p, ownContent, today = storeToday()) => liveOccasion(isObj(ownContent) ? ownContent : {}, today);

/**
 * Seasonal content is each pharmacy's own (config-api/src/seasonal.js, which this mirrors): its season, and every
 * season's copy, dates and timings. A pharmacy that has not got its own yet takes what it plays now (the master's),
 * in place, exactly as the server does on the next write. Returns `ph`.
 */
export function ownSeasonal(ph, promotions) {
  if (!ph || ph.isMaster) return ph;
  for (const p of promotions || []) {
    const fallback = occasionOfTemplate(p.templateId);
    if (!fallback) continue;
    const all = ph.content || (ph.content = {});
    const own = isObj(all[p.id]) ? all[p.id] : (all[p.id] = {});
    const det = detachedOf(ph, p.id);
    const hasCopy = isObj(own.occasions) && (OCCASION_IDS.includes(own.season) || det.includes('occasions'));
    if (!hasCopy) {
      const playing = effectiveContent(masterFor(p, ph), own, det.filter((s) => s !== 'occasions'));
      if (isObj(playing.occasions)) own.occasions = playing.occasions;
    }
    if (!OCCASION_IDS.includes(own.season)) own.season = fallback;
    if (!det.includes('occasions')) ph.detached = setDetached(ph, p.id, 'occasions', true);
  }
  return ph;
}

/** The sections pharmacy `ph` manages itself for promotion `promotionId`. */
export const detachedOf = (ph, promotionId) => ((ph && ph.detached && ph.detached[promotionId]) || []).slice();

/** `ph.detached` with section `sec` of `promotionId` detached (on) or inherited again (off). Returns a new object. */
export function setDetached(ph, promotionId, sec, on) {
  const all = clone((ph && ph.detached) || {});
  const list = new Set(all[promotionId] || []);
  if (on) list.add(sec); else list.delete(sec);
  const clean = Object.keys(MASTER_SECTIONS).filter((s) => list.has(s));
  if (clean.length) all[promotionId] = clean; else delete all[promotionId];
  return all;
}

/**
 * Copy the master's value of every inherited section into `content` (in place), so the editor and its preview
 * show what the screen plays. Detached sections are left alone. Returns `content`.
 */
export function syncInherited(content, master, detached) {
  if (!isObj(master) || !isObj(content)) return content;
  const det = new Set(detached || []);
  for (const [s, keys] of Object.entries(MASTER_SECTIONS)) {
    if (det.has(s)) continue;
    for (const k of keys) { if (k in master) content[k] = clone(master[k]); else delete content[k]; }
  }
  return content;
}

/** The default promotion's name before it was renamed Seasonal (20 Nov 2026), and its name now. */
export const LEGACY_SEASONAL_NAME = 'Occasions';
export const SEASONAL_NAME = 'Seasonal';
/** A seasonal promotion still carrying the old default name shows (and is saved, on its next save) as Seasonal. */
export function renameLegacy(p) {
  if (p && p.name === LEGACY_SEASONAL_NAME && occasionOfTemplate(p.templateId)) p.name = SEASONAL_NAME;
  return p;
}

/** Promotions in the order the editor shows them: the five defaults first (Sales Promos, Morning, Afternoon, Closed,
 *  Seasonal), then by creation. */
export function orderPromotions(promotions) {
  const rank = { sale: -1, morning: 0, afternoon: 1, closed: 2, occasions: 3 };
  for (const p of promotions || []) renameLegacy(p);
  return [...(promotions || [])].sort((a, b) => (rank[a.promoId] ?? 9) - (rank[b.promoId] ?? 9) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.name).localeCompare(String(b.name)));
}

const mediaUrl = (m) => (m && typeof m.url === 'string' ? m.url : null);

/**
 * Admin records -> the render engine's config: {promotions, templates, pharmacies}. `contentOf(pharmacy)`
 * may supply a pharmacy's full content (the list endpoint leaves it out).
 */
export function renderConfig({ pharmacies = [], promotions = [], templates = [] }) {
  const customs = templates.filter((t) => !t.builtIn && !RENDER_BUILTIN[t.id]);
  return {
    // A Seasonal promotion plays the pharmacy's own season (seasonOf), where the config is one pharmacy's.
    promotions: promotions.map((p) => {
      const one = pharmacies.length === 1 && occasionOfTemplate(p.templateId) ? pharmacies[0] : null;
      const tid = one ? occasionTemplateId(seasonOf(p, one.content && (one.content[p.id] || one.content[p.promoId]))) : p.templateId;
      return { id: p.promoId, promoId: p.promoId, name: p.name, template: RENDER_BUILTIN[tid] || tid };
    }),
    templates: customs.map((t) => ({
      id: t.id, name: t.name, base: baseOfKind(t.kind), html: t.html || '', css: t.css || '',
      bgPortrait: mediaUrl(t.backgrounds && t.backgrounds.portrait), bgLandscape: mediaUrl(t.backgrounds && t.backgrounds.landscape),
    })),
    pharmacies: pharmacies.map((ph) => ({
      storeCode: ph.storeCode, name: ph.name,
      brand: { p: (ph.colours && ph.colours.primary) || '#0f1050', a: (ph.colours && ph.colours.accent) || '#5ee6b0' },
      logo: mediaUrl(ph.logo),
      businessLabel: ph.businessLabel || '',
      content: Object.fromEntries(promotions.filter((p) => ph.content && ph.content[p.id]).map((p) => [p.promoId, ph.content[p.id]])),
      tokens: cleanTokens(ph.tokens),
    })),
  };
}

// Store data for the preview when no device has been looked up for this pharmacy yet: a plain week, no
// suburb (so ${Suburb} blanks, as on a screen whose store has none).
export function sampleCampaign(storeCode, name) {
  const H = (d, o, c) => ({ open_day: d, open_time: o + ':00', close_day: d, close_time: c + ':00', is_active: true });
  return { data: {
    store_location: { store_code: storeCode, store_name: name || '', store_timezone: 'Australia/Melbourne' },
    store_info: {
      opening_hours: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((d) => H(d, '09:00', '17:30')).concat([H('SATURDAY', '09:00', '13:00')]),
      address_info: { suburb: '', address: '', postcode: '', state: '', phone_number: '' },
    },
  } };
}

/** A Location API response re-pointed at this pharmacy's store code, so the render engine finds its config. */
export function campaignForPreview(record, storeCode, name) {
  if (!record) return sampleCampaign(storeCode, name);
  const c = clone(record.data ? record : { data: record });
  c.data.store_location = { ...(c.data.store_location || {}), store_code: storeCode };
  return c;
}

// The master template has no store of its own, so its preview shows the data tokens as written: ${StoreName},
// ${Suburb} and ${Phone} appear in the copy exactly as typed, making clear the master carries them. ${CloseTime} /
// ${OpenTime} keep the sample hours' times (the "Open today bar in the preview" tabs). Preview only: nothing saved.
export const MASTER_PREVIEW_TOKENS = { Suburb: '${Suburb}', Phone: '${Phone}' };

/** The pharmacy record the editor's preview draws: a pharmacy as it is; the master template with its tokens as written. */
export function previewPharmacy(ph) {
  if (!ph || !ph.isMaster) return ph;
  return { ...ph, name: '${StoreName}', tokens: { ...cleanTokens(ph.tokens), ...MASTER_PREVIEW_TOKENS } };
}

/** The read-only store fields Settings shows, with their paths in the Location API response. */
export function storeFields(record) {
  const d = (record && (record.data || record)) || {};
  const loc = d.store_location || {}, info = d.store_info || {}, a = info.address_info || {};
  return [
    { label: 'Store code', path: 'store_location.store_code', value: loc.store_code },
    { label: 'Store name', path: 'store_location.store_name', value: loc.store_name },
    { label: 'Suburb', path: 'store_info.address_info.suburb', value: a.suburb },
    { label: 'Timezone', path: 'store_location.store_timezone', value: loc.store_timezone },
    { label: 'Phone', path: 'store_info.address_info.phone_number', value: a.phone_number },
    { label: 'Address', path: 'store_info.address_info.address', value: [a.address, a.state, a.postcode].filter(Boolean).join(', ') },
  ].map((f) => ({ ...f, value: f.value == null ? '' : String(f.value) }));
}

// ── Screen device ID: the pharmacy's store details, read live from Personalisation Hub ──
// Settings → Pharmacy details → Screen device ID. The editor reads the device's store data through the PH API proxy
// (GET /api/device/{id}/campaign_data, the screen's own route), shows it under the field, fills the pharmacy's empty
// name and store code from it, and previews every promotion with it. Opening hours, suburb and logo are never copied
// into the pharmacy record: they are read live, as the screen reads them.

/** A Personalisation Hub device ID, as the proxy (ph-proxy/src/location-proxy.js) and config API accept it. */
export const DEVICE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
export const DEVICE_ID_INVALID = 'This is not a valid screen device ID. It is 1 to 128 letters, digits, dots, colons, underscores or hyphens, with no spaces.';
/** '' for a well-formed (or empty) device ID, else the message to show under the field. */
export const deviceIdError = (v) => {
  const s = String(v ?? '').trim();
  return !s || (!s.includes('${') && DEVICE_ID_RE.test(s)) ? '' : DEVICE_ID_INVALID;
};

/** "10:42 am" today, else "26 Nov, 10:42 am": when the store details were read. */
export function readAtText(at, now = new Date()) {
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return '';
  const time = d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).replace(/ /g, ' ');
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? time : `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}, ${time}`;
}

/**
 * A failed lookup (an api.js ApiError: status and the proxy's error code) -> {kind, message}:
 *   invalid     the proxy refused the ID as malformed
 *   not-found   Personalisation Hub has no screen with this device ID
 *   not-set-up  no PH API token is saved in Settings (or PH refused the saved one)
 *   down        PH (or the proxy) could not be reached: `readAt` says when the data still shown was read
 */
export function lookupError(e, { readAt = null } = {}) {
  const code = e && e.code, status = e && e.status;
  if (code === 'INVALID_DEVICE_ID') return { kind: 'invalid', message: DEVICE_ID_INVALID };
  if (code === 'DEVICE_NOT_FOUND') return { kind: 'not-found', message: 'Personalisation Hub does not know this device. Check the device ID and paste it again.' };
  if (code === 'NOT_CONFIGURED') return { kind: 'not-set-up', message: 'The Personalisation Hub API is not set up. Add its base URL and token under Personalisation Hub API below, then check the device ID again.' };
  if (code === 'UPSTREAM_AUTH_FAILED') return { kind: 'not-set-up', message: 'Personalisation Hub refused the saved API token. Save a new token under Personalisation Hub API below, then check the device ID again.' };
  const when = readAt ? readAtText(readAt) : '';
  const tail = when ? ` Showing the details read at ${when}.` : ' Try again in a minute.';
  return { kind: 'down', message: `Personalisation Hub could not be reached${status === 429 ? ' (too many requests)' : ''}.${tail}` };
}

/** The proxy's answer (or its `data`) -> the store details shown under the field. `now` picks today, in the store's time zone. */
export function storeSummary(record, now = new Date()) {
  const d = (record && (record.data || record)) || {};
  const loc = d.store_location || {}, info = d.store_info || {}, a = info.address_info || {};
  const tz = String(loc.store_timezone || '').trim();
  const parts = [a.address, a.suburb, [a.state, a.postcode].map((x) => String(x || '').trim()).filter(Boolean).join(' ')].map((x) => String(x || '').trim()).filter(Boolean);
  // "1A East Concourse, Beaumaris" + suburb "Beaumaris": the suburb is not repeated.
  const address = parts.reduce((acc, p) => (acc && acc.toLowerCase().split(/,\s*/).includes(p.toLowerCase()) ? acc : acc ? `${acc}, ${p}` : p), '');
  const sessions = parseOpeningHours(info.opening_hours);
  const today = storeNow(tz || 'Australia/Melbourne', now).day;
  const row = weeklyRows(sessions).find((r) => r.day === today);
  return {
    name: String(loc.store_name || '').trim(),
    code: normStoreCode(loc.store_code),
    address,
    suburb: String(a.suburb || '').trim(),
    state: String(a.state || '').trim(),
    postcode: String(a.postcode || '').trim(),
    phone: String(a.phone_number || '').trim(),
    timezone: tz,
    today: row ? `${row.name}, ${row.text || 'closed'}` : '',
    hasHours: sessions.length > 0,
    logo: typeof info.logo_url === 'string' && /^https:\/\//i.test(info.logo_url) ? info.logo_url : null,
  };
}

/**
 * What a looked-up device means for pharmacy `ph` (the editor's record; `pharmacies` the list, for a store code
 * another pharmacy already has). Nothing a person typed is overwritten:
 *   name       'fill' (empty: take PH's), 'same', 'differs' (offer "Use Personalisation Hub's"), 'none' (PH has none)
 *   storeCode  'fill' (empty) or 'same'; a different code is `wrongStore` and the ID is not saved
 *   suburb     'live' (no value set by hand: screens show PH's suburb), 'same', 'differs' (offer to clear the
 *              hand-set value so PH's shows), 'none'
 *   logo       'live' (PH has one: screens show it) or 'none' (the uploaded logo is kept)
 * `refusal` is the plain message when the ID must not be saved on this pharmacy.
 */
export function fillPlan(ph, record, pharmacies = []) {
  const s = storeSummary(record);
  const curName = String((ph && ph.name) || '').trim(), curCode = normStoreCode(ph && ph.storeCode);
  const handSuburb = String((ph && ph.tokens && ph.tokens.Suburb) || '').trim();
  const name = !s.name ? 'none' : !curName ? 'fill' : curName === s.name ? 'same' : 'differs';
  const storeCode = !s.code ? 'none' : !curCode ? 'fill' : curCode === s.code ? 'same' : 'wrong';
  const suburb = !s.suburb ? 'none' : !handSuburb ? 'live' : handSuburb.toLowerCase() === s.suburb.toLowerCase() ? 'same' : 'differs';
  const label = `${s.name || 'another store'}${s.code ? ` (${s.code})` : ''}`;
  let refusal = '';
  if (!s.code) refusal = 'Personalisation Hub has no store code for this device, so it cannot be matched to this pharmacy.';
  else if (storeCode === 'wrong') refusal = `This device belongs to ${label}, not this pharmacy.`;
  else if (storeCode === 'fill') {
    const other = (pharmacies || []).find((p) => p.id !== (ph && ph.id) && normStoreCode(p.storeCode) === s.code);
    if (other) refusal = `This device belongs to ${label}, which is already set up here as ${other.name || 'another location'}. Pick that location instead.`;
  }
  return { summary: s, name, storeCode, suburb, handSuburb, logo: s.logo ? 'live' : 'none', refusal };
}

/** Apply a plan's fills (empty name and store code only) to `ph`, in place. Returns the labels of what was filled. */
export function applyFill(ph, plan) {
  const filled = [];
  if (plan.refusal) return filled;
  if (plan.name === 'fill') { ph.name = plan.summary.name; filled.push('Pharmacy name'); }
  if (plan.storeCode === 'fill') { ph.storeCode = plan.summary.code; filled.push('Store code'); }
  return filled;
}

// ── Values Personalisation Hub supplies once the Screen device ID is verified ──
// Each value PH returns for the device is managed there: Settings shows it read-only, with no input, and the config
// API keeps it (config-api/src/validate.js lockPhFields, PH_FIELDS). A value PH has none for stays editable.

/** The phFields for a verified device's store data: the names of the pharmacy's values PH supplies. */
export function phFieldsOf(record) {
  const s = record && 'hasHours' in record ? record : storeSummary(record); // a storeSummary(), or the store data
  const out = [];
  if (s.name) out.push('name');
  if (s.code) out.push('storeCode');
  if (s.suburb) out.push('Suburb');
  if (s.state) out.push('State');
  if (s.phone) out.push('Phone');
  if (s.code) out.push('StoreCode');
  if (s.logo) out.push('logo');
  return out;
}

/** Take PH's values on `ph`, in place, for a verified device: its name and store code, its phFields, and no
 *  hand-set value for a token PH supplies (so the preview and screens show PH's). Returns the phFields. */
export function applyPh(ph, record) {
  const s = storeSummary(record), fields = phFieldsOf(s);
  if (s.name) ph.name = s.name;
  if (s.code) ph.storeCode = s.code;
  ph.phFields = fields;
  if (ph.tokens) {
    const t = { ...ph.tokens };
    for (const k of ['Suburb', 'State', 'Phone', 'StoreCode']) if (fields.includes(k)) delete t[k];
    ph.tokens = t;
  }
  return fields;
}

/** The fields of `ph` that are managed in Personalisation Hub (no input in Settings): only with a device. */
export const phManaged = (ph) => new Set(ph && !ph.isMaster && ph.device && Array.isArray(ph.phFields) ? ph.phFields : []);

/** The one read-only line next to the device ID: "Beaumaris Pharmacy · VIC-MP-001 · Beaumaris 3193". */
export function phLine(record) {
  const s = storeSummary(record);
  return [s.name, s.code, [s.suburb, s.postcode].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
}

/** The pill under the preview and its tooltip: live store data, or sample data and how to get live data. */
export function previewDataLabel({ live = null, master = false, hasDevice = false } = {}, now = new Date()) {
  if (live) {
    const name = storeSummary(live.data).name || 'this pharmacy';
    return { live: true, label: 'Live opening hours', tip: `Read from Personalisation Hub for ${name} at ${readAtText(live.readAt, now)}. The preview shows its own opening hours, suburb, store name and logo, as its screens do.` };
  }
  const sample = 'The preview uses sample opening hours (Monday to Friday 9:00 am to 5:30 pm, Saturday 9:00 am to 1:00 pm).';
  const how = master ? ' The master template always previews sample data.'
    : hasDevice ? ' This pharmacy\'s store details could not be read from Personalisation Hub, so the preview shows sample data. Check its Screen device ID in Settings.'
      : ' To preview this pharmacy\'s own store details, add its Screen device ID in Settings.';
  return { live: false, label: 'Sample opening hours', tip: `${sample}${how} Each screen uses its own store's actual opening and closing hours from Personalisation Hub, for the day and time the promotion plays.` };
}

// A promotion's schedule. "No schedule" is the default (Personalisation Hub Core decides when it plays); "Annual" adds a
// start and an end date (month and day, inclusive) that repeat every year. A record without one has no schedule.
export const SCHEDULE_TYPES = [{ id: 'none', name: 'No schedule' }, { id: 'annual', name: 'Annual' }];
const MONTH_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export function scheduleOf(p) {
  const s = p && p.schedule;
  return s && s.type === 'annual' && MONTH_DAY.test(s.from) && MONTH_DAY.test(s.to) ? { type: 'annual', from: s.from, to: s.to } : { type: 'none' };
}
/** The dates a promotion switched to Annual starts with: today to the last day of the year. */
export function defaultAnnual(now = new Date()) {
  return { type: 'annual', from: String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0'), to: '12-31' };
}
// A location's own schedules (js/schedules.js) are for any promotion but the five standard ones, which Personalisation
// Hub Core schedules or which play by date (config-api/src/schedules/contract.js canHaveSchedules refuses them too).
const STANDARD_PROMO_IDS = ['sale', 'morning', 'afternoon', 'closed', 'occasions'];
export const canHaveSchedules = (p) => !!p && !STANDARD_PROMO_IDS.includes(p.promoId) && !occasionOfTemplate(p.templateId);
export const scheduleText = (s) => {
  const x = scheduleOf({ schedule: s });
  return x.type === 'annual' ? `Every year, ${fmtMonthDay(x.from)}${x.to !== x.from ? ' to ' + fmtMonthDay(x.to) : ''}` : 'No schedule';
};

export const slug = (v) => String(v || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/** '' or why this promo ID can't be used (the config API checks the same, and uniqueness, on save). */
export function promoIdError(id, promotions, selfId) {
  if (!id) return 'Add a promo ID.';
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) return 'Use lower-case letters, digits and hyphens.';
  const other = (promotions || []).find((p) => p.id !== selfId && p.promoId === id);
  return other ? `Promo ID ${id} is already used by another promotion.` : '';
}

export const normStoreCode = (v) => String(v || '').toUpperCase().replace(/\s+/g, '');

/** The store code an `admin/?store=<code>` (or `?storeCode=<code>`) link opens the editor locked to (the pharmacy
 *  view), normalised like a typed store code; `store` wins if both are set. Null when the link has neither. */
/** Whether a value has a store code's shape (2-32 letters, digits and hyphens). An unresolved ${StoreCode} has not. */
export const isStoreCode = (v) => /^[A-Z0-9][A-Z0-9-]{1,31}$/.test(String(v || ''));

export function storeFromQuery(search) {
  const q = new URLSearchParams(search || '');
  return normStoreCode(q.get('store') || q.get('storeCode')) || null;
}

/** '' or why this store code can't be used. */
export function storeCodeError(code, pharmacies, selfId) {
  if (!code) return 'Add a store code. The Location API returns it for this pharmacy’s screens.';
  if (!isStoreCode(code)) return 'Store codes are 2-32 letters, digits and hyphens, e.g. VIC-MP-006.';
  return (pharmacies || []).some((p) => p.id !== selfId && p.storeCode === code) ? `Store code ${code} is already used by another location.` : '';
}

/** A library service as a new scene slot. */
/**
 * Landscape wording in the editor (render.js landscapeContent). `obj` is the content (intro: introTitle, introSub),
 * a slot or the close; its override lives in obj.landscape[key]. landscapeText: the override ('' when unset).
 * setLandscapeText: sets it, a blank value removing it (and an empty landscape object), so the field falls back
 * to the shared copy again.
 */
export const landscapeText = (obj, key) => (obj && obj.landscape && typeof obj.landscape === 'object' && typeof obj.landscape[key] === 'string' ? obj.landscape[key] : '');
export function setLandscapeText(obj, key, value) {
  const v = typeof value === 'string' ? value : '';
  const l = obj.landscape && typeof obj.landscape === 'object' && !Array.isArray(obj.landscape) ? obj.landscape : {};
  if (v.replace(/<br\s*\/?>/gi, '').trim()) l[key] = v; else delete l[key];
  if (Object.keys(l).length) obj.landscape = l; else delete obj.landscape;
}
/** Copy as the placeholder of a landscape field: its shared text, markup and line breaks dropped. */
export const plainCopy = (v) => String(v || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** A slot from a library service; the service's landscape wording ({headline, accent, line1, line2}) becomes the
 *  slot's (title, sub, line1, line2), blank ones left out so they fall back to the shared copy. */
export function serviceToSlot(s) {
  const slot = { label: s.label, icon: s.icon || 'medical_services', title: s.headline || s.label, sub: s.accent || '', line1: s.line1 || '', line2: s.line2 || '', svc: s.id };
  const l = s.landscape && typeof s.landscape === 'object' ? s.landscape : {};
  const land = Object.fromEntries([['title', l.headline], ['sub', l.accent], ['line1', l.line1], ['line2', l.line2]].filter(([, v]) => typeof v === 'string' && v.trim()));
  if (Object.keys(land).length) slot.landscape = land;
  return slot;
}
export const blankSlot = () => S('New service', 'medical_services', 'New promotion', 'Accent line', 'Line 1', 'Line 2');

/** The services of `type` (a business type id) filtered by search text and, optionally, to services this store offers. Grouped by category. */
export function filterServices(services, { q = '', storeCode = '', mine = true, type = PHARMACY } = {}) {
  const t = String(q).trim().toLowerCase();
  const list = (services || []).filter((s) => typeIdOf(s) === type && (!mine || (s.offeredBy || []).includes(storeCode)) && (!t || `${s.label} ${s.headline} ${s.category}`.toLowerCase().includes(t)));
  const cats = [...new Set(list.map((s) => s.category || 'Other'))];
  return cats.map((c) => ({ category: c, services: list.filter((s) => (s.category || 'Other') === c) }));
}

/** The campaign URL Personalisation Hub plays. The player swaps ${UniqueDeviceID} for each screen's ID. */
export const templateUrl = (screenPage, promoId, orientation) => `${screenPage}?device=\${UniqueDeviceID}&promo=${promoId}&orientation=${orientation === 'landscape' ? 'landscape' : 'portrait'}`;

/** Seconds each opening-hours headline shows: its own (headlineDurs[i]) or the default (2.7, 2.7, 2.6 for three). */
export const headlineSeconds = (d) => { const n = (d.headlines || []).length || 1, durs = Array.isArray(d.headlineDurs) ? d.headlineDurs : []; return defaultHeadlineSeconds(n).map((t, i) => sceneSeconds(durs[i], t)); };

const sum = (a) => Math.round(a.reduce((x, y) => x + y, 0) * 1000) / 1000;
/**
 * Total loop length (seconds) of a promotion's content: one occasion's copy ({beats}: each beat's seconds, 12 s at
 * the defaults), an opening-hours promotion's headlines (base 'hours'), or a scenes promotion's greeting, slots and
 * close.
 */
export const loopSeconds = (d, base, occasion) => (base === 'sale' ? saleSeconds(saleCopy(d.sale))
  : Array.isArray(d.beats) ? (occasion && occasionOf(occasion).id === occasion && occasionOf(occasion).durs ? sum(occasionOf(occasion).durs) : sum(d.beats.map((b) => beatSeconds(b, d.beats.length))))
  : base === 'hours' ? sum(headlineSeconds(d))
  : (+d.introDur || 3) + (d.slots || []).reduce((a, x) => a + (+x.dur || 2), 0) + (+(d.close && d.close.dur) || 2));

/** Whether a Sales Promos promotion's end date is before `today` (the store's date): the editor then shows a small
 *  hint under the date field. Wording only: the screens play the sale whenever Personalisation Hub schedules it. */
export const saleDatePassed = (content, today = storeToday()) => saleDatePassedOn(content && content.sale, today);

/** Seconds to enter as the campaign's playback duration: the promotion's length plus one second, rounded up, so
 *  the last scene finishes before the player moves on. */
export const playbackSeconds = (total) => Math.ceil(Math.round(((+total || 0) + 1) * 1000) / 1000);
/** The setup tooltip beside "Playback duration". */
export const playbackHelp = (n) => `To run this promotion, open the campaign's Creative tab, turn on Experience URL and paste this URL in. Set the playback duration to ${n} seconds, which is one second longer than the promotion so the last scene finishes. Then save and activate the campaign to put it live.`;
/** Scene durations are 1-60 seconds; anything else falls back to the default. */
export const clampDur = (v) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? Math.max(1, Math.min(60, n)) : undefined; };

/**
 * What changed on pharmacy `ph` since `sent` (the body posted to create it) was taken: whether its details
 * (name, store code, colours) differ, and the ids of the promotions whose content differs.
 */
export function editsSince(sent, ph) {
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const details = !same(sent.name, ph.name) || !same(sent.storeCode, ph.storeCode) || !same(sent.colours, ph.colours) || !same(sent.device || '', ph.device || '') || !same(sent.phFields || [], ph.device ? ph.phFields || [] : []);
  const was = sent.content || {}, now = ph.content || {};
  const content = Object.keys(now).filter((id) => !same(was[id], now[id]));
  return { details, content };
}

// ── tokens set by hand (Settings → Tokens) ──

/** What each data token shows when it is not set by hand (the Tokens card's placeholders). */
export const TOKEN_SOURCES = {
  Suburb: 'Suburb from store details',
  Phone: 'Phone number from store details',
  State: 'State from store details',
  StoreCode: 'Store code from store details',
};

// The Open today bar's messages, unless the bar is hidden.
const footerOf = (c) => { const f = footerConfig(c); return f.show === false ? [] : [f.open, f.closing, f.before, f.closed]; };
const strings = (v, out = []) => {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
};

/**
 * The tokens pharmacy `ph` can set by hand: every settable ${Token} its screens use, in the copy each promotion
 * plays for it (the master template's sections it inherits and its own) and in each promotion's template HTML,
 * plus any token it has a value for that nothing uses any more (so it can be cleared). Data tokens first, in
 * DATA_TOKENS order, then the others by name. Returns [{name, data, value, promotions: [promotion name, …]}].
 */
export function usedTokens(ph, promotions, templates) {
  const uses = new Map();
  const add = (name, promoName) => {
    if (!isSettableToken(name)) return;
    if (!uses.has(name)) uses.set(name, []);
    if (promoName && !uses.get(name).includes(promoName)) uses.get(name).push(promoName);
  };
  for (const p of orderPromotions(promotions)) {
    const base = baseOfTemplate(templates, p.templateId);
    // What the screen plays (js/render.js resolvePromotion): the effective content, or the template's defaults
    // where it does not fit the template.
    let c = effectiveContent(masterFor(p, ph), ph && ph.content && ph.content[p.id], detachedOf(ph, p.id));
    if (base === 'hours' ? !Array.isArray(c.headlines) : base === 'scenes' && !Array.isArray(c.slots)) c = defaultContent(base);
    let copy;
    if (base === 'sale') {
      const x = saleCopy(c.sale);
      copy = [x.headline1, x.headline2, x.brands, x.lead, x.suffix, x.caption, x.panelLabel, x.footer ? [x.footer.line1, x.footer.line2] : []];
    } else if (base === 'occasion') {
      const occ = seasonOf(p, ph && ph.content && ph.content[p.id]), o = c.occasions && c.occasions[occ];
      copy = [occasionCopy(occ, o)]; // an occasion has no Open today bar
    } else if (base === 'hours') copy = [c.headlines];
    else copy = [c.greeting, c.introTitle, c.introSub, c.slots, c.close, footerOf(c)];
    const t = (templates || []).find((x) => x.id === p.templateId);
    const html = (t && !t.builtIn && t.html) || DEFAULT_HTML[base] || '';
    for (const s of [...strings(copy), html]) for (const name of tokensIn(s)) add(name, p.name);
  }
  const values = cleanTokens(ph && ph.tokens);
  for (const name of Object.keys(values)) add(name);
  const rank = (n) => (DATA_TOKENS.includes(n) ? DATA_TOKENS.indexOf(n) : DATA_TOKENS.length);
  return [...uses.keys()]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((name) => ({ name, data: DATA_TOKENS.includes(name), value: values[name] || '', promotions: uses.get(name) }));
}

/** `ph.tokens` with `name` set to `value` (blank removes it, so the store's data shows again). Returns a new object. */
export function setToken(ph, name, value) {
  const all = { ...((ph && ph.tokens) || {}) };
  const v = String(value ?? '');
  if (v.trim()) all[name] = v; else delete all[name];
  return all;
}

// ── Active / Inactive (Promo Performance, REQUIREMENTS.md item 37) ──
/**
 * Whether pharmacy `ph` says promotion `p` is running on its screens: {active, since}. What the pharmacy set
 * (`promotionStates`, written only by the config API's state endpoint), else Active, except a promotion created with
 * `startsInactive` (one an administrator added after Active / Inactive shipped), which starts Inactive. `since` is
 * when the pharmacy last changed it, or null if it never has.
 */
export function promotionState(ph, p) {
  const s = ph && ph.promotionStates && p && ph.promotionStates[p.id];
  if (s && typeof s.active === 'boolean') return { active: s.active, since: s.since || null };
  return { active: !(p && p.startsInactive === true), since: null };
}
/**
 * Whether promotion `p` has an Active / Inactive switch: only the promotions that promote something, Sales Promos
 * (the sale template) and those on the promotion-scenes template (Morning, Afternoon and any clone of them). Closed
 * promotes nothing and Seasonal plays by its season's dates, so neither has one, and their state counts for nothing.
 */
export function hasActiveSwitch(p, templates = []) {
  if (!p) return false;
  const base = baseOfTemplate(templates, p.templateId);
  return base === 'scenes' || base === 'sale';
}
/** "3 Dec 2026" for a state's `since` (an ISO time), in the viewer's time zone; '' for none. */
export function sinceText(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}

// ── What a pharmacy's screens are promoting (REQUIREMENTS.md item 38) ──────────────────────────────────────────
// Staff log enquiries and sales against what a promotion promotes, never against the promotion: the services in its
// promotion-scenes slots (Morning, Afternoon and any promotion on that template) and the brands of its Sales Promos.

/** A key made from a name: accents dropped, lower case, runs of anything else as one hyphen (at most 60). */
export const itemKey = (v) => String(v || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

/**
 * A promotion slot's service: {itemId, name, icon}, or null for a slot without a label. The id is the library
 * service's (the slot's `svc`, else the library service with the same label, so a slot typed by hand and one added
 * from the library are one service), else `custom-<label key>`. The name is the library service's headline when there
 * is one (the same on every promotion), else the slot's own headline or label.
 */
export function slotService(slot, services = []) {
  if (!slot || typeof slot !== 'object') return null;
  const label = plainCopy(slot.label);
  const lib = (slot.svc && services.find((s) => s.id === slot.svc)) || (label && services.find((s) => itemKey(s.label) === itemKey(label))) || null;
  const itemId = slot.svc && /^[A-Za-z0-9_-]{1,80}$/.test(slot.svc) ? slot.svc : lib ? lib.id : label && itemKey(label) ? `custom-${itemKey(label)}` : '';
  if (!itemId) return null;
  const name = (lib && plainCopy(lib.headline || lib.label)) || plainCopy(slot.title) || label;
  // A library service's SKU is head office's (PHS-…); a service typed by hand has none (item 42).
  return { itemId, name, icon: slot.icon || (lib && lib.icon) || 'medical_services', sku: (lib && lib.sku) || '', category: (lib && lib.category) || '' };
}

/**
 * The services and brands a pharmacy's promotions feature, one row each however many promotions show it:
 * [{promoKind 'service' | 'brand', itemId, name, icon, featuredIn [{id, name}], sku, rrp, category}], brands first, then services, each in
 * the order the promotions (in tab order) first show them. Only Active promotions count unless `all` is set. A promotion's
 * content is what its screen plays: the master's sections with the pharmacy's detached ones, the defaults where there
 * is none (render.js). A promotion with nothing to promote (Closed, Seasonal) adds nothing.
 */
export function promotedItems(ph, promotions = [], templates = [], services = [], { all = false } = {}) {
  const out = new Map(), library = servicesFor(services, ph);
  const note = (promoKind, itemId, name, icon, p, sku = {}) => {
    const key = `${promoKind}:${itemId}`;
    if (!out.has(key)) out.set(key, { promoKind, itemId, name, icon, featuredIn: [], sku: sku.sku || '', rrp: typeof sku.rrp === 'number' ? sku.rrp : null, category: sku.category || '' });
    const row = out.get(key);
    if (!row.featuredIn.some((f) => f.id === p.id)) row.featuredIn.push({ id: p.id, name: p.name });
  };
  for (const p of promotions || []) {
    if (!ph || (!all && !promotionState(ph, p).active)) continue;
    const base = baseOfTemplate(templates, p.templateId);
    if (base !== 'scenes' && base !== 'sale') continue;
    const d = effectiveContent(masterFor(p, ph), ph.content && ph.content[p.id], detachedOf(ph, p.id));
    if (base === 'scenes') {
      const slots = Array.isArray(d.slots) && d.slots.length ? d.slots : defaultContent('scenes').slots;
      for (const slot of slots) {
        const s = slotService(slot, library);
        if (s) note('service', s.itemId, s.name, s.icon, p, { sku: s.sku, category: s.category });
      }
    } else {
      const sale = saleCopy(d.sale);
      for (const b of sale.brands) {
        const name = plainCopy(b), id = itemKey(name);
        if (id) note('brand', id, name, 'sell', p, brandDetailOf(sale, name));
      }
    }
  }
  const rows = [...out.values()];
  return [...rows.filter((r) => r.promoKind === 'brand'), ...rows.filter((r) => r.promoKind === 'service')];
}

// ── SKU, RRP and category (REQUIREMENTS.md item 42) ─────────────────────────────────────────────────────────────
// One SKU per brand campaign, Sales Promos brand and library service, so a logged sale can be matched to campaign
// data. The category list is the config API's (config-api/src/sku.js CATEGORIES; test/admin-model.test.mjs checks
// they match).

export const CATEGORIES = Object.freeze(['Antifungals', 'Sun care', 'Skincare', 'Vitamins', 'Oral care', 'Cough and cold', 'Pain relief', 'Uncategorised']);
export const SKU_MAX = 40;

/** A SKU as typed, ready to save: trimmed and upper-cased ('' for none). */
export const cleanSku = (v) => String(v || '').trim().toUpperCase();

/** Why a typed SKU would be refused, or '' when it is fine (blank is fine: a SKU is optional to save). */
export function skuProblem(v) {
  const s = cleanSku(v);
  if (!s) return '';
  if (s.length > SKU_MAX) return `SKU must be at most ${SKU_MAX} characters.`;
  if (!/^[A-Z0-9][A-Z0-9._-]*$/.test(s)) return 'SKU can use letters, digits, ".", "_" and "-" only, with no spaces.';
  if (s.startsWith('PHS-')) return 'SKU cannot start with PHS-: that prefix is kept for service SKUs.';
  return '';
}

/** An RRP as typed ("19.99", "$19.99") → a number rounded to cents, null for blank, or NaN when it isn't an amount. */
export function parseRrp(v) {
  const t = String(v ?? '').trim().replace(/^\$/, '').trim();
  if (!t) return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return NaN;
  const n = Math.round(Number(t) * 100) / 100;
  return n > 0 && n <= 100000 ? n : NaN;
}

/** An RRP for show: "19.99" (always two decimals), '' for none. */
export const rrpText = (n) => (typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) : '');

/** The line on a brand campaign or brand: "SKU SKU-10021 · RRP $19.99 · Antifungals" ("No SKU" when it has none; the
 *  RRP only when set; Uncategorised when no category). */
export function skuLine({ sku, rrp, category } = {}, { withCategory = true } = {}) {
  const parts = [sku ? `SKU ${sku}` : 'No SKU'];
  if (rrpText(rrp)) parts.push(`RRP $${rrpText(rrp)}`);
  if (withCategory) parts.push(category || 'Uncategorised');
  return parts.join(' · ');
}

/** A Sales Promos brand's {sku, rrp, category} from the copy's brandDetails (keyed by itemKey of its name). */
export function brandDetailOf(sale, name) {
  const d = sale && sale.brandDetails && sale.brandDetails[itemKey(plainCopy(name))];
  return { sku: (d && d.sku) || '', rrp: d && typeof d.rrp === 'number' ? d.rrp : null, category: (d && d.category) || '' };
}

/** "In: Morning, Afternoon" for a row's featuredIn. */
export const featuredText = (featuredIn) => ((featuredIn || []).length ? `In: ${featuredIn.map((f) => f.name).join(', ')}` : '');
