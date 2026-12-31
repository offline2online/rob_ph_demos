# Data contract

What the Pharmacy Screen reads from Personalisation Hub, what it stores, and what each screen shows when
something is missing. The code wins over this file; `pharmacy-screen/test/handover-docs.test.mjs` checks the
template token list below against `pharmacy-screen/js/tokens.js`.

```
PH player ──GET pharmacy-screen.html?device=${UniqueDeviceID}&promo=…──▶ static site
screen    ──GET /api/device/{device}/campaign_data──▶ PH API proxy ──GET {baseUrl}/location-api/device/{device}/campaign_data (x-api-key)──▶ PH
screen    ──GET /api/screens/{store_code}──▶ config API (published config, public, no secrets)
```

## 1. Location API (Personalisation Hub)

### Request (made by the proxy only)

```http
GET {baseUrl}/location-api/device/{UniqueDeviceID}/campaign_data
x-api-key: <PH API token, decrypted in the proxy's memory>
Accept: application/json
```

- `{baseUrl}`: each saved base URL in turn (Admin → Settings; default `https://ph.mipharmacy.net`), the last
  one that answered first, one request at a time, `PH_PROXY_TIMEOUT_MS` (8 s) each.
- `{UniqueDeviceID}`: the `device=` value of the campaign URL, which the PH player fills with the screen's own
  ID. The proxy accepts `[A-Za-z0-9._:-]`, 1–128 characters, and refuses an unswapped `${UniqueDeviceID}`
  without calling PH.
- PH maps the device to its display and store. The URL never carries a store code.

### Fields used

Only these are kept; the proxy drops everything else before answering the screen
(`pharmacy-screen/ph-proxy/src/location-proxy.js` → `trimCampaignData`).

