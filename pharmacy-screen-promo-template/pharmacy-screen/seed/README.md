# Pharmacy Screen — seed data

A repeatable seed that loads the config store with everything the concept prototype holds, and the same
fixtures as mock data for local runs and tests.

| What | Where | Count |
|---|---|---|
| Launch pharmacies: store code, name, primary/accent colours, logo, morning/afternoon/closed content and the six day templates' (each one's beats with their seconds on screen, 7 s a loop) | `fixtures/pharmacies.json`, logos in `fixtures/logos/<store code>.webp.b64` (base64 of the transparent WebP the seed uploads: the white, reversed logo the screen shows on the brand colours). Aspendale's and Edithvale's source artwork sits beside them: `<name>-pharmacy-logo.svg` (full colour), `-logo-reversed.svg` (white, for dark backgrounds: the one their WebP is drawn from), `-icon.svg` and `-icon-reversed.svg` (the emblem alone) | 5: VIC-MP-001 Beaumaris Pharmacy, VIC-MP-002 Aspendale Pharmacy, VIC-MP-003 Edithvale Pharmacy, VIC-MP-004 Ocean Grove Terrace Pharmacy, VIC-MP-005 O'Brien's Pharmacy (the test pharmacy). New pharmacies are added one at a time in the admin editor, not here |
| Default promotions | `fixtures/promotions.json` | 10: Sales Promos (`sale`), Morning (`morning`), Afternoon (`afternoon`), Closed (`closed`), Christmas (`christmas`), New Year's (`new-years`), Australia Day (`australia-day`), Valentine's Day (`valentines-day`), Easter (`easter`), Anzac Day (`anzac-day`) |
| Built-in templates "Promotion scenes", "Opening hours", "Sales promo", the six day templates and the Fallback | `fixtures/templates.json` (description only: they are read-only and live in code, `../config-api/src/builtins.js`, so the seed checks them and writes nothing) | 10 |
| Service library: copy, icon, category, SKU (`PHS-…`, item 42; a stored service without one is given it on a re-run), offered-by store codes (the launch pharmacies it was researched from; every service is offered to every location of its `businessType` in the editor) | `fixtures/services.json` (field names are the config API's: `headline` is the prototype's title, `accent` its sub line) | 52: 28 pharmacy, 12 dentist, 12 medical centre |
| Mock Location API `campaign_data` per device (`store_location`, `store_info.opening_hours[]`, `store_info.address_info`) | `../fixtures/campaign-data.json`, shared with the screen page; each pharmacy's `device` names its entry (`DEVICE-VIC-MP-001` …) | 5 launch devices + test devices |

Service copy needs advertising review before go-live (requirements 13 and 45): TGA for therapeutic goods, AHPRA for the
dental and medical services. The dentist and medical centre master templates (`../config-api/src/business-types.js`)
need the same review.

## Run it

```bash
cd pharmacy-screen-promo-template/pharmacy-screen/seed
node seed.js                                   # dry run on an in-memory store: prints what an empty store gets
node seed.js --project rob-ph-demos            # Firestore (pharmacyScreen/…) and the media bucket
node seed.js --project rob-ph-demos --reset    # put seeded records back to the fixture values
npm test                                       # the seed's tests (node:test, in-memory, no install)
```

