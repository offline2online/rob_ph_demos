"use strict";

// Business types (REQUIREMENTS.md item 45): what kind of business a location is. THE list: the config API checks
// against it, the editor reads it from GET /api/admin/business-types, and the seed's services name its ids. To add a
// type, add an entry here (with its master copy) and its services to seed/fixtures/services.json.
//
//   id      stored on a pharmacy (location) record and on each library service as `businessType`; a pharmacy record
//           with none is a Pharmacy, and so is a service with none (records from before business types)
//   name    in the Business type drop-down
//   label   the location's own label ("Practice name", the logo placeholder); noun: the same inside a sentence
//   masters the content a location of this type inherits where head office has saved no master for it
//           (promotion.typeMasters[<id>]). Pharmacy has none: its master is promotion.master, as it always was.
//
// The copy below NEEDS ADVERTISING REVIEW BEFORE GO-LIVE (AHPRA for dental and medical services, TGA for therapeutic
// goods). It is neutral and factual on purpose: no testimonials, superiority, promised results, prices or offers.
// The slots are the library's services (seed/fixtures/services.json; seed/test/seed.test.js checks the copy matches).

const { BUILTIN_BY_ID, OCCASION_KIND, SALE_KIND, SALE_PROMO_ID } = require("./builtins");

const DEFAULT_TYPE = "pharmacy";

const slot = (key, label, icon, title, sub, line1, line2, landLine2) => ({ label, icon, title, sub, line1, line2, svc: `seed-service-${key}`, landscape: { line2: landLine2 } });

/** The Fallback's copy for a type: its second line names the kind of business. */
const fallbackCopy = (rec) => ({ beats: [{ text: "Thank you, ${Suburb}" }, { text: typeOf(rec).thanks }, { text: "${StoreName}" }] });

// The six day templates' copy and seconds are the launch pharmacies' (7 s each, so one campaign's playback duration
// suits every location); none of it is about pharmacies.
const DAYS = {
  christmas: { beats: [{ text: "Merry Christmas, ${Suburb}", dur: 3 }, { label: "With warm wishes", text: "from the whole ${StoreName} team", dur: 4 }] },
  "new-years": { beats: [{ text: "Happy<br>New Year", dur: 2 }, { text: "Thank you for a great year, ${Suburb}", dur: 2 }, { label: "Here's to a healthy year ahead", text: "from the whole ${StoreName} team", dur: 3 }] },
  "australia-day": { beats: [{ label: "26 January", text: "Happy Australia Day, ${Suburb}", dur: 2 }, { text: "Enjoy the sunshine", dur: 2 }, { label: "Stay sun safe this summer", text: "Slip, slop, slap", dur: 3 }] },
  "valentines-day": { beats: [{ label: "14 February", text: "Happy Valentine's Day, ${Suburb}", dur: 3 }, { text: "Look after the ones you love", dur: 2 }, { text: "and yourself, too", dur: 2 }] },
  easter: { beats: [{ text: "Happy Easter, ${Suburb}", dur: 2 }, { text: "Wishing you a restful long weekend", dur: 3 }, { text: "Take time to recharge", dur: 2 }] },
  "anzac-day": { beats: [{ label: "25 April", text: "Anzac Day", dur: 3 }, { text: "Lest we forget", dur: 2 }, { text: "Remembering together, ${Suburb}", dur: 2 }] },
};

// `slots` are Morning's and Afternoon's; any other promotion (one an administrator adds) starts with Morning's.
const masters = ({ morning, afternoon, close }) => {
  // Every field of both template kinds, so switching a promotion's template never falls back to pharmacy copy.
  const content = (greeting, slots) => ({
    greeting: `${greeting},<br>\${Suburb}`,
    introTitle: "Three ways we can help",
    introSub: "Call us or ask at reception",
    landscape: { introTitle: "Our services", introSub: "Ask at reception" },
    slots,
    close,
    headlines: ["Sorry, we're closed", "Serving ${Suburb}", 'Public Holidays:<br><span class="reg">Please call to confirm</span>'],
  });
  return { morning: content("Good morning", morning), afternoon: content("Good afternoon", afternoon), other: content("Hello", morning) };
};

const CLOSE = {
  title: "Book a visit",
  sub: "Call us or ask at reception",
  line1: "We look forward to seeing you",
  line2: "Ask which times are available",
  landscape: { title: "Ask at reception", sub: "We're here to help", line1: "Ask us about any of these services" },
};

