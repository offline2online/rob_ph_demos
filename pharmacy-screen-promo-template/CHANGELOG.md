# Changelog

All notable changes to the Pharmacy Screen. Versions follow [Semantic Versioning](https://semver.org/); each
release handed to miPharmacy is tagged and packaged with this file and the `docs/` folder. Newest first.

## [Unreleased]

Add changes here; at release time this section becomes `## [x.y.z] — <date>`
([docs/RELEASING.md](docs/RELEASING.md)).

### Added

- **Head office sets which templates a location gets (REQUIREMENTS.md item 61).** Each head office template is **Available to**
  Pharmacy, Dentist, Medical centre or any of them (Templates → three dots, and New template); a location's page, HQ Admin's Promo
  preview and the published config have only the ones for its business type. Big Brand Sale (`sale`) starts as Pharmacy only,
  everything else as all three. A screen sent a campaign that is not for its location's type plays the location's branded Fallback.
  A location's own version of a hidden template is kept. New optional `availableTo` on a promotion and `fallbackFor` in the
  published config; `admin/?store=<code>&promo=<code>` opens one template. No new setting, dependency or permission. **On AWS run
  `npm run seed:aws` once after the upgrade**, as the Firebase deploy does by itself, so dentists and medical centres that are
  already set up are published without Big Brand Sale.
- **One simple editor for local promos (REQUIREMENTS.md item 59).** New local promo opens it at once, in the store's colours with its
  logo, in place of the layout picker and its forms. The preview is the screen's own engine; press or drag anything on it, or use the
  controls: text, logo, foreground image, background, each with its position, size and animation; undo, redo, by touch or keyboard
  (`admin/js/promo-editor.js`, `promo-design.js`). Promos in the four older layouts keep playing and keep their form; the API lists
  those layouts with `offered: false`. No new setting, dependency, permission or migration; same on Firebase and AWS.
- **The free design of a local promo (REQUIREMENTS.md item 58).** A background (one or two colours, still or moving, or an image), up
  to six lines of text, the logo and a foreground image, each with its own place, order, animation and speed. Drawn by the screen
  (`js/free-design.js`), checked by the config API: new layout `free` ([docs/DATA-CONTRACT.md](docs/DATA-CONTRACT.md) → "The free
  design"). No new setting, dependency, permission or migration; same on Firebase and AWS.
- **Templates: head office lands on every template there is (REQUIREMENTS.md item 51).** A card each, with a portrait preview, its code
  and **Copy URL** for its campaign URL, the playback duration to enter beside it. A card opens its master in the editor.
  **New template** starts from a copy of any template or from a layout, under a code of its own, and works for every location
  at once; **Duplicate** and **Delete** are under the three dots, and there is a search from the 13th template
  (`admin/js/library.js`). `POST /api/admin/promotions` takes `from`, the promotion to copy; a copy of Sales Promos or a day
  template plays that design under its own code. A **Local promo** card has the `local-promo` campaign's URL and duration.
- **Business types: Pharmacy, Dentist and Medical centre.** Each location has a **Business type**. It decides the location's master template, the services Add promotion offers and the wording (Pharmacy,
  Practice, Medical centre). 24 new library services (12 dental, 12 medical) and Morning, Afternoon, Closed and day template
  masters for the two new types. Existing locations are Pharmacy and their records, masters and screens are unchanged;
  the next seed run only adds the services. Changing a type keeps the location's own content and asks first when the
  old type's services are in use. **The new copy needs advertising review before go-live** (AHPRA for dental and medical
  services, TGA for therapeutic goods). Settings now says Locations and Add location, as types can be mixed
  (`config-api/src/business-types.js`, [docs/DATA-CONTRACT.md](docs/DATA-CONTRACT.md) → "Business types").
- **A location makes its own templates (REQUIREMENTS.md item 48).** In the editor, a store user (or an administrator)
  picks a layout, fills it in with a live preview and saves it: Full-screen image, Image with headline and
  offer, or Service spotlight with a service of the location's business type. Images are PNG, JPEG or WebP up to 20 MB,
  with a crop frame per orientation; one image alone is shown whole over a blurred copy in the other. Text is plain, takes
  tokens and shrinks to fit. Rename, Duplicate and Delete under the three dots, at most 20 per location, 10 seconds each.
  Only the one the Local promo campaign plays is published (below). Download MP4 works for them. New store collection
  `ownTemplates` and endpoints under `/api/admin/pharmacies/{id}/templates`; no new setting, dependency or permission.
- **Uploads for these templates are checked by content and stripped of metadata** on the server (`config-api/src/image.js`).
- **Text effects on a location's own templates (REQUIREMENTS.md item 49).** Each text block has an Effect (None, Fade, Slide in,
  Pop or Typewriter; Fade unless changed) and an Order; the timing is worked out, with all copy on screen within 3 seconds.
  The preview plays again on a change, with a **Replay** button, and Download MP4 shows the same. Two new optional fields per
  text block, `effect` and `order`; templates saved earlier play with Fade.
- **Local promo campaign (REQUIREMENTS.md item 50).** A location's own templates are its local promos, in priority order, each
  Active or Inactive. One Personalisation Hub campaign, `promo=local-promo`, plays the highest-priority active one; with none,
  the location's Fallback. A change reaches the screen within 15 seconds and saving an active promo is all it takes. New ones
  start Inactive, last. No schedules: Personalisation Hub Core decides when the campaign plays. New endpoints
  `PUT …/templates/{templateId}/state` and `PUT …/template-order`, a new `localPromo` in the published screen config, and the
  code `local-promo` is reserved. Templates already saved are Inactive. Needs a one-off set-up in Personalisation Hub
  ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) → "Set up the Local promo campaign"). No new setting, dependency or permission.
- **A location's own page in Retail Admin (REQUIREMENTS.md item 52).** A store user lands on **Local promos** in priority order,
  each with a preview, an Active / Inactive switch and Edit, Duplicate, Rename, Move up, Move down and Delete under three dots,
  then **Morning and Afternoon**, a card each. The order changes by dragging or with Move up and Move down, and the first
  Active one is marked **Plays first**. An administrator sees the same page with `?store=<code>`.
- **Sales promo**, a fourth kind of local promo: the Sales Promos design with the location's own headline, brands, offer and end
  date. New layout `sales-promo` with a `sale` object in a template's design; saved templates are unchanged.

- **A location sets its own business type (REQUIREMENTS.md item 45).** A **Business type** drop-down in Settings
  on the store's page: Pharmacy, Dentist or Medical centre, the same value administrators set in Settings. It switches the
  services offered (Service spotlight included), the HQ default and the wording. When the old type's services are in use it
  asks first and names them (no longer counting Closed, which shows none); what the location changed itself is kept, and a card that still shows old services offers **Use the
  HQ default**. `PATCH /api/admin/pharmacies/{id}` takes `businessType` from a store user for its own location (403 for another),
  audit-logged. No new setting, dependency or migration; same on Firebase and AWS.

- **A location's details, filled in by head office or the pharmacy (REQUIREMENTS.md item 53).** What its previews show
  (name, address, suburb, state, phone, opening hours, colours and logo) are under Settings → Pharmacy details for head office
  and in **Settings** on the store's page. Both edit the same record, the last save wins, and each field
  shows which side saved it last and when. New endpoint `PUT /api/admin/pharmacies/{id}/details`; a store user may now also
  change its own name, colours and logo. Two new optional fields on a pharmacy record, `details` and `saved`, never published.
- **The Firebase deploy checks its own access before it changes anything.** Twice (26 Nov and 5 Dec 2026) a release
  added a kind of function the CI account had no role for (a queue function, then a scheduled one), and the deploy
  stopped with the functions updated and Hosting not published. The deploy's first step now checks the roles the
  functions in the sources need and, when one is missing, stops before anything is deployed and prints the owner's
  command (`npm run deploy -- --check-access` runs it alone). `npm run check` fails on a kind of function with no role
  declared, and the train's test workflow now runs it, so that is caught in testing. The owner's setup grants the CI
  account the roles ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) → "What the CI account may do").

### Changed

- **Only an administrator sets a location's Business type (item 61).** A location's own Settings shows it as text, and
  `businessType` from a store user answers 403. Adding a location needs a store code and a business type, which is never assumed:
  `POST /api/admin/pharmacies` without one answers 400. The name can follow.
- **A local promo plays for 8 seconds, not 10**, saved ones included; a Sales promo keeps its two scenes in 10. The Local promo card's
  playback duration is 9 seconds. A campaign already set to 11 keeps working (the promo stays on the screen); set it to 9 to match.
- **Shorter tooltips beside Local promos, Default promos and Seasonal promos (REQUIREMENTS.md item 60).** The first and the last name
  their store segment, **Show Local Promo** and **Show Seasonal Campaign**, and link to Store Segments in Retail Admin. If the segment
  was set up as Show local promos, rename it. No new setting, dependency, permission or migration; same on Firebase and AWS.
- **A location is told how to turn its local promos on (REQUIREMENTS.md item 57).** The info tooltips beside Display Promotions and
  Local promos say it: in Retail Admin, open Store Info, then Store Segments, add **Show local promos** and save. That is now the
  segment's name everywhere; rename one set up as Local promo ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) → "Set up the Local promo campaign").
- **What a location fills in under Settings only changes its previews (REQUIREMENTS.md item 56).** Its name, suburb, phone, colours
  and logo are stored apart from head office's (`preview` on the record), drawn only on its own page, and never published. The page
  says so and names the administrator as the one to contact. On screens, head office's colours always show; its suburb and phone are for previews and Download MP4; its name and logo show only where Personalisation Hub
  has nothing. **Existing data**: no migration; values stored before stay head office's, so no screen changes colour or logo.
  `PUT …/details` and `PUT` / `DELETE …/logo` take `?for=previews`; a store user always saves its own.
- **Address, State and Opening hours are no longer details**, for either side. One that is sent is ignored without an error; stored
  ones stay unread. Previews always show the sample opening hours. Closed has no "Show address under phone", and `${State}` is no
  longer offered as a token (copy that has it still works).
- **Download MP4 is refused for a design that shows opening hours** (409 `hours-from-ph`): Closed, and Morning, Afternoon and other
  scenes while the Open today bar shows. It needs only the remaining details.
