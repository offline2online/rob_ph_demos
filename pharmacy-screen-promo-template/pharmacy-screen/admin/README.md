# Admin editor (`admin/`)

The signed-in admin web app for the Pharmacy Screen Promo Template: the concept prototype's editor (v41),
saving to the config API instead of browser storage. Static ES modules, no build step, PH design system
(Roboto, Material Symbols, `#169bc2`). It renders the content frame only, with nothing `position: fixed`, so
it can be iframed into HQ Admin.

Spec: the project's requirements 7, 9-19, 51 (Templates), 52, 54 and 55 (the store's page) and 53 and 56 (a location's details).

## What it edits

| Area | What | Saved through |
|---|---|---|
| Toolbar | **Promo preview** drop-down (the pharmacy whose content is edited and previewed, or a **Master template** first, one per business type; otherwise the same list as Settings → Locations) and the Settings / Back to editing toggle | `GET /api/admin/pharmacies/{id}` |
| Master template | First entry of Promo preview: each promotion's default content, edited like a pharmacy's (no details or branding; preview in the default colours, with `${Suburb}`, `${StoreName}` and `${Phone}` shown as written: `previewPharmacy()` in `js/model.js`, preview only). A promotion with no master yet starts from a pharmacy's content (picked in the notice) until edited or **Save as master** | `PATCH /api/admin/promotions/{id}` (`master`) |
| Inheritance (on a pharmacy) | For a promotion with a master, each section (greeting, promotion slots, walk-in close, Open today bar; headlines; a day template's copy) shows **Inherited from master** (read-only, `inert`) or **Managed separately**. **Edit for this pharmacy** makes it the pharmacy's own and shows a message that the master no longer reaches it; **Revert to master** inherits it again. A new pharmacy starts with the masters and inherits all of these. | `PUT …/content/{promotionId}`, then `PATCH /api/admin/pharmacies/{id}` (`detached`) |
| Templates (shared by all locations) | Tabs; Template name, Code (fixed) and Design. Sales Promos and the six day templates have no settings (`model.js` `isBuiltInPromotion`); a copy of one keeps its design. Making, duplicating and deleting them is on the Templates page (below) | `/api/admin/promotions` |
| Local promos | A location's own (`js/own-templates.js`): on the store's page, and at the top of the full editor for a saved location. The list, newest first, with previews and the switch (one is active at a time), New local promo, which opens the promo editor (`js/promo-editor.js`, a page of its own), Rename, Duplicate and Delete; and, for one made in an older layout, its form: crop frames or the sale's fields, each text's Effect and Order, live preview with Replay, and Save (`docs/USER-GUIDE.md` → "Local promos") | `/api/admin/pharmacies/{id}/templates…` |
| Design | Drop-down and the Edit HTML modal: built-ins read-only, Clone template, rename, delete (its promotions fall back to the built-in), portrait/landscape backgrounds, HTML with `${…}` token chips, scoped CSS, Reset to default | `/api/admin/templates` |
| Scenes (scenes templates) | Top: Greeting, one scene per service (rich-text headline, accent line, chip label, searchable Material Symbols icon, line 1, line 2), per-scene duration, drag-and-drop and up/down reorder, delete, Add promotion from the location's business type's services (searchable, grouped; Close adds nothing) or blank, a just-added promotion deleted with one click, Tail: Walk-in close, Footer: Open today bar (show toggle and four messages with `${CloseTime}` / `${OpenTime}`; "Open today bar in the preview" tabs show each message in the preview, preview only) | `PUT /api/admin/pharmacies/{id}/content/{promotionId}` |
| Sales Promos (sale template) | The first tab (`model.js` → `orderPromotions`), with no promotion settings section and no Delete. Scene 1: headline lines 1 and 2, the brands (1–6: add, remove, reorder), caption line 1, caption line 2 worked out from the end date; scene 2: offer lead-in, value (1–99, with %), suffix, **End date** (a date picker, with its wording "Wednesday 2nd December" shown beside it), panel label; seconds per scene (hidden in the pharmacy view); Footer band (derived lines, or **Write my own**). Nothing reads as a schedule (Personalisation Hub schedules the sale): an end date already over at the store gets only a small hint under the field (`#slEndPast`, `model.js` → `saleDatePassed`). The copy is the pharmacy's own (no Inherited / Managed separately bar) | `PUT /api/admin/pharmacies/{id}/content/{promotionId}` |
| Opening hours (hours templates) | Three rich-text headlines, each with its seconds on screen (1–60; default 2.7, 2.7, 2.6) | the same |
| Day templates (Christmas, New Year's, Australia Day, Valentine's Day, Easter, Anzac Day) | A tab each (`renderOccasion` in `editor.js`): the beats of the design (Christmas 2, the others 3; seeded with seconds that total a 7 s loop, and sharing a 12 s loop when none are set), each with its seconds on screen (1–60), a rich-text **Main line** and, where the design has one, a plain **Small line above** (Australia Day's last beat: **Line below**). One master section, **Inherited from master** or **Managed separately** like Morning's. The preview draws the standalone design; paused, it holds the selected beat. No dates, no Edit HTML | `PUT …/content/{promotionId}`, `PATCH /api/admin/pharmacies/{id}` (`detached`), `PATCH /api/admin/promotions/{id}` (Master template: `master`, `typeMasters`) |
| + Add token | On the label row of every copy field, in the admin and pharmacy views (`rich-text.js`): the rich-text fields (each headline, the hours headlines, the day templates' Main lines, the Open today bar messages; `rt()`) and the plain ones (accent lines, Line 1 / Line 2, service chip labels, the day templates' Small line above / Line below; `pt()` / `bindPlainText()`): a menu of Store name, Suburb, Store code and Phone number (`ADD_TOKENS` in `js/tokens.js`; the store's data carries no "From Personalisation Hub" sub-line) that inserts `${Token}` at the caret (else at the end). Escape or a click elsewhere closes it. Under each copy field, the `${…}` tokens it uses as chips (`tokenChips`, any token name; hidden when none), updated as you type | the field's own save |
| Settings → Tokens | Every `${…}` token the pharmacy's promotions use (its own copy, the master template's sections it inherits, the Open today bar, template HTML; layout slots and the live `${StoreName}` / `${CloseTime}` / `${OpenTime}` excluded; `${StoreName}` is shown beside the Pharmacy name label in Pharmacy details; on screens it is the Location API's store name, the Pharmacy name only when that is blank), with the promotions using each and an input to set its value by hand (blank = the store's data, shown as the placeholder). Data tokens first, then the others by name; a value no promotion uses any more is still listed so it can be cleared (`model.js` `usedTokens`) | `PATCH /api/admin/pharmacies/{id}` (`tokens`) |
| Settings → Locations | Location picker, Add location, Reset (launch pharmacies: back to the seed content), Delete (click twice) | `/api/admin/pharmacies` |
| Business type | `#sType` in Settings → details, administrators only (`changeType`): Pharmacy, Dentist or Medical centre, from `GET /api/admin/business-types`; a location being added has none until one is chosen (`lacksType`) and is not saved before. `#stType` on the store's page is the same, as text. Decides the templates (`availableFor`), the master template and the services offered (`masterFor`, `servicesFor` in `js/model.js`) and the wording (`say()` and `[data-say]`). On a saved location whose old services are in use it asks first (`#typeDlg`); an edit that could not be saved (`ph.unsaved`) asks too | `PATCH /api/admin/pharmacies/{id}` (`businessType`, `confirmServices`) |
| Settings → Pharmacy details | Store code (unique, checked as you type and again by the API) and business type, then head office's details, all optional (`js/details-form.js`, `js/details.js`; REQUIREMENTS.md item 56): name, suburb, phone, primary and accent colours, logo (transparent PNG). Saved as typed, only the field that changed; under each, who saved it last (Head office or This pharmacy) and when. The same form, with Save changes and Cancel, is in **Settings** on the store's page (`#stSettings`), for the location's own details (`preview` on the record, sent with `?for=previews`) | `PUT …/{id}/details`, `PUT/DELETE …/{id}/logo`, `PATCH …/{id}` (`storeCode`) |
| Settings → Personalisation Hub API | API base URL and write-only token (Save / Replace / Remove; only its last 4 characters are ever shown) | `/api/settings/ph-api` |

**Templates** (`js/library.js`, REQUIREMENTS.md item 51): the page an administrator lands on (`openLibrary` in `editor.js`).
One card (`.tl-card`, `js/cards.js`) per promotion record, in tab order. The preview is `renderScene` on the Pharmacy master's first scene,
held still, in portrait at 1080x1920 scaled to the card (a 9:16 box, whatever the editor's orientation), redrawn when the fonts are in; a design that can't be drawn shows its icon and
name. The seconds are the longest of the masters of the business types it is for (`masterSeconds`); **Available to** sets those (`askTypes`). The page is drawn from the editor's own
records and reads them again when it is shown after the editor or comes back into view (`refresh`); an answer that arrives
after it was left is dropped, because the editor is then bound to those records. A card, or Edit, calls `editTemplate`: always
the Pharmacy master of that template. **Settings** (`#tlSet`) calls `openSettings`, on the location last picked. New template
and Duplicate share one dialog (`#tlNew`; `codeError` in `js/model.js` checks the code as it is typed, the server again on
save); a copy is made on the server (`POST /api/admin/promotions` with `from`), a layout starts with a `master` of sample
wording. **← Templates** (`#ovBack`) comes back to the card. The last card, **Local promo** (`LOCAL`), is no record: only
Copy URL and the duration of the `local-promo` campaign.

**Settings → Transaction API** (`#txApiCard`, administrators only): shown only while sales logged before 28 Dec 2026
still wait to be sent (`pending` in `api.getTransactionApi`): the address (`#txBase`), the write-only token (`#txTok`,
`#txSave` / `#txRm`, `#txState` shows only its last 4), **Test connection** (`#txTest`, the answer in `#txMsg` /
`#txErr`), and the waiting count with **Send pending now** (`#txPending`, `#txSend`). A `410` from any of them (the last
sale was settled meanwhile) hides the section. The dev server answers with a mock Transaction API (`transactionApi` on
its handle; any token except `refused-token`).

**The store's page** (REQUIREMENTS.md items 52, 54 and 55; `openStore` in `editor.js`): where a store user (a Retail Admin session,
`me.admin !== true`) lands, and an administrator's `admin/?store=<store code>` or `?storeCode=` link (`model.js`
`storeFromQuery`; the site root `<site>?store=<code>` redirects here with its query, and a value that is not a store code's
shape, such as an unresolved `${StoreCode}`, shows "Location not found", `isStoreCode`). The app is locked to that location
(`S.lock`, `applyLock`) and `S.promotions` holds copies of head office's templates in the page's order, the four default promos
under the page's own names (`model.js` `storePromotions`; `hqName` is head office's). They are never saved from here.

- **The cards** are Templates' (`js/cards.js`), in one grid (`#owGrid`): New local promo (`#owNew`), the local promos (`#owList`), then the default and
  seasonal ones (`#stCards`). A heading spans the grid, so its group starts a new row; with no local promo (`.none`) the first two
  headings are hidden and New local promo is in one row with the default promos. The page is drawn once the local promos are read, so nothing moves along after it shows.
- **Local promos** (`js/own-templates.js`, mounted in `#stOwn`; in the full editor in `#ownCard`). A switch, and the other one going off, is
  drawn at once and saved one write after another (`change`); `L.data.templates` holds only what is known to be saved and
  `L.data.pending` the changes on their way, so one that is refused, or cannot reach the server, goes back at once with the
  reason in `#owErr` and is not part of a later save. The list is then read again, with no network once it is back. Redraws keep the previews (`drawStill`), the focus and, when nothing changed, an open menu.
- **Head office's templates** (`js/store-page.js`). A template with sections is the location's own once a section is
  (`detached`). A sale, or one with no master, has none (`wholeCopy` in `editor.js`): it is once the location has copy stored. What
  the editor fills in to show it is marked in `S.cur.follows` and never saved until something is changed. Closed is drawn closed
  (`closedHours`). One the location
  changed has **Use the HQ default** under its dots (`storeDefault`, asks first), and beside the names of any services it still
  shows from the old business type (`model.js` `otherTypeServices`). **Edit** opens the editor (`showStoreEditor`) without the
  administrator's parts: Promo preview and Settings (`#toolbar`), promotion settings, scene timings
  (`hideTimings`), the `${Suburb}` hint (`#dpHint`), the remote config (`#cfgBox`), Copy experience URL and Download MP4. A
  section reads "HQ default" or "Your version", with **Edit** and **Use HQ default**; Add promotion is hidden at 3 slots
  (`PHARMACY_MAX_SLOTS`; an administrator's limit is 6); **Restore to default** (`restoreDefaults`, two clicks) gives back all
  of the template that is open and leaves the others alone.
- **Settings** (`#stSettings`, `showStoreSettings`): the **Business type** (`#stType`, text: head office sets it), then the notice (`#stNote`) and the
  details form, for the location's own details, which only the previews on this page show (`withOwnDetails()` in `js/details.js`, `shownStore()` in `editor.js`). Going back with
  something unsaved asks first.
- Coming back into view reads the promos, the location and the masters again (`refreshStore`), dropped when something changed
  meanwhile.
- `body.store` makes everything pressed at least 44 px, info icons included (the drawing stays 16 px). Their tooltips open on a
  tap and close on a tap elsewhere; help here is never a `title`, which touch never shows.

`&promo=<code>` in the link opens that template's editor, or a message when the location does not have it (`openAsked`).

The link grants nothing: the server decides by the session. A store code in the URL that is not a store user's own shows
"Access denied", and the API holds a store user to the routes marked `store` in `../config-api/src/api.js`, to its own
location. There it may change the content of every head office template for its business type and which sections are its own (never the
scenes' seconds), its local promos and its own details for its previews (`../config-api/src/service.js`)
([docs/PH-EMBED.md](../../docs/PH-EMBED.md)). It never writes the remembered pharmacy. The OIDC sign-in keeps the page's query
across the round trip (`auth.js`, `pending.back`).

Edits save as you type (debounced, about half a second), with "Saving… / All changes saved" beside the title.
Every write carries the record's version (`If-Match`), so an edit made on top of another admin's newer save
is refused (409) and the editor asks you to reload instead of overwriting it. A location's details are the exception: they carry no version, and the last save of each wins. The server checks the admin
role on every call and writes an audit entry for every save; nothing is kept in browser storage except view
preferences (orientation, last pharmacy).

A new pharmacy is created as soon as its name and store code are valid. You can keep editing while that
request runs: when it finishes, whatever you changed in the meantime (details, and any promotion's content)
is saved to the new pharmacy, and the pill stays on "Saving…" until it has. Switching or deleting a pharmacy
waits for every save in flight first.

A pharmacy's content is stored per promotion record id. Switching a promotion to a template of the other kind
keeps the content of both kinds (a content object can hold `slots` and `headlines`), so switching back loses
nothing.

## Layout in the Personalisation Hub frame

The editor is shown in Personalisation Hub's content area, beside the left-hand menu, so its width changes when
the menu is expanded or collapsed. It lays itself out to the width of that frame, not the browser window, and
adjusts as soon as the menu changes, with no reload:

- CSS container queries, no viewport media queries: `body` is the frame container (`frame`), the editor column
  (`.edcol`) and the preview (`.pv`) are containers of their own. The preview column takes `clamp(360px, 36%, 400px)`
  of the frame and the editor the rest. Below a 920px frame (a tablet with the menu expanded: 1024 − 256 = 768px)
  the preview stays beside the editor and narrows to `clamp(240px, 38%, 360px)` (landscape `min(640px, 44%)`), so it
  never disappears below the editor; only a phone-sized frame (600px or less) puts the preview under the editor.
- Nothing wraps onto a second line. The promotion tabs stay on one line and scroll sideways when they don't fit,
  with left/right arrows and faded edges, and the selected tab is kept in view (also when the frame is resized).
  In a narrow editor column (700px or less) Reset, Settings and Edit HTML show as icons (their names stay in the tooltip and
  for screen readers); the pharmacy picker and the promo URL pill shorten with an ellipsis instead of pushing
  controls onto a new row. The preview's "Sample opening hours" pill sits beside Play/Pause and always shows in
  full, and Download MP4 ends the row: the scene time has its own line under the scene bar, so the controls row
  only holds the three and fits one line in every preview column. Download MP4 shows as its icon in a column under
  460px (every column beside the editor), and Play/Pause in one under 310px (a tablet frame's 240px and 271px
  columns), their names kept in the tooltip and for screen readers; under 270px the row's gaps narrow too.
- Nothing is `position: fixed`.
- The preview scrolls up with the page until its Portrait/Landscape tabs reach the very top of the frame, then
  stays there (`position: sticky; top: 0`) while the editor scrolls on. The preview screen is sized to the visible
  height (`100dvh`, falling back to `100vh`) less 274px for the tabs, the scene bar, the scene time, controls and Copy URL row, so the whole
  preview fits on a tablet with its browser bars showing.

`test/editor.e2e.mjs` checks this inside a stand-in PH shell (256px menu expanded, 70px collapsed) at 1280, 1440
and 1920px windows, toggling the menu back and forth with six extra promotions, and that with the menu expanded on
1024 and 1180px windows the preview stays beside the editor and in view in both orientations.

## Live preview

`../js/render.js` (the screen's own render engine) draws the selected promotion, fed the same config a screen
gets (`js/model.js` → `renderConfig()` maps the admin records). Portrait/Landscape tabs (on a promotion-scenes
promotion they also choose which wording the copy fields edit: in Landscape the intro lines, each slot's headline,
accent line and lines 1 and 2, and the close are the landscape wording, `landscape` beside the shared copy, an empty
field showing the portrait wording as its placeholder; `js/model.js` `landscapeText` / `setLandscapeText`), the scene timeline
with total time, Play/Pause, click a scene to jump to its editor and focus an editor to show its scene, and
Copy experience URL (`pharmacy-screen.html?device=${UniqueDeviceID}&promo=<id>`, the same in both orientations, the full URL
in a wrapping tooltip on hover). In PH's content frame the Clipboard API is refused, so the button falls back
to the copy command on a selected text field (`copyText()` in `js/editor.js`); if that is refused too, the URL is
shown selected in a read-only field under the button (`#cpField`) for Ctrl+C / Cmd+C. Beside it, "Playback duration: Ns" is the number to enter in the campaign: the
promotion's total length plus one second, rounded up (`playbackSeconds()` in `js/model.js`), so the last scene
finishes. It updates live as scenes are added, removed or retimed, and its info icon's tooltip gives the campaign
setup steps (Creative tab → Experience URL → paste the URL, set the playback duration, save and activate). A pharmacy
is previewed with head office's details of it, and on the store's page with the location's own over them (`shownStore()` in
`js/editor.js`, `previewStore()` in `js/model.js`), passed through the screen's own store mapping (`storeModel()`), so every
promotion in both orientations shows its suburb, name and logo. One that neither has shows its token as written. The opening hours are always a sample week (Monday to Friday 9:00–17:30, Saturday 9:00–13:00). A master template has no details, so it shows every token and the sample
week. `store.asWritten` lists those tokens, so a local promo keeps them (`../js/own-templates.js` drops any other that has no
value); a screen's store never has it. The pill (`#pvData`) says "Sample opening hours", under the preview directly to the right of
Play/Pause on the same row (`.controls .pvnote`, never shrunk, wrapped or cut short), with an info icon
(`#pvInfo`) whose tooltip (`#pvTip`, `PREVIEW_TIP`) says that a
screen fills in opening hours and tokens automatically with its own store's details from Personalisation Hub. The tooltip opens above the controls row, from its
left edge and never wider than it, so it is not clipped in a narrow preview column or by the bottom of the frame.
The scene time ("1.1s / 11.0s · 5 scenes", `#tlTime`) is on its own line, right-aligned, under the scene bar.

**Download MP4** (`#dlBtn`, Material Symbols `download`, at the end of the Play/Pause row) downloads an MP4 of the
promotion on the preview, for the selected pharmacy, in the orientation on the Portrait/Landscape tabs, in the
Android 12 signage format (`../../README.md` → "Download MP4"). It is made on the server from the real screen page
with head office's details of the pharmacy. Disabled (`aria-disabled`, so its
tooltip still shows) for the master template ("Pick a pharmacy to download its video."), for a design that shows opening hours (`showsHours()` in `js/model.js`), and for a pharmacy with one of its
details empty ("Add this pharmacy's phone in Settings to download its video."). A click first sends any
edit still waiting (`Save.flush()`) and makes nothing if a save failed; its tooltip says it uses the saved
version. While the video is made the button reads "Preparing video…" (an hourglass when narrow) and cannot be
clicked again, and the line under the row (`#dlMsg`) says how far it has got ("Preparing video… 40%"); then the
browser downloads `<pharmacy>-<promotion>-<orientation>-<seconds>s_android.mp4` and the line keeps a link to it
(the link expires after an hour). A failure (another video being made, the screen not loading, a loop over 120 s,
a poll the server refuses such as a 401 once the sign-in has ended, 8 failed polls in a row, or no result after
20 minutes, the server's render lease) is a plain message on that line and the button is usable again. Hidden on the store's page (`?store=`): the endpoint is admin only (`downloadMp4()` in
`js/editor.js`, `POST /api/admin/videos` then `GET /api/admin/videos/{id}`).

## Files

| File | What it does |
|---|---|
| `index.html` | The page: sign-in gate, editor, Settings, Edit HTML dialog, preview. |
| `config.js` | Deployment settings: `apiBase`, `screenPage`, `auth` (`mode: 'ph'` with Personalisation Hub's origins in `auth.ph.parentOrigins` on our Firebase environment, the Firebase web config, or OIDC endpoints on AWS). Non-secret. |
| `css/admin.css` | The prototype's editor styles plus the sign-in gate and save status, laid out with container queries (see Layout above). The screen itself uses `../css/screen.css`. |
| `js/editor.js` | The editor: state, rendering, what each save sends, preview loop. |
| `js/library.js` | Templates, the page an administrator lands on: a card per template with Copy URL and its playback duration, Edit, New template, Duplicate, Delete and the search. |
| `js/cards.js` | The cards Templates and the store's page share: the markup, a group's heading, what a click on one does, and its preview, drawn by the screen's render engine (its icon and name when it can't be, and until a card with `near` comes near the view) |
| `js/store-page.js` | Head office's templates on the store's page: Default promos and Seasonal promos |
| `js/menus.js` | The three-dots menus of a list: one open at a time, keyboard, Escape |
| `js/details.js`, `js/details-form.js` | A location's details: the list of fields, which are empty, the location's own over head office's, and the store data they make (the first); the form for them, in Settings and on the store's page (the second) |
| `js/promo-editor.js` | The local promo editor: the preview (press, drag, arrows), the controls, undo and redo, uploads and Save. |
| `js/promo-design.js` | What it does to a design, with no DOM: a new one, ready-made looks, lines, order, Use for everything, what is saved. |
| `js/own-templates.js` | Local promos: the list, the switch and the form of the older layouts. The drawing and the image geometry are the screen's own (`../js/own-templates.js`) |
| `js/image-prep.js` | A picked image checked (type by content, 20 MB) and made small enough to send |
| `js/save-queue.js` | The write queue: one chain of writes per record, debounced edits, the save-status pill's state, and `flush()` (waits for every write, including follow-ups, before the editor switches or deletes a pharmacy). |
| `js/rich-text.js` | Copy fields: rich text (headlines, bar messages: bold, regular, italic, accent, line break; `rt()`) and plain lines (`pt()`), each with + Add token and the tokens it uses. |
| `js/icon-picker.js` | The searchable Material Symbols picker for a service chip. |
| `js/model.js` | No DOM: admin records → render config, content defaults, validation, service filter, experience URL, playback duration, `editsSince()` (what changed while a create was in flight). Unit-tested in `../test/admin-model.test.mjs`. |
| `js/api.js` | API client for the config API and the PH API proxy. |
| `js/auth.js` | Sign-in. `auth.mode: 'ph'` (our Firebase environment): no sign-in of its own; the Personalisation Hub page that embeds the editor (HQ Admin or Retail Admin) hands over its session by `postMessage`, the server swaps it for a short editor session carrying the role (administrator, or store user for one store) and its stores, and anything else shows "Access denied" ([docs/PH-EMBED.md](../../docs/PH-EMBED.md)). The Firebase sign-in is the fallback while `PS_ADMIN_AUTH=ph+firebase` (`auth.ph.fallback: 'firebase'`). `auth.mode: 'firebase'`: Firebase Auth (Google or email and password); OpenID Connect with PKCE on AWS (Cognito or the retailer's identity provider, one Sign in button, tokens in this tab's session storage, silent refresh); or a pasted token for local development. |
| `js/icons.js` | The Material Symbols names for the icon picker. |
| `tools/dev-server.mjs` | Everything on one local origin, in memory, loaded with the seed (below). For tests it also returns `downHosts` (add a PH base URL's host and the mock Location API refuses it: failover) and `logLines` (every line the config API and the proxy logged). Used by `test/editor.e2e.mjs` and `../test/e2e/full-stack.test.mjs`. |
| `test/editor.e2e.mjs` | End-to-end tests in Chromium against the dev server. |
| `test/library.e2e.mjs` | Templates end to end: the cards, Copy URL and what then plays on a screen, Edit and the way back (also with every answer 150 ms late), New template, Duplicate, Delete, the search, a store user refused, and the layout at the Personalisation Hub frame widths. |
| `test/store-page.e2e.mjs` | The store's page end to end, with every answer 150 ms late: what is and is not there, the site root with `?store=`, one promo of each kind, the switch, the order by mouse, touch and keyboard, refused changes, Morning's own services and back to the HQ default, what the server refuses, and the layout and 44 px targets from 320 px up. |
| `test/promo-editor.e2e.mjs` | The local promo editor end to end, with every answer 150 ms late: a new promo, Save, animation, order, drag, images, colours, refused files, no network, reduced motion, touch, keyboard, tablet and phone widths, head office at a location. `FONTS=<ms>` holds the web fonts back, `FONTS=none` blocks them. |
| `test/own-templates.e2e.mjs` | Editing a local promo in an older layout end to end: each layout, both orientations, crop, refused files, rename, duplicate, delete, unsaved changes, another store, phone to desktop widths. |

## Run it locally

```bash
cd pharmacy-screen-promo-template/pharmacy-screen/admin
npm run dev       # http://localhost:8790/admin/  access token: dev-admin (dev-viewer is a signed-in non-admin;
                  # dev-store is a store user for VIC-MP-004 and lands on the store's page)
npm test          # end-to-end tests (Playwright + Chromium, ~1 minute)
```

The dev server runs the config API and the PH API proxy in memory with the seed data, a local key standing in
for KMS, and a mock Location API answering from `../fixtures/campaign-data.json` for any saved token (devices
`DEVICE-VIC-MP-001` … `005`, `TEST`). It serves its own `config.js` in token mode; the deployed one uses the
Personalisation Hub session (`auth.mode: 'ph'`; `npm run dev:ph` runs that mode locally, with `/__ph-host.html`
playing the PH page, and `npm run test:ph` tests it).

## Deploying

`npm run deploy` in `pharmacy-screen-promo-template/` publishes the editor with the screen on our test
environment (Firebase project `rob-ph-demos`; URLs in that folder's README). It stages `admin/` without its
`test/`, `tools/`, package files and README, publishes `seed/fixtures/` beside it (so Reset works), rewrites
`/api/**` to the two functions, and writes the published `config.js` with the project's Firebase web app
config and the sign-in `PS_ADMIN_AUTH` names: `ph` (`auth.mode: 'ph'`, sign-in from Personalisation Hub only),
`ph+firebase` (the default: the same, with `auth.ph.fallback: 'firebase'`) or `firebase` (`auth.mode: 'firebase'`);
see [docs/PH-EMBED.md](../../docs/PH-EMBED.md) and `docs/CONFIGURATION.md` → `PS_ADMIN_AUTH`. The committed
`config.js` keeps `firebase: null`. The Firebase sign-in is the fallback while `PS_ADMIN_AUTH=ph+firebase`: grant its admins the `admin`
claim (`config-api/scripts/set-admin-claim.js`). To serve it anywhere else, serve `pharmacy-screen/`
statically the same way, set `auth.firebase` in `config.js`, and add the editor's origin to
`PS_ALLOWED_ORIGINS` / `PH_ALLOWED_ORIGINS` if it is served from a different origin than the API.

On AWS (`../../aws/`), `npm run deploy:aws` serves the same staged files from S3 through CloudFront and writes
`config.js` with `auth.mode: 'oidc'` and the sign-in endpoints (Cognito's hosted sign-in, or the retailer's
provider). Admins are the members of the Cognito group `admin`, or carry the admin claim the stack names.
`../../aws/test/ui/admin-oidc.test.mjs` tests this sign-in in Chromium.
