# Pharmacy Screen — config back end

The config store and REST API for the Pharmacy Screen Promo Template:
pharmacies (store code, name, colours, logo, per-promotion content),
promotions (shared; name, unique promo ID, template), templates (two
read-only built-ins plus custom clones with HTML, CSS and backgrounds) and
the service library. Admin endpoints need the admin role; one public endpoint
returns the published config a screen needs, with no secrets. Logos and
backgrounds go to object storage. Every write is audit-logged.

Spec: the project's requirements 9-13 and 20-21. The PH API token and the
Location API proxy are the other half of the back end, beside this folder in
`../ph-proxy/` (its own function, `pharmacyScreenPhApi`, and its own
`pharmacyScreen/private/` documents); nothing described here stores or sees
the token. The two functions share the admin claim and the `/api` path
space without overlapping: the proxy serves `/api/settings/**` and
`/api/device/**`, this API `/api/health`, `/api/screens/**` and
`/api/admin/**`.

## Layout

```
config-api/
  index.js                    Cloud Functions (2nd gen) entry: pharmacyScreenConfigApi, Download MP4's
                              worker pharmacyScreenVideoWorker (a Cloud Tasks queue function) and
                              pharmacyScreenTransactionOutbox (every 5 minutes: the last sales still to send)
  src/api.js                  routes + HTTP behaviour, framework-neutral
  src/http.js                 Node / Cloud Functions request adapter
  src/service.js              every read and write (transactions, publishing, audit)
  src/validate.js             input checks and normalising
  src/promo-performance.js    the stored history of brand campaigns, enquiries and sales, read only (REQUIREMENTS.md
                              item 47)
  src/transaction-api.js      settling the sales still waiting for the PH Transaction API (items 44 and 47): the
                              settings (write-only token, Test connection), sending with retry and backoff until the
                              outbox is empty
  src/secret-store.js         the Transaction API token's envelope encryption (twin of ../ph-proxy/src/secret-store.js)
  src/own-templates.js        the templates a location makes itself: layouts, checks, store scoping, their images
  src/image.js                an uploaded image checked by its content and stripped of metadata (no dependency)
  src/publish.js              the public screen config, built by allow-list
  src/builtins.js             the two built-in templates (read-only, in code)
  src/video/                  Download MP4 (../../README.md → "Download MP4"):
    jobs.js                   POST/GET /api/admin/videos, one render at a time (a lease), runVideoJob()
    render.js                 the screen page (capture=1) in headless Chromium, 40 ms a frame, piped to ffmpeg
    clock.js                  the stepped clock the page runs under (timers, rAF, Date, CSS animations)
    format.js                 the Android 12 signage format: ffmpeg arguments, file name, 120 s cap
    worker.js                 a cloud worker's render step (@sparticuz/chromium, playwright-core, ffmpeg-static)
                              (the Chromium package is an ES module: its default export is started)
  src/adapters/
    memory-store.js           in-memory store (tests, dev server)
    firestore-store.js        Firestore store under pharmacyScreen/
    blobs.js                  object storage: in-memory and Cloud Storage
    auth.js                   Firebase Auth (admin claim) and fixed dev tokens
  rules/storage.rules         Storage rules for the media bucket
  scripts/dev-server.js       run locally with no cloud (npm run dev)
  scripts/set-admin-claim.js  grant / revoke the admin role
  test/                       node:test suites (see "Tests")
```

The Firestore rules are not here: a Firebase project has one ruleset, and
rob-ph-demos's is the repo-root `firestore.rules` (shared with the
menu-board demo). Its `pharmacyScreen` block is the one for this project.

## Adapters (how an AWS deployment slots in)

`createConfigApi({ store, blobs, auth, allowedOrigins, now, log })` takes
three small adapters and knows nothing about Firebase. The AWS deployment for
miPharmacy (`../../aws/`) supplies DynamoDB, S3 and OIDC adapters and a Lambda
entry that maps API Gateway events to `api.handle(...)` — the routes,
validation, publishing and audit stay as they are.

