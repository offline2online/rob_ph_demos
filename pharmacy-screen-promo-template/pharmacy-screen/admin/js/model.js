// Admin editor data model. No DOM: runs under `node --test` (test/admin-model.test.mjs).
//
// The editor works on the config API's records (config-api/README.md → "Data model"):
//   pharmacy  {id, storeCode, name, businessType? (none: pharmacy), colours {primary, accent}, logo {url} | null, content {<promotion record id>: {...}},
//              detached? {<promotion record id>: [master section id, …]}, tokens? {<token name>: text}, version}
//   promotion {id, name, promoId, templateId, master? {...}, typeMasters? {<business type id>: {...}}, version}
//   template  {id, name, kind 'promotion-scenes' | 'opening-hours' | 'occasion' | 'sale', occasion?, builtIn, html, css, backgrounds {portrait, landscape}}
//   service   {id, businessType, label, icon, category, headline, accent, line1, line2, offeredBy [store codes]}
// and maps them to the shape the shared render engine (../js/render.js) takes, so the live preview draws
// exactly what a screen draws.

import { storeModel, saleCopy, saleSeconds, saleDatePassed as saleDatePassedOn, defaultContent, occasionCopy, OCCASION_IDS, FALLBACK_OCCASION, DEFAULT_HTML, footerConfig, beatSeconds, defaultHeadlineSeconds, sceneSeconds, occasionOf, LANDSCAPE_INTRO, LANDSCAPE_CLOSE } from '../../js/render.js';
import { storeDate } from '../../js/hours.js';
import { FIELDS, valueOf, campaignOf } from './details.js';
import { DATA_TOKENS, isSettableToken, tokensIn, cleanTokens } from '../../js/tokens.js';

export const BUILTIN_SCENES = 'builtin-promotion-scenes';
export const BUILTIN_HOURS = 'builtin-opening-hours';
// The Sales Promos promotion's template (config-api/src/builtins.js), reserved for promo ID `sale`.
export const BUILTIN_SALE = 'builtin-sale';
export const SALE_PROMO_ID = 'sale';
// The six day templates (config-api/src/builtins.js; internally "occasion"): each promotion's code is its occasion, so
// they are built in and can't be deleted, like Sales Promos. The Fallback is an occasion too, but never a promotion.
export const occasionTemplateId = (occasion) => 'builtin-occasion-' + occasion;
export const DAY_CODES = OCCASION_IDS.filter((id) => id !== FALLBACK_OCCASION);
/** Codes no promotion can be created with (config-api/src/builtins.js RESERVED_CODES). */
export const RESERVED_CODES = ['local-promo'];
/** Whether promotion `p` is built in: its code and design are fixed and it can't be deleted. */
export const isBuiltInPromotion = (p) => !!p && (p.promoId === SALE_PROMO_ID ? p.templateId === BUILTIN_SALE : DAY_CODES.includes(p.promoId) && p.templateId === occasionTemplateId(p.promoId));
/** Whether head office can delete it: not the ones every installation has (config-api/src/builtins.js PERMANENT_CODES). */
export const PERMANENT_CODES = [SALE_PROMO_ID, 'morning', 'afternoon', 'closed', ...DAY_CODES];
export const canDeletePromotion = (p) => !!p && !PERMANENT_CODES.includes(p.promoId);
const RENDER_BUILTIN = { [BUILTIN_SCENES]: 't_scenes', [BUILTIN_HOURS]: 't_hours', [BUILTIN_SALE]: 't_sale', ...Object.fromEntries(OCCASION_IDS.map((id) => [occasionTemplateId(id), 't_occ_' + id])) };

/** 'scenes', 'hours', 'occasion' or 'sale' for a template kind. */
export const baseOfKind = (kind) => (kind === 'opening-hours' ? 'hours' : kind === 'occasion' ? 'occasion' : kind === 'sale' ? 'sale' : 'scenes');
export const kindOfBase = (base) => (base === 'hours' ? 'opening-hours' : base === 'occasion' ? 'occasion' : base === 'sale' ? 'sale' : 'promotion-scenes');
export const builtInForKind = (kind) => (kind === 'opening-hours' ? BUILTIN_HOURS : kind === 'sale' ? BUILTIN_SALE : BUILTIN_SCENES);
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
/** A location that is being added and has no business type yet: it has no templates, and no kind of business to name. */
export const NO_TYPE = { id: '', name: '', label: 'Location', noun: 'location' };
export const lacksType = (rec) => !!rec && rec.id === null && !rec.businessType;
/** The promotions a location, or a type's master template, has: those for its business type (item 61). The API fills in
 *  `availableTo` on every one; the server holds a store user to the same rule. */