`--project` needs `npm install` in `../config-api` (it uses that folder's `firebase-admin`) and Application
Default Credentials. `--bucket` (default `<project>-pharmacy-screen-media`) and `--root` (default
`pharmacyScreen`) match the config API's `PS_MEDIA_BUCKET` / `PS_FIRESTORE_ROOT`. With
`FIRESTORE_EMULATOR_HOST` / `FIREBASE_STORAGE_EMULATOR_HOST` set (e.g. inside `firebase emulators:exec`) it
seeds the emulators.

For a local API already holding the seed: `cd ../config-api && npm run dev:seed`.

## How it behaves

- **Through the config service.** Every write goes through `../config-api/src/service.js`, so seeded records
  are validated, the published screen config is built and each write is audit-logged (actor uid `seed`).
  Logos are uploaded like an admin upload.
- **Idempotent.** Records are created under fixed ids (`seed-pharmacy-vic-mp-001`, `seed-promotion-morning`,
  `seed-service-vacc`). A record with that id, or with the same natural key (store code, promo ID, service
  label), counts as already there and is left exactly as it is: a re-run makes no duplicates and, once the
  one-off updates below are done, writes nothing, not even an audit entry.
- **A default promotion added after launch reaches existing stores.** When a run creates a default promotion
  (Sales Promos, on a store seeded before it existed), each pharmacy the seed made (fixed id) gets its fixture
  content for that promotion if it has none; nothing else on it changes, and hand-made pharmacies are left as
  they are. The next run is a no-op.
- **Seasonal becomes the six day templates (28 Dec 2026).** On a store that still has the Seasonal promotion
  (`promo=occasions`), a run, plain or `--reset`, first splits it (`split-seasonal.js`), one step at a time:
  1. the six promotions are created, each with the masters saved on Seasonal for that season, by business type (none saved:
     the fixture's);
  2. each location's edited copy, its seconds on screen included, becomes its own on the matching template (managed
     separately). Copy equal to its type's master, or still the default nobody edited, is inherited. An edited Fallback goes
     to `pharmacy.fallback`;
  3. Seasonal is deleted. What a location stored under it stays on its record, unpublished. A copy head office made of a day
     template (`basedOn`) is not Seasonal and is left alone.

  Season dates, the Season pick and Activate on display are not carried. Copy still in the three-scene shape from before the
  standalone designs is converted (never edited, `fixtures/occasions-legacy.json`: the default copy), and seeded copy with no
  seconds gets the ones below. A template or copy already there is never written over, so a run that stopped part-way is
  finished by the next, and one after that writes nothing. Any other promotion on a season's design is removed too, with a
  warning; if another promotion already has one of the six codes, that template is not added, with a warning.
- **Landscape wording (28 Nov 2026).** Morning and Afternoon in the fixtures carry landscape (in-store) wording
  (`landscape` on the intro, each slot and the close; `docs/DATA-CONTRACT.md` §4), and the library's come-in lines
  have theirs (`services.json` `landscape`). On a re-run, a seeded promotion master, a seeded pharmacy's content
  and a seeded service with no landscape wording yet get the fixture's wherever the copy it overrides is still the
  fixture's (`upgradeLandscape` in `seed.js`). Only landscape keys are added: portrait copy is never changed, and
  copy someone edited gets none (it plays its own copy in landscape). The next run is a no-op.
- **The five signed-up stores (Dec 2026).** The launch pharmacies are the stores that signed up: Beaumaris (VIC-MP-001),
  Aspendale (VIC-MP-002), Edithvale (VIC-MP-003), Ocean Grove (VIC-MP-004) and the test pharmacy (VIC-MP-005). On an existing
  deployment a run, plain or `--reset`, first deletes the pharmacies the seed made for stores that never signed up
  (`retired` in `fixtures/pharmacies.json`, by fixed id, with their content, logo and published screen config; a pharmacy made
  by hand is never touched), then moves Ocean Grove from VIC-MP-003 to VIC-MP-004 (`formerStoreCodes`: the same record, its
  edits kept), then adds Aspendale
  and Edithvale. Every service the seed made gets the fixture's offered-by codes. Beaumaris and the test pharmacy are not
  touched. The next run is a no-op. A fixture's `key` names its record (`seed-pharmacy-<key>`) and never changes, which is
  why Ocean Grove's is still `vic-mp-003`. `--reset` never changes a store code the move could not make: if VIC-MP-004
  belongs to another pharmacy, or Personalisation Hub manages Ocean Grove's code, Ocean Grove stays on VIC-MP-003 with a
  warning (and Edithvale is not added, with a warning), and the run carries on.
- **Promo Performance history (Dec 2026).** The history of enquiries and sales (logged until 28 Dec 2026) is kept by store code, not by pharmacy: the
  tap and undo events (`promoTaps`, by `storeCode`), the per-store counters (`promoTapCounts/{storeCode}`: totals, days,
  records, streak, today's undo stacks) and the sales still to publish (`txOutbox`); the Activity log names each event
  after the pharmacy that has its code now. So before a code is reused, the history goes with it
  (`removeRetiredPharmacies` and `correctFormerStoreCodes` in `seed.js`):
  - a removed store's history is **deleted** with its pharmacy (events, counters and unsent sales), first, while its
    record still holds the code. Nothing is kept of a store that never signed up, like the rest of its records.
  - Ocean Grove's history **moves** from VIC-MP-003 to VIC-MP-004: each event gets `storeCode` VIC-MP-004 and
    `formerStoreCode` VIC-MP-003 (its id, which starts with the old code, stays: it is the `transaction_id` already
    sent), its counters are merged into VIC-MP-004's (`mergeCounts` in `../config-api/src/promo-performance.js`, so a tap
    logged on the new code mid-run adds up), and an unsent sale's `store_code` becomes VIC-MP-004. History found under
    VIC-MP-004 before the move (left by a pharmacy deleted outside the seed) is deleted, not given to Ocean Grove.
  - **Sales already published to the PH Transaction API cannot be changed**: they keep the `store_code` they were
    sent with (VIC-MP-003 for Ocean Grove's, VIC-MP-002 / VIC-MP-004 for the removed stores'). The API has no way to
    change or withdraw a sent transaction; only the Pharmacy Screen's own records move.
  - Every step is audit-logged (`entity: promoPerformance`, `action: move-history | remove-history`, with the counts).
  - **Run once, safely.** The move is recorded in `settings/seedStoreCodeMoves` (Firestore
    `pharmacyScreen/private/settings/seedStoreCodeMoves`, DynamoDB `<root>#settings`, the same on every store
    adapter) as `moving` before Ocean Grove is recoded and `done` once its history has moved. A run that stopped
    part-way finishes the move next time (before Edithvale takes VIC-MP-003); a `done` move never runs again, and a
    removed store's history is only deleted while its record still exists. So a later run, plain or `--reset`,
    never touches the history Aspendale and Edithvale log under their codes.
- **Sales Promos (26 Nov 2026).** On an existing deployment a re-run adds the Sales Promos default promotion like any
  missing one, with its master from `promotions.json` (the Big Brand Sale copy); no pharmacy's content is written for
  it, and nothing else changes.
- **Beat timings.** Every day template's beats carry their seconds on screen (`dur`), as set on the live master on
  21 Nov 2026; each loop totals 7 s, so the playback duration is 8 s:

  | Template | Seconds per beat |
  |---|---|
  | Christmas | 3, 4 |
  | New Year's | 2, 2, 3 |
  | Australia Day | 2, 2, 3 |
  | Valentine's Day | 3, 2, 2 |
  | Easter | 2, 3, 2 |
  | Anzac Day | 3, 2, 2 |

  The screen's default for a beat with no `dur` (its share of the design's 12 s loop, `../js/render.js`) is unchanged.
