# Admin editor (`admin/`)

The signed-in admin web app for the Pharmacy Screen Promo Template: the concept prototype's editor (v41),
saving to the config API instead of browser storage. Static ES modules, no build step, PH design system
(Roboto, Material Symbols, `#169bc2`). It renders the content frame only, with nothing `position: fixed`, so
it can be iframed into HQ Admin.

Spec: the project's requirements 7, 9-19 and 25 (the pharmacy view).

## What it edits

| Area | What | Saved through |
|---|---|---|
| Toolbar | **Promo preview** drop-down (the pharmacy whose content is edited and previewed, or a **Master template** first, one per business type; otherwise the same list as Settings → Locations) and the Settings / Back to promotions toggle | `GET /api/admin/pharmacies/{id}` |
| Master template | First entry of Promo preview: each promotion's default content, edited like a pharmacy's (no details or branding; preview in the default colours, with `${Suburb}`, `${StoreName}` and `${Phone}` shown as written: `previewPharmacy()` in `js/model.js`, preview only). A promotion with no master yet starts from a pharmacy's content (picked in the notice) until edited or **Save as master** | `PATCH /api/admin/promotions/{id}` (`master`) |
| Inheritance (on a pharmacy) | For a promotion with a master, each section (greeting, promotion slots, walk-in close, Open today bar; headlines, address) shows **Inherited from master** (read-only, `inert`) or **Managed separately**. **Edit for this pharmacy** makes it the pharmacy's own and shows a message that the master no longer reaches it; **Revert to master** inherits it again. A new pharmacy starts with the masters and inherits all of these. Seasonal content is not inherited: it is always the pharmacy's own (the Seasonal row below) | `PUT …/content/{promotionId}`, then `PATCH /api/admin/pharmacies/{id}` (`detached`) |
| Promotions (shared by all locations) | Tabs, New promotion (name, promo ID, template, including an occasion, and Schedule), rename, change promo ID (unique), Schedule (No schedule by default, or Annual with Starts / Ends dates that repeat every year; not on Seasonal, whose seasons have a Dates card), delete (click twice) | `/api/admin/promotions` |
| Schedules (this pharmacy) | On any promotion but the five standard ones, for a saved pharmacy, in both views (`js/schedules.js`): the count, the state now and its next change, a table (Name, Mode, Start, End, Repeat), **Add New Schedule**, and Edit and Delete under the three dots. The server's messages show on the fields they are about. Read-only when Personalisation Hub manages them; **Managed by** shows to an administrator only where that provider is on. [docs/SCHEDULE-CONTRACT.md](../../docs/SCHEDULE-CONTRACT.md) |
| Template | Drop-down and the Edit HTML modal: built-ins read-only, Clone template, rename, delete (its promotions fall back to the built-in), portrait/landscape backgrounds, HTML with `${…}` token chips, scoped CSS, Reset to default | `/api/admin/templates` |
| Scenes (scenes templates) | Top: Greeting, one scene per service (rich-text headline, accent line, chip label, searchable Material Symbols icon, line 1, line 2), per-scene duration, drag-and-drop and up/down reorder, delete, Add promotion from the location's business type's services (searchable, grouped; Close adds nothing) or blank, a just-added promotion deleted with one click, Tail: Walk-in close, Footer: Open today bar (show toggle and four messages with `${CloseTime}` / `${OpenTime}`; "Open today bar in the preview" tabs show each message in the preview, preview only) | `PUT /api/admin/pharmacies/{id}/content/{promotionId}` |
| Sales Promos (sale template) | The first tab (`model.js` → `orderPromotions`), with no promotion settings section and no Delete. Scene 1: headline lines 1 and 2, the brands (1–6: add, remove, reorder), caption line 1, caption line 2 worked out from the end date; scene 2: offer lead-in, value (1–99, with %), suffix, **End date** (a date picker, with its wording "Wednesday 2nd December" shown beside it), panel label; seconds per scene (hidden in the pharmacy view); Footer band (derived lines, or **Write my own**). Nothing reads as a schedule (Personalisation Hub schedules the sale): an end date already over at the store gets only a small hint under the field (`#slEndPast`, `model.js` → `saleDatePassed`). The copy is the pharmacy's own (no Inherited / Managed separately bar) | `PUT /api/admin/pharmacies/{id}/content/{promotionId}` |
| Opening hours (hours templates) | Three rich-text headlines, each with its seconds on screen (1–60; default 2.7, 2.7, 2.6), show address toggle | the same |
| Seasonal (occasion templates) | **Currently active promotion** drop-down in place of Template (Fallback, Christmas, New Year's, Australia Day, Valentine's Day, Easter, Anzac Day): opens on what the pharmacy's screens play today (`model.js` `seasonOf`, the screen's `liveOccasion`, by the store's date, `model.js` `storeToday`; that line ends "· on display"), and picking one only previews and edits it (`occPick` in `editor.js`, never saved). **Activate on display** beside it (pharmacies only, not the master template) saves `content[<promotion id>].activation = {occasion, until}` (`activationUntil` in `js/render.js`: the season's scheduled end date; the Fallback during a season: that season's end; what the schedule plays anyway clears it) and reads **On display** when the one picked is already playing. The drop-down keeps one width (`.occ-pick` in `css/admin.css`), and in the pharmacy view takes the whole row (`.occ-only`), so the selected line is never squashed by the button. The Fallback shows a "When it plays" card and its three beats (2 s, 3 s, 2 s, fixed) instead of dates and seconds; a season shows then that season's **Dates** card (**Starts** / **Ends**, day and month, saved as `from` / `to` in the pharmacy's own content; its header reads **Every year: <start> to <end>**; Easter shows its worked-out Good Friday to Easter Monday instead; the same pickers in the pharmacy view) and its beats (Christmas 2, the others 3; seeded with seconds that total a 7 s loop, and sharing a 12 s loop when none are set): each with its seconds on screen (1–60), a rich-text **Main line** and, where the design has one, a plain **Small line above** (Australia Day's last beat: **Line below**). The preview draws the standalone design; paused, it holds the selected beat. Each occasion keeps its own copy. On a pharmacy the seasonal section is labelled **This pharmacy's own** (no Inherited / Managed separately toggle): its season, copy, dates and timings are never inherited live, and nothing done to the master reaches it. **Copy from master** (click twice; `copySeasonFromMaster` in `editor.js`) replaces the copy, dates and timings of the season on screen with the master's as they are now; it is disabled while the master has no seasonal copy. A pharmacy that has none of its own yet starts from what it plays (the master's), on the server before every write (`../config-api/src/seasonal.js` `ownSeasonal`) and in the editor (`model.js` `ownSeasonal`). Occasion templates have no Edit HTML (read-only, not cloneable) | `PUT …/content/{promotionId}` (a pharmacy's season, copy and dates), `PATCH /api/admin/promotions/{id}` (Master template: `templateId` and `master`) |
| + Add token | On the label row of every copy field, in the admin and pharmacy views (`rich-text.js`): the rich-text fields (each headline, the hours headlines, the seasonal Main lines, the Open today bar messages; `rt()`) and the plain ones (accent lines, Line 1 / Line 2, service chip labels, the seasonal Small line above / Line below; `pt()` / `bindPlainText()`): a menu of Store name, Suburb, Store code, State and Phone number (`ADD_TOKENS` in `js/tokens.js`; the store's data carries no "From Personalisation Hub" sub-line) that inserts `${Token}` at the caret (else at the end). Escape or a click elsewhere closes it. Under each copy field, the `${…}` tokens it uses as chips (`tokenChips`, any token name; hidden when none), updated as you type | the field's own save |
| Settings → Tokens | Every `${…}` token the pharmacy's promotions use (its own copy, the master template's sections it inherits, the Open today bar, template HTML; layout slots and the live `${StoreName}` / `${CloseTime}` / `${OpenTime}` excluded; `${StoreName}` is shown beside the Pharmacy name label in Pharmacy details; on screens it is the Location API's store name, the Pharmacy name only when that is blank), with the promotions using each and an input to set its value by hand (blank = the store's data, shown as the placeholder; no input for a token Personalisation Hub fills for a verified Screen device ID). Data tokens first, then the others by name; a value no promotion uses any more is still listed so it can be cleared (`model.js` `usedTokens`) | `PATCH /api/admin/pharmacies/{id}` (`tokens`) |
| Settings → Locations | Location picker, Add location, Reset (launch pharmacies: back to the seed content), Delete (click twice) | `/api/admin/pharmacies` |
| Settings → details → Business type | `#sType` (administrators): Pharmacy, Dentist or Medical centre, from `GET /api/admin/business-types`. Decides the master template and the services offered (`masterFor`, `servicesFor` in `js/model.js`) and the wording (`say()` and `[data-say]`). On a saved location whose old services are in use it asks first (`#typeDlg`) | `PATCH /api/admin/pharmacies/{id}` (`businessType`, `confirmServices`) |
| Settings → Pharmacy details | **Screen device ID** first (`#sDevRow`, full width, with its help line): the Personalisation Hub device ID of one of the pharmacy's screens (PH's Location API is looked up by device only). Entered on paste, Enter or leaving the field (`commitDevice` in `js/editor.js`; **Check**, `#sDevCheck`, reads it again), it is read through the proxy (`api.campaignData`, `GET /api/device/{id}/campaign_data`) and the store's name, code, address, phone, timezone, today's hours and logo show under it (`#sDevInfo`, "Live from Personalisation Hub · read <time>"). Once verified, every value PH supplies is managed there (`model.js` `phFieldsOf` / `applyPh` / `phManaged`, `applyLocks` in `js/editor.js`): the name and store code take PH's, a hand-set `${Suburb}`, `${State}`, `${Phone}` or `${StoreCode}` that PH fills is dropped, and the inputs for them (name, store code, those tokens, and the logo upload when PH has a `logo_url`) are hidden; PH's values show as one read-only line under the field (`#sDevSum`, e.g. "Beaumaris Pharmacy · VIC-MP-001 · Beaumaris 3193") above the store details, each marked with the token it fills. A value PH has none for keeps its input. The list is saved with the device as `phFields` and the config API keeps those values (`config-api/src/validate.js` `lockPhFields`); a pharmacy verified before then takes it when next opened. Clearing the ID brings every input back. It is saved only when PH confirms the store is this pharmacy's: another store's device ("This device belongs to … not this pharmacy"), a malformed or unknown ID, PH unreachable or its API not set up each show a plain message (`model.js` `deviceIdError`, `lookupError`) and save nothing. No ID: a prompt here and "· no screen device ID" in the pharmacy lists. Then name and store code (unique, checked as you type and again by the API). The device ID is never published to the screens | `PATCH /api/admin/pharmacies/{id}` (`device`, `phFields`; `''` clears both), `GET /api/device/{id}/campaign_data` |
| Settings → Branding | Primary and accent colours; logo (transparent PNG) upload, replace, remove | `PATCH …/{id}`, `PUT/DELETE …/{id}/logo` |
| Settings → Personalisation Hub API | API base URL and write-only token (Save / Replace / Remove; only its last 4 characters are ever shown) | `/api/settings/ph-api` |