- **One local promo is active at a time, and a location lands on every promo it has (REQUIREMENTS.md item 55).** Replaces priorities,
  the order, Move up and Move down, **Plays first** and the Morning and Afternoon only page described below. Display Promotions
  has **Local promos** (New local promo, a dashed card, then the location's own, newest first), **Default promos** (Good morning,
  Good afternoon, Sorry, we're closed, Big Brand Sale) and **Seasonal promos**. Switching a local promo on switches the other off,
  in one write, with a message naming both; with none active the Fallback plays.
- **A store user makes its own version of any head office template**, Closed, Sales Promos and the seasonal ones included, for its own
  location; content stored before shows as Your version. The server ignores the scenes' seconds it sends and keeps the stored or
  master's ones; another location, the master and a template's design, code or existence stay 403.
- **Existing data**: no migration. Where several local promos were active, the one that played stays the only active one and no
  screen changes. `priority` is gone from the API's answers; `PUT …/template-order` changes nothing any more. `PUT …/state` also
  answers `switchedOff` and `activeName`. A new location no longer gets a copy of the sale, so it follows head office's.
- **A location lands on promo cards, like Templates, and its details are optional (REQUIREMENTS.md item 54).** Display Promotions
  has the page header, grid and portrait cards of Templates: local promos in priority order, then Morning and Afternoon, with
  **Settings** (the business type and the details) and **New local promo** at the top. Nothing has to be filled in, for head
  office either: previews always show, with tokens such as `${Suburb}` as written, the logo placeholder and sample hours for
  what is not filled in. Only Download MP4 still needs every detail. Screens, the API and permissions are unchanged. The cards
  are one module for both pages (`admin/js/cards.js`, in place of `thumb.js`). New test setting `BROWSER_CLOCK`.
- **No page shows what is active any more.** On your screens, the Active / Inactive switch on head office's templates, and New /
  Delete promotion in the editor are gone: Personalisation Hub decides what is active, and when. Administrators land on
  Templates, a store user on the store's own page. States already stored are kept; only an administrator can still change one,
  through the API. A location switches its own local promos instead.
- **Morning, Afternoon and Closed can't be deleted**, like Sales Promos and the day templates (`409 builtin-promotion`).
- **Seasonal is now six templates, each with its own code and campaign URL (REQUIREMENTS.md items 3, 9, 11 and 23).**
  Christmas (`christmas`), New Year's (`new-years`), Australia Day (`australia-day`), Valentine's Day (`valentines-day`),
  Easter (`easter`) and Anzac Day (`anzac-day`), with the approved designs unchanged. Each plays whenever its URL is opened;
  Personalisation Hub decides when. Each has a master per business type and is inherited like Morning and Afternoon. They
  are built in: they can't be deleted, and their code and design are fixed. Gone: `promo=occasions` (now "Promotion not
  found"), season dates, Activate on display, the Currently active promotion drop-down, Copy from master, the screen's
  `occasion=` parameter and the video API's `occasion`. The Fallback stays as what a screen shows when there is nothing to
  play; it has no code and is no longer edited here (copy already edited is kept).
- **The next seed run moves what was stored under Seasonal** (`node pharmacy-screen/seed/seed.js`, `npm run seed:aws`, or
  the Firebase deploy). Copy edited on the master, by business type, or at a location is on the matching template, with its
  seconds on screen; copy nobody edited is inherited. Running it again changes nothing, and a run that stopped part-way
  is finished by the next (`pharmacy-screen/seed/split-seasonal.js`). Run the seed straight after deploying: until then
  the six templates are not there.
- **One campaign URL per template.** Copy experience URL no longer adds `orientation`: the screen plays portrait or landscape
  from its own shape, and follows a turned screen. `orientation=` still overrides it. A URL with no `promo` now shows
  "Promotion not found" instead of the first promotion.
- **A promotion's code can't be changed once created** (`409 promo-id-fixed`), and `local-promo` is reserved.
- **Personalisation Hub Core schedules everything.** This app has no schedules any more: the Annual schedule on a promotion and
  the per-location Schedules section are gone, with their API (`…/templates/{templateId}/schedules`, now 404), the mock
  Personalisation Hub Core provider and its setting `PS_PH_CORE_SCHEDULES`, `docs/SCHEDULE-CONTRACT.md` and
  `docs/schedules.openapi.json`. A schedule stored earlier is never read or published.
- **A store user changes only their own local promos, business type and version of Morning and Afternoon**, held to it on the server
  (403 otherwise). Not shown to them any more: On your screens, Sales Promos, Closed, the day templates, templates head office adds, and
  the Active / Inactive switch on Morning and Afternoon. What a location had stored for them is kept and still plays; an
  administrator can change it.
- **Logging by hand and brand campaign management are retired (REQUIREMENTS.md item 47).** The PH Transaction API now monitors
  performance, so the app is about creating templates. Gone from the editor: Log an
  enquiry, Log a sale, Undo, tiles and counts, both Results tabs, records, streaks and confetti, Brand Campaigns, the
  Activity log and its Excel export, and the SKU, RRP and category inputs (the files
  `performance.js`, `results.js`, `brand-campaigns.js`, `hq-results.js`, `activity-log.js`, `celebrate.js` and
  `xlsx.js` are deleted).
- **The config API refuses new enquiries, sales, undos and brand campaign writes** with `410 retired`, on Firebase and
  AWS. Everything stored stays, with its read routes. SKUs, RRPs and categories already saved are kept and still accepted.
- **The Transaction API sender finishes its work and then stops by itself.** A sale logged before the upgrade and still
  waiting is sent, or recorded as failed with its reason after about a day, now also when no token is saved. Settings
  shows the Transaction API section only until none wait. See docs/DEPLOYMENT.md → "Retiring the Transaction API sender"
  before upgrading.
- **For Personalisation Hub's set-up**: rename the Retail Admin menu link from Promo Performance to Display Promotions
  (docs/PH-EMBED.md). The link's address does not change.
- **The launch pharmacies are the five stores that signed up.** Beaumaris Pharmacy (VIC-MP-001), Aspendale Pharmacy
  (VIC-MP-002, new), Edithvale Pharmacy (VIC-MP-003, new), Ocean Grove Terrace Pharmacy (now VIC-MP-004) and the test
  pharmacy (VIC-MP-005). The two launch pharmacies whose stores never signed up are gone from the seed, the mock data,
  the service library's offered-by codes, the tests and the docs; new pharmacies are added one at a time in the editor.
  Aspendale and Edithvale have their own branding, set like every pharmacy's (logo upload and colours, so a store's
  own branding replaces it in Settings): Aspendale deep ocean blue `#0e5a7a` and teal `#3fb8af`, Edithvale eucalyptus
  green `#2f6b4f` and warm gold `#e8b04a`, each with its white logo for the brand panel; the full-colour, reversed and
  icon-only artwork is in `pharmacy-screen/seed/fixtures/logos/`. Their copy is the master's, with tokens for every store
  detail. On an existing deployment the next seed run (`node pharmacy-screen/seed/seed.js`, `npm run seed:aws`, or the
  Firebase deploy) deletes the two pharmacies it made for those stores (with their copy, logo and screen config;
  pharmacies made by hand are never touched), moves Ocean Grove's record to VIC-MP-004 with its copy, device and
  settings, and adds Aspendale and Edithvale; Beaumaris and the test pharmacy are left exactly as they are. A run after
  that changes nothing (`pharmacy-screen/seed/seed.js`, `seed/fixtures/`, `fixtures/`).
- **Promo Performance history follows the store codes on that upgrade.** Promo Performance keeps its history by store
  code (the tap and undo events, the per-store counters and the sales still to publish), and the Activity log names
  each event after the pharmacy that has its code now, so reusing VIC-MP-002, VIC-MP-003 and VIC-MP-004 would have shown
  the removed stores' activity as Aspendale's and Ocean Grove's, and Ocean Grove's own as Edithvale's. Before any code is
  reused, the seed now deletes the two removed stores' history (their events, counters and unsent sales; nothing else
  is kept of a store that never signed up) and moves Ocean Grove's from VIC-MP-003 to VIC-MP-004 (events, counters,
  records and streak, and its unsent sales, which are then published under VIC-MP-004). Each step is audit-logged
  (`entity: promoPerformance`), and the move is recorded in `settings/seedStoreCodeMoves`, so a run that stopped
  part-way finishes it and a later run never moves Edithvale's or Aspendale's history. **Sales already published to
  the PH Transaction API keep the store_code they were sent with** (VIC-MP-003 for Ocean Grove's, VIC-MP-002 /
  VIC-MP-004 for the removed stores'): the API has no way to change or withdraw a sent transaction, so PH Core's
  matching of those sales is unchanged (`pharmacy-screen/seed/seed.js`, `mergeCounts` in
  `pharmacy-screen/config-api/src/promo-performance.js`).

### Fixed

- **Local promos: a new order or a switch made with no network stayed on the cards**, with **Plays first** on the wrong one, and
  the next change saved it as well. The cards now go back at once to what is saved, with the message, and a refused
  change is never part of a later one (`admin/js/own-templates.js`, REQUIREMENTS.md item 52).
- **Display Promotions and its Settings: info icons are easy to tap.** The icon beside the page title was 16 x 16 px to press and
  is now 44 x 44, looking the same, as are those under a location's preview and beside a local promo's Image. Business type and
  Logo help in Settings now opens on a tap; it only showed under a mouse before (REQUIREMENTS.md item 54).
- **`seed --reset` stopped with "Store code VIC-MP-004 is already used by …"** when VIC-MP-004 belonged to a pharmacy
  the seed did not make: Ocean Grove's move to it was refused with a warning, but `--reset` then still tried to give
  it that code. `--reset` now leaves Ocean Grove on its current code, with a warning, as a plain run does, and carries
  on (`pharmacy-screen/seed/seed.js`).
- **Download MP4 failed on every deployment with "this deployment's headless browser could not start".** The cloud
  worker (Firebase's `pharmacyScreenVideoWorker`, AWS's `VideoWorker`) loaded `@sparticuz/chromium`, an ES module,
  and called `executablePath()` on its namespace instead of on its default export, so Chromium was never started
  (the dev server and the tests use the machine's own Chromium, which is why they passed). The worker now starts the
  package's default export, and if Chromium reports a missing system library (`libnss3.so` and the like, possible
  off AWS Lambda) it is started once more with the package's own libraries. No setting or redeploy step changes:
  deploy as usual and Download MP4 works for every connected pharmacy
  (`pharmacy-screen/config-api/src/video/worker.js`).

### Removed

- **The Screen device ID field (REQUIREMENTS.md items 30 and 31)**, with its lookup, autofill and locked fields. Previews and
  Download MP4 use the pharmacy's own details instead: a preview shows a token for one that is not filled in, and Download MP4
  needs all of them, so **after this release it is off for a pharmacy until they are filled in.** Screens are not affected. A stored `device`
  and `phFields` are dropped the next time the pharmacy is saved. `409 no-device` is now `409 details-missing`.
- **Promo Performance → On your screens: the Today / This week / Totals to date switch.** The logging tab no longer
  has a period switch. A brand campaign card and a service or brand row show today's enquiries and sales (what Undo
  can take back); longer periods are on **Results**. `promo-totals` is unchanged (REQUIREMENTS.md items 34, 38 and 39;
  admin/js/performance.js).