export const availableFor = (promotions, rec) => (lacksType(rec) ? [] : (promotions || []).filter((p) => !p.availableTo || p.availableTo.includes(typeIdOf(rec))));
/** The names of the types template `p` is for, or [] when it is for all of `types`. */
export const typesShown = (types, p) => (!p.availableTo || types.every((t) => p.availableTo.includes(t.id)) ? [] : types.filter((t) => p.availableTo.includes(t.id)).map((t) => t.name));
/** The library services a location can add: its own business type's. */
export const servicesFor = (services, rec) => (services || []).filter((s) => typeIdOf(s) === typeIdOf(rec));
/** The names of the library services of another business type in `content`'s slots: what a location kept when its type
 *  changed. As on the server (config-api/src/service.js servicesInUse), a slot without an id is a service by its label. */
export function otherTypeServices(content, services, rec) {
  const key = (v) => String(v || '').trim().toLowerCase(), mine = servicesFor(services, rec);
  const names = ((content && content.slots) || []).map((x) => {
    const same = (s) => (x.svc ? s.id === x.svc : key(s.label) === key(x.label));
    const s = !mine.some(same) && (services || []).find(same);
    return s ? s.label : '';
  });
  return [...new Set(names.filter(Boolean))];
}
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
  closed: () => ({ headlines: ["Sorry, we're closed", 'Serving ${Suburb}', 'Public Holidays:<br><span class="reg">Please call to confirm</span>'] }),
};

/** Starting content for one promotion of a new pharmacy (`rec`: its business type): the master template when there is one. */
export function newContentFor(promotion, base, rec) {
  const occasion = occasionOfTemplate(promotion && promotion.templateId);
  const master = masterFor(promotion, rec);
  if (master && typeof master === 'object') return ensureContent(master, base, occasion);
  const make = NEW_CONTENT[promotion && promotion.promoId];
  const c = make ? make() : defaultContent(base, occasion);
  return ensureContent(c, base, occasion);
}

/**
 * Content holding the fields its template needs. A promotion's content keeps the fields of both template
 * kinds once it has had both (scenes: greeting, slots, close, footer; opening hours: headlines),
 * so switching a promotion's template and back loses nothing. `occasion`: which day template, for its default lines.
 * Returns a new object.
 */
export function ensureContent(content, base, occasion) {
  const c = content && typeof content === 'object' ? clone(content) : {};
  const def = defaultContent(base, occasion);
  if (base === 'sale') {
    // The sale copy (render.js saleCopy): every field there, missing ones from the defaults.
    c.sale = saleCopy(c.sale);
  } else if (base === 'occasion') {
    c.beats = occasionCopy(occasion, c).beats;
  } else if (base === 'hours') {
    if (!Array.isArray(c.headlines) || !c.headlines.length) c.headlines = def.headlines;
    while (c.headlines.length < 3) c.headlines.push('');
  } else {
    if (!Array.isArray(c.slots)) { c.slots = def.slots; if (c.greeting === undefined) c.greeting = def.greeting; }
    for (const k of ['greeting', 'introTitle', 'introSub']) if (typeof c[k] !== 'string') c[k] = def[k];
    if (!c.close || typeof c.close !== 'object') c.close = def.close;
  }
  return c;
}

/** Content for every promotion of a new pharmacy, keyed by promotion record id. Not of a sale with a master: any copy of
 *  its own would stop it following head office's (sectionsForBase). */
export function newPharmacyContent(promotions, templates, rec) {
  const out = {};
  for (const p of availableFor(promotions, rec)) if (baseOfTemplate(templates, p.templateId) !== 'sale' || !masterFor(p, rec)) out[p.id] = newContentFor(p, baseOfTemplate(templates, p.templateId), rec);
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
  beats: ['beats'], // a day template's copy and seconds on screen
  footer: ['footer'],
};
const SECTION_OF_KEY = Object.fromEntries(Object.entries(MASTER_SECTIONS).flatMap(([s, keys]) => keys.map((k) => [k, s])));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The editor's name for each section, as its card reads. */
export const SECTION_NAMES = { greeting: 'Greeting', slots: 'Promotion slots', close: 'Walk-in close', headlines: 'Headlines', beats: 'Copy', footer: 'Open today bar' };

/** The master sections a template kind shows, in the order the editor draws them. */
// The sale's copy (content.sale) is in no section: a pharmacy's own copy, once saved, always wins, and the master only
// supplies the copy of pharmacies that have none (so there is no Inherited / Managed separately bar on it).
export const sectionsForBase = (base) => (base === 'hours' ? ['headlines'] : base === 'occasion' ? ['beats'] : base === 'sale' ? [] : ['greeting', 'slots', 'close', 'footer']);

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
 * Australia/Melbourne when it is not known, as on the screen). The editor uses it for
 * the sale's end date hint, so an admin in another time zone, or near midnight, sees and sets what the screens play.
 */