| Adapter | Methods | Firebase | AWS (`../../aws/adapters/`) | Local / tests |
| --- | --- | --- | --- | --- |
| store | `transaction(fn)` with `tx.get / tx.list / tx.set / tx.delete`; `get`, `list(coll, {orderBy, desc, limit})`, `newId()` | `firestore-store.js` | `dynamodb-store.js` | `memory-store.js` |
| blobs | `put(path, buffer, contentType) -> {path, url}`, `delete(path)` | `createGcsBlobs` | `s3-blobs.js` | `createMemoryBlobs` |
| auth | `identify(authorizationHeader) -> {uid, email, admin} \| null` | `createFirebaseAuth` | `oidc-auth.js` (Cognito or the retailer's IdP) | `createStaticAuth` |

A store transaction must be all-or-nothing and serialisable (reads before
writes); that is what makes store codes and promo IDs unique under concurrent
writes.

## Data model

Firestore (`PS_FIRESTORE_ROOT`, default `pharmacyScreen`):

| Path | What | Client access (rules) |
| --- | --- | --- |
| `pharmacyScreen/config/pharmacies/{id}` | `storeCode`, `name`, `businessType` (`dentist` \| `medical-centre`; none: a pharmacy; `src/business-types.js`), `details {suburb, phone}` (head office's, for its previews and Download MP4; only the ones filled in; never published; `src/details.js`), `preview {name, colours, logo, details, saved}` (the location's own details, for the previews on its own page; only what it filled in; never published), `saved {<field>: {at, by: "hq" \| "store"}}` (when each of those fields was last changed and by which side; written by the service only, never published), `colours {primary, accent}`, `logo {path, url, contentType} \| null`, `content {<promotion id>: {...}}`, `detached {<promotion id>: [section ids]}` (only when a section is managed separately), `tokens {<token name>: text}` (only when a token is set by hand; names as `js/tokens.js` `isSettableToken`, never a template slot or `StoreName` / `CloseTime` / `OpenTime`, which are dropped; text up to 200 characters, 50 per pharmacy; blank values dropped) | none |
| `pharmacyScreen/config/promotions/{id}` | `name`, `promoId`, `templateId`, `master {...}` (the master template's content; only once saved), `typeMasters {<business type>: {...}}` (the other business types' masters; only once saved), `availableTo [business types]` (only when it differs from the default: all, or `pharmacy` for `sale`) | none |
| `pharmacyScreen/config/ownTemplates/{pharmacy id}` | the templates that location made itself: `templates [...]`, at most one `active`, `media {…}`; only the active one is published (`localPromo`) | none |
| `pharmacyScreen/config/templates/{id}` | custom templates: `name`, `kind`, `basedOn`, `html`, `css`, `backgrounds {portrait, landscape}` | none |
| `pharmacyScreen/config/services/{id}` | `businessType` (none: `pharmacy`), `label`, `icon`, `category`, `headline`, `accent`, `line1`, `line2`, `offeredBy [store codes]` | none |
| `pharmacyScreen/config/brandCampaigns/{id}` | Promo Performance brand campaigns: `brand`, `campaign`, `thumbnailLabel`, `thumbnailHeadline`, `sortOrder`, `thumbnail {path, url, contentType, width, height} \| null` | none |
| `pharmacyScreen/performance/taps/{id}` | one per enquiry or sale tap: `storeCode`, `promoKind` (`brandCampaign` \| `service` \| `brand`; `own` on taps from before item 38), `itemId` (`promoId` before item 38), `name` and `featuredIn [{id, name}]` (service or brand), `kind` (`enquiry` \| `sale`), `at`, `userId`, `day` (Sydney date), `group` (only on a tap that counts towards a promotion's records: `brandCampaigns` \| `salesPromos` \| `morning` \| `afternoon`; item 40) | none |
| `pharmacyScreen/performance/counts/{storeCode}` | that store's tap counters, written with each tap: `total`, `days` (last 56 Sydney days), `today {day, stacks}` (the undo stacks, event ids newest last) `names` (each item's name, and a service's or brand's `featuredIn`, at its last tap), all keyed `"<prefix>:<itemId>"` (`brand:` brand campaign, `svc:` service, `pbrand:` brand, `own:` promotion-level history); plus `records` (per promotion: this day's and week's sales, best earlier day and week, when a record was last set and celebrated) and `streak {from, last}` (item 40) | none |
| `pharmacyScreen/audit/entries/{id}` | one per write: `at`, `actorUid`, `actorEmail`, `action`, `entity`, `entityId`, `changedFields`, `before`, `after` (+ `promotionId`, `media`, `clonedFrom`, `fallbackTemplateId`, `promotionsFellBack` where relevant) | none |
| `pharmacyScreen/published/screens/{storeCode}` | the published screen config (below) | public read |
| `pharmacyScreen/video/jobs/{id}` | Download MP4 jobs: `status` (`queued`, `rendering`, `done`, `failed`), `progress`, `pharmacyId`, `promotionId`, `orientation`, `pageUrl`, `fileName`, `seconds`, `url`, `error`, `createdBy`, `createdAt`, `finishedAt` | none |
| `pharmacyScreen/video/locks/render` | the one-render-at-a-time lease: `jobId`, `until` (ms) | none |

Every admin record also has `version`, `createdAt`, `createdBy`,
`updatedAt`, `updatedBy` (uids). Content is free-form JSON owned by the
editor and the screen (scenes, greeting, open-today bar…): the API bounds it
(200 KB per promotion, nesting depth 12) and refuses script-bearing markup
in any string, but does not fix its shape.

**Master template** (`src/inherit.js`) — a promotion's `master` is the
content every pharmacy uses for it by default. Its sections are `greeting`
(`greeting`, `introTitle`, `introSub`, `introDur`), `slots`, `close`,
`headlines`, `beats` (a day template's copy and
seconds) and `footer`. A pharmacy
inherits each section unless `detached[<promotion id>]` lists it; then its own
`content` for that section is used and later master changes no longer reach
it. Fields in no section are always the pharmacy's. The published screen
config carries the resolved content, so screens never see `master` or
`detached`; saving a master republishes every pharmacy. Without a master, a
pharmacy's own content is used as before. `PATCH /api/admin/promotions/{id}`
with `master` (an object, or `null` to remove it) and
`PATCH /api/admin/pharmacies/{id}` with `detached` (an unknown section id is a
400) are the writes. Branding is never inherited.

**Built-in templates** — `builtin-promotion-scenes` ("Promotion scenes",
kind `promotion-scenes`) and `builtin-opening-hours` ("Opening hours", kind
`opening-hours`) — live in `src/builtins.js`, not in the store. Listing
templates returns them first. They cannot be changed, deleted or given
backgrounds (403); clone one to edit. A custom template keeps the `kind` of
what it was cloned from, and deleting it moves every promotion that used it
to the built-in of that kind.

**Sales promo template** — `builtin-sale` (kind `sale`), the Sales Promos
promotion's (`promo=sale`): drawn by the screen (`../js/render.js` →
`renderSale`) from each pharmacy's `content[<promotion id>].sale`, which the
API checks (`src/validate.js` → `saleValue`: brands 1-6, value 1-99, a real
`endDate`, seconds 1-60). It is reserved for that promotion and copies of it: another
promotion can't use it (400), and the Sales Promos promotion can't be deleted
or have its promo ID or template changed (409 `builtin-promotion`). It can't
be cloned (400). `sale` is in no master section (`src/inherit.js`), so a
pharmacy's own copy always wins over the master's.