### Added

- **Logged sales are published to the PH Transaction API.** Every sale staff log against a brand campaign, pharmacy
  brand or service is sent to the Personalisation Hub Transaction API (one `SALE` item: the SKU, quantity 1, totals
  0, the RRP when set, the store code and name, AUD, the tap time with the Sydney offset; `transaction_id` is the tap
  event's id), so PH Core can match it to campaign playback by SKU. Enquiries and sales with no SKU are not sent; an
  undo never sends a return. Sent right after the tap through a durable outbox, retried every 5 minutes with backoff
  when the API is down. New **Settings → Transaction API** (administrators): the address, the write-only token
  (envelope-encrypted with KMS, last 4 shown, audit-logged), **Test connection**, **Send pending now** and an
  off-by-default switch for voids (for when the API supports them). The Activity log gets a **Transaction API**
  column (Sent / Pending / Failed / Not sent, the reason in a tooltip). **Security model**: the config API now
  decrypts this token; on AWS its role may use the KMS key only for this token's encryption context. Deploy: the
  config API gets `PS_TOKEN_KMS_KEY` and `PS_TRANSACTION_API_DEFAULT_BASE_URL`, Firebase enables Cloud Scheduler for
  `pharmacyScreenTransactionOutbox`, AWS adds an EventBridge rule.
- **Brand Campaigns → Activity log.** A third tab on head office's Brand Campaigns page lists every enquiry, sale
  and undo error staff logged, across all pharmacies or one, newest first and 25 a page: Date, Time (Sydney), Store
  code, Pharmacy, Event, Brand or service, SKU, Category, Campaign or promotion and Logged by. Filter by pharmacy,
  date range (Today, Last 3 days, Last 7 days or a custom range of up to 92 days), event and campaign or promotion;
  the icon-only **Export to Excel** at the right of the filters downloads an .xlsx of every row for the filters.
  Administrators only (`GET /api/admin/promo-activity`).
- **SKU, optional RRP and category on brand campaigns, pharmacy brands and services.** Every brand and service
  staff can log against has exactly one SKU, so logged sales can be matched to campaign data. Brand campaigns get
  **SKU**, **RRP $ (optional)** and **Category** under the card's three dots, shown on the card as "SKU … · RRP $… ·
  Category" (the store's card shows the SKU). Each Sales Promos brand gets the same three fields in the editor
  (`brandDetails` in the sale copy, keyed by brand). Each library service has our own SKU, `PHS-` and a short code
  (`PHS-FLU-VACC`), made when it is added and kept when it is renamed; the seed gives the library its codes. The
  SKU shows on What your screens are promoting, the brand cards, the service picker and as a SKU column in both
  Results tables, and every tap stores the item's SKU, RRP and category as at the tap. A SKU is optional to save:
  an item without one shows "No SKU" and its sales are still logged (REQUIREMENTS.md item 42;
  config-api/src/sku.js).
- **Promo Performance celebrations, logging streak and records per promotion.** Every Log an enquiry / Log a sale
  tap floats a "+1" beside that row's counts and drops a short burst of confetti (about 2 s, never in the way of the
  next tap; nothing moves with reduced motion). A sale that beats a promotion's best day or best week (Monday to
  Sunday) shows a dismissible banner on On your screens ("New daily record for Morning!", once per record per day or
  week) with a bigger burst. Results has **Your records** under the chart: a tile per promotion (Brand campaigns,
  Sales Promos, Morning, Afternoon) with its best week, best day and a trophy for a record set this week, and the
  streak "Logged N days in a row" beside the heading. A service in both Morning and Afternoon counts towards Morning
  before 12:00 Sydney time and Afternoon after. Store users only; head office sees no records or streak. New
  `GET /api/admin/promo-records`; a tap's answer carries `records` and `streak`, and its event the promotion it counted
  towards (`group`) (REQUIREMENTS.md item 40; admin/js/celebrate.js; config-api/src/promo-performance.js).