export const storeToday = (tz, now = new Date()) => storeDate(tz, now);
/** The sections pharmacy `ph` manages itself for promotion `promotionId`. */
export const detachedOf = (ph, promotionId) => ((ph && ph.detached && ph.detached[promotionId]) || []).filter((s) => s in MASTER_SECTIONS);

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

/** Promotions in the order the editor shows them: the defaults first (Sales Promos, Morning, Afternoon, Closed,
 *  then the day templates in calendar order from Christmas), then by creation. */
export function orderPromotions(promotions) {
  const rank = { sale: -1, morning: 0, afternoon: 1, closed: 2, ...Object.fromEntries(DAY_CODES.map((c, i) => [c, 3 + i])) };
  return [...(promotions || [])].sort((a, b) => (rank[a.promoId] ?? 99) - (rank[b.promoId] ?? 99) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.name).localeCompare(String(b.name)));
}

const mediaUrl = (m) => (m && typeof m.url === 'string' ? m.url : null);

/**
 * Admin records -> the render engine's config: {promotions, templates, pharmacies}. `contentOf(pharmacy)`
 * may supply a pharmacy's full content (the list endpoint leaves it out).
 */
export function renderConfig({ pharmacies = [], promotions = [], templates = [] }) {
  const customs = templates.filter((t) => !t.builtIn && !RENDER_BUILTIN[t.id]);
  return {
    promotions: promotions.map((p) => ({ id: p.promoId, promoId: p.promoId, name: p.name, template: RENDER_BUILTIN[p.templateId] || p.templateId })),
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

// ── what a preview draws (REQUIREMENTS.md items 23, 54 and 56) ──
// A detail that is filled in shows. One that is not shows its token exactly as written (${Suburb}, ${Phone},
// ${StoreName}), as every one does on a master template, which has no store of its own. ${State} is no detail: it does
// unless it is set by hand. The opening hours are always a sample week, and ${CloseTime} / ${OpenTime} take its times.
// Previews only: a screen has the store's own data from the Location API.
const PREVIEW_TOKENS = { Suburb: 'suburb', Phone: 'phone' };
const SAMPLE_HOURS = { ...Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, { open: '09:00', close: '17:30' }])), sat: { open: '09:00', close: '13:00' } };
const ownName = (ph) => (ph.isMaster ? '' : valueOf(ph, 'name'));

/** The tokens the preview of `ph` shows as written: ['Suburb', …]. A value set by hand in Settings → Tokens counts as filled in. */
export function tokensAsWritten(ph) {
  const set = cleanTokens(ph.tokens);
  return [...(ownName(ph) ? [] : ['StoreName']), ...Object.keys(PREVIEW_TOKENS).filter((t) => !set[t] && !valueOf(ph, PREVIEW_TOKENS[t])), ...(set.State ? [] : ['State'])];
}

/** `ph` (a location's record, saved or not, or a master template) as the render engine reads it: {cfg, store}. */
export function previewStore(ph, { promotions, templates, label }) {
  const written = tokensAsWritten(ph), storeCode = ph.storeCode || 'NEW';
  const tokens = { ...ph.tokens, ...Object.fromEntries(written.map((t) => [t, `\${${t}}`])) };
  const rec = { ...ph, storeCode, tokens, name: ownName(ph) || '${StoreName}', businessLabel: label };
  const cfg = renderConfig({ pharmacies: [rec], promotions, templates });
  return { cfg, store: { ...storeModel(campaignOf(rec, SAMPLE_HOURS), cfg), asWritten: written } };
}

/** The tooltip of the "Sample opening hours" pill under every preview: the hours it shows, and what happens to the tokens. */
export const PREVIEW_TIP = 'The preview uses sample opening hours: Monday to Friday 9:00 am to 5:30 pm, Saturday 9:00 am to 1:00 pm. On a screen, opening hours and words such as ${Suburb} are filled in automatically with the store\'s own details from Personalisation Hub.';

/** Whether what `play` (js/render.js) draws shows the store's opening hours: the opening hours card, the Open today bar
 *  unless it is hidden, or a local promo with today's times in its copy. It then has no video (item 29). The config API
 *  refuses the same ones (config-api/src/video/jobs.js showsHours; test/admin-model.test.mjs checks that they agree). */
export function showsHours(play) {
  const { base, content, template } = play, has = (text, ...names) => tokensIn(text).some((t) => names.includes(t));
  if (base === 'own') return [...Object.values(content.text || {}), ...(content.lines || [])].some((b) => has((b && b.text) || '', 'CloseTime', 'OpenTime'));
  const html = (template && template.html) || DEFAULT_HTML[base];
  if (base === 'hours') return has(html, 'HoursCard');
  return base === 'scenes' && (has(html, 'OpenToday') || (has(html, 'Footer') && footerConfig(content).show !== false));
}