**Day templates** — six more built-ins, kind `occasion`:
`builtin-occasion-christmas`, `-new-years`, `-australia-day`,
`-valentines-day`, `-easter`, `-anzac-day`. Each carries `occasion` (the
part after `builtin-occasion-`), which the published config passes on so the
screen draws it (`../js/render.js` → `OCCASIONS`, the standalone designs in
`../js/occasions.js`, the Christmas photo and fonts self-hosted in `../css/`;
the built-ins carry no html, css or backgrounds). Each is reserved for the
promotion whose promo ID is its `occasion` (`BUILTIN_PROMOTIONS` in
`src/builtins.js`) and for copies made with `from` (they carry `basedOn`):
another promotion can't use it (400), and those six
promotions, like Sales Promos, can't be deleted or have their promo ID or
template changed (409 `builtin-promotion`). Morning, Afternoon and Closed
can't be deleted either (`PERMANENT_CODES`). `builtin-occasion-fallback` is the
Fallback, what a screen shows when there is nothing to play: no promotion can
use it. Its copy is published as `fallback` where the location's differs from
the screen's default (`src/publish.js`). They can't be cloned (400: there is
no editable HTML version). The content is `beats[]` (one per beat of the
design, Christmas 2 and the others 3: `text`, plus `label` where the design
has a label line).