- **Brand Campaigns: Brand campaigns and Results tabs.** Head office's Brand Campaigns page now has two tabs.
  **Brand campaigns** (the default) holds the editable cards as pharmacies see them and no numbers: the period
  switch, the tiles, the per-card Enquiries / Sales, the pharmacy drop-down, the Pharmacy services & brands table
  and the promotion-level history are gone from it. **Results** is the pharmacy Results tab for all pharmacies or
  one, chosen in a **Pharmacy** drop-down at the front of its controls: range, compare, Sales / Enquiries, the four
  tiles with ▲ / ▼ %, the chart, and a **Brands and services** table with a **Pharmacies** column ("3 of 5" across
  all pharmacies, the pharmacy's name when one is chosen), brand campaigns first, then brands, then services.
  `promo-series` rows carry `storeCount` (REQUIREMENTS.md item 41; admin/js/hq-results.js, admin/js/brand-campaigns.js).
- **Promo Performance: On your screens and Results tabs.** Promo Performance now has two tabs. **On your screens**
  (the default) is the logging page as before; the four tiles move to **Results**, which shows the tiles for Last 7 /
  14 / 28 days with ▲ / ▼ % against the previous period, a "Sales per day" / "Enquiries per day" line chart (Show:
  Brands and services, By promotion or Total; legend chips hide lines; dashed lines for the previous period) and a
  table of each brand or service this period against the last. New `GET /api/admin/promo-series` (per-day counts per
  item for a range and the previous one, Sydney days; a store user only their own store); the tap counters keep 56
  days by day instead of 14 (REQUIREMENTS.md item 39; admin/js/results.js; config-api/src/promo-performance.js).

### Fixed

- **Activity log heading and count line.** On Brand Campaigns → Activity log, "Showing N of M transactions" sat on
  top of the heading (a page-level margin pulled it up). The heading is now the standard section label (ALL CAPS,
  muted, like the Brand campaigns and Results tabs) and the count line follows the PH count line (text colour,
  numbers bold), 8px beneath it.
- **Brand campaign thumbnails take any photo.** The thumbnail upload refused every image that was not exactly
  330 × 400 px, so a real phone or stock photo never worked. The editor now accepts any image the browser can
  decode (PNG, JPEG, WebP, a GIF's first frame, HEIC/HEIF where the browser reads it, up to 20 MB), applies its
  orientation, centre-crops it to 330:400, resizes it to exactly 330 × 400 and uploads it as a JPEG; the card shows
  the crop at once and the picture can be dragged (or moved with the arrow keys) to choose what is kept. A format
  the browser can't decode says so plainly. The info tooltip now reads "Any photo. It's cropped to 330 × 400 px (the
  mobile store site / QR control banner ratio)." The API's exact-size check is unchanged; new tests send a real JPEG
  through the Cloud Functions, plain HTTP and API Gateway (base64) paths (admin/js/brand-campaigns.js,
  admin/test/brand-campaigns.e2e.mjs, config-api/test/promo-performance.test.js, aws/test/lambda.test.js).

### Added

- **Pharmacies mark their own promotions Active or Inactive.** On Promo Performance, "Your pharmacy promotions" lists
  the promotions the pharmacy says are running on its screens; a row's three dots → **Mark inactive** moves it to a
  collapsed **Inactive (N)** group below, where **Mark active** brings it back with its counts. The launch promotions
  start Active; a promotion an administrator adds later starts Inactive. The editor has the same **Active** switch
  on each promotion. On Brand Campaigns, the Pharmacy promotions table gains a **Status** column (Active / Inactive,
  "since <date>") and an **Active only** switch (on by default). Each change is audit-logged
  (`PUT /api/admin/pharmacies/{id}/promotions/{promotionId}/state`; a store user only for their own pharmacy).
  Nothing is read from or published to screens (REQUIREMENTS.md item 37).

### Changed

- **Undo last no longer deletes the tap.** The counters and records come down as before, but the tap stays in the
  log marked undone and an "undo" event referencing it is added, so mistakes per store can be counted. New taps also
  keep the sign-in's email and, for a brand campaign, its name.

- **An Active switch only on Sales Promos, Morning and Afternoon.** On Promo Performance, **Your promotions**
  (formerly "Promotions on your screens") lists every promotion by its own name in the editor's order, with no
  Inactive group: Sales Promos, Morning, Afternoon and any clone of them have an **Active / Inactive switch** on the
  row; Closed (it promotes nothing) and Seasonal (it plays by its season's dates) have none. Every row's three dots
  have only **Edit promotion**; Mark active / Mark inactive are gone, the switch replaces them. The editor's Active
  switch shows on the same promotions only, and the count line and Brand Campaigns' "N of N pharmacies have at least
  one active promotion" count only them (REQUIREMENTS.md item 37; admin/js/model.js `hasActiveSwitch`,
  admin/js/performance.js, admin/js/editor.js, admin/js/brand-campaigns.js).
- **Brands first in a pharmacy's own promoted items.** On Promo Performance, **What your screens are promoting** now
  lists every brand (from Sales Promos) above every service (from Morning, Afternoon and the like), each group in the
  order before. On Brand Campaigns, **Pharmacy services & brands** lists Brand rows before Service rows, then by sales
  as before, for one pharmacy, all pharmacies and Totals across pharmacies. Head office's brand campaigns stay at the
  top of Promo Performance (REQUIREMENTS.md item 38; admin/js/model.js, admin/js/brand-campaigns.js).
- **Enquiries and sales are logged against what a promotion promotes, not the promotion.** Promo Performance's
  "Your pharmacy promotions" is now two sections: **What your screens are promoting**, one row per service (from
  Morning, Afternoon and any promotion on the promotion-scenes template) and per brand (from Sales Promos) featured in
  the pharmacy's Active promotions, each once with "In: Morning, Afternoon", its counts, **Log an enquiry**, **Log a
  sale** and Undo under the three dots; and **Promotions on your screens**, the promotions with Mark active / Mark
  inactive and Edit promotion, without counts. A service or brand only an inactive promotion featured drops off and
  comes back with its counts. The Pharmacy tiles count services and brands. Taps are now
  `promoKind: brandCampaign | service | brand` with `itemId`, plus the item's `name` and `featuredIn` for a service or
  brand; a tap against a promotion (`own`) is refused, and the earlier promotion-level counts are read back as
  `legacyPromotion` history (brand campaign history is unchanged). Head office's **Pharmacy promotions** table becomes
  **Pharmacy services & brands** (Item, Type, Pharmacy, Featured in, Enquiries, Sales; Totals across pharmacies groups
  by item), with the old counts under **Logged against promotion (before services)** while any exist; the Status
  column and Active only switch go with the old table. HQ's Pharmacy tiles start from the new taps only. The admin
  page and the config API must be deployed together (REQUIREMENTS.md item 38; docs/DATA-CONTRACT.md → Promo
  Performance; config-api/src/promo-performance.js, admin/js/performance.js, admin/js/brand-campaigns.js,
  admin/js/model.js `promotedItems`).

- **No Log buttons on a pharmacy's own promotions.** Logging is never at promotion level: the Log enquiry / Log sale
  buttons and the Undo items are gone from "Your pharmacy promotions"; counts logged earlier stay on each row and in
  the totals. Brand campaigns are logged as before.

- **Everyone lands on the overview first.** Administrators opening the admin app land on **Brand Campaigns**, not
  the template editor; **Manage templates** (outlined teal, beside New Brand Campaign) opens the editor as before
  (master template and pharmacies), and **← Brand Campaigns** in the editor comes back. The editor's toolbar no
  longer has a Brand Campaigns button. An administrator's `admin/?store=<code>` link lands on that pharmacy's
  **Promo Performance**, as the store sees it, and Manage promotions opens that pharmacy in the editor. Store users
  are unchanged. The site root with a store code (`<site>?store=${StoreCode}`, the Experience URL in PH CTA
  Settings) keeps its query string through the redirect to `/admin/` (the AWS CloudFront router used to drop it) and
  lands on that store's Promo Performance; an unresolved `${StoreCode}` or an unknown store code shows "Pharmacy not
  found" rather than the editor.
- **Brand Campaigns, head office's page.** Administrators open **Brand Campaigns** from the editor's toolbar to
  manage the brand campaigns pharmacies see, exactly as they see them: each card is the store's own Promo
  Performance card (without the Log buttons) with its Enquiries and Sales beside it; the three dots open its fields
  (330 × 400 px thumbnail image or text thumbnail, brand, campaign, thumbnail label and headline), the card follows
  every keystroke and Done saves; **New Brand Campaign** and **Remove from pharmacies** (asks first). A Today / This
  week / Totals to date switch, four tiles (brand and pharmacy enquiries and sales), a pharmacy drop-down (All
  pharmacies or one) that filters everything, and a view-only **Pharmacy promotions** table sorted by sales. No
  status, schedule, screens or enquiry-to-sale rate. Container-query layout for HQ Admin's frame with its sidebar
  open and on tablets (admin/js/brand-campaigns.js, admin/test/brand-campaigns.e2e.mjs). The config API's
  `promo-totals` takes `byStore=1` for each store's own rows with activity to date.

- **Promo Performance, the store user's landing page.** A store user opening the editor from Retail Admin (whose
  link is now named **Promo Performance**, formerly Display Promotions: docs/PH-EMBED.md) lands on Promo
  Performance: a Today / This week / Totals to date switch; four tiles (Brand enquiries logged, Brand-driven sales,
  Pharmacy enquiries logged, Pharmacy-driven sales, the last two for this store's own promotions only); head
  office's **brand campaigns** first, each exactly as set (thumbnail, brand, campaign line, "Managed by head
  office"; no status or dates), with its counts, large **Log an enquiry** and **Log a sale** buttons and a menu to
  undo the last enquiry or sale; then the pharmacy's own promotions in a compact list with Log enquiry, Log sale and
  a menu to undo or **Edit promotion**. **Manage promotions** opens the promotion editor unchanged, and
  **← Promo Performance** comes back. One tap is one event; Undo is greyed out with nothing logged today. Laid out
  with container queries, so it fits the Retail Admin frame with the sidebar collapsed or expanded, on tablet and
  phone, with touch targets of at least 44 px (admin/js/performance.js, admin/test/promo-performance.e2e.mjs). An
  administrator's `admin/?store=` link still opens the editor directly. The dev server has a `dev-store` token
  (a VIC-MP-003 store user) to try it.
- **Promo Performance back end: brand campaigns and enquiry and sale taps.** The config API now keeps head
  office's brand campaigns (brand, campaign line, text thumbnail label and headline, an optional 330 × 400 px
  thumbnail image, sort order; HQ writes, store users read) and the taps pharmacy staff log against a brand campaign
  or one of the pharmacy's own promotions: log an enquiry or a sale, undo the last one today, and read totals per
  promotion for Today, This week and Totals to date (Australia/Sydney days) for one store or all. A store user is
  held to their own store on the server. New endpoints `/api/admin/brand-campaigns…`, `/api/admin/promo-taps`,
  `/api/admin/promo-taps/undo` and `/api/admin/promo-totals` (config-api/README.md → API; docs/DATA-CONTRACT.md →
  Promo Performance), on Firebase and AWS alike. No screen or editor change yet.
- **In-store wording for landscape Morning and Afternoon.** Landscape screens are inside the pharmacy, so in
  landscape the promotion scenes play landscape wording that never asks the viewer to walk in: intro "Our services"
  / "Speak to your pharmacist", close "Speak to your pharmacist" / "We're here to help" / "Ask us about any of these
  services", and service lines such as "Ask us this morning", "Talk to us today", "Ask us to book". Portrait plays
  exactly what it did. The copy can now differ by orientation: optional `landscape` overrides beside the copy they
  replace (`content.landscape`, `slots[i].landscape`, `close.landscape`), each falling back to the shared copy when
  empty, inherited with their master section (docs/DATA-CONTRACT.md §4). The editor's Portrait/Landscape tabs choose
  which wording its copy fields edit, and the preview and Download MP4 follow. Defaults, seed data, fixtures and the
  service library carry the wording; re-running the seed adds it to seeded content still on the fixture copy,
  leaving edited copy and every portrait line alone. Sales Promos, Seasonal and Closed are unchanged.
- **Special opening hours on the screen (Christmas, New Year, Australia Day).** The proxy passes a store's special
  hours through from Personalisation Hub as `store_info.special_hours[]` (`name`, `date`, `open`, `open_time`,
  `close_time`; checked strictly, `[]` when PH sends none; docs/DATA-CONTRACT.md). The "Open today" bar and
  `${OpenTime}` / `${CloseTime}` on every template use them for their dates in the store's time zone (`js/hours.js`
  `storeStateOn`). The opening hours template (Closed) lists the nearest 6 upcoming special dates (90 days ahead at
  most) under the weekly hours, in place of "Public Holidays: Please call to confirm" and its default headline, and
  its card shrinks to fit (`fitCard`, covered by the copy-fit audit). A store with none looks exactly as before.
  `date=` now also sets the date the special hours are read for (with `now=`, the weekday comes from the date). The
  mock data gives Beaumaris (`DEVICE-VIC-MP-001`) the special hours PH holds for it. The editor's preview plays
  exactly what the screen plays (the same headlines, the default "Public Holidays" one left out while special hours
  are listed), and its "Open today bar in the preview" tabs pick a time on the real dates, so a closed special day is
  never previewed as open (`nowInStateOn`). The screen reads its time and date from one instant, so the bar cannot
  jump a week at the stroke of midnight.

### Changed

- **The opening hours template's badge follows the store's state.** The "Opening hours" card on the Closed
  promotion read "CLOSED NOW" at any time, so a store that was open showed as closed. It now reads "OPEN NOW" while
  open, "CLOSING SOON" in the last 30 minutes and "CLOSED NOW" before opening and after closing, from the store's
  clock in `store_timezone` (special hours included), and changes on the minute with the "Open today" bar
  (`js/render.js` `hoursBadge`). The pharmacy's own headlines are unchanged.