- **Never overwrites edits unless `--reset`.** With `--reset`, a seeded record that differs from the fixture
  is put back (pharmacy name, colours, logo and its content for the default promotions; promotion name,
  promo ID and template; service copy). Content for other promotions and records the seed doesn't know about
  are never touched. A second `--reset` changes nothing.
- **Master template.** `fixtures/promotions.json`'s `masterFrom` (`VIC-MP-001`, Beaumaris) names the pharmacy
  whose fixture content becomes each default promotion's `master`, so every pharmacy inherits Beaumaris's
  page elements and keeps its own branding. A seeded promotion with no master yet (a store seeded before the
  master existed) gets it on a plain re-run; a master edited in the editor is kept unless `--reset`, and a
  promotion made by hand is left as it is.
- **Business types.** A service is found again by its fixed id, else by its label within its type. A store seeded before
  business types gains the 24 dentist and medical centre services, and its other services stay as they are. The masters of
  those types are in code until head office saves one, so the seed writes none; `--reset` removes saved ones.
  A run, plain or `--reset`, ends by publishing once more every location, hand-made ones too, whose published screen config
  still has a template that is not for its business type (REQUIREMENTS.md item 61; for example Big Brand Sale at a dentist
  set up before templates had business types). Nothing else on the location changes: its record and its own version of the
  template are kept, and there is no audit entry. The summary lists the store codes. The next run publishes none again.
- Pharmacy content is keyed by promo ID in the fixtures and stored under each promotion's record id, as the
  API stores it.

`test/seed.test.js` covers the ticket's test steps (empty store → 5 / 10 / 10 / 52; a store seeded with the old launch list gets the five signed-up stores, Beaumaris and the test pharmacy untouched, with Promo Performance showing Ocean Grove's history under VIC-MP-004 and nothing from a removed store, and a re-run or `--reset` moving nothing; a run that stopped after the recode finishes the move; `--reset` with VIC-MP-004 held by a hand-made pharmacy completes; second run changes
nothing; an edit survives a re-run, `--reset` restores it; a store with Seasonal is
split into the six day templates, edited copy and seconds kept, also after a run that stopped part-way; every day template's
beats in the fixtures carry their seconds and total exactly 7) and checks the fixtures against the prototype data
the screen page plays (`../fixtures/config.json`) and the mock Location API data.