const TYPES = [
  { id: DEFAULT_TYPE, name: "Pharmacy", label: "Pharmacy", noun: "pharmacy", thanks: "for supporting your local pharmacy" },
  {
    id: "dentist", name: "Dentist", label: "Practice", noun: "practice", thanks: "for supporting your local dental practice",
    morning: [
      slot("dent-checkup", "Check-up and clean", "dentistry", "Check-up and clean", "Routine dental care", "An examination and a clean", "Call us to book", "Ask at reception to book"),
      slot("dent-children", "Children's dentistry", "child_care", "Children's dentistry", "Dental care for kids", "Check-ups for growing teeth", "Call us to book a visit", "Ask at reception to book"),
      slot("dent-gum", "Gum care", "health_and_safety", "Gum care", "Bleeding or sore gums?", "Have your gums checked", "Call us to book", "Ask at reception to book"),
    ],
    afternoon: [
      slot("dent-emergency", "Emergency appointments", "emergency", "Emergency appointments", "Toothache or a broken tooth?", "Tell us what has happened", "Call us for the next available time", "Tell reception if you are in pain"),
      slot("dent-fillings", "Fillings", "healing", "Fillings", "For decayed or chipped teeth", "Your dentist explains the options", "Call us to book a check-up", "Ask at reception to book"),
      slot("dent-mouthguards", "Mouthguards", "sports_football", "Mouthguards", "For training and match day", "Fitted to your own teeth", "Call us to book a fitting", "Ask at reception about a fitting"),
    ],
    close: CLOSE,
  },
  {
    id: "medical-centre", name: "Medical centre", label: "Medical centre", noun: "medical centre", thanks: "for supporting your local medical centre",
    morning: [
      slot("mc-gp", "GP appointments", "stethoscope", "GP appointments", "See a general practitioner", "For new and ongoing concerns", "Call us to book", "Ask at reception to book"),
      slot("mc-health-check", "Health checks", "fact_check", "Health checks", "A review of your general health", "Talk with a GP about your history", "Call us to book", "Ask at reception to book"),
      slot("mc-bp", "Blood pressure checks", "monitor_heart", "Blood pressure checks", "Know your numbers", "Checked by our clinical team", "Call us to book", "Ask at reception today"),
    ],
    afternoon: [
      slot("mc-vaccinations", "Vaccinations", "vaccines", "Vaccinations", "For children and adults", "Ask which ones apply to you", "Call us to book", "Ask at reception to book"),
      slot("mc-skin", "Skin checks", "dermatology", "Skin checks", "Noticed a new or changing spot?", "Have it looked at by a doctor", "Call us to book", "Ask at reception to book"),
      slot("mc-telehealth", "Telehealth", "video_call", "Telehealth", "Appointments by phone or video", "Ask if it suits your needs", "Call us to book", "Ask at reception how it works"),
    ],
    close: CLOSE,
  },
];

const BY_ID = new Map(TYPES.map((t) => [t.id, t]));
const MASTERS = new Map(TYPES.filter((t) => t.morning).map((t) => [t.id, masters(t)]));
const TYPE_IDS = Object.freeze(TYPES.map((t) => t.id));

/** What the editor needs of the list (GET /api/admin/business-types). */
const BUSINESS_TYPES = Object.freeze(TYPES.map(({ id, name, label, noun }) => Object.freeze({ id, name, label, noun })));

/** A record's (a pharmacy's or a service's) business type id: Pharmacy when it has none. */
const typeIdOf = (rec) => (rec && BY_ID.has(rec.businessType) ? rec.businessType : DEFAULT_TYPE);
const typeOf = (rec) => BY_ID.get(typeIdOf(rec));

const copy = (v) => JSON.parse(JSON.stringify(v));

/** The starting master of `promotion` for a type, or null: Pharmacy (its master is the promotion's own), and Sales
 *  Promos (one sale for every type until head office saves another). */
function defaultMaster(promotion, typeId) {
  const m = MASTERS.get(typeId);
  const { kind, occasion } = BUILTIN_BY_ID.get(promotion.templateId) || {};
  if (!m || kind === SALE_KIND) return null;
  return copy(kind === OCCASION_KIND ? DAYS[occasion] || { beats: [] } : promotion.promoId === "morning" || promotion.promoId === "afternoon" ? m[promotion.promoId] : m.other);
}

/** The master template a location of type `typeId` inherits for `promotion`, or null/undefined when there is none. */
function masterFor(promotion, typeId) {
  if (typeId === DEFAULT_TYPE) return promotion.master;
  return (promotion.typeMasters && promotion.typeMasters[typeId]) || defaultMaster(promotion, typeId) || promotion.master;
}

/** `promotion` as the API returns it: `typeMasters` filled with the starting master of every type that has none saved,
 *  so the editor needs no copy of its own. Nothing is stored. */
function withTypeMasters(promotion) {
  const out = { ...(promotion.typeMasters || {}) };
  for (const id of MASTERS.keys()) {
    const m = out[id] || defaultMaster(promotion, id);
    if (m) out[id] = m;
  }
  return Object.keys(out).length ? { ...promotion, typeMasters: out } : promotion;
}

// ── which types a template is for (REQUIREMENTS.md item 61) ──
// A promotion's optional `availableTo` lists the types whose locations have it. One with none stored is for every type,
// except Big Brand Sale, whose brands and copy are a pharmacy's.
const defaultAvailableTo = (promotion) => (promotion.promoId === SALE_PROMO_ID ? [DEFAULT_TYPE] : [...TYPE_IDS]);
/** The ids of the types `promotion` is for, in the order of the list. */
const availableTo = (promotion) => (Array.isArray(promotion.availableTo) ? TYPE_IDS.filter((id) => promotion.availableTo.includes(id)) : defaultAvailableTo(promotion));
const isAvailable = (promotion, typeId) => availableTo(promotion).includes(typeId);

module.exports = { BUSINESS_TYPES, TYPE_IDS, DEFAULT_TYPE, typeIdOf, typeOf, fallbackCopy, masterFor, withTypeMasters, defaultAvailableTo, availableTo, isAvailable };
