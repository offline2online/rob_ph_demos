# Test checklist

Run it twice: **first in our environment** (Firebase `rob-ph-demos`, before anything is shared), **then in
miPharmacy's** (their AWS account, connected to their PH instance) for sign-off. Each line has what to do and
what you should see. Tick both columns before go-live.

Set these first:

| | Our environment | miPharmacy's environment |
|---|---|---|
| `<site>` | `https://rob-ph-demos-pharmacy-screen.web.app` | The `SiteUrl` the AWS deploy printed (or your domain) |
| Admin | `<site>/admin/` (Firebase sign-in, `admin` claim) | `<site>/admin/` (Cognito or your IdP, admin group/claim) |
| A registered device ID | Ask the account owner for a test device in our PH | A real screen's `UniqueDeviceID` in your PH |

## A. Automated checks (no PH, no cloud)

From a clean checkout, in `pharmacy-screen-promo-template/`:

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| A1 | `npm run check:all` | All pass: deploy config, screen, config API, proxy, seed, handover docs | ☐ | ☐ |
| A2 | `cd pharmacy-screen && npm run test:ci` (needs Chromium) | Units, the copy-fit audit (every pharmacy × promotion × scene × orientation × bar state), the last-frame hold of every campaign (each promotion, the Fallback and every season, portrait and landscape) and end to end pass | ☐ | ☐ |
| A3 | `npm run check:aws` | AWS adapters, Lambda entries, CDK template, deploy plan and OIDC sign-in pass | ☐ | ☐ |

## B. Install

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| B1 | Ours: `npm run deploy`. AWS: `npm run deploy:aws -- --region <r> --admin-email <you>` into an empty account | Finishes and prints the Admin, Screen, Campaign and API URLs | ☐ | ☐ |
| B2 | `curl <site>/api/health` | `{"ok":true}` | ☐ | ☐ |
| B3 | Open `<site>/pharmacy-screen.html?device=TEST&promo=morning&orientation=portrait&mockapi=1` | A Beaumaris morning promotion plays from mock data | ☐ | ☐ |
| B4 | Sign in to Admin as a user **without** the admin role | "Admin role required"; no editor | ☐ | ☐ |
| B5 | Sign in as an admin; load launch data (ours: `node pharmacy-screen/seed/seed.js --project rob-ph-demos`; AWS: `npm run seed:aws -- --region <r>`) | Five pharmacies, promotions Sales Promos, Morning, Afternoon, Closed, Seasonal (tabs in that order), 28 services in Add promotion. On an upgraded deployment, re-running the seed adds Sales Promos and leaves the other four promotions and every pharmacy's copy as they were | ☐ | ☐ |

## C. PH API token

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| C1 | Settings → enter the PH API token → Save | Shows "set" and the last 4 characters only; the field is empty | ☐ | ☐ |
| C2 | Reload Settings; inspect the network response of `GET /api/settings/ph-api` and the page source | No token anywhere: only `set`, `last4`, `setAt`, `setBy` | ☐ | ☐ |
| C3 | Look at the stored record. Ours: Firestore `pharmacyScreen/private/settings/phApi`. AWS: DynamoDB item `pk = pharmacyScreen#private` | Only an envelope (`ciphertext`, `iv`, `tag`, `wrappedKey`, `keyId`) and `last4`; no plaintext token | ☐ | ☐ |
| C4 | AWS only: CloudTrail → KMS `Decrypt` events | Only from the `PhApi` role, with the encryption context | n/a | ☐ |
| C5 | Search function logs (Cloud Logging / CloudWatch) for the token's first 8 characters | Not found | ☐ | ☐ |
| C6 | Replace the token with a new one | A screen keeps loading within 15 s; the audit log has the change with last 4 only | ☐ | ☐ |
| C7 | As a non-admin, call `PUT <site>/api/settings/ph-api` with a sign-in token | 403 `FORBIDDEN`; nothing changes | ☐ | ☐ |

## D. Device and store data