**Promo Performance** (`js/performance.js`): a store user (a Retail Admin session, `me.admin !== true`) lands
here instead of the editor (`startPerformance` in `editor.js`). It has two tabs (REQUIREMENTS.md item 39): **On your
screens** (`#pfScreens`, everything below) and **Results** (`#pfResults`, `js/results.js`: range, compare and Sales /
Enquiries controls, the four tiles, a per-day SVG line chart with dashed previous-period lines and legend chips, and
the table, from `api.promoSeries` → `GET /api/admin/promo-series`, reloaded each time the tab is shown; for a store user also
**Your records** under the chart and the logging streak, `#pfRecords`, from `api.promoRecords` → `GET /api/admin/promo-records`).
Every tap floats a "+1" and drops confetti, and a sale that sets a record shows the banner `#pfCele` (`js/celebrate.js`,
REQUIREMENTS.md item 40; nothing moves with reduced motion; an administrator's `?store=` link has no records). It reads the brand campaigns and this store's totals
(`api.listBrandCampaigns`, `api.promoTotals`) and logs or undoes one tap per click (`api.logTap`, `api.undoTap`;
`config-api/src/promo-performance.js`), counting it at once and taking it back if the server refuses. Undo is enabled
only while that item has a tap of that kind today. Taps go against the brand campaigns and **What your screens are
promoting** (REQUIREMENTS.md item 38): one row (`.pi`) per service and brand the pharmacy's Active promotions feature,
worked out in `model.js` `promotedItems` (the promotion-scenes slots' services, Sales Promos' brands, from the full
pharmacy record read with `api.getPharmacy`, as the screen plays them) and sent with its `name` and `featuredIn`;
never against a promotion. **Manage promotions** and a promotion's **Edit promotion**
call `openEditor` (which loads the pharmacy the first time, then shows `#app`, the pharmacy view below, on that
promotion); **← Promo Performance** (`#perfBack`) goes back and refreshes the numbers. Its layout is container
queries on the page (`perf`), each brand card (`bc`), each service or brand row (`pi`) and each promotion row (`pr`)
in `css/admin.css`. An
administrator's `?store=` link lands here too, for that pharmacy, as the store sees it. **Your promotions** (the
pharmacy's own promotions, by their own names, in tab order) have no counts and no Log buttons: Sales Promos, Morning,
Afternoon and their clones (`model.js` `hasActiveSwitch`) have an Active / Inactive switch on the row (`.pr-switch`,
state from `promotionState`), Closed and Seasonal none, and every row's three dots have Edit promotion. The switch
saves through `onSetState`, which the editor queues on the pharmacy's save chain (`savePromotionState`, `api.setPromotionState`) so its version stays
current. The editor's **Active** switch (`#pmActive`, `renderActiveSwitch`) does the same for the promotion on
screen, on the same promotions only (REQUIREMENTS.md item 37).

**Brand Campaigns** (`js/brand-campaigns.js`): head office's page for the brand campaigns pharmacies see, where
an administrator (not on a `?store=` link) lands (`openBrandCampaigns` in `editor.js`). **Manage templates**
(`#bcManage`, `openTemplates`) opens the template editor, which loads its pharmacy the first time (`loadEditor`: the
pharmacy or master template last picked, else the first pharmacy), and the editor's **← Brand Campaigns**
(`#bcBack`) comes back. A store user and an administrator's `?store=` link land on Promo Performance instead, and
the config API refuses brand campaign writes from anyone but an administrator. Two tabs (`#bcTabs`, item 41):
**Brand campaigns** (`#bcCampaigns`, the default) and **Results** (`#hqResults`). Each campaign is drawn with Promo
Performance's own card (`brandCardInner` in `performance.js`) without the Log buttons, and no numbers. The three dots open
its fields under the card (Thumbnail image, Brand, Campaign, Thumbnail label, Thumbnail headline). The thumbnail
image is any photo the browser decodes (up to 20 MB): `cropThumbnail` centre-crops it to 330:400 on a canvas,
resizes it to exactly 330 × 400 and re-encodes it as a JPEG (quality 0.88) before upload; the admin can drag the
picture (or use the arrow keys) in the crop frame beside the upload to move the crop;
the card follows each keystroke and **Done** saves (`api.createBrandCampaign` / `updateBrandCampaign`, then
`setBrandThumbnail` or `removeBrandThumbnail`). **Remove from pharmacies** asks first (`#bcDelDlg`). Leaving the tab
saves an open card first. **Results** (`js/hq-results.js`) is the pharmacy Results tab's layout and helpers
(`change`, `linesFor` from `results.js`) with a **Pharmacy** drop-down first (`#hqStore`: All pharmacies, then each
pharmacy by name), then range, compare and Sales / Enquiries; the four tiles; the chart with Show and legend chips;
and **Brands and services** (Brand or service, SKU, Promotion, Pharmacies, Last N days, Previous period, Change; brand
campaigns, then brands, then services, each by this period; Pharmacies is "N of M" from the series' `storeCount`,
"All" for a brand campaign, or the pharmacy's name). No records or streak. One `api.promoSeries(<all or a store
code>, …)` call per choice, again each time the tab is shown. **Activity log** (`js/activity-log.js`, REQUIREMENTS.md
item 43; `#hqLog`): the heading (the standard ALL CAPS section label, `.sect`) and, 8px beneath it, the count line
"Showing N of M transactions" (`#alCount`, in the text colour with the numbers bold), the filters row
(`#alStore`, `#alRange` with `#alCustom` dates, `#alEvent`, `#alPromo`, and the icon-only `#alExport` at its right
end), the table (`#alBody`, 25 a page, newest first) and the pager (`#alPager`), from `api.promoActivity` →
`GET /api/admin/promo-activity`, reloaded each time the tab is shown. Export to Excel fetches every row for the filters
(`all=1`) and writes an .xlsx in the browser (`js/xlsx.js`). Its last column, **Transaction API** (item 44), is each
sale's publish status (`publishStatus()`: Sent / Pending / Failed / Not sent / Not set up, and Not corrected on an
undo of a sale already sent) with a status dot and the reason as the cell's `title` and `aria-label`.
**Settings → Transaction API** (`#txApiCard`, editor.js "Transaction API", administrators only): the address
(`#txBase`), the write-only token (`#txTok`, `#txSave` / `#txRm`, `#txState` shows only its last 4), **Test
connection** (`#txTest`, the answer in `#txMsg` / `#txErr`), the waiting count with **Send pending now**
(`#txPending`, `#txSend`) and the voids switch (`#txVoids`, off by default), from `api.getTransactionApi` and friends
→ `/api/admin/settings/transaction-api[/token|/test|/send-pending]`. The dev server answers with a mock Transaction
API (`transactionApi` on its handle; any token except `refused-token`).
Layout: container queries on the page (`perf`), each row (`bcr`) and card (`bc`).
**SKU, RRP and Category** (REQUIREMENTS.md item 42): the card's fields include SKU, RRP $ (optional) and Category
(`model.js` `CATEGORIES`, `skuProblem`, `parseRrp`), checked before Done; the card's `.bc-sku` line reads "SKU … · RRP
$… · Category" here (`brandCardInner(…, {full: true})`) and "SKU …" on Promo Performance. The editor's Sales Promos tab
has the same three fields under each brand (`sale.brandDetails`, keyed by `itemKey`, moved on a rename), What your
screens are promoting shows each item's SKU, the service picker shows each library service's `PHS-` SKU, and both
Results tables have a SKU column.