| Field (under `data`) | Type | Used for |
|---|---|---|
| `store_location.store_code` | string | Which pharmacy's config to load (`/api/screens/{store_code}`) |
| `store_location.store_name` | string | The store name, `${StoreName}`: the Location API's value for this device wins; the config's pharmacy name is used only when it is blank |
| `store_location.store_timezone` | IANA zone, e.g. `Australia/Melbourne` | Store time for the "Open today" bar, the opening hours card's OPEN NOW / CLOSING SOON / CLOSED NOW badge and today's hours (default `Australia/Melbourne` if empty; a non-IANA value such as `AEST`, `AUS Eastern Standard Time`, `(UTC+10:00) Canberra, Melbourne, Sydney` or `+10:00` is read as the Australian zone it names, and an unrecognisable one as `Australia/Melbourne`, never the player's own clock: `js/hours.js` `tzOf`) |
| `store_info.opening_hours[]` | array | Weekly hours and the bar state |
| `…opening_hours[].open_day` / `close_day` | `MONDAY` … `SUNDAY` | A session may close the next day (crossing midnight) |
| `…opening_hours[].open_time` / `close_time` | `HH:MM:SS`, store local time | |
| `…opening_hours[].is_active` | boolean | `false` sessions are ignored |
| special hours (PH's `specialHours[]`) | array | Dated exceptions to the weekly hours (Christmas Day closed, Christmas Eve 08:30-19:00), set in Personalisation Hub. Returned as `store_info.special_hours[]` (always present; `[]` when PH sends none): the first list found at `store_info.specialHours`, `store_info.special_hours`, `data.specialHours`, `data.special_hours`, `store_location.specialHours` (a list, or an object holding one as `specialHours`) |
| `…special_hours[].date` | `YYYY-MM-DD`, the store's own date | Must be a real date, or the entry is dropped |
| `…special_hours[].name` | string or `""` | PH's name for the day ("Christmas Eve", "Boxing Day"), shown beside the date; `""` shows the date alone (40 characters at most) |
| `…special_hours[].open` | boolean | `false`: closed all that date, whatever the weekly hours say. `true`: the times below replace that weekday's weekly hours for that date, even when they are the same. Anything but a boolean drops the entry |
| `…special_hours[].open_time` / `close_time` | `HH:MM` (PH's `openTime` / `closeTime`; `open_time` / `close_time` and `HH:MM:SS` accepted), or `null` when closed | An open entry without both drops. A close not after the open runs past midnight, as a weekly session does; two entries on one date are two sessions. PH's `appointmentSlots`, `storeId` and `schoolHolidays` are not kept |
| `store_info.address_info.suburb` | string | `${Suburb}`; blank removes the token with its leading comma or line break |
| `store_info.address_info.address`, `postcode` | string | Passed through; not drawn |
| `store_info.address_info.state` | string | `${State}`, in copy that has it |
| `store_info.address_info.phone_number` | string | `${Phone}`, the opening hours contact line |
| store logo | https or `data:image/…` URL | Returned as `store_info.logo_url` once the Location API provides one (PH-181): the first of `store_info.logo_url \| logo \| store_logo`, `store_location.logo_url \| logo \| store_logo`, `data.logo_url \| logo`. Until then the logo uploaded in the editor is used |

### Full sample response

Upstream (PH), for device `DEVICE-VIC-MP-001` (the mock data in `pharmacy-screen/fixtures/campaign-data.json`;
PH may send more fields, which are ignored):

```json
{
  "data": {
    "store_location": {
      "store_code": "VIC-MP-001",
      "store_name": "Beaumaris Pharmacy",
      "store_timezone": "Australia/Melbourne"
    },
    "store_info": {
      "opening_hours": [
        { "open_day": "MONDAY",    "open_time": "08:30:00", "close_day": "MONDAY",    "close_time": "19:00:00", "is_active": true },
        { "open_day": "TUESDAY",   "open_time": "08:30:00", "close_day": "TUESDAY",   "close_time": "19:00:00", "is_active": true },
        { "open_day": "WEDNESDAY", "open_time": "08:30:00", "close_day": "WEDNESDAY", "close_time": "19:00:00", "is_active": true },
        { "open_day": "THURSDAY",  "open_time": "08:30:00", "close_day": "THURSDAY",  "close_time": "19:00:00", "is_active": true },
        { "open_day": "FRIDAY",    "open_time": "08:30:00", "close_day": "FRIDAY",    "close_time": "19:00:00", "is_active": true },
        { "open_day": "SATURDAY",  "open_time": "09:00:00", "close_day": "SATURDAY",  "close_time": "13:30:00", "is_active": true }
      ],
      "specialHours": [
        { "name": "Christmas Eve",  "date": "2026-12-24", "open": true, "openTime": "08:30", "closeTime": "19:00", "appointmentSlots": 0 },
        { "name": "Christmas Day",  "date": "2026-12-25", "open": false },
        { "name": "Boxing Day",     "date": "2026-12-26", "open": false }
      ],
      "address_info": {
        "address": "1A East Concourse, Beaumaris",
        "suburb": "Beaumaris",
        "postcode": "",
        "state": "Victoria",
        "phone_number": "03 9589 2676"
      }
    }
  }
}
```

What the proxy returns to the screen (`GET /api/device/DEVICE-VIC-MP-001/campaign_data`):

```json
{
  "ok": true,
  "data": {
    "store_location": { "store_code": "VIC-MP-001", "store_name": "Beaumaris Pharmacy", "store_timezone": "Australia/Melbourne" },
    "store_info": {
      "opening_hours": [ { "open_day": "MONDAY", "open_time": "08:30:00", "close_day": "MONDAY", "close_time": "19:00:00", "is_active": true } ],
      "special_hours": [
        { "name": "Christmas Eve", "date": "2026-12-24", "open": true, "open_time": "08:30", "close_time": "19:00" },
        { "name": "Christmas Day", "date": "2026-12-25", "open": false, "open_time": null, "close_time": null }
      ],
      "address_info": { "suburb": "Beaumaris", "address": "1A East Concourse, Beaumaris", "postcode": "", "state": "Victoria", "phone_number": "03 9589 2676" },
      "logo_url": null
    }
  },
  "meta": { "server": "https://ph.mipharmacy.net", "fetchedAt": "2026-11-20T01:00:00.000Z", "cached": false }
}
```

(`opening_hours` and `special_hours` shortened here; every active session and every valid special entry is
returned. `specialHours` is where the mock data carries them, in the shape the account owner pasted for Beaumaris on
26 Nov 2026; where PH's real campaign_data carries them is not yet confirmed, hence the list of places above. If
`special_hours` is `[]` for a store that has special hours set in PH, PH's campaign_data does not include them yet.) A session crossing midnight looks like
`{"open_day": "FRIDAY", "open_time": "18:00:00", "close_day": "SATURDAY", "close_time": "02:00:00"}`; fixture
device `TEST-LATE-NIGHT` has one, and `TEST-NO-SUBURB` has no suburb.

Mock devices in `fixtures/campaign-data.json` (used with `mockapi=1`, by the local dev server and by the
tests): `TEST` (Beaumaris), `DEVICE-VIC-MP-001` … `DEVICE-VIC-MP-005` (the five launch pharmacies: Beaumaris, Aspendale,
Edithvale, Ocean Grove and the test pharmacy, each by its store code), `TEST-NO-SUBURB` (Aspendale with no suburb) and
`TEST-LATE-NIGHT` (Edithvale with a session past midnight). Their opening hours are sample data: a real screen
reads its store's from the Location API. The local dev server
(`admin/tools/dev-server.mjs`) also fills in the seeded pharmacies' settings (`details`, section 4) from them.

## 2. Promo IDs

A promotion is shared by every pharmacy: a name, a promo ID (the `promo=` value) and a template. Promo IDs
are 1–40 lower-case letters, digits and hyphens, unique across promotions, and **fixed once created** (`409
promo-id-fixed`): campaign URLs carry them. The screen plays exactly
the promotion `promo=` names; an unknown ID shows "Promotion not found", never another promotion.

| Promo ID | Name | Template | Plays |
|---|---|---|---|
| `sale` | Sales Promos (the first tab; a built-in: it can't be deleted and its promo ID and template are fixed) | Sales promo (`builtin-sale`, kind `sale`, reserved for this promotion) | Two scenes on the brand shell in the pharmacy's own colours and logo, a 10 s loop at the defaults (playback duration 11 s): **the brands** (headline in the wedge, 1–6 brand cards popping in, a caption; 3.5 s) and, after a 0.65 s transition in which the brand colour fills the screen above the footer band, **the offer** (rays, "UP TO", the value counting up from 0, "OFF", the pulsing end-date panel, the brand list; 5.85 s). The footer band shows the sale. Copy in `content[<promotion id>].sale` (below). It plays whatever its `endDate`: Personalisation Hub schedules it, and the end date is wording only |
| `morning` | Morning | Promotion scenes (`builtin-promotion-scenes`) | Greeting, service chips, one scene per service, "Walk in today" close; "Open today" bar |
| `afternoon` | Afternoon | Promotion scenes | The same, with afternoon copy |
| `closed` | Closed | Opening hours (`builtin-opening-hours`) | Rotating headlines, the full week's hours and, when the store has special hours in the next 90 days, its "Special hours" list (the nearest 6), "Public Holidays: Please call to confirm" (left out while that list is shown), phone |
| `christmas`, `new-years`, `australia-day`, `valentines-day`, `easter`, `anzac-day` | Christmas, New Year's, Australia Day, Valentine's Day, Easter, Anzac Day: the six **day templates** (built-ins: each can't be deleted, and its promo ID and template are fixed) | `builtin-occasion-<promo ID>` (kind `occasion`), each reserved for its own promo ID | Its standalone full-screen animation, whatever the date: its copy as beats, each for its own seconds (seeded: 7 s of beats, playback duration 8 s; with no seconds set, 12 s and 13 s), played once with the last beat held; no "Open today" bar |

**Sales Promos copy** (`content[<promotion id>].sale`, every field optional; the screen fills a missing one from
the defaults, the Big Brand Sale): `headline1`, `headline2` (text), `brands` (1–6 names, at most 30 characters
each), `lead` ("UP TO"), `value` (whole number 1–99, shown with %), `suffix` ("OFF"), `caption` (caption line 1),
`endDate` (`"YYYY-MM-DD"`; its wording, "Wednesday 2nd December", is worked out from it and feeds caption
line 2, the panel and the footer; it never decides when the sale plays), `panelLabel` ("SALE FINISHES"), `s1` / `s2` (seconds of scene 1 and 2, 1–60;
the transition adds 0.65 s) and `footer` (`{custom: true, line1, line2}` only while the footer is written by hand).
The config API refuses a bad value (400). `sale` belongs to no master section: a pharmacy's own copy, once saved,
always wins, and the promotion's master supplies the copy of a pharmacy that has none (seeded: the Big Brand Sale).

`local-promo` is reserved (409 `reserved-promo-id`). It is not a promotion: it plays the location's active
local promo ([A location's own templates](#a-locations-own-templates-owntemplates)), else its Fallback.

Admins can add more (Admin → Templates → New template or Duplicate). One made as a copy carries `basedOn`, the code of the
template it was first copied from, set by the server only: it is what lets a copy of Sales Promos or a day template use that
reserved design under its own code. The ten in the table can't be deleted (`409 builtin-promotion`). Personalisation Hub Core schedules every promotion; nothing here stores or
publishes a schedule. The **Fallback** (the pharmacy's brand colours, logo and name, "Thank you, ${Suburb}, for supporting your
local pharmacy", exactly 7 s) has no promo ID: a screen shows it when `promo=local-promo` has no active local promo.

The screen plays the promotion once through and then holds its last scene (a day template: its last beat)
until the player loads its next campaign, so the campaign's playback duration only needs to cover one play-through
(the editor's Playback duration). It plays from the start again each time the page is loaded or shown again.
`loop=1` on the URL loops it forever instead ([CONFIGURATION.md](CONFIGURATION.md) → "Query parameters").

## 3. Template tokens

Copy and template HTML use Personalisation Hub's token format, `${TokenName}`.

**In copy** (headlines, accent lines, lines 1 and 2, service chip labels, the day templates' lines, bar messages):

| Token | Value |
|---|---|
| `${Suburb}` | `store_info.address_info.suburb`. With no suburb it is removed together with its leading comma and/or line break ("Good morning,<br>${Suburb}" → "Good morning") |
| `${StoreName}` | `store_location.store_name` from the Location API for this device (Christmas and New Year's sign-offs); the pharmacy's name from the editor only when the API has none |
| `${CloseTime}` | Close time of today's current or next session, e.g. `7PM` ("Open today" bar) |
| `${OpenTime}` | Open time of today's next session, e.g. `8.30AM` ("Open today" bar) |
| `${Phone}` | `store_info.address_info.phone_number` |
| `${State}` | `store_info.address_info.state`, e.g. `Victoria` |
| `${StoreCode}` | `store_location.store_code`, e.g. `VIC-MP-001` |

Every copy field in the editor has **+ Add token** on its label row, in the admin and the pharmacy views alike
(`pharmacy-screen/admin/js/rich-text.js`): the rich-text fields (each scene's headline, the hours headlines, the
day templates' Main lines and the bar messages) and the plain ones (accent lines, Line 1 / Line 2, service chip
labels and the day templates' Small line above / Line below). It opens a menu of Store name (`${StoreName}`), Suburb, Store
code and Phone number that inserts the token at the caret, else at the end (`ADD_TOKENS` in
`pharmacy-screen/js/tokens.js`). The store-data entries have no "From Personalisation Hub" sub-line. Under each copy
field, the `${…}` tokens its copy uses are shown as chips, in order of first use and updated as you type (any token
name; the row is hidden when there are none). Brand name, Website, Languages spoken by store staff and Localised copy
are not in the menu; copy that already uses `${BrandName}`, `${Website}`, `${LanguagesSpoken}` or `${LocalisedCopy}`
still shows a value set for it in Settings → Tokens (they have no store data behind them, so nothing shows until one
is set).

**In a custom template's HTML** (Admin → Edit HTML shows these as chips; `TEMPLATE_TOKENS` in
`pharmacy-screen/js/tokens.js`):

| Token | Templates | Value |
|---|---|---|
| `${Logo}` | all | The pharmacy logo (Location API logo, else the uploaded one) |
| `${Headline}` | all | The scene's headline, sized to fit the brand panel |
| `${AccentLine}` | scenes | The accent line under the headline |
| `${Content}` | scenes | The scene body (tiles or icon, line 1, line 2) as the built-in draws it |
| `${Icon}` | scenes | The scene's large icon tile |
| `${ServiceLabel}` | scenes | The service chip label |
| `${Line1}` | scenes | Line 1 |
| `${Line2}` | scenes | Line 2 |
| `${Tiles}` | scenes | The row of icon tiles (greeting and close scenes) |
| `${Decor}` | occasion | Reserved: the occasion templates are drawn whole (`js/occasions.js`), so it renders as nothing |
| `${Footer}` | scenes | The "Open today" bar, or nothing when it is hidden |
| `${OpenToday}` | scenes | The bar's message text only |
| `${HoursCard}` | hours | The weekly opening hours card, plus its "Special hours" list (the nearest 6) when the store has special hours in the next 90 days |
| `${HolidayNote}` | hours | "Public Holidays: Please call to confirm", or empty while `${HoursCard}` shows the "Special hours" list |
| `${ContactLine}` | hours | Phone |
| `${Chevron}` | all | The brand chevron graphic |
| `${ViewBox}` | all | SVG view box of the screen (`0 0 1080 1920` or `0 0 1920 1080`) |
| `${EdgePath}` | all | SVG path of the brand panel's edge (triangle or arrow) |
| `${Suburb}` | all | As above |
| `${StoreName}` | all | As above |
| `${Phone}` | all | `store_info.address_info.phone_number` |
| `${State}` | all | `store_info.address_info.state`. Not offered as a chip; HTML that has it still shows the store's state |
| `${StoreCode}` | all | `store_location.store_code` |

**Set by hand.** A pharmacy can give any token a value of its own (Admin → Settings → **Tokens**, stored as
the pharmacy's `tokens`). A value set there wins over the store's data: `${Suburb}`, `${Phone}`, `${State}` and `${StoreCode}` show it
instead of the Location API's value, and any other token name (letters, digits and underscores, starting with a letter,
e.g. `${Website}`) used in copy or template HTML shows it instead of nothing. With a value set, `${Phone}` also
resolves in promotion copy. `${StoreName}` is always the store name from the Location API, falling back to the
Pharmacy name (Settings → Pharmacy details shows the token beside that field) when the API has none, and `${CloseTime}` / `${OpenTime}` are always today's times, so none of the three can be set
by hand (`LIVE_TOKENS` in `pharmacy-screen/js/tokens.js`); a value stored for one earlier is ignored by the screen
and dropped the next time the pharmacy is saved. The layout slots (`${Headline}`, `${Logo}`, `${Content}` and the
rest of the table above, other than `${Suburb}`, `${StoreName}`, `${Phone}`, `${State}` and `${StoreCode}`) cannot be set. Values are plain text, at most 200 characters, and at most 50 per
pharmacy.

Template HTML may not contain `<script>`, `<iframe>`, `<object>`, `<embed>`, `<frame>`, `<base>`, `<meta>`,
`<link>`, inline event handlers or `javascript:` URLs; template CSS may not contain `</style>`, `@import`,
`expression()` or `javascript:`. The API refuses them (they render on unattended public screens).

## 4. Per-pharmacy config schema

Stored by the config API (Firestore `pharmacyScreen/config/…` on Firebase, DynamoDB on AWS); every admin
record also has `version`, `createdAt`, `createdBy`, `updatedAt`, `updatedBy`. Full API:
`pharmacy-screen/config-api/README.md`.

```jsonc
// pharmacy
{
  "storeCode": "VIC-MP-001",              // 2-32 letters, digits, hyphens; stored upper-case; unique; must equal PH's store_code
  "name": "Beaumaris Pharmacy",           // admin label; ${StoreName} only when the Location API has no store_name
  "details": { "suburb": "Beaumaris", "phone": "03 9589 2676" },   // head office's, for its previews and Download MP4; only
                                          // the ones filled in; never published ("A location's details" below)
  "preview": { "name": "Beaumaris", "colours": { "primary": "#123456" } },   // the location's own details, for the previews on
                                          // its own page; in the shape of this record; never published
  "saved": { "suburb": { "at": "2026-12-28T07:20:00.000Z", "by": "hq" } },   // per field: when, and "hq" or "store";
                                          // written by the API only, never published
  "colours": { "primary": "#0f1050", "accent": "#5ee6b0" },
  "logo": { "path": "…", "url": "https://…", "contentType": "image/webp" },   // or null; set by the upload endpoint
  "content": {                            // keyed by promotion record id
    "<promotion id, scenes template>": {
      "greeting": "Good morning,<br>${Suburb}", "introTitle": "Three reasons to walk in", "introSub": "No fuss. Just ask in store.",
      "introDur": 3,
      "landscape": { "introTitle": "Our services", "introSub": "Speak to your pharmacist" },   // optional: landscape wording
      "slots": [ { "label": "Blood pressure", "icon": "monitor_heart", "title": "Blood pressure checks",
                   "sub": "Free, as often as you like", "line1": "Know your numbers", "line2": "Pop in this morning", "dur": 2,
                   "landscape": { "line2": "Ask us this morning" } } ],
      "close": { "title": "Walk in today", "sub": "Speak directly with a pharmacist", "line1": "…", "line2": "…", "dur": 2,
                 "landscape": { "title": "Speak to your pharmacist", "sub": "We're here to help", "line1": "Ask us about any of these services" } },
      "footer": { "show": true,
                  "open": "Open today until <span class=\"acc\">${CloseTime}</span>",
                  "closing": "Closing soon · <span class=\"acc\">${CloseTime}</span>",
                  "before": "Opens today at <span class=\"acc\">${OpenTime}</span>",
                  "closed": "Closed now" }
    },
    "<promotion id, opening hours template>": {
      "headlines": ["Sorry, we're closed", "Serving ${Suburb}", "Public Holidays:<br><span class=\"reg\">Please call to confirm</span>"],
      "headlineDurs": [2.7, 2.7, 2.6]
    },
    "<promotion id, day template>": {      // Christmas 2 beats, the others 3
      "beats": [ { "text": "Merry Christmas, ${Suburb}", "dur": 3 }, { "label": "With warm wishes", "text": "from the whole ${StoreName} team", "dur": 4 } ]
    }
  }
}
```

- Scene durations (`dur`, `introDur`) are 1–60 seconds; missing ones use the defaults (greeting 3 s, service 2 s,
  close 2 s). The Closed headlines' seconds are `headlineDurs[i]` (optional, `null` or missing for the default:
  2.7, 2.7, 2.6 for three headlines; part of the `headlines` master section). A day template's beat's seconds are its
  optional `dur`; missing ones share the design's 12 s loop equally (Christmas 6 s each, the others 4 s). The seed
  sets every beat's `dur` so each template's loop totals 7 s (`pharmacy-screen/seed/README.md` → "Beat timings").
- **Landscape wording** (promotion scenes, 28 Nov 2026): landscape screens are inside the pharmacy, portrait ones
  outside it. In landscape the screen plays each `landscape` override in place of the copy it sits beside: the
  intro's `content.landscape` (`introTitle`, `introSub`; part of the `greeting` master section), a slot's
  `slots[i].landscape` and the close's `close.landscape` (`title`, `sub`, `line1`, `line2`; they inherit and detach
  with `slots` and `close`). Each is optional; a missing or blank one plays the shared copy, so content without any
  plays the same in both orientations. Portrait never reads them. Text only: slot count, labels, icons, the
  greeting and timings are shared (`js/render.js` `landscapeContent`). A library service may carry
  `landscape: {headline, accent, line1, line2}`, copied into a slot's `landscape` when it is added.
- Beats: `text` is the main line (rich text), `label` the small label line, present only on the beats whose design has
  one. `beats` is one master section: a location inherits its type's master, or manages it separately, as with
  Morning's sections. No date is stored or read.
- Rich text (headlines, bar messages) keeps only bold, italic, line breaks and `<span class="reg">` /
  `<span class="acc">`; everything else is stripped.
- Content is bounded at 200 KB per promotion.
- A pharmacy's optional `"fallback": { "beats": [ { "text" } × 3 ] }` is its own Fallback copy, carried over from the
  Seasonal promotion; a request can't set it. With none, the business type's applies ("for supporting your local dental
  practice"). The published config carries `fallback` only where it differs from the screen's default.

**Business types** (REQUIREMENTS.md item 45): a location's optional `"businessType"` is `dentist` or `medical-centre`;
none means Pharmacy (`pharmacy` is accepted in a write and stored as none). The list is
`pharmacy-screen/config-api/src/business-types.js`, served by `GET /api/admin/business-types` (`[{id, name, label,
noun}]`). Every library service has a `businessType` (none stored: `pharmacy`). A promotion's optional
`"typeMasters": { "dentist": {…}, "medical-centre": {…} }` holds the other types' masters, in the shape of `master`
below, which stays Pharmacy's; a type with none saved uses its starting master from that file, and promotion reads
return every type's filled in. Send one type to change it, or `null` for it to go back to its starting master. The
location's sections resolve against its type's master. A change of `businessType` answers 409 `services-in-use`
(`details: {services, promotions}`) while the old type's services are on its screens, until sent with
`"confirmServices": true`. Only an administrator changes it: `businessType` in a store user's
`PATCH /api/admin/pharmacies/{id}` answers 403, whatever its value, and nothing is stored. `POST /api/admin/pharmacies`
needs a `storeCode` and a `businessType` (400 without either; `pharmacy` has to be said); `name` may be left out. Every change is in the
audit log (`changedFields: ["businessType", …]`, with who and the values before and after). Content sent with a newly added slot whose `svc` is another type's service answers 400.
The published screen config carries `"businessLabel"` ("Practice", "Medical centre") for these types only, used for
the logo placeholder.

**Which types a template is for** (REQUIREMENTS.md item 61): a promotion's optional `"availableTo": ["pharmacy", "dentist",
"medical-centre"]` lists the business types whose locations have it, at least one (400 for an empty list or an unknown type;
administrators only). None stored means all of them, except for `sale`, which is `["pharmacy"]`; a list equal to that is stored
as none, and every read has it filled in. `POST /api/admin/promotions` takes it too; with `from`, a copy has its original's
unless one is sent. A change is audit-logged with `availableTo: {before, after}` and publishes only the locations of the types
added or taken away. For a store user a template that is not for its location's type is in no answer (`GET` of promotions,
templates and pharmacies, the location's own `content` and `detached` for it included), and `PUT …/content/<promotion id>` for
it, or a changed `detached` entry, answers 403 `template-not-available`. What is stored stays, and is answered again when the
template is available again. The published config leaves such templates out of `promotions` and lists their codes in
`"fallbackFor": ["sale"]` (left out when there are none): a screen given one of those codes plays the location's Fallback, and
`GET /api/screens/<store code>?promo=<that code>` answers 200 with `promotions: {}`. A video of one answers 409
`template-not-available`. All dentist and medical centre copy needs advertising review before go-live (AHPRA, TGA).

Master template: a promotion's optional `master` holds the default content (the same shape as one entry of
`content` above) that every pharmacy inherits section by section; a pharmacy's optional
`"detached": { "<promotion id>": ["greeting", "slots", "close", "footer", "headlines", "beats"] }`
lists the sections it manages itself (its own `content` is used for those). Branding is never inherited. The published screen config below carries the resolved
content only.

**From Seasonal to the day templates** (28 Dec 2026, `pharmacy-screen/seed/split-seasonal.js`, run by the seed on Firebase
and AWS). The promotion `occasions` held every season's copy in `content[<promotion id>].occasions[<season>]`, with
`activation`, `season` and each season's `from` / `to`. The seed moves each season's `beats` to the promotion of its own
(`new-year` becomes `new-years`): the masters by business type, and a location's edited copy as its own (`detached`:
`["beats"]`). Copy equal to its master, or never edited, is inherited. Dates, `season` and `activation` are not carried.
`occasions` is then deleted; what a location stored under it stays on its record, unpublished. A second run changes nothing.

Active / Inactive (REQUIREMENTS.md item 37): a pharmacy's optional
`"promotionStates": { "<promotion id>": { "active": false, "since": "2026-12-04T01:15:00.000Z", "by": "ph-store-1" } }`
records which of its own promotions it says are running on its screens, as it last set them (`since`: when, `by`: who).
It is written only by `PUT /api/admin/pharmacies/{id}/promotions/{promotionId}/state` with `{"active": true|false}`
(administrators only; a pharmacy write never changes it) and every change is in the audit log with
`promotionState: {before, after}`. A promotion with no entry is Active, except one with `"startsInactive": true` (every
promotion an administrator creates over the API; the seeded launch promotions don't have it), which is Inactive until
it is switched on. No page shows or changes it since
28 Dec 2026 (REQUIREMENTS.md items 51 and 52), and it is not published to a screen: Personalisation Hub Core decides what plays.

Tokens set by hand: a pharmacy's optional `"tokens": { "<token name>": "<text>" }` (section 3, "Set by hand");
blank values are dropped and the field is left out when none are set. The published screen config carries it
as it is.

Promotion: `{ "name", "promoId", "templateId", "master"?, "typeMasters"?, "basedOn"? }`. Custom template: `{ "name", "kind", "basedOn", "html", "css",
"backgrounds": { "portrait", "landscape" } }`. Service (library slot): `{ "label", "icon", "category",
"headline", "accent", "line1", "line2", "offeredBy": [store codes] }`.

### A location's own templates (`ownTemplates`)

The templates a location makes itself, its local promos (REQUIREMENTS.md items 48, 50 and 55), one record per pharmacy (id = the
pharmacy's id), read and written only by the config API. The published screen config carries one of them at most: the
active one, as `localPromo`, written in the same transaction as the change.

```json
{
  "templates": [{
    "id": "9f…", "version": 3, "name": "Summer smiles", "active": true, "createdAt": "…", "createdBy": "…", "updatedAt": "…", "updatedBy": "…",
    "design": {
      "schemaVersion": 1, "layout": "image-headline", "layoutVersion": 1, "showLogo": true,
      "images": { "portrait": { "imageId": "4c…", "crop": { "x": 0.1, "y": 0, "w": 0.6, "h": 1 } }, "landscape": null },
      "text": {
        "headline": { "text": "Smile, ${Suburb}", "effect": "typewriter", "order": 2 },
        "offer": { "text": "Book today", "effect": "fade", "order": 1 },
        "smallPrint": { "text": "", "effect": "none", "order": 3 }
      }
    }
  }],
  "media": { "4c…": { "path": "pharmacyScreen/media/own/<pharmacy id>/4c….jpg", "url": "…", "contentType": "image/jpeg", "width": 3840, "height": 2560, "at": "…" } }
}
```

| `layout` | Image | Text blocks (longest) |
|---|---|---|
| `full-image` | required | none; `showLogo` can be false (always true on the others) |
| `image-headline` | required | `headline` (120) and `offer` (100) required, `smallPrint` (240) |
| `service-spotlight` | optional | `headline` (120) required, `accent` (120), `line1`, `line2` (160); and `service: {id, icon, label}`, a library service of the location's business type (one already there stays if it leaves the library or the type changes) |
| `sales-promo` | none | none; `sale: {headline1, headline2, brands [1-6], lead, value 1-99, suffix, caption, endDate "YYYY-MM-DD", panelLabel, footer? {custom: true, line1, line2}}`, as a pharmacy's `content.sale` above but with no scene seconds and no `brandDetails`. `headline1`, a brand, `value` and `endDate` are required; longest: headlines 24, `lead` and `suffix` 16, `caption` 80, `panelLabel` 30, a brand 30, a footer line 60. It is drawn by the Sales Promos design; the end date is wording only |
| `free` | up to three | none; see "The free design" below |

- **`active`** is `true` on at most one. Switching one on switches the other off in the same write. It is `false` on a new one or a
  copy; missing (saved before local promos) is `false`. A record from before 30 Dec 2026 can hold several: the first of them,
  the one that played, is the active one, every answer says so, and the next write stores the others as `false`. Switching
  leaves `version` alone, so an open form can still be saved.
- **Order**: there is none. The API lists them newest first (`createdAt`); how they are stored means nothing else.
- **No schedules**: Personalisation Hub Core decides when `promo=local-promo` plays.
- **Versioned**: `schemaVersion` is the shape of `design`, `layoutVersion` the layout's own. Each text block is an object, so
  a block can gain settings later; a new layout is a new `layout` id. Saved templates are never rewritten for either. A
  template's `layout` cannot be changed.
- **`crop`** is the part of the image that shows, as fractions of it; `null` is its middle. It is applied when drawn, so the
  image can be reframed. With one image only, the other orientation shows it whole over a blurred copy.
- **Text** is plain: it is escaped when drawn, and line breaks become spaces. Tokens as in section 3; one with no value shows
  as nothing.
- **`effect`** is how a text block comes on: `none`, `fade`, `slide`, `pop` or `typewriter`; missing or anything else is `fade`.
  **`order`** is its place, stored as 1, 2, 3… over the layout's blocks; missing, not a number or repeated, the layout's order
  decides. There are no timings in the data: the screen works them out (`js/own-templates.js` `effectTiming`), all copy on
  within 3 seconds. Designs saved before effects have neither and read as Fade in the layout's order.
- **Every template plays 8 seconds** (`seconds`), a `sales-promo` its own 10. At most 20 per location (409 `too-many-templates`).
- **Images** in `media` that no saved template uses are removed: at once when replaced or when the last template using them is
  deleted, after a day (or beyond 40) when they were uploaded and never saved. Deleting the pharmacy deletes them all.

| Method | Path | |
|---|---|---|
| GET, POST | `/api/admin/pharmacies/{id}/templates` | `{limit, seconds, layouts, templates}` (a layout with `offered: false` is not for new ones: the editor makes a `free` one) / create `{name, design}` |
| GET, PATCH, DELETE | `…/templates/{templateId}` | read / `{name}`, `{design}` or both / delete; `If-Match` with its version |
| POST | `…/templates/{templateId}/duplicate` | a copy named "… (copy)" |
| PUT | `…/templates/{templateId}/state` | `{active: true \| false}` → the template, with `switchedOff` (the name of the one this switched off, or `null`) and `activeName` (the one active now, or `null`). 409 `template-incomplete` when something its layout needs is missing. The same state again changes nothing |
| PUT | `/api/admin/pharmacies/{id}/template-order` | changes nothing → as GET. For a page still open from before 30 Dec 2026, when promos had an order |
| POST | `/api/admin/pharmacies/{id}/template-images` | the image's bytes, at most 4 MB → `201 {imageId, url, width, height}` |

Store users (their own location; 403 for another) and administrators. The answers' images carry `url`, `width` and `height`.

#### The free design (`layout: "free"`)

REQUIREMENTS.md item 58; made in the editor of item 59 (`admin/js/promo-editor.js`). Checked by `config-api/src/own-templates.js` (`freeOf`, `FREE`), drawn by `js/free-design.js`.

```json
{
  "schemaVersion": 1, "layout": "free", "layoutVersion": 1,
  "background": { "type": "colour", "colours": ["#0f1050", "#2426c0"], "movement": "drift" },
  "lines": [{ "id": "l1", "kind": "heading", "text": "Winter vaccinations, ${Suburb}", "size": "M", "colour": "auto", "highlight": "none",
              "zone": "middle", "side": "centre", "dx": 0, "dy": 0, "animation": "typewriter", "speed": 0 }],
  "logo": { "show": true, "size": "M", "panel": "auto", "image": null,
            "zone": "top", "side": "centre", "dx": 0, "dy": 0, "animation": "fade", "speed": 0 },
  "image": { "imageId": "4c…", "fill": false, "size": 65, "front": false,
             "zone": "bottom", "side": "centre", "dx": 0, "dy": 0, "animation": "slide", "speed": 0 },
  "order": ["logo", "l1", "image"]
}
```

| Field | Values (default) |
|---|---|
| `background` | required: `{type: "colour", colours: [one or two "#rrggbb"], movement}`, `movement` `still`, `drift`, `blend` or `glow` (`drift`; only with two), or `{type: "image", image: {imageId}, darken}`, `darken` 0-80 per cent (40) |
| `lines` | 0 to 6. `id`: letters and digits, one each, not `logo` or `image`. `kind` (longest): `heading` (60), `subheading` (100), `offer` (30), `smallPrint` (160). `size` `S`, `M`, `L` (`M`); `colour` `auto` or a colour (`auto`); `highlight` `none` or a colour (`none`). A line with no text is left out when saved |
| `logo` | `show` (`true`), `size` (`M`), `panel` `auto`, `on`, `off` (`auto`), `image` its own `{imageId}` or `null` for the store's |
| `image` | the foreground image, or `null`: `imageId`, `fill` (`false`), `size` in per cent 15-400 (65), with `fill` 50-400 (100), `front` of the copy (`false`) |
| on a line, the logo and the image | `zone` `top`, `middle`, `bottom` (line `middle`, logo `top`, image `bottom`); `side` `left`, `centre`, `right` (`centre`); `dx`, `dy` pixels on the 1080x1920 / 1920x1080 screen, -1920 to 1920 (0); `animation` `none`, `fade`, `slide`, `pop`, a line also `typewriter` (`fade`, image `slide`); `speed` -100 to 100 (0) |
| `order` | the ids of the lines, `logo` and `image`, each once, top to bottom within a zone. One left out comes last |

Anything else is 400 with a plain message, an image that is not this location's included; so is a design with no text and no
image (a background image counts). Numbers are rounded to whole ones. Images are uploaded and removed as above; in answers and
in `localPromo` they carry `url`, `width` and `height`, which are ignored when sent back.

### A location's details (`details`, `preview`)

Name, suburb, phone, primary and accent colours, and logo, all optional, kept twice and apart (REQUIREMENTS.md item 56):

| | Head office's | The location's own |
|---|---|---|
| Stored as | `name`, `colours`, `logo`; `details {suburb, phone}`; `saved` | `preview {name, colours, logo, details, saved}`: only what is filled in |
| Shown in | head office's previews, Download MP4, and the location's previews where it has none of its own | the previews on the location's own page |
| On screens | `name` and `logo` when the Location API has none, `colours` always | never: not in the published config, and a save publishes nothing |
| Saved by | an administrator | a store user at its own location (403 for another), always; an administrator with `?for=previews`, which the location's page sends |

`PUT /api/admin/pharmacies/{id}/details` with any of `name`, `suburb` (at most 80 characters), `phone` (40), `primary`,
`accent`: only the ones sent change, `""` clears one (head office's colours always have a value; the location's own may be
cleared), and the answer is the whole record. There is no version check: the last save of each field wins. The logo is `PUT` /
`DELETE …/logo`, for the same people and with the same `?for=previews`. `saved {<field>: {at, by}}` is written by the server.

`address`, `state` and `hours` were details until 30 Dec 2026. One that is sent is ignored, whatever its value, and the other
fields are saved. What is stored of them is left where it is, never answered, shown, logged or published.
`showAddress` in a promotion's content is ignored too: it stays part of that content, but nothing reads it and no address is
drawn. `address` in a `detached` list is dropped the next time that is saved.

A preview shows the token as written for a detail that is empty, and always a sample week of opening hours (`previewStore()` in
`admin/js/model.js`). Download MP4 needs all of head office's (`409 details-missing`, `error.details.missing` lists the ids) and
refuses a design that shows opening hours (`409 hours-from-ph`: `showsHours()` in `config-api/src/video/jobs.js`).
`config-api/src/details.js` and `admin/js/details.js` hold the same list, and turn the fields into the Location API's shape
(section 1) for the screen's own `storeModel()`. Screens never read `details`: their store's data is the Location API's.
`device` and `phFields`, stored before 28 Dec 2026, are ignored and dropped on the next save.

### Published screen config (what a screen reads)

`GET /api/screens/{storeCode}`: public, no sign-in, no secrets, cached 5 s. Rebuilt in the same transaction
as every write that affects it, copied field by field (`config-api/src/publish.js`):

```json
{
  "schemaVersion": 1,
  "storeCode": "VIC-MP-001",
  "name": "Beaumaris Pharmacy",
  "colours": { "primary": "#0f1050", "accent": "#5ee6b0" },
  "logo": "https://…/pharmacyScreen/media/logos/…webp",
  "promotions": {
    "morning": {
      "promoId": "morning",
      "name": "Morning",
      "template": { "id": "builtin-promotion-scenes", "name": "Promotion scenes", "kind": "promotion-scenes", "builtIn": true,
                    "html": "", "css": "", "backgrounds": { "portrait": null, "landscape": null } },
      "content": { "greeting": "Good morning,<br>${Suburb}", "slots": [], "close": {}, "footer": {} }
    }
  },
  "tokens": { "Suburb": "Beaumaris" },
  "publishedAt": "2026-11-20T01:00:00.000Z"
}
```

`tokens` is present only when the pharmacy has set a token by hand. No schedule is ever published.
`localPromo` (`{id, design}`, the design as above with each image's `url`, `width` and `height`) is the location's
active local promo, which `promo=local-promo` plays; left out when none is active. Its name and the location's other templates are never published.

### Logged history (brand campaigns, enquiries and sales until 28 Dec 2026)

Until 28 Dec 2026 store staff logged enquiries and sales by hand (Promo Performance) and head office managed brand
campaigns here. That has ended (REQUIREMENTS.md item 47): performance is monitored through the Transaction API and read
in Personalisation Hub. **Nothing new is accepted**: every one of these answers `410` with
`{"error": {"code": "retired", "message": "…"}}` to a signed-in caller who could use it before, and stores nothing:

| Refused | |
|---|---|
| `POST /api/admin/promo-taps`, `POST /api/admin/promo-taps/undo` | Logging and undoing an enquiry or sale |
| `POST /api/admin/brand-campaigns`; `PATCH`, `PUT`, `DELETE /api/admin/brand-campaigns/{id}`; `PUT`, `DELETE …/thumbnail` | Creating, changing and removing a brand campaign |

**The stored history is kept** (`brandCampaigns`, `promoTaps`, `promoTapCounts`, the audit log and the thumbnails in the
media bucket), on Firebase and AWS. No page of the editor reads it. The read routes below stay for an administrator (a
store user: their own store only). The one thing still written is a waiting sale's `publish` status (section 5a).

Brand campaign (`GET /api/admin/brand-campaigns`), as last saved:

```json
{
  "id": "8f1c2a…",
  "brand": "Lamisil",
  "campaign": "Tinea and fungal nail treatment",
  "thumbnailLabel": "ASK US",
  "thumbnailHeadline": "Treat tinea fast",
  "sku": "SKU-10021",
  "rrp": 19.99,
  "category": "Antifungals",
  "sortOrder": 0,
  "thumbnail": { "path": "pharmacyScreen/media/brand-campaigns/8f1c2a…/<hash>.png", "url": "https://…", "contentType": "image/png", "width": 330, "height": 400 },
  "version": 2
}
```

`thumbnailLabel` and `thumbnailHeadline` drew the text thumbnail when there was no image; `thumbnail` is `null` or a
330 × 400 px image. `sku` is `""` when it had none, `rrp` dollars to the cent or `null`, `category` one of the list in
`config-api/src/sku.js` or `""`.

A Sales Promos brand's SKU, RRP and category, set before the editor's inputs for them were removed, stay in the
pharmacy's sale copy, keyed by the brand key (below):
`content.<promotion id>.sale.brandDetails = { "natio": { "sku": "NAT-200", "rrp": 24.95, "category": "Skincare" } }`,
still accepted and checked when the copy is saved, never shown and never used by a screen. A library service (`GET /api/admin/services`) has `sku`: our own, `PHS-` and a
short code (`PHS-FLU-VACC`, ≤ 32), unique, given by an administrator when the service is created or made from its
label, and never changed afterwards (an update with a different `sku` is refused, 400; one stored before SKUs may be
given one once).

Tap event (`promoTaps/{id}`; `day` is the Sydney day):

```json
{ "storeCode": "VIC-MP-001", "promoKind": "service", "itemId": "seed-service-bp", "name": "Blood pressure checks",
  "featuredIn": [{ "id": "seed-promotion-morning", "name": "Morning" }], "kind": "sale",
  "sku": "PHS-BP-CHECK", "rrp": null, "category": "Health checks",
  "at": "2026-12-04T01:15:00.000Z", "userId": "ph-store-1" }
```

Every event carries `sku`, `rrp` and `category` as at the tap (`null` where there was none). `promo-totals` and
`promo-series` rows carry them too, as at the item's last tap (a current brand campaign's as last saved).

`promoKind` and `itemId`:

| `promoKind` | `itemId` | Also on the event |
|---|---|---|
| `brandCampaign` | the brand campaign's id | `name`, the brand |
| `service` | the library service's id (a slot's `svc`, else the library service with the slot's label), else `custom-<label key>` | `name` and `featuredIn` |
| `brand` | the brand key: the Sales Promos brand name without accents, lower case, runs of other characters as one hyphen (`"Natio"` → `natio`) | `name` and `featuredIn` |

`featuredIn` is the pharmacy's active promotions featuring the item at the moment of the tap, as `{id, name}`.
`promoKind: "own"` is a tap against a promotion itself, from before item 38. An undone tap keeps its event, marked
`undoneAt`, `undoneBy` and `undoId`, and has an undo event: `{storeCode, promoKind, itemId, name?, featuredIn?, sku, rrp,
category, group?, kind: "undo", undoes: <the tap's id>, undoneKind: "enquiry" | "sale", at, day, userId, userEmail?}`.
`group` is the promotion a sale counted towards for records: `brandCampaigns`, `salesPromos`, `morning` or `afternoon`
(a service in both: Morning before 12:00 Sydney time), or none.

**Activity log** (`GET /api/admin/promo-activity?storeCode=<code>|all&from=&to=&event=all|sale|enquiry|undo&promo=all|brandCampaigns|salesPromos|morning|afternoon&offset=&limit=`,
or `all=1` for every row; administrators only, 403 for anyone else): every tap and undo event, newest first, on
Sydney days `from`…`to` (default the last 3 days to today, at most 92). `promo` matches the event's `group` (a brand
campaign and a Sales Promos brand always match theirs). Answer: `{storeCode, timeZone, today, from, to, event, promo,
total, offset, limit, truncated, rows}`, each row `{id, at, date: "YYYY-MM-DD", time: "HH:MM" (both Sydney),
storeCode, pharmacy, event: "enquiry"|"sale"|"undo", undone (a tap) | undoes, undoneKind (an undo), promoKind,
itemId, name, sku, category, promotion: "Brand campaigns"|"Sales Promos"|"Morning"|"Afternoon"|<a cloned
promotion's name>, group, loggedBy}`. It reads the newest 50,000 events at most; `truncated` says when there were
more.

Records (`GET /api/admin/promo-records?storeCode=<code>`, a store user only their own store): per promotion in that order, the best day and best week (Monday to Sunday, Sydney) of sales, today and this
week included, and whether a record was set this week; and the logging streak, days in a row with an enquiry or sale
(today counts once something is logged today; 0 once a whole day is missed).

```json
{
  "storeCode": "VIC-MP-004", "timeZone": "Australia/Sydney", "today": "2026-12-04", "weekStart": "2026-11-30",
  "streak": { "days": 5, "from": "2026-11-30", "loggedToday": true },
  "records": [
    { "group": "brandCampaigns", "name": "Brand campaigns", "today": 2, "week": 9, "bestDay": 4, "bestWeek": 18, "recordThisWeek": false },
    { "group": "salesPromos", "name": "Sales Promos", "today": 0, "week": 3, "bestDay": 3, "bestWeek": 9, "recordThisWeek": false },
    { "group": "morning", "name": "Morning", "today": 6, "week": 27, "bestDay": 6, "bestWeek": 27, "recordThisWeek": true },
    { "group": "afternoon", "name": "Afternoon", "today": 1, "week": 5, "bestDay": 3, "bestWeek": 14, "recordThisWeek": false }
  ]
}
```

Counters (`promoTapCounts/{storeCode}`) are keyed `"<prefix>:<itemId>"`: `brand:` a brand campaign (its prefix
before item 38, so its history keeps counting), `svc:` a service, `pbrand:` a brand, `own:` a promotion-level count
from before item 38 (read only).

History is kept by store code, so a pharmacy's history follows its code. When the seed moves a launch pharmacy to a new
code (Ocean Grove, VIC-MP-003 to VIC-MP-004, Dec 2026) its events get the new `storeCode` and keep the old one as
`formerStoreCode` (the event id is unchanged), its counters are merged into the new code's, and its unsent sales are
published under the new code; a removed store's history is deleted with it. Sales already sent keep the `store_code`
they were sent with. See `pharmacy-screen/seed/README.md` → "Promo Performance history".

Totals (`GET /api/admin/promo-totals?storeCode=<code>|all`): one row per current brand campaign (zeros until tapped)
and per removed campaign, service, brand and earlier promotion-level count that has taps, under its name (and, for a
service or brand, `featuredIn`) as at its last tap:

```json
{
  "storeCode": null, "stores": ["VIC-MP-001", "VIC-MP-004"], "timeZone": "Australia/Sydney",
  "today": "2026-12-04", "weekStart": "2026-11-30",
  "rows": [
    { "promoKind": "brandCampaign", "itemId": "8f1c2a…", "name": "Lamisil", "detail": "Tinea and fungal nail treatment", "removed": false,
      "today": { "enquiry": 6, "sale": 3 }, "week": { "enquiry": 27, "sale": 14 }, "toDate": { "enquiry": 58, "sale": 31 } },
    { "promoKind": "service", "itemId": "seed-service-bp", "name": "Blood pressure checks", "featuredIn": [{ "id": "…", "name": "Morning" }], "removed": false,
      "today": {…}, "week": {…}, "toDate": {…} },
    { "promoKind": "legacyPromotion", "itemId": "seed-promotion-morning", "name": "Morning", "detail": "morning", "removed": false,
      "today": {…}, "week": {…}, "toDate": {…} }
  ],
  "summary": { "brandCampaign": { "today": {…}, "week": {…}, "toDate": {…} }, "service": { … }, "brand": { … },
               "pharmacy": { … }, "legacyPromotion": { … } }
}
```

`summary.pharmacy` is services and brands together (the Pharmacy tiles); `legacyPromotion` is history only and in no
other total. All stores is the sum of each store's counts, period by period. HQ reads any store or all; a store user
reads only their own (another store's code: 403).

With `byStore=1` the answer also carries `byStore: [{storeCode, rows}]`: for each store read, that store's own rows
(same shape as `rows`; a service's or brand's `name` and `featuredIn` as at its last tap at that store), only those with
an enquiry or sale to date.

Series (`GET /api/admin/promo-series?storeCode=<code>|all&from=YYYY-MM-DD&to=YYYY-MM-DD&metric=sale|enquiry`): per-day counts of one `metric` (default `sale`) per item for `from`…`to` (at most
28 Sydney days; default the last 14 days to today; `to` no later than today) and for the previous range of the same
length (`previousDays`, aligned day for day). One series per current brand campaign (zeros until tapped) and per removed
campaign, service and brand with an enquiry or sale in either range, named as at its last tap; promotion-level history
is never a series. Each series also has `storeCount`: how many of the stores read logged it (an enquiry or a sale) in
either range. `summary` has enquiries and sales
together for both ranges per kind. The
counters keep each store's last 56 days by day, so a day older than `keptFrom` reads 0. Store scope as for Totals.

```json
{
  "storeCode": "VIC-MP-004", "stores": ["VIC-MP-004"], "timeZone": "Australia/Sydney", "today": "2026-12-04",
  "metric": "sale", "from": "2026-11-28", "to": "2026-12-04", "previousFrom": "2026-11-21", "previousTo": "2026-11-27",
  "keptFrom": "2026-10-10",
  "days": ["2026-11-28", "…", "2026-12-04"], "previousDays": ["2026-11-21", "…", "2026-11-27"],
  "series": [
    { "promoKind": "brandCampaign", "itemId": "8f1c2a…", "name": "Lamisil", "detail": "Tinea and fungal nail treatment", "removed": false,
      "current": [0, 1, 0, 2, 0, 0, 1], "previous": [0, 0, 1, 0, 0, 0, 0], "total": 4, "previousTotal": 1, "storeCount": 1 },
    { "promoKind": "service", "itemId": "seed-service-bp", "name": "Blood pressure checks", "featuredIn": [{ "id": "…", "name": "Afternoon" }], "removed": false,
      "current": […], "previous": […], "total": 3, "previousTotal": 3, "storeCount": 1 }
  ],
  "summary": { "brandCampaign": { "current": { "enquiry": 5, "sale": 4 }, "previous": { "enquiry": 2, "sale": 1 } },
               "service": { … }, "brand": { … }, "pharmacy": { … } }
}
```

## 5. PH API token

| | |
|---|---|
| Set | Admin → Settings → Personalisation Hub API → API token (admin role) |
| Read back | Never. `GET /api/settings/ph-api` returns `token: {set, last4, setAt, setBy}` only |
| At rest | AES-256-GCM with a fresh data key; the data key wrapped by KMS (Cloud KMS on Firebase, AWS KMS on AWS); the record holds `{ciphertext, iv, tag, wrappedKey, keyId, keyVersion}` and `last4` |
| Decrypted | Only in the proxy function, in memory, cached up to 15 s |
| Sent | Only to PH as `x-api-key`, never to a screen, a browser or a log |
| Audit | Every save, replace and remove: actor and last 4 only |

## 5a. PH Transaction API (sales logged before 28 Dec 2026)

Sales staff logged by hand were published to the PH Transaction API (Confluence "Transaction API - API Design",
PHP-12141), matched to campaign playback by SKU. Logging has ended (REQUIREMENTS.md item 47), so **no sale is ever added
to the outbox**. The ones still waiting in it are settled, each sent or recorded as failed, and the sender then has
nothing left to do. `config-api/src/transaction-api.js`.

**Call**: `POST {address}/transactions-api/v1/transactions`, `Authorization: Bearer <Transaction Ingest token>`,
body `{"transactions": [ … ]}`, 1 to 100 per call, idempotent per `transaction_id`. **One transaction per sale**:

```json
{
  "transaction_id": "VIC-MP-004-20261204000012345-a1b2c3d4",
  "store_code": "VIC-MP-004",
  "store_name": "Ocean Grove Terrace Pharmacy",
  "timestamp": "2026-12-04T11:00:12.345+11:00",
  "transaction_at": "2026-12-04T11:00:12.345+11:00",
  "currency_code": "AUD",
  "items": [{ "item_type": "SALE", "sku": "LAM-TINEA-15G", "name": "Lamisil", "quantity": 1,
              "offer_price_minor_units": 0, "rrp_price_minor_units": 1999 }],
  "subtotal_minor_units": 0, "tax_minor_units": 0, "total_minor_units": 0,
  "totals": { "subtotal_minor_units": 0, "tax_minor_units": 0, "total_minor_units": 0 }
}
```

| Field | From |
|---|---|
| `transaction_id` | The tap event's id (`promoTaps/{id}`): stable, so a retry is a duplicate the API recognises, never a second sale |
| `store_code`, `store_name` | The pharmacy's store code and name |
| `timestamp`, `transaction_at` | The tap time, ISO 8601 with the Australia/Sydney offset (`+10:00` or `+11:00`) |
| `currency_code` | `AUD` |
| `items[0]` | `item_type` `SALE`; `sku` the one SKU of the brand campaign, pharmacy brand or service as at the tap; `name` the brand or service name; `quantity` 1; `offer_price_minor_units` 0; `rrp_price_minor_units` only when an RRP is set (cents) |
| Totals | All 0, flat (as built) and as `totals` (as in the design's request body); the API ignores fields it does not know |

Never sent: `campaign_id` (matching is by SKU), staff or customer fields, enquiries, and a RETURN.

**Delivery**: a waiting sale is an outbox row (`txOutbox/{tapEventId}`) holding the transaction as it was logged. A
scheduled drain every 5 minutes (Firebase `pharmacyScreenTransactionOutbox`; AWS an EventBridge rule on `ConfigApi`), or
an administrator's **Send pending now**, sends what is due. Rows are claimed with a 2-minute lease, so two drains never
send one at once. With an empty outbox a drain is one read and calls nothing.

| Answer | Outcome |
|---|---|
| `200`, result `success: true` | `sent`, with the API's `event_id` (and `duplicate: true` for a retry it had already stored) |
| `200`, result with a Firehose (retryable) error code | `pending`, retried |
| `200`, result with another error code (validation) | `failed`, not retried; the code and message are kept |
| No answer, timeout (8 s), `429`, `5xx`, or the sale missing from `results` | `pending`, retried |
| `401` / `403` (the token was refused) | `pending`, retried (the token may be replaced) |
| Any other `4xx` | `failed`, not retried |
| Not sent at all: no token or address is saved, or the token cannot be decrypted | `pending`, retried (a token may be saved) |

Retries back off 1, 2, 4 … minutes, at most an hour apart; after 30 attempts (about a day) the sale is `failed`, with the
last reason. So every waiting sale ends as `sent` or `failed`; none is dropped, and its tap event stays.

**Status on the tap event** (`promoTaps/{id}.publish`, and `publish` on each `GET /api/admin/promo-activity` row):
`{status, reason?, code?, apiEventId?, duplicate?, attempts?, nextAttemptAt?, op?, at}`, `status` one of `pending`,
`sent`, `failed`, and from when sales were logged: `skipped` (no SKU), `cancelled` (undone before it was sent), `off` (no
token saved at the time) or, on an undo event, `not-corrected` (the sale had already been sent). An undo event with
`op: "void"` still waiting (only where `sendVoids` was switched on) is settled the same way.

**Settings** (administrators only; `config-api`). Admin → Settings shows them only while `pending` is above 0. With
nothing waiting, `PUT`, `test` and `send-pending` answer `410 retired`; reading, and removing the token, always work.

| Route | |
|---|---|
| `GET /api/admin/settings/transaction-api` | `{baseUrl, baseUrlIsDefault, defaultBaseUrl, token: {set, last4?, setAt?, setBy?}, sendVoids, secretStore, pending, retired, version, updatedAt}`; `retired` is true when nothing is waiting |
| `PUT /api/admin/settings/transaction-api` | `{baseUrl?, token?, sendVoids?}`: a token sets or replaces it. The address must be https on a host `PS_TRANSACTION_API_ALLOWED_HOSTS` allows (`400 host-not-allowed`) |
| `DELETE /api/admin/settings/transaction-api/token` | Removes the token |
| `POST /api/admin/settings/transaction-api/test` | `GET {address}/transactions-api/ping`, then an empty batch with the token (`400` = the token is accepted, `401` = refused): `{ok, step, message}` |
| `POST /api/admin/settings/transaction-api/send-pending` | Sends every waiting sale now: `{sent, failed, pending, settings}` |

**The token** is kept like the PH API token (section 5): set in Admin → Settings → Transaction API; never read back
(only `last4`); at rest AES-256-GCM with a fresh data key wrapped by KMS (Cloud KMS on Firebase, the customer-managed
AWS KMS key on AWS), stored at `settings/transactionApi` (Firestore `pharmacyScreen/private/settings/transactionApi`,
no client access); decrypted only inside the config API, in memory, to send; sent only to the Transaction API as a
Bearer token; every save, replace and remove audit-logged (`entity: "transactionApiSettings"`) with the last 4 only.
It shares the PH API token's KMS key under a different purpose (`pharmacy-screen:transaction-api-token:v1`): on AWS
the config API's role may use the key only with that encryption context, so it can never unwrap the PH API token.

## 6. Error states

### What each screen shows

| Situation | Proxy / API answer | Screen shows |
|---|---|---|
| No `device`, or an unswapped `${UniqueDeviceID}`, or a malformed ID | `400 INVALID_DEVICE_ID` | "Invalid screen URL" |
| PH does not know the device | `404 DEVICE_NOT_FOUND` | "Screen not set up" in the brand panel, with the device ID at the bottom (register the device in PH) |
| The store has no config (no pharmacy with that store code) | `/api/screens/{code}` 404 | "Screen not set up" ("Store VIC-MP-00X has no screen content yet.") |
| `promo=` names no promotion | | "Promotion not found" |
| `promo=` a template that is not for the location's business type | config with the code in `fallbackFor` | The location's branded Fallback |
| `promo=local-promo` and the location has no active local promo | config without `localPromo` | The location's branded Fallback |
| Every server fails and nothing is cached | `502 UPSTREAM_UNAVAILABLE`, network errors | "Screen data could not load" with a red "Offline · retrying" badge; it keeps polling |
| Every server fails but the screen has data | | The last good screen, unchanged (kept in memory and `localStorage`); the debug panel shows the failures |
| No token saved | `503 NOT_CONFIGURED` | "Screen data could not load" (or the last good screen) |
| PH refuses the token on every server | `502 UPSTREAM_AUTH_FAILED` | The same; replace the token in Settings |
| Token can't be decrypted | `503 TOKEN_UNREADABLE` | The same; save the token again |
| Rate limit with a recent answer | `200`, `meta.stale: true` | The store as last known |
| Rate limit with no recent answer | `429 RATE_LIMITED` + `Retry-After` | The last good screen, or "Screen data could not load" |

### Proxy errors (`{ "ok": false, "error": { "code", "message" } }`)

| Status | Code | Meaning |
|---|---|---|
| 400 | `INVALID_DEVICE_ID` | Missing or malformed device ID |
| 400 | `INVALID_BASE_URL`, `INVALID_TOKEN`, `INVALID_BODY` | Settings input refused (https only, at most 5 URLs; token 8–4096 characters, no spaces) |
| 401 | `UNAUTHENTICATED` | Settings call without a valid sign-in |
| 403 | `FORBIDDEN` | Signed in without the admin role |
| 404 | `DEVICE_NOT_FOUND` | PH does not map this device to a store |
| 429 | `RATE_LIMITED` | Over a rate limit with no recent answer |
| 502 | `UPSTREAM_AUTH_FAILED` | Every PH server refused the token |
| 502 | `UPSTREAM_UNAVAILABLE` | No PH server answered |
| 503 | `NOT_CONFIGURED` | No token saved |
| 503 | `SECRET_STORE_NOT_CONFIGURED` | No KMS key configured (`PH_TOKEN_KMS_KEY`) |
| 503 | `TOKEN_UNREADABLE` | The stored token could not be decrypted |

### Config API errors (`{ "error": { "code", "message" } }`)

409 `template-incomplete` is a location's own templates' (section 4); 409 `reserved-promo-id` is a
promotion given the code `local-promo`.
403 `forbidden` also answers a store user who changes another location, a master, or a template's design, code or existence. The
scenes' seconds in a store user's content (`introDur`, `dur`, `headlineDurs`, `s1`, `s2`) are not refused but ignored: the
ones the location plays now stay, and head office's for a section in `detached` with nothing stored for it yet.

400 `invalid-request`, 401 `unauthenticated`, 403 `forbidden` / `read-only` (built-in templates), 404
`not-found` / `unknown-promo`, 405, 410 `retired` (logging and brand campaign
writes, section 4; Transaction API settings once nothing waits, section 5a), 409 `duplicate-store-code` / `duplicate-promo-id` / `version-conflict` / `too-many-templates`,
413 `too-large`, 415 `unsupported-media-type`; for a video, 409 `details-missing` when
one of head office's details of the pharmacy is empty and 409 `hours-from-ph` when the design shows opening hours (section 4). On AWS, a promotion or template edit that would republish more
than about 90 pharmacies in one transaction is refused with `too-many-writes` before anything is written.