- **A `store_timezone` that is not an IANA zone no longer uses the player's clock.** "AEST", "AEDT",
  "AUS Eastern Standard Time", "(UTC+10:00) Canberra, Melbourne, Sydney", "+10:00" and the like are read as the
  Australian zone they name (`js/hours.js` `tzOf`); anything empty or unrecognisable is `Australia/Melbourne`
  (Sydney's time too). Before, such a value made the screen use the player's own clock, which on a player kept in
  UTC showed the store closed through its open hours.

- **Sales Promos: Personalisation Hub owns scheduling; the end date is wording only.** `promo=sale` now always
  plays the Sales Promos template, before, on and after its end date, at any hour. Removed: the after-end-date
  switch to Morning (before 12:00) or Afternoon (from 12:00) in `resolvePromotion()`, `endedSale` in
  `window.pharmacyScreen.info` and the sale check in the player's minute tick; `date=` no longer affects Sales
  Promos. In the editor the "Sale has ended" tab chip and notice are gone; a date already over shows only the hint
  "This date has passed. The screen still plays whenever Personalisation Hub schedules it." under the date field.
  Personalisation Hub schedules every promotion except Seasonal, whose seasons keep their own dates.

### Added

- **Values from Personalisation Hub are not editable once the Screen device ID is verified.** Settings → Pharmacy
  details: after a verified device ID, the pharmacy name and store code take Personalisation Hub's, and the inputs
  for every value Personalisation Hub supplies leave Settings, the add-pharmacy flow and the Tokens editor: name,
  store code, `${StoreCode}`, `${Suburb}`, `${State}`, `${Phone}` and the logo upload, each only when PH returns a
  value (Beaumaris has no `logo_url`, so its logo stays editable). PH's values show as one read-only line under the
  device ID ("Beaumaris Pharmacy · VIC-MP-001 · Beaumaris 3193") above the store details, each marked with the token
  it fills. A value typed earlier for those tokens is dropped, so previews and screens show PH's. The pharmacy
  record keeps `phFields` (the values PH supplies) with its device, and the config API keeps them: a save with
  another name, store code or suburb keeps PH's, a logo upload is refused (409 `managed-in-personalisation-hub`)
  when the logo is PH's. Clearing the device ID brings every input back. The **Use Personalisation Hub's** offers
  and the "Filled in from Personalisation Hub" line are gone (PH's value is now simply taken).
- **Screen device ID fills in the pharmacy and gives the preview live data.** Settings → Pharmacy details: the
  Screen device ID is now the first field, full width, with a help line. Pasting an ID (or Enter / leaving the
  field; **Check** reads it again) reads the device's store data through the PH API proxy and shows it under the
  field (store name, code, address, phone, timezone, today's hours, logo; "Live from Personalisation Hub", read
  time), fills an empty pharmacy name and store code, and offers **Use Personalisation Hub's** where a typed name or
  a hand-set `${Suburb}` differs. It is saved only when the store is this pharmacy's: another store's device ("This
  device belongs to … not this pharmacy"), a malformed or unknown ID, PH unreachable or not set up each get their
  own message and save nothing. A pharmacy without an ID is prompted and marked "· no screen device ID" in the
  pharmacy lists; Add pharmacy starts from the device ID. Every preview of a pharmacy with an ID (every promotion,
  both orientations, the pharmacy view too) now uses its store's live opening hours, suburb, store name and logo
  through the screen's own `storeModel()`, and the pill reads **Live opening hours** (tooltip: for which store,
  read when); otherwise **Sample opening hours**, whose tooltip now says to add the device ID. Read when a pharmacy
  is picked and on Check; nothing polls. Opening hours, suburb and logo are never copied into the pharmacy. The
  master template keeps sample data. Settings' pharmacy bar no longer runs past its card at 390px. Dev server: mock
  devices `DEVICE-VIC-MP-006` and the test site's Beaumaris device.
- **Download MP4 (Android 12 signage format).** Under the editor's preview, at the end of the Play/Pause row:
  an MP4 of the promotion on the preview, for the selected pharmacy and orientation, made on the server from the
  real screen page stepped frame by frame at 25 fps (headless Chromium and ffmpeg) in the format the Android 12 DMP
  players play: H.264 Main 4.0, yuv420p, 25 fps CFR, timescale 12800, a keyframe every 2 s, no audio track, BT.709
  limited range, CRF 18 capped at 6 Mbit/s, no SEI, `mp42`, faststart, no metadata (README.md → "Download MP4").
  File name `<pharmacy>-<promotion>-<portrait|landscape>-<seconds>s_android.mp4`. The video shows the pharmacy's
  own store name and opening hours from Personalisation Hub, read with its new optional **Screen device ID**
  (Settings → Pharmacy details; `device` on the pharmacy record, never published to screens); without one, or for
  the master template, the button is disabled with a tooltip. Waiting edits are saved first. One render at a time
  per deployment (`429` otherwise), loops up to 120 s, admin only: `POST /api/admin/videos`,
  `GET /api/admin/videos/{id}`. Firebase: the Cloud Tasks queue function `pharmacyScreenVideoWorker` (the deploy
  enables the Cloud Tasks and IAM Credentials APIs, grants the functions' service account Cloud Tasks Enqueuer and
  Token Creator on itself, and sets a one-day lifecycle rule on the media bucket's `exports/`; the link is a one-hour
  V4 signed URL; `PS_SCREEN_PAGE_URL` in `.env.rob-ph-demos`). AWS: the `VideoWorker` Lambda (x86_64), staged on its own by `npm run deploy:aws`.
  Screen page: `capture=1` (the video's frame capture) and `occasion=<id>` (play one season whatever the date).
  The editor stops waiting with a plain message on a refused poll (4xx), after 8 failed polls in a row, or after
  20 minutes. ffmpeg is started before the browser, so an ffmpeg (or Chromium) that cannot start fails the job at
  once with a plain message and frees the one-render slot, and ffmpeg exiting mid-render fails the frame being
  written instead of hanging; the reason is logged and kept on the job (`errorDetail`). `npm run test:e2e` gets
  ffmpeg/ffprobe from the `PATH` or installs the npm builds (`tools/ffmpeg-bin.mjs --ensure`), so it runs on the CI
  runner, and `video.test.mjs` fails at once with "ffmpeg/ffprobe not found" when it has none.
  `REQUIREMENTS.md` is now a repo file (copied byte for byte from the board's Requirements): item 1 says
  an MP4 is only an optional export, and item 29 is Download MP4.
  In a preview column under 310px Play/Pause now shows as its icon (was under 270px), so the row still fits on one
  line with the new button.
- **Sales Promos (`promo=sale`), the first promotion tab.** A new default promotion on its own built-in template
  (Sales promo, `builtin-sale`), reproducing the Big Brand Sale video drawn live in each pharmacy's own colours and
  logo: scene 1 "the brands" (headline in the brand panel, 1-6 brand cards popping in, caption; 3.5 s), a 0.65 s
  transition in which the brand colour fills the screen, and scene 2 "the offer" (rays, "UP TO", the value counting
  up from 0, "OFF", the pulsing "SALE FINISHES" panel, the brand list; 5.85 s): a 10 s loop, playback duration
  11 s, portrait and landscape, transform and opacity animation only, still under reduced motion. The footer band
  shows the sale. Each pharmacy edits its own copy (administrators any pharmacy, a store user their own): the
  headline, the brands (add, remove, reorder), the offer lead-in, value (1-99) and suffix, caption line 1, the end
  date with a date picker (its wording, weekday included, is worked out from it and feeds caption line 2, the panel
  and the footer), the panel label, the scene seconds (administrators) and, optionally, the footer text. Copy is
  stored as `content[<promotion id>].sale` and checked by the config API; a pharmacy that has not edited it plays
  the promotion's master (the Big Brand Sale). The end date is wording only (see Changed). Like Morning it has no promotion
  settings; the config API refuses deleting it or changing its promo ID or template, and the sale template is
  reserved for it. Tabs now read Sales Promos, Morning, Afternoon, Closed, Seasonal. On an upgrade, re-running the
  seed adds it and changes nothing else.
- **Last-frame hold checked for every campaign, portrait and landscape.** `pharmacy-screen/test/ui/hold-every-campaign.test.mjs`
  plays Morning, Afternoon, Closed, the custom-template demo and Seasonal (the Fallback and each of the six seasons)
  in both orientations and checks each one stays on its last scene or beat, fully drawn and not black, after it has
  played; the test checklist gains I2a for the same check on a PH player. No change to playback.
- **Fallback promotion, and "Currently active promotion" in place of the Season drop-down.** Outside every season's
  dates the Seasonal promotion (`promo=occasions`) now plays a **Fallback**: the pharmacy's own brand colours fill the
  screen, "Thank you, ${Suburb}" slides up (0–2 s), "for supporting your local pharmacy" comes in beneath (2–5 s),
  then the logo and pharmacy name settle in at the bottom with a gentle scale and shimmer (5–7 s); exactly 7 s
  (playback duration 8 s), copy editable per pharmacy. Seasons still start and end by themselves on their dates;
  the screen is never empty. The old **Season** drop-down (which season played outside every season's dates) is
  now **Currently active promotion**: it opens on what this pharmacy's screens play today (Fallback, or a season),
  lists the Fallback and every season, and picking one only previews it. **Activate on display** puts it on the
  pharmacy's screens now, as a one-off (`content[<promotion id>].activation = {occasion, until}`): it ends on that
  season's scheduled end date and does not carry into next year. A pharmacy's own dates in the Dates card stay its
  schedule every year. The config API publishes the Seasonal promotion's template as the Fallback (the old
  `content.season` is kept but no longer published). Which pharmacies show promotions at all is the campaign's
  store segment targeting in Personalisation Hub ([docs/DATA-CONTRACT.md](docs/DATA-CONTRACT.md)).

### Changed

- **The test environment's deploy runs the seed.** `deploy-pharmacy-screen.yml` now runs
  `node pharmacy-screen/seed/seed.js --project rob-ph-demos` (never `--reset`) after the deploy, so a default
  promotion a release adds gets its record, and its editor tab, without a manual step. Sales Promos shipped on
  26 Nov 2026 with no tab on the test site because the seed had not been run.

- **+ Add token on every copy field, and the tokens each field uses shown under it.** Every field that takes copy,
  in the admin view and the pharmacy view, now has **+ Add token** on its label row, not just the headlines: the
  accent lines, Line 1 / Line 2 (greeting, each promotion, walk-in close), the service chip labels and the seasonal
  Small line above / Line below. The menu is the same (Store name, Suburb, Store code, State, Phone number) and
  inserts the token at the cursor. Under each copy field, its `${…}` tokens are shown as chips, updated as you type,
  including a token the menu does not offer (one set by hand in Settings → Tokens, e.g. `${Website}`). Editor only;
  the screen already filled tokens in every one of these fields.
- **+ Add token: Languages spoken and Localised copy removed.** The menu above every headline field now lists the
  store's data only: Store name, Suburb, Store code, State and Phone number. Copy that already uses
  `${LanguagesSpoken}` or `${LocalisedCopy}` still shows a value set for it in Settings → Tokens.
- **+ Add token: Brand name and Website removed, and no "From Personalisation Hub" line.** The menu above every
  headline field now lists Store name, Suburb, Store code, State, Phone number, Languages spoken by store staff and
  Localised copy. The store-data entries no longer carry the "From Personalisation Hub" sub-line (all of a user's
  data comes from there). A value already set for `${BrandName}` or `${Website}` in Settings → Tokens still fills
  copy that uses it. Settings → Tokens' placeholders for the store's data now read "… from store details" (e.g.
  "Suburb from store details") instead of "… from Personalisation Hub".

### Fixed

- **Christmas (landscape): the lights flash on the tree, not beside it.** The landscape sparkles were scattered in
  two columns (x 19–30% and 70–85%), so most flashed on the wall and shelves beside the tree. They now sit on the
  photo's own visible bulbs plus fill points across the branches (98 lights, all inside the tree's silhouette), and
  are drawn inside the photo layer so they drift with it and stay on the tree for the whole playback. Same sizes,
  rotation and flicker; portrait unchanged; every pharmacy and the master template (built-in design,
  `pharmacy-screen/js/occasions.js`).
- **Fallback: the pharmacy's logo now looks exactly as it does in Morning and Afternoon.** The Fallback already
  used the same uploaded logo, but drew it on a white tile with padding and a shadow, which washed out logos made
  for the brand colour (white lettering) so they no longer read as the same logo. It is now drawn as it is, straight
  on the pharmacy's brand colour, the way the other campaigns show it (`.occ-thankyou .lg img` in
  `pharmacy-screen/js/occasions.js`).
- **Seasonal: Currently active promotion is readable, and Activate on display reaches every screen.** In Retail
  Admin the drop-down was squashed to a sliver beside Activate on display, so what was selected could not be seen;
  it now has the row to itself and keeps one width (Activate on display goes below it on a narrow screen), in the
  HQ Admin pharmacy view too. The published Seasonal template is now the activated season while an activation runs
  (the Fallback otherwise), so a screen still on the player from before Activate on display plays the activated
  season instead of the Fallback. The editor works out what is on display, and how long an activation runs, from
  the store's date rather than the browser's.
- **Preview: "Sample opening hours" is under the preview, beside Pause.** The label and its info tooltip have moved
  from their own row above the preview to the controls row under it, directly to the right of the Pause button, and
  nothing about them shows above the preview any more. The label still always shows in full (at phone width too): the
  scene time ("1.1s / 11.0s · 5 scenes") now has its own line under the scene bar, so Pause and the label always fit
  one row (in a preview column under 270px wide, Play/Pause shows as its icon alone). The tooltip's wording is
  unchanged; it now opens above the row. The preview screen is 10px taller, so the whole preview takes the same height
  as before ([docs/USER-GUIDE.md](docs/USER-GUIDE.md)).
- **A real functions failure no longer looks like the cleanup-policy warning in the Firebase deploy.** The
  "Deploy the functions" step used to end in an error on every CI run ("Functions successfully deployed but could
  not set up cleanup policy": the CI account may not set it) and was ignored either way. Now only that exact
  message is passed, with a warning naming the owner's one-time command; any other functions error stops the
  deploy before Hosting, so the site keeps the functions it had. The cleanup policy is a setup step (the owner's
  run), no longer tried by CI. The step that deleted the functions from `us-central1` is gone: the deploy never
  deletes a function, and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) records the order for any future region move
  (create, publish Hosting, check the API, then delete, as separate deploys). A test confirms the API check fails
  on Hosting's HTML 404, as on the first deploy of 23 Nov 2026.

### Fixed

- **The Firebase deploy can no longer leave the site without its API.** On 23 Nov 2026 the move to Sydney deleted
  the functions in `us-central1`, creating one of them in `australia-southeast1` failed, and a re-run then stopped
  on a missing image cleanup policy before Hosting was published, so every `/api` route answered "Page not found"
  while the workflow had reported success. The deploy now sets the cleanup policy in CI too, deploys the functions
  and then Hosting as separate steps (an error from the first no longer stops the second), and ends by checking
  that the site's config API and PH API proxy answer; if they do not, the deploy fails
  (`scripts/deploy.mjs` → `checkApi`).

### Fixed

- **Copy experience URL works when the editor is shown in Personalisation Hub.** PH's content frame is not given
  clipboard access, so the button always said "Copy failed, select it from the tooltip" there (in both
  orientations), and the hover tooltip could not be selected from. It now falls back to the browser's copy command,
  which works in the frame; if the browser refuses that too, the URL is shown selected in a read-only field under the
  button ("Press Ctrl+C to copy the URL below"). A test copies every promotion (Morning, Afternoon, Closed, and
  Seasonal in each of its seasons) in both orientations from the framed editor and checks the URL.

### Security

- **Content-Security-Policy on the screen and the editor, report-only first.** Both deployments send
  `Content-Security-Policy-Report-Only` (`aws/infra/csp.js`; the same in `firebase.json`): the screen may load
  scripts, styles and fonts from its own origin only and connect only to it; the editor also Google Fonts and its
  sign-in (Firebase Auth, or the OIDC token endpoint on AWS). Violations go to the new `POST /api/csp-report`, which
  logs one short line each. Enforce it after a week without reports ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) →
  "Content-Security-Policy").