**Pharmacy view** (`admin/?store=<store code>` or `?storeCode=`, read by `model.js` `storeFromQuery`; the site root
`<site>?store=<code>` redirects here with its query, and a value that is not a store code's shape, such as an unresolved
`${StoreCode}`, shows "Location not found", `isStoreCode`): after
sign-in the editor is locked to that pharmacy (`S.lock` in `editor.js`, `applyLock`): the page is titled
"Display Promotions" and shows only the promotions. The toolbar (Promo preview and Settings) is hidden, so the
pharmacy's details, tokens and branding, Settings → Pharmacies and Personalisation Hub API are not reachable; its
content is edited as in the admin view. The grey promotion section (promotion name, promo ID, template, Edit HTML
and the `promo=` line) is not shown on Morning, Afternoon, Closed or any other non-occasion promotion
(`renderPromoMeta` hides `#promoMeta`); on the Seasonal promotion only the Currently active promotion drop-down and Activate on display show (each option is the season's name and its dates in brackets, "Christmas (15 Dec – 27 Dec)", in both views: `model.js` `seasonOptionLabel`, from the same `seasonDates` as the Dates card; `relabelSeasons` in `editor.js` updates them when a date changes). Seasonal is the pharmacy's own, as in the admin
view: the drop-down sets this pharmacy's season, the season's Dates card has the same **Starts** / **Ends** pickers
(Every year: start to end), both save to this pharmacy only, the section reads **This pharmacy's own**, and **Copy
from master** (click twice) takes the master's copy and dates for the season on screen. New / Delete promotion and the master template
are hidden, and every write handler for them returns early. Each inherited section's action reads "Edit"; every
scene's seconds-on-screen control is hidden (`hideTimings`: timings are set by an administrator); Add promotion is
hidden once a promotion has 3 slots (`PHARMACY_MAX_SLOTS`; the admin view allows 6); the `${Suburb}` hint
(`#dpHint`), "Remote config for this pharmacy" (`#cfgBox`) and the Copy experience URL / Playback duration row
under the preview (`#cpRow`, with its tooltip) are hidden; and "Restore to default"
replaces the "shared by all pharmacies" tag (`renderRestore` / `restoreDefaults`: two clicks, then the pharmacy's
content takes each master's copy and `detached` is cleared, so every section inherits again; seasonal content is
left alone: `detached` keeps `"occasions"` and the pharmacy keeps its own season, copy and dates). An unknown store code shows "Location not found". It never writes the
remembered pharmacy. The OIDC sign-in keeps the page's query across the round trip (`auth.js`, `pending.back`).
The link grants nothing: the server decides by the session. An administrator can open the pharmacy view for
any pharmacy. A Retail Admin session from Personalisation Hub is a store user: it always opens this view, for its
own store, without the admin role, and a store code in the URL that is not its own shows "Access denied". The
API holds a store user to the routes marked `store` in `../config-api/src/api.js` and to its own pharmacies
(`../config-api/src/service.js`); every other call still requires the admin role
([docs/PH-EMBED.md](../../docs/PH-EMBED.md)).

Edits save as you type (debounced, about half a second), with "Saving… / All changes saved" beside the title.
Every write carries the record's version (`If-Match`), so an edit made on top of another admin's newer save
is refused (409) and the editor asks you to reload instead of overwriting it. The server checks the admin
role on every call and writes an audit entry for every save; nothing is kept in browser storage except view
preferences (orientation, last pharmacy, last device ID looked up per store).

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
Copy experience URL (`pharmacy-screen.html?device=${UniqueDeviceID}&promo=<id>&orientation=<o>`, the full URL
in a wrapping tooltip on hover). In PH's content frame the Clipboard API is refused, so the button falls back
to the copy command on a selected text field (`copyText()` in `js/editor.js`); if that is refused too, the URL is
shown selected in a read-only field under the button (`#cpField`) for Ctrl+C / Cmd+C. Beside it, "Playback duration: Ns" is the number to enter in the campaign: the
promotion's total length plus one second, rounded up (`playbackSeconds()` in `js/model.js`), so the last scene
finishes. It updates live as scenes are added, removed or retimed, and its info icon's tooltip gives the campaign
setup steps (Creative tab → Experience URL → paste the URL, set the playback duration, save and activate). A pharmacy
with a Screen device ID is previewed with its store's live data (`liveFor()` in `js/editor.js`: the device's last
read, used only when its store code is the pharmacy's), passed through the screen's own store mapping
(`campaignForPreview()` then `storeModel()`), so every promotion in both orientations shows its own opening hours,
Open today bar, Closed next opening, suburb, store name and logo; the pill then reads "Live opening hours" and its
tooltip says when and for which store it was read (`previewDataLabel()` in `js/model.js`). It is read when the
pharmacy is picked and on Check, through the proxy's cache; nothing polls. Otherwise (no device ID, nothing read,
and always for the master template) the preview uses sample opening hours (`sampleCampaign()` in `js/model.js`:
Monday to Friday 9:00–17:30, Saturday 9:00–13:00) and no suburb, and says so: the "Sample opening hours" pill (`#pvData`), under the preview directly to the right of
Play/Pause on the same row (`.controls .pvnote`, never shrunk, wrapped or cut short; nothing about it shows above the preview), with an info icon
(`#pvInfo`) whose tooltip (`#pvTip`) says how to get live data (add the Screen device ID in Settings) and that each
screen uses its own store's actual opening and closing hours from Personalisation Hub, for the day and time the
promotion plays. The tooltip opens above the controls row, from its
left edge and never wider than it, so it is not clipped in a narrow preview column or by the bottom of the frame.
The scene time ("1.1s / 11.0s · 5 scenes", `#tlTime`) is on its own line, right-aligned, under the scene bar.