**Media** goes to the bucket `PS_MEDIA_BUCKET` (default
`<project>-pharmacy-screen-media`) under `pharmacyScreen/media/logos/{pharmacyId}/…`
and `pharmacyScreen/media/backgrounds/{templateId}/{orientation}-…`, named by
content hash. A replaced or deleted object is removed once no record points
at it (a cloned template shares its source's backgrounds until one is
replaced). Logos: PNG or WebP, up to 2 MB. Backgrounds: PNG, JPEG or WebP,
up to 5 MB. Brand campaign thumbnails uploaded
before 28 Dec 2026 stay under `pharmacyScreen/media/brand-campaigns/{id}/…`. SVG is refused. The file's bytes must match its type.
Images for a location's own templates are under `pharmacyScreen/media/own/{pharmacyId}/`: their type is read from the content,
and only the parts of the file that draw the picture are stored (`src/image.js`).

### Published screen config

Rebuilt in the same transaction as every write that affects it (a pharmacy
edit republishes that pharmacy; a promotion or template edit republishes all,
except that a promotion edit that changes only `availableTo` republishes just
the locations of the business types added or taken away; a store code change
or delete removes the old document). Copied field by
field (`src/publish.js`), so nothing else on the records can reach it:

```json
{
  "schemaVersion": 1,
  "storeCode": "VIC-MP-001",
  "name": "Beaumaris Pharmacy",
  "colours": { "primary": "#0a7d5a", "accent": "#f2a900" },
  "logo": "https://firebasestorage.googleapis.com/v0/b/…/o/pharmacyScreen%2Fmedia%2Flogos%2F…png?alt=media",
  "promotions": {
    "morning": {
      "promoId": "morning",
      "name": "Morning",
      "template": { "id": "builtin-promotion-scenes", "name": "Promotion scenes", "kind": "promotion-scenes", "builtIn": true, "html": "", "css": "", "backgrounds": { "portrait": null, "landscape": null } },
      "content": { "…": "this pharmacy's content for the promotion" }
    }
  },
  "tokens": { "Suburb": "Beaumaris" },
  "publishedAt": "2026-11-20T01:00:00.000Z"
}
```