Use the campaign URL with a real device: `<site>/pharmacy-screen.html?device=<device id>&promo=morning&orientation=portrait&debug=1`.

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| D1 | Open it | The debug panel shows the right store code and store for that device | ☐ | ☐ |
| D2 | Check the greeting | `${Suburb}` is the store's suburb (a store with no suburb shows the greeting with no trailing comma) | ☐ | ☐ |
| D3 | `promo=closed` | That store's weekly opening hours, "Public Holidays: Please call to confirm" and its phone number (a store with special hours set in PH in the next 90 days: those, under "Special hours", instead of the "Public Holidays" line) | ☐ | ☐ |
| D4 | Debug panel → store time | The store's local time in `store_timezone` (also when the browser is in another zone) | ☐ | ☐ |
| D5 | Change the store's hours in PH | The screen shows the new hours within about 35 s, without a reload | ☐ | ☐ |
| D6 | `device=UNKNOWN-123` | "Screen not set up" with the device ID shown | ☐ | ☐ |
| D7 | No `device=`, and `device=${UniqueDeviceID}` unswapped | "Invalid screen URL" | ☐ | ☐ |

## E. "Open today" bar

With `debug=1`, use the panel's test time (or `now=<day>-<HH:MM>`), on a store open e.g. 08:30–19:00:

| # | Time | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| E1 | Before opening (`now=mon-07:00`) | "Opens today at 8.30AM" | ☐ | ☐ |
| E2 | Open (`now=mon-12:00`) | "Open today until 7PM" | ☐ | ☐ |
| E3 | Last 30 minutes (`now=mon-18:45`) | "Closing soon · 7PM" | ☐ | ☐ |
| E4 | After close (`now=mon-20:00`) | "Closed now" | ☐ | ☐ |
| E4a | Opening hours card (`promo=closed`) at `now=mon-07:00`, `mon-12:00`, `mon-18:45`, `mon-20:00` | The card's badge reads CLOSED NOW, OPEN NOW, CLOSING SOON, CLOSED NOW; on a real device during the store's open hours (Sydney/Melbourne time) it reads OPEN NOW | ☐ | ☐ |
| E5 | A session crossing midnight (mock `device=TEST-LATE-NIGHT&mockapi=1`) | Open after midnight until the close time on the next day | ☐ | ☐ |