**Download MP4** (`#dlBtn`, Material Symbols `download`, at the end of the Play/Pause row) downloads an MP4 of the
promotion on the preview, for the selected pharmacy, in the orientation on the Portrait/Landscape tabs, in the
Android 12 signage format (`../../README.md` → "Download MP4"). It is made on the server from the real screen page
with the pharmacy's Screen device ID, so it shows the store's own name and opening hours, not the sample ones; a
Seasonal promotion plays the season in the Currently active promotion drop-down. Disabled (`aria-disabled`, so its
tooltip still shows) for the master template ("Pick a pharmacy to download its video.") and for a pharmacy with no
device ID ("Add this pharmacy's screen device ID in Settings to download its video."). A click first sends any
edit still waiting (`Save.flush()`) and makes nothing if a save failed; its tooltip says it uses the saved
version. While the video is made the button reads "Preparing video…" (an hourglass when narrow) and cannot be
clicked again, and the line under the row (`#dlMsg`) says how far it has got ("Preparing video… 40%"); then the
browser downloads `<pharmacy>-<promotion>-<orientation>-<seconds>s_android.mp4` and the line keeps a link to it
(the link expires after an hour). A failure (another video being made, the screen not loading, a loop over 120 s,
a poll the server refuses such as a 401 once the sign-in has ended, 8 failed polls in a row, or no result after
20 minutes, the server's render lease) is a plain message on that line and the button is usable again. Hidden in the pharmacy view (`?store=`): the endpoint is admin only (`downloadMp4()` in
`js/editor.js`, `POST /api/admin/videos` then `GET /api/admin/videos/{id}`).