`tokens` (the pharmacy's hand-set token values) is there only when it has any.
So is `fallbackFor` (`["sale"]`): the codes of the promotions that are not for
the location's business type. They are left out of `promotions`, and a screen
given one of them plays the location's Fallback
([DATA-CONTRACT.md](../../docs/DATA-CONTRACT.md) → "Which types a template is for").

A built-in's `html`/`css` are empty: the screen renders built-ins with its
own engine.

## API

Base path `/api` (a request to the function URL without `/api` is routed the
same). JSON in and out; errors are `{"error": {"code", "message"}}` with
400 `invalid-request`, 401 `unauthenticated`, 403 `forbidden` / `read-only` /
`template-not-available`, 404 `not-found` / `unknown-promo`, 405, 409 `duplicate-store-code` /
`duplicate-promo-id` / `version-conflict` / `template-not-available`, 413 `too-large`, 415
`unsupported-media-type`.

### Public (no sign-in, CORS `*`, cached 5 s)

| Method | Path | |
| --- | --- | --- |
| GET | `/api/health` | `{ok: true}` |
| GET | `/api/screens/{storeCode}` | published config for one pharmacy |
| GET | `/api/screens/{storeCode}?promo=<promoId>` | the same, with only that promotion. One that is not for the location's business type: 200 with `promotions: {}` and its code in `fallbackFor`. A code nobody has: 404 `unknown-promo` |

The screen gets its store code from the Location API (via the proxy) by
device, then reads its config here — the campaign URL never carries a store
code.

### Admin (`Authorization: Bearer <Firebase ID token>` with the admin claim)

| Method | Path | |
| --- | --- | --- |
| GET | `/api/admin/me` | who you are |
| GET, POST | `/api/admin/pharmacies` | list (without `content`) / create |
| GET, PATCH, PUT, DELETE | `/api/admin/pharmacies/{id}` | read / update (fields sent are changed) / delete. A store user, at their own location (403 otherwise): read, and `PATCH` with `detached` only (`businessType` is an administrator's: 403; a changed entry for a promotion that is not for its business type: 403 `template-not-available`). A new location needs `storeCode` and `businessType`; its own details and logo are in the rows below |
| PUT | `/api/admin/pharmacies/{id}/details` | its details: any of `name`, `suburb`, `phone`, `primary`, `accent`; only the ones sent change, blank clears one, no version check (the last save wins) → the record. Head office's; for a store user (its own location only, 403 otherwise), and with `?for=previews`, the location's own (`preview`), which publishes nothing. `address`, `state` and `hours` from an older page are ignored |
| PUT | `/api/admin/pharmacies/{id}/content/{promotionId}` | set one promotion's content. A store user: at their own location only (403 otherwise), not for a promotion that is not for its business type (403 `template-not-available`, nothing saved), and the scenes' seconds they send are replaced by the ones it plays now (`src/inherit.js` `keepSeconds`); with `PATCH …/{id}` `{detached}` they choose which sections are their own |
| PUT | `/api/admin/pharmacies/{id}/promotions/{promotionId}/state` | administrators only: `{active: true\|false}` marks one of the pharmacy's promotions Active or Inactive → the pharmacy record with `promotionStates[<promotionId>] = {active, since, by}` and its new `version`. No `If-Match`; the same state again is a no-op (no audit entry). Audit-logged with `promotionState: {before, after}`; not published to screens. A promotion created over the API carries `startsInactive: true` (Inactive until a pharmacy switches it on) |
| GET, POST | `/api/admin/pharmacies/{id}/templates` | store users (their own pharmacy; 403 for another) and HQ: the templates that location made itself, with the layouts and limits / create `{name, design}` ([DATA-CONTRACT.md](../../docs/DATA-CONTRACT.md) → "A location's own templates") |
| GET, PATCH, DELETE | `…/templates/{templateId}`; POST `…/duplicate` | store users (own pharmacy) and HQ: read / change / delete / copy one; `If-Match` with its version |
| PUT | `…/templates/{templateId}/state` | store users (own pharmacy) and HQ: `{active: true\|false}`; switching one on switches the other off, and the answer has its name (`switchedOff`); 409 `template-incomplete` |
| PUT | `/api/admin/pharmacies/{id}/template-order` | store users (own pharmacy) and HQ: changes nothing, and answers the list; for a page still open from when promos had an order |
| POST | `/api/admin/pharmacies/{id}/template-images` | store users (own pharmacy) and HQ: an image for such a template (raw PNG, JPEG or WebP body, at most 4 MB) → `201 {imageId, url, width, height}` |
| PUT, DELETE | `/api/admin/pharmacies/{id}/logo` | upload (raw image body, `Content-Type: image/png` or `image/webp`) / remove, head office's or the location's own as in `/details`. A store user: its own location only |
| GET, POST | `/api/admin/promotions` | list / create `{name, promoId, templateId, master?}`, or `{name, promoId, from}` to start as a copy of promotion `from`: its design (one with HTML of its own is copied too), `master` and every business type's master (`service.js` → `copyOf`). Both take `availableTo`, the business types it is for. A store user is given only the ones for its location's type |
| GET, PATCH, PUT, DELETE | `/api/admin/promotions/{id}` | read / update / delete |
| GET, POST | `/api/admin/templates` | list (built-ins first) / create a custom `{name, kind, html?, css?}`. A store user is not given a design that only promotions hidden from it (not for its location's business type) use |
| GET, PATCH, PUT, DELETE | `/api/admin/templates/{id}` | read / update / delete (custom only; delete falls back) |
| POST | `/api/admin/templates/{id}/clone` | clone a built-in or custom `{name?}` (not a day template: 400) |
| PUT, DELETE | `/api/admin/templates/{id}/backgrounds/{portrait\|landscape}` | upload (raw image body) / remove |
| GET | `/api/admin/business-types` | the business types `[{id, name, label, noun}]` (store users too; `src/business-types.js`, docs/DATA-CONTRACT.md → "Business types") |
| GET, POST | `/api/admin/services` | list (store users too; each with its `sku`, item 42) / create (administrators; `sku` optional: `PHS-` and a short code, unique, else made from the label) |
| GET, PATCH, PUT, DELETE | `/api/admin/services/{id}` | read / update (the `sku` never changes: a different one is refused, 400) / delete |
| GET | `/api/admin/audit?limit=&entity=&entityId=` | newest first, up to 500 |
| GET | `/api/admin/brand-campaigns`, `/api/admin/brand-campaigns/{id}` | logged history, store users too: the brand campaigns as last saved (by `sortOrder`, then brand) |
| POST, PATCH, PUT, DELETE | `/api/admin/brand-campaigns…`, `…/{id}`, `…/{id}/thumbnail` | `410 retired`: brand campaigns are no longer managed here (REQUIREMENTS.md item 47) |
| POST | `/api/admin/promo-taps`, `/api/admin/promo-taps/undo` | `410 retired`: enquiries and sales are no longer logged here (store users and HQ) |
| GET | `/api/admin/promo-totals?storeCode=<code>\|all` | logged history: enquiries and sales per item: `{storeCode, stores, timeZone, today, weekStart, rows: [{promoKind, itemId, name, detail?, featuredIn?, removed, today, week, toDate}], summary: {brandCampaign, service, brand, pharmacy, legacyPromotion}}`, each count `{enquiry, sale}`; `legacyPromotion` rows are the promotion-level counts from before item 38 (history only). Today and This week (from Monday) are Australia/Sydney days. HQ: one store or all; a store user: their own store(s) only. `&byStore=1` adds `byStore: [{storeCode, rows}]`, each store's own rows with any enquiry or sale to date |
| GET | `/api/admin/promo-series?storeCode=<code>\|all&from=&to=&metric=sale\|enquiry` | logged history: per-day counts of `metric` per item for `from`…`to` (Sydney days, at most 28, default the last 14 to today) and the previous range of the same length: `{storeCode, stores, timeZone, today, metric, from, to, previousFrom, previousTo, keptFrom, days, previousDays, series: [{promoKind, itemId, name, detail?, featuredIn?, removed, current, previous, total, previousTotal, storeCount}], summary: {brandCampaign, service, brand, pharmacy: {current, previous}}}` (docs/DATA-CONTRACT.md → Logged history). Store scope as promo-totals (another store: 403); 400 for a bad day, metric or a range over 28 days |
| GET | `/api/admin/promo-records?storeCode=<code>` | logged history: records and streak: `{storeCode, timeZone, today, weekStart, streak {days, from, loggedToday}, records [{group, name, today, week, bestDay, bestWeek, recordThisWeek}]}` for Brand campaigns, Sales Promos, Morning and Afternoon (sales only; a week is Monday to Sunday, Sydney). A store user only their own store. |
| GET | `/api/admin/promo-activity?storeCode=<code>\|all&from=&to=&event=&promo=&offset=&limit=` | logged history, administrators only: every tap and undo event, newest first, on Sydney days `from`…`to` (default the last 3 days, at most 92), filtered by `event` (`all`\|`sale`\|`enquiry`\|`undo`) and `promo` (`all`\|`brandCampaigns`\|`salesPromos`\|`morning`\|`afternoon`), paged (`limit` 1–200, default 25; `all=1` every row) → `{total, truncated, rows: [{id, at, date, time, storeCode, pharmacy, event, undone?, undoes?, name, sku, category, promotion, group, loggedBy, publish?}], …}`; `publish` is a sale's (or an undo's) Transaction API status (item 44) |
| GET | `/api/admin/settings/transaction-api` | The PH Transaction API settings, administrators only, used while sales logged before 28 Dec 2026 still wait: `{baseUrl, baseUrlIsDefault, defaultBaseUrl, token: {set, last4?, setAt?, setBy?}, sendVoids, secretStore, pending, retired, version, updatedAt}`. The token is never returned |
| PUT | `/api/admin/settings/transaction-api` | `{baseUrl?, token?, sendVoids?}`: save the address (https, a host `PS_TRANSACTION_API_ALLOWED_HOSTS` allows), set or replace the token (envelope-encrypted; audit-logged with its last 4), switch voids on or off. `410 retired` once nothing waits, as for the next two POSTs |
| DELETE | `/api/admin/settings/transaction-api/token` | Remove the token (audit-logged) |
| POST | `/api/admin/settings/transaction-api/test` | Test connection: the API's ping, then an empty batch with the token → `{ok, step, message}` |
| POST | `/api/admin/settings/transaction-api/send-pending` | Send every sale still waiting now → `{sent, failed, pending, settings}` |
| POST | `/api/admin/videos` | Download MP4: `{pharmacyId, promotionId, orientation}`, or `{pharmacyId, templateId, orientation}` for one of the location's own templates → `201 {id, status: "queued", …}`. `409 template-not-available` when the promotion is not for the location's business type, `409 hours-from-ph` when the design shows opening hours, `409 details-missing` when one of head office's details is empty (`details.missing` lists them), `429 video-busy` while another video is being made, `503` when this deployment has no worker (`PS_SCREEN_PAGE_URL` and a dispatcher) |
| GET | `/api/admin/videos/{id}` | `{id, status, progress, orientation, seconds, fileName, url, error}`: `url` (a download link that expires after an hour) once `done`, `error` (a plain message) once `failed` |

Rules the API enforces:

- **Store codes** are 2-32 letters, digits and hyphens, stored upper-case,
  and unique across pharmacies. **Promo IDs** are 1-40 lower-case letters,
  digits and hyphens (used as `promo=<id>`), unique across promotions, and
  fixed once created (409 `promo-id-fixed`). `local-promo` is reserved (409
  `reserved-promo-id`). Both
  checks run inside the write transaction, so two concurrent writes cannot
  both claim one.
- **Optimistic concurrency**: send `If-Match: "<version>"` (or
  `expectedVersion` in the body or query) on an update or delete; if someone
  else saved first you get 409 `version-conflict` instead of overwriting
  them.
- Template HTML and content strings may not hold `<script>`, `<iframe>`,
  `<object>`, `<embed>`, `<frame>`, `<base>`, `<meta>`, `<link>`, inline
  event handlers or `javascript:` URLs; template CSS may not hold `</style>`,
  `@import`, `expression()` or `javascript:`. They render on unattended
  public screens.
- Fields a request sends that an entity doesn't have are dropped. Media
  references are set only by the upload endpoints.
- **Logged history** (`src/promo-performance.js`) is read only: nothing creates, changes or deletes a brand campaign,
  a tap or a counter. A store user reads only the store codes in their session (`actor.stores`), whatever the request
  says. The one write left is a waiting sale's `publish` status, by the outbox drain (`src/transaction-api.js`).
- Refused requests (401/403/4xx) write nothing and log nothing.

## Configuration

All non-secret; set as function environment variables.

| Variable | Default | |
| --- | --- | --- |
| `PS_ADMIN_CLAIM` | `admin` | custom claim that marks an admin |
| `PS_ALLOWED_ORIGINS` | none | comma-separated origins allowed to call admin endpoints from a browser (the admin editor's origin) |
| `PS_MEDIA_BUCKET` | `<project>-pharmacy-screen-media` | bucket for logos and backgrounds; deploy `rules/storage.rules` to it |
| `PS_FIRESTORE_ROOT` | `pharmacyScreen` | top-level collection |
| `PS_REGION` | `australia-southeast1` | function region (the same as the Location API proxy, `ph-proxy/`, and `firebase.json`'s rewrites) |
| `PS_MIN_INSTANCES` | `0` | instances kept warm; above 0 is a monthly cost, only with the owner's yes |
| `PS_RATE_LIMIT_SCREENS_PER_IP_PER_MIN` | `600` | `GET /api/screens/**` per client address per minute, per instance (`429` past it; `0` = off) |
| `PS_TRUSTED_PROXY_HOPS` | `1` | `X-Forwarded-For` entries our platform appends; the address the limit counts (`src/rate-limit.js`) |
| `PS_SCREEN_PAGE_URL` | none | this site's `pharmacy-screen.html`, which Download MP4 renders; unset: `/api/admin/videos` answers 503 |

`POST /api/csp-report` takes the Content-Security-Policy reports the screen and the editor send and logs one short
line per violation (`[csp] report <directive> blocked <origin> on <path> …`, never a full URL or query string),
at most 30 per client address a minute; it always answers `204`.

Grant the admin role: `node scripts/set-admin-claim.js --project rob-ph-demos --uid <uid>`
(`--revoke` to take it away). The user gets it on their next sign-in or token
refresh.

## Run locally

```
cd pharmacy-screen-promo-template/pharmacy-screen/config-api
npm install
npm run dev            # http://localhost:8787/api, in-memory, token "dev-admin" (admin) / "dev-viewer" (non-admin)
curl -H "Authorization: Bearer dev-admin" localhost:8787/api/admin/templates
```

`npm run dev:seed` starts it already holding the seed data (`../seed/`: the five launch pharmacies, the
default promotions and the service library). To load the same data into Firestore, run the seed script
(`node ../seed/seed.js --project rob-ph-demos`, see `../seed/README.md`); it writes through
`src/service.js`, using its create functions' `{ id }` option (fixed ids, so a re-run finds its records; the
HTTP API never passes it).

## Tests

```
npm test               # API and validators against the in-memory adapters (no network)
                       # (PS_TEST_STORE=<module> runs the API suite on another store; aws/test/ uses it for DynamoDB)
npm run test:emulator  # Firestore + Storage rules and the Firestore adapter, on the emulators (needs Java)
```

`npm test` covers CRUD of every entity, 401/403 on every admin route,
template-delete fallback, unique store codes and promo IDs (including
concurrent creates), the public read returning no secret or admin fields,
the audit log, versions, uploads and validation, the logged history
(`test/promo-performance.test.js`: writes refused, reads, store scoping, totals across stores, Sydney day and week
boundaries), settling the outbox (`test/transaction-api.test.js`), a location's own templates and their images
(`test/own-templates.test.js`), business types (`test/business-types.test.js`) and what a store user may change (`test/store-scope.test.js`). `test/legacy-writes.js` is the last release's
writing code, kept only to give those tests real history. `aws/test/` runs the API, logged history,
own templates, business types and store user suites against the DynamoDB store. `test:emulator` loads the
real repo-root `firestore.rules` and `rules/storage.rules` and checks that no
client (anonymous, signed in, or even with the admin claim) can write
anything under `pharmacyScreen/`, that admin records and the audit log are
not client-readable, and that only the published config and media are
public.

## Deploying

Deployed to our test environment (Firebase project rob-ph-demos) by the
one-command deploy, `npm run deploy` in `pharmacy-screen-promo-template/`
(see that folder's README for the URLs). It deploys this folder as the
functions codebase `pharmacy-screen-config-api`, with the settings in
`.env.rob-ph-demos` (non-secret), rewrites `/api/screens/**`, `/api/admin/**`
and `/api/health` on the Hosting site to `pharmacyScreenConfigApi`, creates
the media bucket `rob-ph-demos-pharmacy-screen-media` and deploys
`rules/storage.rules` to that bucket only, never to the project's default
bucket (the menu-board demo uses it).

**The screen reads this** through `fromPublishedConfig()` in
`../js/live-data.js`, which maps it onto the render engine's
`fixtures/config.json` shape: a promotion's `template.kind` is the fixture's
`base` (`promotion-scenes` → `t_scenes`, `opening-hours` → `t_hours`,
`occasion` → `t_occ_<occasion>`),
`colours` is `brand`, `logo` is a URL, and `promotions` is keyed by promo ID
with that pharmacy's `content` inside. `../test/live-data.test.mjs` builds a
published config with `src/publish.js` and checks the mapping, so a change to
either side shows up there.