## F. Promotions, orientations, copy

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| F1 | Play every promo ID (`morning`, `afternoon`, `closed`, `occasions` and any you added) in `orientation=portrait` | Each plays its scenes in order once, then stays on its last scene (Seasonal: its last beat), fully drawn, with no fade out; 30 s later it is still there. Seasonal's decorations keep moving | ☐ | ☐ |
| F1a | Switch to another tab and back (or reload) while a promotion holds its last scene; then add `&loop=1` to the URL | Shown again or reloaded, it plays from the first scene; with `loop=1` it goes back to the first scene after the last and loops, as before | ☐ | ☐ |
| F2 | The same in `orientation=landscape` | Each plays, with the brand arrow instead of the triangle; on Morning, Afternoon and Closed the arrow is narrow (under a third of the screen), the headline wraps inside it and the tiles or opening hours fill the rest | ☐ | ☐ |
| F2a | Play `promo=closed` in `orientation=landscape` and stand back from the screen | The opening hours card fills most of the screen right of the brand arrow (about half the screen's width, four fifths of its height), each day and its times in large type that reads from a distance, with the public holiday note and phone number under it; nothing touches the arrow or leaves the screen | ☐ | ☐ |
| F2b | In `orientation=landscape`, watch the left-hand brand panel on `morning`, `afternoon` and `closed` | The logo and the headline (with its accent line) are centred in the coloured panel, left to right and level with the arrow's point; the headline is large (about 96px on a 1080p screen, slightly smaller for a long word such as "Vaccinations") and no line leaves the panel | ☐ | ☐ |
| F3 | Seasonal: in the editor pick each of the six seasons in **Currently active promotion** and watch the preview; on the screen use `&date=` with a day inside each season, with the campaign's playback duration as the editor shows (8 s with the seeded timings) | The editor shows **Loop 7s** for every season (Christmas 3 + 4 s, New Year's and Australia Day 2 + 2 + 3, Valentine's Day and Anzac Day 3 + 2 + 2, Easter 2 + 3 + 2); the screen plays each occasion's own full-screen animation, its copy as beats over those 7 s, played once through with the last beat then staying on screen while the decorations keep moving (`loop=1` loops them; the editor's preview loops) (Christmas: the tree photo with sparkles, 2 beats); no logo, brand panel or Open today bar; Anzac Day fades only | ☐ | ☐ |
| F3b | Seasonal dates: open the screen URL with `&date=2026-12-20`, then `2027-01-02`, `2027-01-26`, `2027-02-14`, `2027-03-26`, `2027-04-25` (nobody changes anything) | Christmas, New Year's, Australia Day, Valentine's Day, Easter, Anzac Day in turn; in the editor, Christmas's Dates card shows 15 Dec to 27 Dec and Easter shows Good Friday to Easter Monday; the Currently active promotion drop-down lists each season with its dates ("Christmas (15 Dec – 27 Dec)", "Australia Day (26 Jan)"), and changing Christmas's Ends date changes its line in the drop-down | ☐ | ☐ |
| F3c | Fallback: open the screen URL with `&date=2026-03-15` (outside every season), then `2026-12-28` and `2027-01-06` (the day after New Year's ends), for two pharmacies' devices (`DEVICE-VIC-MP-001`, `DEVICE-VIC-MP-003`) | Outside every season the Fallback plays: the pharmacy's brand colour fills the screen, "Thank you, <its suburb>" slides up (0–2 s), "for supporting your local pharmacy" comes in beneath (2–5 s), the logo and pharmacy name settle in at the bottom with a shimmer (5–7 s), then it holds; the logo is the same one, drawn the same way, as on that device's Morning and Afternoon (straight on the brand colour, no white tile behind it); each device shows its own colours, logo, name and suburb, `${Suburb}` never shows as written; 28 Dec plays New Year's, 6 Jan the Fallback again; the screen is never blank. The editor shows **Loop 7s** and playback duration 8 s on the Fallback | ☐ | ☐ |
| F3d | Currently active promotion: open a pharmacy's Seasonal promotion (admin and `?store=` views) on a day outside every season | The drop-down shows **Fallback · on display** and **On display** (disabled). Pick Christmas: the preview plays Christmas and the screen does not change. Click **Activate on display** (tooltip: until 27 Dec): within the config poll the screen plays Christmas; with `&date=2026-12-28` New Year's, with `&date=2027-01-06` the Fallback, and with `&date=2027-11-23` (next year) the Fallback again (not carried over). Change Christmas's Dates to 1 Dec–24 Dec: it plays and ends on those dates, and the same dates hold the next year. The master template shows no Activate on display | ☐ | ☐ |
| F3e | Store segment (Personalisation Hub): a pharmacy outside the promotion store segment | The Seasonal campaign is not sent to its screens, so no seasonal or Fallback promotion shows there (targeting is set on the campaign in Personalisation Hub, not in this editor) | ☐ | ☐ |
| F3a | Timings: in the editor change the seconds of a Closed headline and of an occasion beat, then set the campaign's playback duration to the one the editor shows | The timeline, Loop and Playback duration follow; on the screen that headline and that beat stay up for the new time, the last scene finishes, and the occasion's fades still play | ☐ | ☐ |
| F4 | Watch every scene of every promotion in both orientations | No headline, accent line or line leaves the brand panel or the screen (A2 checks the seeded copy automatically) | ☐ | ☐ |
| F5 | In the editor, make a headline very long | The preview shrinks it to stay inside the panel | ☐ | ☐ |
| F6 | `promo=nope` | "Promotion not found" | ☐ | ☐ |
| F7 | Sales Promos: open the editor as an administrator, pick Beaumaris, open **Sales Promos** (the first tab) | Tabs read Sales Promos, Morning, Afternoon, Closed, Seasonal; no promotion settings section. The preview plays scene 1 (BIG BRAND / SALE, four brand cards popping in one after another, the caption), the brand colour fills the screen, then scene 2 (UP TO, 30% counting up from 0 with a bounce, OFF, the pulsing "SALE FINISHES Wednesday 2nd December" panel, the brand line), with the sale footer band throughout; Loop 10s, playback duration 11 s | ☐ | ☐ |
| F7a | Change the offer value to 25, remove one brand and add another, pick a different end date with the date picker | The preview, caption line 2, the panel and the footer all follow, and the weekday shown is right for the date | ☐ | ☐ |
| F7b | Switch to Vermont South, then sign in as a store user (Retail Admin) | Vermont South shows the defaults in its own colours and logo, without Beaumaris's edits. The store user edits only their own pharmacy's Sales Promos copy, and it saves | ☐ | ☐ |
| F7c | `promo=sale&mockapi=1` in portrait and landscape, also with six long brand names and with one brand | It plays and loops cleanly (`loop=1`), or holds the offer when played once; nothing leaves the screen or its box | ☐ | ☐ |
| F7d | Set the end date to yesterday; open `promo=sale&mockapi=1` with a pharmacy whose end date is yesterday, portrait and landscape, and leave it running across 12:00 and midnight | The screen keeps playing Sales Promos (never Morning or Afternoon): Personalisation Hub schedules it and the end date is wording only. The editor shows no "Sale has ended" on the tab or at the top, only the hint "This date has passed. The screen still plays whenever Personalisation Hub schedules it." under the date field; the preview still plays the sale with that date's weekday | ☐ | ☐ |
| F7e | Set the end date to a future date | The hint under the date field disappears | ☐ | ☐ |

## G. Failover and errors

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| G1 | Settings → put an unreachable base URL first and the real one second | Screens still load (the proxy falls back to the second) | ☐ | ☐ |
| G2 | Put only unreachable base URLs; open a fresh screen (private window) | "Screen data could not load" with a red "Offline · retrying" badge; it keeps trying | ☐ | ☐ |
| G3 | Same, on a screen that had loaded before | It keeps showing its last good screen | ☐ | ☐ |
| G4 | Restore the base URLs | Screens come back within about 35 s, no reload | ☐ | ☐ |
| G5 | Turn the player's network off for a few minutes, then on | It keeps playing, then resumes live updates | ☐ | ☐ |
| G6 | Restart the player while offline | It starts from its own copy and shows the last good data | ☐ | ☐ |
| G7 | From one address, request `/api/device/<made-up id>/campaign_data` for 100 different made-up ids within a minute, once one at a time and once all at the same moment | `404` for the first 30, then `429` with `Retry-After`; a real screen on that network still gets its data | ☐ | ☐ |
| G8 | AWS: call the API Gateway URL (`ApiGatewayUrl` output) directly, e.g. `/api/health` | `403`: only CloudFront may call it | ☐ | ☐ |
| G9 | With the report-only CSP live for a week, search the config API's logs for `[csp]` | No reports from players or the editor; then enforce it ([DEPLOYMENT.md](DEPLOYMENT.md) → "Content-Security-Policy") and check an injected inline script is blocked | ☐ | ☐ |
| G10 | From an Australian network, time `/api/screens/<code>` a few times (warm) | Under 150 ms | ☐ | ☐ |

## H. Editor

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| H1 | Change a headline in the editor | "All changes saved"; a running screen shows it within about 20 s, no reload | ☐ | ☐ |
| H2 | Add a pharmacy with a store code that already exists | Refused: "Store code … is already used by another pharmacy." | ☐ | ☐ |
| H3 | Upload a logo (transparent PNG); change colours | The preview and the screen use them | ☐ | ☐ |
| H4 | In the full editor (`<site>/admin/`, without `?store=`), click Copy experience URL under the preview | The button says "Copied" (also inside Personalisation Hub) and pasting gives `<site>/pharmacy-screen.html?device=${UniqueDeviceID}&promo=<id>&orientation=<o>` for the promotion and orientation on the preview (Seasonal: `promo=occasions` in every season), with Playback duration beside the button (the pharmacy view, H8, has neither) | ☐ | ☐ |
| H5 | Promo preview → Master template; change the Morning greeting's Line 2 | Every pharmacy whose greeting says "Inherited from master" shows it on screen within about 20 s; its logo and colours stay its own | ☐ | ☐ |
| H6 | On a pharmacy, Morning → greeting → Edit for this pharmacy; change Line 2; then change the master again | A message says the greeting is now managed separately; the screen keeps the pharmacy's copy; Revert to master brings the master's back | ☐ | ☐ |
| H7 | Open the editor in Personalisation Hub on a tablet (or a window about 1024–1180px wide); expand, then collapse, PH's left menu, in Portrait and Landscape | The preview stays on the right of the editor and in view in every state; it narrows with the menu expanded and never drops below the editor | ☐ | ☐ |
| H8 | Open `<site>/admin/?store=VIC-MP-002` and sign in; on Morning, Edit on the greeting, change Line 1; Edit on the promotion slots, delete one, then Add promotion → Blank promotion; on Morning, Afternoon and Closed look above the sections, below them and under the preview; open Seasonal and pick Easter, then Christmas (screen URL with `&date=2026-07-01`, a day outside every season); reload; click Restore to default twice; then open `<site>/admin/?store=NOPE-1` | The page is titled "Display Promotions" and shows only the promotions: no Promo preview, no Settings; "Restore to default" replaces "shared by all pharmacies" at the top; each inherited section's action reads "Edit"; no scene shows a seconds-on-screen field; Add promotion is hidden at 3 slots and back after a delete; edits save and the screen shows them within about 20 s; Restore to default brings every section back to "Inherited from master" and the screen plays the master's copy; Morning, Afternoon and Closed show no promotion settings section (no promotion name, promo ID, template, Edit HTML or `promo=` line) and there is no New promotion or Delete promotion; no "Use ${Suburb} in any line…" hint and no "Remote config for this pharmacy" under the promotions; no Copy experience URL or Playback duration row under the preview; Seasonal shows only the Season drop-down (no name, promo ID, `promo=` line or Edit HTML) and the screen plays the season picked; its Dates card shows "Every year: 15 Dec to 27 Dec" for Christmas with Starts / Ends pickers that change only this pharmacy's dates; in the full editor, changing Seasonal in Promo preview → Master template changes no pharmacy's screen; the reload keeps the lock; NOPE-1 shows "Pharmacy not found" | ☐ | ☐ |
| H10 | Settings → Beaumaris Pharmacy → Screen device ID: one of its screens' device IDs. Then Promo preview → Beaumaris, Sales Promos, Portrait, click **Download MP4** under the preview | Download MP4 sits beside Pause and the "Live opening hours" on one line (also at 1024, 1180 and 390px windows); it shows "Preparing video…" with a percentage under the row and can't be clicked again; then `beaumaris-pharmacy-sales-promos-portrait-<n>s_android.mp4` downloads. Played, it matches the live screen for Beaumaris (its own name and hours, not the sample), runs one full loop and loops cleanly | ☐ | ☐ |
| H11 | Switch to Landscape and download again; then Vermont South (with its device ID) on Morning, and on Seasonal with a season picked in Currently active promotion | 1920x1080 in the landscape layout; each file shows that pharmacy's and promotion's content (the Seasonal one, the season picked) | ☐ | ☐ |
| H12 | Promo preview → Master template, hover Download MP4; then a pharmacy with no Screen device ID; then click Download MP4 in a second browser while a video is being made | Disabled, tooltip "Pick a pharmacy to download its video." / "Add this pharmacy's screen device ID in Settings to download its video."; the second browser says "A video is already being made. Try again in a minute." and its button is usable again | ☐ | ☐ |
| H13 | Load the downloaded portrait and landscape MP4s into campaigns on Android 12 DMP players | It plays and loops (A1 checks the format with ffprobe: `pharmacy-screen/test/e2e/video.test.mjs`) | ☐ | ☐ |
| H14 | Settings → Beaumaris Pharmacy: paste one of its screens' device IDs into **Screen device ID** (the first field) | Under it: Beaumaris Pharmacy, VIC-MP-001, the address, phone, timezone and today's hours, "Live from Personalisation Hub · read <time>"; name and store code unchanged, or a different name offered with "Use Personalisation Hub's" | ☐ | ☐ |
| H15 | Back to promotions, Beaumaris: Sales Promos, Morning, Afternoon, Closed and Seasonal, Portrait and Landscape | The pill under the preview reads "Live opening hours"; Closed shows Beaumaris's own hours, Morning its suburb; a pharmacy with no device ID reads "Sample opening hours" and Settings prompts for the ID | ☐ | ☐ |
| H16 | Paste Beaumaris's device ID into Vermont South; then type `not a device!` and press Enter; then an unknown ID | "This device belongs to Beaumaris Pharmacy (VIC-MP-001), not this pharmacy."; "not a valid screen device ID"; "Personalisation Hub does not know this device"; none saved (reload shows the old ID) | ☐ | ☐ |
| H17 | Add pharmacy, paste a device ID of a store not set up yet | The pharmacy is created with the device ID and Personalisation Hub's name and store code, shown read-only under the device ID ("Brighton Pharmacy · VIC-MP-006 · Brighton 3186"); no name or store code input | ☐ | ☐ |
| H18 | A pharmacy with no device ID: check the inputs. Then paste Beaumaris's device ID `6890ee6121f42e90ded7baa4d80cc63b2a2b4eb4bfad71c88601712b5397aece`; reload; then clear the device ID | Before: name, store code, the Tokens inputs and the logo upload are shown and editable. Verified: the name, store code and the `${Suburb}` / `${State}` / `${Phone}` / `${StoreCode}` inputs disappear, "Beaumaris Pharmacy · VIC-MP-001 · Beaumaris" shows as read-only text under the ID; the logo upload stays (Beaumaris has no logo in PH); still so after the reload, and previews show PH's suburb. A save sent to the config API with another name, store code or suburb keeps PH's. Cleared: every input is back. On the iPad every Settings control still responds to taps | ☐ | ☐ |
| H9 | On a pharmacy, Morning, pause the preview; under Footer: Open today bar, tap each tab of "Open today bar in the preview" in turn; then Edit for this pharmacy on the bar, click into Before opening and type; then click the greeting's Line 1 | While open, Last 30 minutes, Before opening and After closing show "Open today until <close>", "Closing soon · <close>", "Opens today at <open>" and "Closed now" (or the pharmacy's wording) on the preview's bar, that message marked "In preview", also while the bar is inherited; clicking into Before opening selects its tab and the bar follows the typing; clicking Line 1 goes back to Store's time. A running screen is unaffected (E1–E4) | ☐ | ☐ |
| H19 | In Retail Admin (a store user), open **Promo Performance** from the left-hand menu | The menu item reads "Promo Performance"; the page titled Promo Performance (info tooltip) shows "N brand campaigns · N active pharmacy promotions", the Today / This week / Totals to date switch and four tiles (Brand enquiries logged, Brand-driven sales, Pharmacy enquiries logged, Pharmacy-driven sales); **Brand campaigns** come first, then **What your screens are promoting** (one row per service and per brand that the Active promotions feature, each with "Service · In: …" or "Brand · In: Sales Promos" under its name, its counts, **Log an enquiry**, **Log a sale** and three dots), then **Your promotions** (each by its own name in tab order, with no counts and no Log buttons; Sales Promos, Morning and Afternoon have an **Active / Inactive** switch on the row, Closed and Seasonal none; every row's three dots have only **Edit promotion**; no collapsed Inactive group); a brand card shows its thumbnail (330:400), brand, campaign line and "Managed by head office", with no status, schedule or dates and nothing editable; no screen or display status and no "recently logged" list anywhere | ☐ | ☐ |
| H20 | On a brand card tap **Log an enquiry** twice and **Log a sale** once; switch to This week and Totals to date; reload | The card's counts and the Brand tiles go up at once (2 enquiries, 1 sale today); each period shows its own numbers; the reload keeps them | ☐ | ☐ |
| H21 | Three dots on that card → **Undo last sale**; open the menu again; then the three dots of a service or brand row (under What your screens are promoting) with nothing logged today | The sale count drops by one; with no sale left today Undo last sale is greyed out; on the untouched row both Undo items are greyed out | ☐ | ☐ |
| H22 | Under What your screens are promoting, **Log an enquiry** on a service from Morning; under Your promotions, three dots on Afternoon → **Edit promotion**; **← Promo Performance**; **Manage promotions** | That service's enquiries and Pharmacy enquiries logged go up (the Brand tiles don't); no promotion row has a Log button; Edit promotion opens the editor (Display Promotions) on Afternoon; back on Promo Performance; Manage promotions opens the editor as before | ☐ | ☐ |
| H24 | In HQ Admin (an administrator), open the editor; then, as a store user, look for Brand Campaigns | It opens on Brand Campaigns: titled Brand Campaigns (info tooltip), "N Brand campaigns", an outlined teal **Manage templates** beside a solid teal **New Brand Campaign**, the period switch, four tiles, **As pharmacies see them** with an All pharmacies drop-down on the right, each card as in store (no Log buttons) with Enquiries and Sales beside it, then **Pharmacy services & brands** (Item, Type, Pharmacy, Featured in, Enquiries, Sales) with a **Totals across pharmacies** switch, and, only while counts logged against a whole promotion before services exist, **Logged against promotion (before services)** (Promotion, Type, Pharmacy, Enquiries, Sales). No Status column or Active only switch, no status, schedule, pharmacy count, screens or enquiry-to-sale rate. A store user has no Brand Campaigns anywhere | ☐ | ☐ |
| H25 | **New Brand Campaign**: type a brand, campaign, thumbnail label and headline; upload a large landscape phone photo (e.g. 4032 × 3024 JPEG, 3 MB); drag the picture in the crop frame; **Done**; reload; open a store's Promo Performance | The card changes as you type; the photo shows on the card at once, cropped to 330:400 at the centre, and follows the drag; after Done and a reload it is saved, and the store's card shows the same image | ☐ | ☐ |
| H25a | Thumbnail image: a portrait PNG, a WebP and a tiny 200 × 200 image; in Safari an iPhone HEIC photo; in Chrome the same HEIC; then **Use text thumbnail** and **Done** | Each is accepted and cropped to 330 × 400 (the tiny one enlarged); the HEIC works in Safari; in Chrome it shows "This image format isn't supported in this browser. Save it as JPEG or PNG and try again."; Use text thumbnail clears the image | ☐ | ☐ |
| H26 | Three dots on that campaign: change the campaign line, **Done**; again: **Use text thumbnail**, **Done**; again: **Remove from pharmacies** → Cancel, then Remove | Each change shows on the store's Promo Performance after a reload; Remove asks first, and the campaign disappears from both pages | ☐ | ☐ |
| H27 | Pick one pharmacy in the drop-down, then All pharmacies; switch Today / This week / Totals to date | One pharmacy: the tiles, each brand's numbers, Pharmacy services & brands and Logged against promotion (before services) show only that pharmacy; All pharmacies sums them; each period shows its own numbers, both tables most sales first | ☐ | ☐ |
| H28 | Brand Campaigns with HQ Admin's left menu open, and on a tablet (landscape and portrait) | No clipping, overlap or sideways scroll; a card's Enquiries and Sales stay beside it and drop below only when there is no room | ☐ | ☐ |
| H29 | As an administrator: open `<site>/admin/`, click **Manage templates**, then **← Brand Campaigns**; open `<site>/admin/?store=VIC-MP-002`, click **Manage promotions**, then **← Promo Performance**; as a store user from Retail Admin, open the editor and click **Manage promotions** | `/admin/` opens on Brand Campaigns; Manage templates opens the template editor as before (Promo preview lists the master template and the pharmacies, on the last one picked) with no Brand Campaigns toolbar button; ← Brand Campaigns returns to the overview. The `?store=` link opens VIC-MP-002's Promo Performance first; Manage promotions opens that pharmacy's Display Promotions; ← Promo Performance comes back. The store user lands on Promo Performance and Manage promotions opens their editor | ☐ | ☐ |
| H30 | Open `<site>?store=VIC-MP-002` (the site root, as PH's Experience URL with `${StoreCode}` resolved) as a store user from Retail Admin, then as an administrator signed in with the fallback sign-in; then open `<site>?store=${StoreCode}` (unresolved, as outside PH) and `<site>?store=NOPE-1` | The address becomes `<site>/admin/?store=VIC-MP-002` and VIC-MP-002's Promo Performance shows first (not the template editor) for both; Manage promotions opens that pharmacy's Display Promotions. The unresolved and unknown links show "Pharmacy not found" and no editor. On AWS the same, through CloudFront | ☐ | ☐ |
| H23 | Collapse and expand the Retail Admin left menu on a laptop and on a tablet (landscape and portrait), and open it on a phone | No card clipped or overlapping and no sideways scroll; a brand card's Log an enquiry and Log a sale stay side by side (beside the content when there is room, on their own line otherwise) and stack only on the phone; every button is easy to tap | ☐ | ☐ |
| H31 | As a store user, with Morning and Afternoon Active, look at **What your screens are promoting** | Each service in Morning and Afternoon and each brand in Sales Promos is listed once, every brand above every service; a service in both reads "Service · In: Morning, Afternoon"; Closed and Seasonal add nothing; no promotion has Log buttons anywhere on the page | ☐ | ☐ |
| H32 | **Log a sale** on a brand row (from Sales Promos); reload | That row's sales and Pharmacy-driven sales go up by one (Brand-driven sales don't); the reload keeps it | ☐ | ☐ |
| H33 | Under **Your promotions**, switch **Afternoon** off; switch it on again; reload. Check Closed and Seasonal, and open each promotion in the editor | Switched off, Afternoon reads "Inactive" and stays in its place (no Inactive group), and the count line reads one fewer active pharmacy promotion; services only Afternoon featured leave What your screens are promoting, and those also in Morning stay, reading "In: Morning"; Afternoon has no counts and no Log buttons; switched on, its services come back with the counts they had; the reload keeps the state. Closed and Seasonal have no switch, and in the editor the Active switch shows on Sales Promos, Morning and Afternoon only | ☐ | ☐ |
| H34 | On a service with a sale logged today, three dots → **Undo last sale** | Its sales and Pharmacy-driven sales drop by one | ☐ | ☐ |
| H35 | As an administrator: **Manage templates** → **New promotion** (on the promotion-scenes template), with services in its slots. Then as a store user: Promo Performance → the new promotion's three dots → **Edit promotion**; switch **Active** on (above its content); **← Promo Performance**. Then Promo preview → Master template | The new promotion starts Inactive: its row switch reads Inactive and its services are not listed. In the editor its Active switch is off; switched on it reads "Active" with "since <today>". Back on Promo Performance its row switch reads Active and its services appear (a service also in Morning reads "In: Morning, <new promotion>"). The master template has no Active switch | ☐ | ☐ |
| H36 | As an administrator on Brand Campaigns after H32–H35, Totals to date: look at **Pharmacy services & brands**; switch **Totals across pharmacies** on, then off; pick that pharmacy in the drop-down | One row per item per pharmacy, brands first, then services, each most sales first (with Totals across pharmacies on too); Featured in lists that pharmacy's Active promotions showing it; an item no Active promotion features now reads "Not featured now" with "was: <promotion>"; Totals across pharmacies groups the rows by item ("N pharmacies" in Pharmacy); the drop-down filters it to that pharmacy | ☐ | ☐ |
| H37 | As a store user, call `PUT <site>/api/admin/pharmacies/<another pharmacy's id>/promotions/<promotionId>/state` with `{"active": false}` and your own session's token; then the same for your own pharmacy | 403 for the other pharmacy, whose promotion is unchanged; your own answers 200 and the promotion's switch reads Inactive on Promo Performance (A1 also checks this: `config-api/test/store-scope.test.js`) | ☐ | ☐ |

## I. On the PH player (Android 12)

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| I1 | Set the campaign URL (portrait) on an Android 12 screen in PH, playback duration as the editor shows | It plays full screen with animations; the last scene finishes before the campaign moves on | ☐ | ☐ |
| I2 | The same in landscape on a landscape screen | It plays | ☐ | ☐ |
| I2a | Hold on the last frame, every campaign: on a portrait and a landscape screen, play Morning, Afternoon, Closed and Seasonal (the Fallback, then a season put on with **Activate on display**), each with its playback duration set 10 s longer than the editor shows | After its last scene (Seasonal: its last beat; the Fallback: the thank-you line, message, logo and name together) it stays on screen, fully drawn, until the campaign moves on; the screen is never black after the last scene. Any black is only while the page first loads, before the first scene (A2 checks every campaign in both orientations automatically: `test/ui/hold-every-campaign.test.mjs`) | ☐ | ☐ |
| I3 | Leave it running for an hour | No freeze; hours and the bar stay current | ☐ | ☐ |
| I4 | Deploy a change, wait up to 30 minutes | The player picks up the new version by itself | ☐ | ☐ |
| I5 | On an Android 12 player and a Chrome OS player, open the campaign URL with `debug=1` and time the first paint, before and after this release | First paint is faster than before (the page no longer waits for 1.5 MB of stylesheets) | ☐ | ☐ |
| I6 | Restart the player with the network unplugged; then play the Seasonal promotion (`promo=occasions`) the same way | Both still play offline; the Seasonal one in its own fonts, with the Christmas photo in December | ☐ | ☐ |

## J. Tear down (AWS test account only)

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| J1 | `npm run destroy:aws -- --region <r>` | No stack, bucket, table, function, user pool or log group of it left; the KMS key shows "Pending deletion" | n/a | ☐ |

Signed off (miPharmacy): name ____________ date ____________