## Files

| File | What it does |
|---|---|
| `index.html` | The page: sign-in gate, editor, Settings, Edit HTML dialog, preview. |
| `config.js` | Deployment settings: `apiBase`, `screenPage`, `auth` (`mode: 'ph'` with Personalisation Hub's origins in `auth.ph.parentOrigins` on our Firebase environment, the Firebase web config, or OIDC endpoints on AWS). Non-secret. |
| `css/admin.css` | The prototype's editor styles plus the sign-in gate and save status, laid out with container queries (see Layout above). The screen itself uses `../css/screen.css`. |
| `js/editor.js` | The editor: state, rendering, what each save sends, preview loop. |
| `js/performance.js` | Promo Performance, a store user's landing page: brand campaigns and what the screens are promoting (each service and brand of the Active promotions; tap to log an enquiry or a sale, undo) and the pharmacy's promotions (an Active switch on Sales Promos, Morning, Afternoon and clones; Edit promotion); the counts shown are today's, with no period switch. Also exports the brand campaign card Brand Campaigns reuses. |
| `js/schedules.js` | The Schedules section: list, state, add, edit, delete, and who manages them. Self-contained (`createSchedules({root, api, info})`), so another page can show it for its own templates |
| `js/celebrate.js` | Promo Performance celebrations (item 40): the "+1" beside a row's counts, confetti inside the page frame (bigger for a record), the record banner's and streak badge's words; nothing with prefers-reduced-motion. |
| `js/brand-campaigns.js` | Brand Campaigns, head office's page: the Brand campaigns, Results and Activity log tabs; the brand campaign cards as pharmacies see them, inline editing, the thumbnail photo cropped and resized to 330 × 400 in the browser, Remove from pharmacies. |
| `js/hq-results.js` | Brand Campaigns → Results: the pharmacy Results tab for all pharmacies or one (Pharmacy drop-down, range, compare, Sales / Enquiries, tiles, chart, Brands and services table with Pharmacies). |
| `js/activity-log.js` | Brand Campaigns → Activity log (item 43): every enquiry, sale and undo error, filters (Pharmacy, date range with Custom range, Event, Campaign or promotion), the paged table and Export to Excel |
| `js/xlsx.js` | A minimal .xlsx writer (one sheet of text cells in an uncompressed zip, formula-injection guard) for the Activity log export |
| `js/save-queue.js` | The write queue: one chain of writes per record, debounced edits, the save-status pill's state, and `flush()` (waits for every write, including follow-ups, before the editor switches or deletes a pharmacy). |
| `js/rich-text.js` | Copy fields: rich text (headlines, bar messages: bold, regular, italic, accent, line break; `rt()`) and plain lines (`pt()`), each with + Add token and the tokens it uses. |
| `js/icon-picker.js` | The searchable Material Symbols picker for a service chip. |
| `js/model.js` | No DOM: admin records → render config, content defaults, validation, service filter, experience URL, playback duration, `editsSince()` (what changed while a create was in flight). Unit-tested in `../test/admin-model.test.mjs`. |
| `js/api.js` | API client for the config API (including Promo Performance's brand campaigns, taps and totals) and the PH API proxy. |
| `js/auth.js` | Sign-in. `auth.mode: 'ph'` (our Firebase environment): no sign-in of its own; the Personalisation Hub page that embeds the editor (HQ Admin or Retail Admin) hands over its session by `postMessage`, the server swaps it for a short editor session carrying the role (administrator, or store user for one store) and its stores, and anything else shows "Access denied" ([docs/PH-EMBED.md](../../docs/PH-EMBED.md)). The Firebase sign-in is the fallback while `PS_ADMIN_AUTH=ph+firebase` (`auth.ph.fallback: 'firebase'`). `auth.mode: 'firebase'`: Firebase Auth (Google or email and password); OpenID Connect with PKCE on AWS (Cognito or the retailer's identity provider, one Sign in button, tokens in this tab's session storage, silent refresh); or a pasted token for local development. |
| `js/icons.js` | The Material Symbols names for the icon picker. |
| `tools/dev-server.mjs` | Everything on one local origin, in memory, loaded with the seed (below). For tests it also returns `downHosts` (add a PH base URL's host and the mock Location API refuses it: failover) and `logLines` (every line the config API and the proxy logged). Used by `test/editor.e2e.mjs` and `../test/e2e/full-stack.test.mjs`. |
| `test/editor.e2e.mjs` | End-to-end tests in Chromium against the dev server. |
| `test/brand-campaigns.e2e.mjs` | Brand Campaigns end to end as an administrator: the two tabs, new, edit, thumbnail, remove (checked on the store's Promo Performance), Results (All pharmacies and one pharmacy, Pharmacies counts vs name, range, compare, Sales / Enquiries, Show, legend), and the layout of both tabs at HQ Admin frame widths; a store user can't reach it. |
| `test/schedules.e2e.mjs` | The Schedules section end to end: as a store user, handed to the mock Personalisation Hub and back, a change by someone else, and tablet and phone widths. |
| `test/promo-performance.e2e.mjs` | Promo Performance end to end as a store user (`dev-store`): taps, undo, today's counts with no period switch, what the screens are promoting (one row per service and brand, In: …, an inactive promotion's items dropping off and coming back with their counts), the row Active switches (Sales Promos, Morning, Afternoon only), a new promotion starting Inactive and the editor's Active switch (not on Closed or Seasonal), Edit promotion / Manage promotions, and the layout at the Retail Admin frame widths. |

## Run it locally

```bash
cd pharmacy-screen-promo-template/pharmacy-screen/admin
npm run dev       # http://localhost:8790/admin/  access token: dev-admin (dev-viewer is a signed-in non-admin;
                  # dev-store is a store user for VIC-MP-004 and lands on Promo Performance)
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