/** A code suggested from a name: "Mother's Day" -> mothers-day. */
export const slug = (v) => String(v || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/** '' or why a new template can't have this code (the config API checks the same on save). */
export function codeError(code, promotions) {
  if (!code) return 'Add a code.';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(code)) return 'Use only lower-case letters, digits and hyphens, with no spaces.';
  if (code.length > 40) return 'Use at most 40 characters.';
  if (RESERVED_CODES.includes(code)) return `Code ${code} is reserved. Choose another.`;
  const other = (promotions || []).find((p) => p.promoId === code);
  return other ? `Code ${code} is already used by ${other.name}. Choose another.` : '';
}

export const normStoreCode = (v) => String(v || '').toUpperCase().replace(/\s+/g, '');

/** The default promos of a location's page, in order, with the names it shows. The codes stay. */
const STORE_DEFAULTS = { morning: 'Good morning', afternoon: 'Good afternoon', closed: "Sorry, we're closed", [SALE_PROMO_ID]: 'Big Brand Sale' };
export const isDefaultPromo = (p) => Object.hasOwn(STORE_DEFAULTS, p.promoId);
/** Head office's templates as a location's page shows them: the default promos, then the day templates and any that head
 *  office has added. Copies: `name` is the one on the card, `hqName` head office's. */
export function storePromotions(promotions) {
  const all = orderPromotions(promotions).map((p) => ({ ...p, hqName: p.name, name: STORE_DEFAULTS[p.promoId] || p.name }));
  return [...Object.keys(STORE_DEFAULTS).map((id) => all.find((p) => p.promoId === id)).filter(Boolean), ...all.filter((p) => !isDefaultPromo(p))];
}

/** The store code an `admin/?store=<code>` (or `?storeCode=<code>`) link opens the editor locked to (the pharmacy
 *  view), normalised like a typed store code; `store` wins if both are set. Null when the link has neither. */
/** Whether a value has a store code's shape (2-32 letters, digits and hyphens). An unresolved ${StoreCode} has not. */
export const isStoreCode = (v) => /^[A-Z0-9][A-Z0-9-]{1,31}$/.test(String(v || ''));

export function storeFromQuery(search) {
  const q = new URLSearchParams(search || '');
  return normStoreCode(q.get('store') || q.get('storeCode')) || null;
}

/** The code of the template an `admin/?store=<code>&promo=<code>` link names, or null. */
export function promoFromQuery(search) {
  const q = new URLSearchParams(search || '');
  return (q.get('promo') || '').trim().toLowerCase() || null;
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

/** The campaign URL Personalisation Hub plays: one per template, the same for every location. The player swaps
 *  ${UniqueDeviceID} for each screen's ID, and the screen picks portrait or landscape from its own shape. */
export const templateUrl = (screenPage, promoId) => `${screenPage}?device=\${UniqueDeviceID}&promo=${promoId}`;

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
export const playbackHelp = (n, what = 'promotion') => `To run this ${what}, open the campaign's Creative tab, turn on Experience URL and paste this URL in. Set the playback duration to ${n} seconds, which is one second longer than the ${what} so the last scene finishes. Then save and activate the campaign to put it live.`;
/** The Personalisation Hub store segment that lets a location's local promos play (docs/DEPLOYMENT.md → "Set up the Local promo campaign"). */
export const LOCAL_SEGMENT = 'Show local promos';
/** The same beside the Local promo campaign's URL (docs/DEPLOYMENT.md → "Set up the Local promo campaign"). */
export const localPromoHelp = (n) => `Each location's own active promo plays. Locations make and switch on their promos themselves. One campaign serves them all: open its Creative tab, turn on Experience URL, paste this URL in, set the playback duration to ${n} seconds and target the ${LOCAL_SEGMENT} store segment.`;
/** Scene durations are 1-60 seconds; anything else falls back to the default. */
export const clampDur = (v) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? Math.max(1, Math.min(60, n)) : undefined; };

/**
 * What changed on pharmacy `ph` since `sent` (the body posted to create it) was taken: whether its store code differs
 * (`details`), the ids of its fields (js/details.js) and of the promotions whose content differs.
 */
export function editsSince(sent, ph) {
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const details = !same(sent.storeCode, ph.storeCode);
  const fields = FIELDS.map((f) => f.id).filter((id) => id !== 'logo' && !same(valueOf(sent, id), valueOf(ph, id)));
  const was = sent.content || {}, now = ph.content || {};
  const content = Object.keys(now).filter((id) => !same(was[id], now[id]));
  return { details, fields, content };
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
  for (const p of orderPromotions(availableFor(promotions, ph))) {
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
      copy = [occasionCopy(occasionOfTemplate(p.templateId), c)]; // no Open today bar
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