- **Public endpoints are harder to abuse.** The screen read (`/api/screens/**`) has a per-client limit (600 a minute,
  about 150 screens behind one shared address; `429` past it). The Location API proxy keeps "not registered" answers in their own small cache, so made-up device
  ids no longer push real devices' fallbacks out, and an address past 30 "not found" answers a minute gets `429` for
  unknown devices while real ones keep refreshing; the slot is taken when the lookup starts, so ids sent all at once
  are held to the same limit.
- **AWS: the API answers only through CloudFront, and the origin secret is read by reference.** Both functions
  refuse a request without CloudFront's `x-origin-verify` value (`403`). They get the secret's ARN
  (`PS_ORIGIN_VERIFY_SECRET_ARN`) and read it at run time; the value is no longer in a function's environment. With
  `--vpc-endpoints` a Secrets Manager endpoint is added. The screen read sees the viewer's address (not CloudFront's)
  for its limit.
- **AWS: the PH API allowed hosts can be set at deploy time.** `--ph-api-allowed-hosts` passes
  `PH_API_ALLOWED_HOSTS` to `PhApi` (before, an AWS install could only save base URLs on the host of
  `--ph-api-base-url`, so a second or failover PH server was refused). It must include that host, and `*` is not
  accepted; unset, nothing changes.

### Changed

- **`${StoreName}` comes from the Location API.** The screen fills `${StoreName}` (Christmas and New Year's
  sign-offs, the logo's alt text, custom templates) with `store_location.store_name` that Personalisation Hub's
  Location API returns for the screen's device, instead of the Pharmacy name typed in the editor, which may not be
  the store's name or may be a placeholder. The Pharmacy name is used only when the API has no store name
  (`storeModel()` in `pharmacy-screen/js/render.js`).
- **The Firebase functions run in Sydney (`australia-southeast1`)**, next to the stores, instead of `us-central1`;
  the deploy removes the old copies. No instance is kept warm yet (`PS_MIN_INSTANCES` / `PH_MIN_INSTANCES`, default
  0): that is a monthly cost and the owner's call ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) → "Regions and warm
  instances").

- **Players download only what changed after a deploy, and the first load is lighter.** The deploy now publishes
  every script and stylesheet under a name made from its content (`assets/`, kept by the browser and the CDN for a
  year) and writes the fonts and the Christmas photo out as their own files; only `pharmacy-screen.html` and `sw.js`
  are re-checked. After a deploy a player's service worker keeps every unchanged file and downloads the rest (a
  one-line change to the player script: `sw.js`, the page and that script), instead of the whole 1.5 MB screen. A
  player without the service worker no longer revalidates its scripts, stylesheets and fonts on every load. The
  page waits on about 14 KB of stylesheets instead of 1.5 MB: the Seasonal fonts and photo load only when a
  Seasonal promotion plays (and are still kept for offline), Roboto moved to the debug panel's stylesheet, the icon
  font holds only the icons the editor offers (about 280 KB instead of 430 KB), and the player's modules are
  preloaded. A scene's fitted copy is remembered, so the loop does not re-measure it on every pass. On AWS the
  stack uploads `assets/` first with the long cache and keeps earlier builds' files
  ([pharmacy-screen/README.md](pharmacy-screen/README.md) → "Kept on the device", "First load").

- **A promotion plays once, then holds its last scene.** On a player a promotion plays inside a rotation of
  campaigns: it now plays through once and stays on its last scene (Seasonal: its last beat), fully drawn, until
  the next campaign loads, instead of starting again from the first scene. The held scene still follows the
  store's clock and new data. It plays from the start again when the page is loaded or shown again, or a season
  changes at midnight. `loop=1` on the screen URL keeps the old behaviour (loop forever) for a screen that shows one
  campaign only ([docs/CONFIGURATION.md](docs/CONFIGURATION.md) → "Query parameters"). The editor's preview still
  loops.
- **Seeded seasons play on a 7-second loop.** The launch data now carries the seconds on screen set on the live
  master for every season's beats: Christmas 3 + 4, New Year's 2 + 2 + 3, Australia Day 2 + 2 + 3, Valentine's Day
  3 + 2 + 2, Easter 2 + 3 + 2, Anzac Day 3 + 2 + 2. A fresh install shows **Loop 7s** and a playback duration of
  **8 s** for every season (was 12 s and 13 s); the mock data (`mockapi=1`) matches. Re-running the seed gives these
  seconds to a season the seed made that has none on any beat, and leaves a season whose seconds someone set in the
  editor as it is. A beat with no seconds still takes its share of the design's 12 s loop
  ([pharmacy-screen/seed/README.md](pharmacy-screen/seed/README.md)).
- **Seasonal content is each pharmacy's own; the master never reaches a live store.** Before, the Season drop-down
  was the promotion's template, shared by every pharmacy, and every pharmacy inherited the master's seasonal copy,
  dates and timings live, so an edit to the master changed every screen at once. Now each pharmacy has its own
  season (which one plays outside every season's dates), and its own copy, dates and timings for every season. The
  Season drop-down and the Dates card save to the pharmacy on screen, in the admin view and the pharmacy view, and
  only that pharmacy's screens follow. The master is where a new pharmacy starts, and what a pharmacy gets when it
  chooses **Copy from master** for the season on screen; nothing else brings a master change to a store. Existing
  pharmacies keep exactly what they played: the server gives each one its own copy before any change to the master
  is applied (`config-api/src/seasonal.js`). Restore to default leaves seasonal content alone. Morning, Afternoon
  and Closed inherit from the master as before ([docs/USER-GUIDE.md](docs/USER-GUIDE.md) → "Seasonal").

- **Edits reach screens sooner, with less traffic.** A running screen now checks its published config every 15 s
  (was 60 s) and the config API answers `304` with no body while nothing changed (`ETag`); the CDN holds the config
  5 s (was 15 s). An edit in the editor is on screen within about 20 s (was up to 76 s). Store data from PH's
  Location API is checked every 20 s (was 30 s), so changed hours show within about 35 s. A screen also checks at
  once when its page is shown again or its network returns, and writes its last good copy to storage only when it
  changed ([docs/CONFIGURATION.md](docs/CONFIGURATION.md) → "Fixed behaviour").
- **Images on the player.** Our own logos and backgrounds (content-hashed URLs) are downloaded once and never
  asked for again. A logo URL that comes from PH, which can be replaced in place, is shown from the player's copy
  and re-checked in the background, so a replaced logo shows on the next play. A failed image download is no longer
  kept, and the screen asks the browser to keep its storage (`navigator.storage.persist`).

### Security

- **Template HTML cannot run script.** Template markup is cleaned in the page before it is shown on a screen or in
  the editor preview (event handlers, script URLs and elements that load or run something are removed), and the
  config API's check now reads tags the way a browser does: `<img title=">" onerror=…>` was accepted before.
- **The PH API token can only be sent to allowed hosts.** Base URLs saved in Admin → Settings must be on a host in
  `PH_API_ALLOWED_HOSTS` (default: the host of `PH_API_DEFAULT_BASE_URL`), so a stolen administrator session cannot
  point the token at another server.
- **Published screen configs can no longer be listed** through Firestore (one store's config can still be read),
  and every Hosting response carries `X-Content-Type-Options`, `Referrer-Policy` and `Permissions-Policy`.

### Added

- **Sign-in from Personalisation Hub; no separate login.** Embedded in HQ Admin (Pharmacy Promos) or Retail
  Admin (Display Promotions), the editor uses the PH session of the person looking at it: the PH page hands the
  session to the editor's frame, the server checks it with PH and issues a short editor session
  ([docs/PH-EMBED.md](docs/PH-EMBED.md)). An HQ Admin user is an administrator. A Retail Admin user sees and edits
  only their own store's promotions and **Restore to default**; this is enforced by the server, and a store code
  in the URL that is not theirs shows "Access denied". The editor can only be framed by PH. `PS_ADMIN_AUTH`
  chooses `ph`, `ph+firebase` (the changeover default) or `firebase`
  ([docs/CONFIGURATION.md](docs/CONFIGURATION.md)). **The PH pages must send the session for this to take
  effect** (the snippet is in docs/PH-EMBED.md); until they do, `ph+firebase` keeps the previous sign-in.

- **Season drop-down shows each season's dates.** On the Seasonal promotion, every line of the **Season**
  drop-down has the season's start and end dates in brackets after its name, for example
  "Christmas (15 Dec – 27 Dec)" and "New Year's (28 Dec – 5 Jan)"; a one-day season shows one date
  ("Australia Day (26 Jan)") and Easter shows this year's Good Friday to Easter Monday. In the admin editor and
  the pharmacy view (`admin/?store=<code>`). The dates are the ones in each season's **Dates** card, so the
  drop-down changes as soon as a date is changed ([docs/USER-GUIDE.md](docs/USER-GUIDE.md) → "Seasonal").
- **Master template preview shows its tokens as written.** In Promo preview → **Master template**, the preview
  prints `${Suburb}`, `${StoreName}` and `${Phone}` as typed ("Good morning, ${Suburb}", "Serving ${Suburb}",
  "Phone ${Phone}", "from the whole ${StoreName} team") instead of blanking them, so it is clear the master's copy
  carries a token. `${CloseTime}` / `${OpenTime}` keep the sample times. Preview only: a pharmacy's preview and the
  screens are unchanged ([docs/USER-GUIDE.md](docs/USER-GUIDE.md) → "Master template").
- **Editor: + Add token above every headline field.** Each headline (every promotion's scenes, the opening hours
  headlines, the seasonal beats' main lines) and each Open today bar message has **+ Add token** on its label row,
  as in PH's HQ Admin. It lists Store name, Suburb, Brand name, Store code, State, Phone number, Website, Languages
  spoken by store staff and Localised copy, and inserts the chosen `${Token}` at the cursor. New store-data tokens
  `${State}` (`store_info.address_info.state`) and `${StoreCode}` (`store_location.store_code`) work in copy and
  template HTML and can be overridden in Settings → Tokens like `${Suburb}` and `${Phone}`; Brand name, Website,
  Languages spoken and Localised copy (`${BrandName}`, `${Website}`, `${LanguagesSpoken}`, `${LocalisedCopy}`) show
  the pharmacy's value from Settings → Tokens ([docs/DATA-CONTRACT.md](docs/DATA-CONTRACT.md) → "3. Template tokens").
- **Seasonal dates show as a yearly schedule in both views.** A season's **Dates** card header reads **Every
  year: <start> to <end>** (for example "Every year: 15 Dec to 27 Dec") in the admin editor and in the pharmacy
  view (`admin/?store=<code>`). The pharmacy view now shows the Dates card, read-only: Starts and Ends as plain
  read-only fields, no pickers (an administrator still sets the dates in the full editor). Easter shows this
  year's Good Friday to Easter Monday.
- **Editor: Schedule on new and existing promotions.** New promotion has a **Schedule** drop-down, **No schedule**
  by default; **Annual** shows a start and an end date (day and month, inclusive) that repeat every year. The same
  Schedule shows under an existing promotion's promo ID and template (not on Seasonal, whose seasons keep their
  Dates card). The config API stores and validates it (`schedule`, `"MM-DD"`) and publishes it in the screen
  config; Personalisation Hub Core still decides when a campaign plays ([docs/DATA-CONTRACT.md](docs/DATA-CONTRACT.md)).
- **Editor: see each "Open today" bar message in the preview.** Under Footer: Open today bar, "Open today bar in
  the preview" has tabs for Store's time, While open, Last 30 minutes, Before opening and After closing; the
  preview's bar shows the chosen message and that message is marked "In preview". It works while the bar is
  inherited from the master, and clicking into a message shows it. Preview only: screens still follow the store's
  clock ([docs/USER-GUIDE.md](docs/USER-GUIDE.md) → "Copy tips").
- **Occasions is now Seasonal, and it switches by date.** The fourth default promotion, its tab, its drop-down
  (now **Season**) and every label in the editor and the docs say Seasonal instead of Occasions; its promo ID stays
  `occasions`, so existing campaign URLs keep working. Each season has start and end dates, the same every year:
  Christmas 15–27 December, New Year's 28 December–5 January, Australia Day 26 January, Valentine's Day 14
  February, Easter Good Friday to Easter Monday (worked out for each year) and Anzac Day 25 April. The screen plays
  the season whose dates hold today in the store's time zone and moves to the next one by itself at midnight, so
  nobody has to change the drop-down; outside every season's dates it plays the season picked in the drop-down.
  An administrator can change a season's dates in the editor (**Dates** card above the beats; saved with the
  season's copy as `content.occasions.<season>.from` / `.to`, `MM-DD`, inherited from the master template like
  the copy). The pharmacy view shows the dates read-only (see the entry above). The seed renames its default promotion still called
  Occasions, and the editor shows it as Seasonal until then. New testing parameter `date=YYYY-MM-DD`.

- **Pharmacy view: `admin/?store=<store code>` (or `?storeCode=`) opens the editor locked to that pharmacy.** The
  same editor and preview as the admin view, labelled "Pharmacy view · <store code>", with everything that is the
  pharmacy's own editable (inherited sections made its own, promotions added from the service library or blank,
  details, tokens and branding). Shared promotion settings and templates are read-only; the master template,
  the other pharmacies and the PH API settings are hidden. Sign-in still needs the admin role
  ([docs/USER-GUIDE.md](docs/USER-GUIDE.md) → "Pharmacy view", [docs/CONFIGURATION.md](docs/CONFIGURATION.md) →
  "Admin page").
- **Settings → Tokens: set any token's value by hand, per pharmacy.** Settings lists every `${…}` token the
  pharmacy's promotions and templates use (the master template's inherited sections included), with the
  promotions that use each. A value typed there shows on that pharmacy's screens instead of the store's data
  (`${Suburb}`, `${StoreName}`, `${Phone}`, `${CloseTime}`, `${OpenTime}`), or instead of nothing for any other
  token a custom template or copy uses; blank goes back to the store's data. Stored as the pharmacy's `tokens`
  and published with its screen config ([docs/DATA-CONTRACT.md](docs/DATA-CONTRACT.md) → "Template tokens").

### Changed

- **Landscape Morning, Afternoon and Closed: a narrower brand panel and bigger content.** The coloured arrow on the
  left is now 580px wide with its tip at x=780 (was 820px, tip at x=1120), and the headline wraps inside its
  straight-sided part, so no line reaches into the arrow's point or past the coloured area. The content on the right
  (service tiles, the large service icon, the copy under them, the opening hours card and holiday note) starts
  about 340px further left and is drawn larger. Portrait and Seasonal are unchanged; the "Screen
  not set up" page in landscape follows the same narrower panel.
- **Preview: "Sample opening hours" has its own row and always shows in full.** The pill was cut off with an
  ellipsis beside Play in a normal-width preview column. It now sits on a row of its own under the Portrait and
  Landscape tabs, centred, with its info tooltip beside it, and wraps onto two lines in a very narrow column instead
  of being shortened. The tooltip opens below the row. The preview screen is 34px shorter to make room, so the whole
  preview still fits the visible height ([docs/USER-GUIDE.md](docs/USER-GUIDE.md)).
- **Preview: "Sample store data" is now "Sample opening hours", with an info tooltip.** The pill beside Play under
  the preview names what is sample (the opening hours), and its info icon explains that each screen uses its own
  store's actual opening and closing hours from Personalisation Hub, for the day and time the promotion plays
  ([docs/USER-GUIDE.md](docs/USER-GUIDE.md)).
- **Settings: `${StoreName}` is the Pharmacy name, and today's hours are always live.** Pharmacy details shows the
  `${StoreName}` token beside the **Pharmacy name** label, and Settings → Tokens no longer lists `${StoreName}`,
  `${CloseTime}` or `${OpenTime}`: the name is set in Pharmacy details, and the times change through the day, so
  none of them can be given a fixed value. A value stored for one earlier is ignored on screens and dropped the
  next time the pharmacy is saved ([docs/DATA-CONTRACT.md](docs/DATA-CONTRACT.md) → "Template tokens").
- **Pharmacy view: no `${Suburb}` hint, remote config or Copy experience URL.** `admin/?store=<store code>` no
  longer shows "Use ${Suburb} in any line to insert the suburb. In headlines, Enter adds a line break.", "Remote
  config for this pharmacy", or Copy experience URL with the Playback duration and its info tooltip under the
  preview. The full editor still shows all three ([docs/USER-GUIDE.md](docs/USER-GUIDE.md) → "Pharmacy view").
- **Pharmacy view: no promotion name, promo ID and template section on Morning, Afternoon and Closed.** The grey
  section (name, promo ID, template, Edit HTML, `promo=` line) is no longer shown on any non-occasion promotion in
  `admin/?store=<store code>`; Occasions still shows only its Occasion drop-down. The admin view is unchanged
  ([docs/USER-GUIDE.md](docs/USER-GUIDE.md) → "Pharmacy view").
- **Pharmacy view shows only the promotions, titled "Display Promotions".** `admin/?store=<store code>` no longer
  shows Promo preview, the "Pharmacy view" label or Settings (the pharmacy's details, tokens and branding are set
  in the full editor). On Occasions it shows only the Occasion drop-down, which can be changed there, without the
  promotion name, promo ID or `promo=` line ([docs/USER-GUIDE.md](docs/USER-GUIDE.md) → "Pharmacy view").
- **Pharmacy view: Restore to default, "Edit", no timings, at most 3 slots.** "Restore to default" replaces
  "shared by all pharmacies" at the top of the page and puts every section of every promotion back to the master
  template (two clicks). "Edit for this pharmacy" reads "Edit". Scene timings are hidden (set by an administrator
  in the full editor); slots can still be reordered and deleted. Add promotion is hidden once a promotion has 3
  slots ([docs/USER-GUIDE.md](docs/USER-GUIDE.md) → "Pharmacy view").
- **Timings for every scene of every template.** Besides the Promotion scenes' greeting, slots and close, each
  Closed (opening hours) headline and each occasion beat now has its own seconds on screen (1–60) in the editor.
  The timeline, Loop and Playback duration follow; at the default timings nothing changes (Closed 2.7 + 2.7 +
  2.6 s, occasions a 12 s loop, playback 13 s). Stored as the headlines' `headlineDurs` and each beat's `dur`
  ([docs/DATA-CONTRACT.md](docs/DATA-CONTRACT.md)).
- **Editor: the preview stays beside the editor when Personalisation Hub's left menu is expanded.** On a tablet or
  small laptop the expanded menu left a frame under 920px, where the preview used to drop below the whole editor
  and seemed to disappear. It now narrows and stays in view beside the editor down to a 600px frame; only a
  phone-sized frame stacks it under the editor ([pharmacy-screen/admin/README.md](pharmacy-screen/admin/README.md)
  → "Layout in the Personalisation Hub frame").
- **Occasions: the six templates are the approved standalone designs.** Christmas (a photo of a lit tree with
  flickering sparkles), New Year's (fireworks), Australia Day (the flag waving), Valentine's Day (rising hearts),
  Easter (bouncing eggs) and Anzac Day (a dawn glow and a poppy, fades only), each filling the screen in both
  orientations with no brand panel, logo, brand colours, icon tiles or Open today bar. The copy plays as beats on a
  12 s loop (Christmas 2, the others 3); set the playback duration to 13 s. New default copy; the editor shows each
  beat's lines (a main line, and a small label line where the design has one). Fonts and the Christmas photo are
  self-hosted with the screen. Under reduced motion every decoration stands still (New Year's firework flashes and
  Easter's egg shadows included) and the beats still change. Copy never edited takes the new defaults (the seed
  upgrades the pharmacies it made); edited copy is kept.
- **Admin editor: pharmacies are managed in Settings.** Adding a pharmacy, its details (name, store code) and
  its branding (colours, logo) moved from the promotions page into Settings, beside the Personalisation Hub API.
  The promotions page now has only a **Promo preview** drop-down to pick the pharmacy whose copy is edited and
  previewed. Settings' button back reads **Back to promotions**.

- **Landscape opening hours: a much larger card.** On a landscape screen the opening hours card (Closed, or any
  promotion on the Opening hours template) now fills most of the screen right of the brand arrow: 1040px wide and
  about 860px tall (was 950px by about 640px), with the day names and times at 58px (was 40px) in 100px rows, the
  "Opening hours" title at 68px, a larger "CLOSED NOW" badge and a larger public holiday note and phone line under
  it, so the hours read from across the store. A day with two sessions keeps both on one line, set smaller. Portrait
  is unchanged.

### Removed

- **Settings → Store record** (the device ID lookup of the Location API record). The preview always uses sample
  store data; to check a screen's store, open its campaign URL with `&debug=1`. The proxy endpoint
  (`GET /api/device/{id}/campaign_data`) is unchanged: screens still use it.

### Fixed

- **Landscape Morning, Afternoon and Closed: the brand panel's headline is centred and larger.** After the panel
  was narrowed, its headline sat left-aligned, below the arrow's centre line, at 84px. The headline and its accent
  line are now centred in the panel, across its width and on the arrow tip's line, and drawn at 96px and 40px (were
  84px and 36px); a headline too wide for the panel still shrinks to fit inside it. The logo above is centred in
  the panel too. Portrait and Seasonal are unchanged.
- **Edit for this pharmacy / Edit / Revert to master no longer move the page.** In the admin and pharmacy views
  the button you clicked stays where it was on screen (and keeps the focus) while the section switches, instead
  of the page jumping.
- **Remote config for this pharmacy opens beside the preview, not over it.** In the full editor, expanding it on a
  narrow frame (a tablet, or PH's left menu expanded) used to widen it past the editor column and over the
  preview. It now opens in the editor column's width and its long lines wrap.

## [0.1.0] — first handover candidate

Tested in our environment (Firebase `rob-ph-demos`); not yet shared with miPharmacy.

### Added

- **Release package** (`npm run release`): a versioned zip for the Google Shared Drive
  (`pharmacy-screen-v<version>.zip`, with a `.sha256` checksum, `START-HERE.md` and `RELEASE-NOTES.md` beside it)
  and a git tag `pharmacy-screen-v<version>`. Built from the commit, never the working tree; carries the built
  screen and admin front ends, back end, AWS infrastructure, seed and mock data, `docs/` and the agent files;
  refuses to package a token, key, `.env` file, personal address or any pharmacy beyond the five launch pharmacies.
  `npm run release:verify -- <zip>` checks a downloaded package the same way. See
  [docs/RELEASING.md](docs/RELEASING.md).
- **Master template** for the promotions: pick **Master template** in the editor's **Promo preview** drop-down to edit the
  default content of every promotion (greeting, promotion slots, walk-in close, Open today bar, opening-hours
  headlines and address, occasion copy). Every pharmacy, including each new one, inherits it section by section
  and keeps its own name, logo and colours. On a pharmacy, each section says **Inherited from master** or
  **Managed separately**; **Edit for this pharmacy** makes a section its own (a message says the master no
  longer reaches it) and **Revert to master** inherits it again. The seed makes Beaumaris's content the master
  of the four default promotions. Stored as `promotion.master` and `pharmacy.detached`; screens get the
  resolved content, so the published config is unchanged in shape.
- **Handover package**: [START-HERE.md](START-HERE.md), [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md),
  [.env.example](.env.example), and `docs/`: [DEPLOYMENT.md](docs/DEPLOYMENT.md),
  [CONFIGURATION.md](docs/CONFIGURATION.md), [DATA-CONTRACT.md](docs/DATA-CONTRACT.md),
  [TEST-CHECKLIST.md](docs/TEST-CHECKLIST.md), [USER-GUIDE.md](docs/USER-GUIDE.md). A check
  (`npm run check:docs`, also in `check:all` and the train's tests) fails when an environment variable or query
  parameter is in the code but not in CONFIGURATION.md, or the other way round.
- **AWS deployment** for the retailer's own account (`aws/`): CloudFront + S3, API Gateway + two Lambda
  functions (optionally in a VPC), DynamoDB, an S3 media bucket, a KMS key wrapping the PH API token's data key,
  Cognito or your own OIDC provider for admin sign-in. One command each: `npm run deploy:aws`,
  `npm run destroy:aws`, `npm run seed:aws`.
- **Occasions promotion** (`promo=occasions`): Christmas, New Year's, Australia Day, Valentine's Day, Easter and
  Anzac Day, chosen in the editor's Occasion drop-down.
- **Screen kept on the player** (`sw.js`): starts from the device's own copy, also offline, and downloads again
  only when a deploy changed it.
- **Admin editor** on the config API: pharmacies, branding and logo, shared promotions, the 28-service library,
  scenes and timings, the "Open today" bar, templates (clone, HTML with `${…}` tokens, CSS, backgrounds),
  PH API Settings, live preview, Copy experience URL and playback duration; laid out for the PH frame.
- **Live store data** by device through the back-end proxy (Location API), config by store code, 30 s / 60 s
  polling, server failover, last good result kept, on-screen error states.
- **PH API token** set in Settings, write-only (last 4 shown), KMS envelope-encrypted, decrypted only in the
  proxy, audit-logged, rotation without redeploying screens.
- **Config API and store** with unique store codes and promo IDs, optimistic concurrency, audit log, and a
  public published config with no secrets.
- **Seed data**: five launch pharmacies (VIC-MP-001 to 005), the default promotions, built-in templates and the
  service library; mock Location API data for local runs and tests.
- **Tests**: opening hours and time zones, tokens, live data and failover, copy-fit audit across every pharmacy,
  promotion, scene, orientation and bar state, end to end through the real proxy and config API, security, the
  AWS stack.
- **One-command deploy** to our Firebase test environment, with CI.

### Fixed

- **Editor preview on tablets**: the preview column now scrolls up with the page until the Portrait/Landscape
  tabs lock to the very top, and the preview screen is sized to the visible height, so the bottom of the preview
  (scene bar, Play/Pause, Copy experience URL) is no longer cut off on a tablet.

### Notes

- Service library copy needs TGA advertising review before go-live.
- The store logo comes from the Location API once PH returns it (PH-181); until then the editor's upload is used.
