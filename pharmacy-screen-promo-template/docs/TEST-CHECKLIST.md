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
| A2 | `cd pharmacy-screen && npm run test:ci` (needs Chromium) | Units, the copy-fit audit (every pharmacy × promotion × scene × orientation × bar state), the last-frame hold of every campaign (each promotion, the day templates included, and the Fallback, portrait and landscape) and end to end pass | ☐ | ☐ |
| A3 | `npm run check:aws` | AWS adapters, Lambda entries, CDK template, deploy plan and OIDC sign-in pass | ☐ | ☐ |

## B. Install

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| B1 | Ours: `npm run deploy`. AWS: `npm run deploy:aws -- --region <r> --admin-email <you>` into an empty account | Finishes and prints the Admin, Screen, Campaign and API URLs | ☐ | ☐ |
| B2 | `curl <site>/api/health` | `{"ok":true}` | ☐ | ☐ |
| B3 | Open `<site>/pharmacy-screen.html?device=TEST&promo=morning&mockapi=1` | A Beaumaris morning promotion plays from mock data | ☐ | ☐ |
| B4 | Sign in to Admin as a user **without** the admin role | "Admin role required"; no editor | ☐ | ☐ |
| B5 | Sign in as an admin; load launch data (ours: `node pharmacy-screen/seed/seed.js --project rob-ph-demos`; AWS: `npm run seed:aws -- --region <r>`) | Five pharmacies: Beaumaris Pharmacy VIC-MP-001, Aspendale Pharmacy VIC-MP-002, Edithvale Pharmacy VIC-MP-003, Ocean Grove Terrace Pharmacy VIC-MP-004, O'Brien's Pharmacy VIC-MP-005 (the test pharmacy); promotions Sales Promos, Morning, Afternoon, Closed, Christmas, New Year's, Australia Day, Valentine's Day, Easter, Anzac Day (tabs in that order), 28 services in Add promotion. On an upgraded deployment, re-running the seed adds Sales Promos and leaves the other promotions and every pharmacy's copy as they were; on one that still has Seasonal it splits it into the six day templates (B5b); on one seeded before the five signed-up stores it removes the two launch pharmacies that never signed up, moves Ocean Grove to VIC-MP-004 (its copy, device and settings kept), adds Aspendale and Edithvale, and leaves Beaumaris and VIC-MP-005 exactly as they were | ☐ | ☐ |
| B5a | Open Aspendale, then Edithvale, in the editor; preview Morning, Afternoon, Sales Promos and Christmas, each in portrait and landscape | Each plays in its own branding, set like every pharmacy's in Settings (logo and colours): Aspendale's white logo on deep ocean blue `#0e5a7a` with teal `#3fb8af`, Edithvale's on eucalyptus green `#2f6b4f` with warm gold `#e8b04a`; its own name and suburb from the tokens; every line readable on the brand panel and on the light area below it | ☐ | ☐ |
| B5b | On a deployment that had Seasonal: before upgrading, note a season's copy edited on one pharmacy and one edited on the master; deploy, run the seed, then run it again | Seasonal is gone and the six day templates are there. The pharmacy's edited copy, with its seconds, is on the matching template (Managed separately), the master's on that template's master; everything else reads Inherited from master. The first run prints "Seasonal split: 6 templates added…", the second changes nothing | ☐ | ☐ |
| B5b | On a deployment seeded before the five signed-up stores, with enquiries and sales logged at VIC-MP-002, VIC-MP-003 and VIC-MP-004: run the seed, then read `GET <site>/api/admin/promo-activity?all=1` and `GET <site>/api/admin/promo-totals?byStore=1` as an administrator; run the seed again, plain and with `--reset` | Ocean Grove Terrace Pharmacy's activity, totals, records and streak show under VIC-MP-004; nothing from the two removed stores appears anywhere, and nothing under Aspendale or Edithvale but what they logged; a re-run moves nothing. Sales already published to the PH Transaction API keep the store code they were sent with | ☐ | ☐ |

## C. PH API token

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| C1 | Settings → enter the PH API token → Save | Shows "set" and the last 4 characters only; the field is empty | ☐ | ☐ |
| C2 | Reload Settings; inspect the network response of `GET /api/settings/ph-api` and the page source | No token anywhere: only `set`, `last4`, `setAt`, `setBy` | ☐ | ☐ |
| C3 | Look at the stored record. Ours: Firestore `pharmacyScreen/private/settings/phApi`. AWS: DynamoDB item `pk = pharmacyScreen#private` | Only an envelope (`ciphertext`, `iv`, `tag`, `wrappedKey`, `keyId`) and `last4`; no plaintext token | ☐ | ☐ |
| C4 | AWS only: CloudTrail → KMS `Decrypt` events | Only from the `PhApi` role with encryption context `purpose` = `pharmacy-screen:ph-api-token:v1`, and from the `ConfigApi` role only with `purpose` = `pharmacy-screen:transaction-api-token:v1` (never the PH API token's) | n/a | ☐ |
| C5 | Search function logs (Cloud Logging / CloudWatch) for the token's first 8 characters | Not found | ☐ | ☐ |
| C6 | Replace the token with a new one | A screen keeps loading within 15 s; the audit log has the change with last 4 only | ☐ | ☐ |
| C7 | As a non-admin, call `PUT <site>/api/settings/ph-api` with a sign-in token | 403 `FORBIDDEN`; nothing changes | ☐ | ☐ |

## D. Device and store data

Use the campaign URL with a real device: `<site>/pharmacy-screen.html?device=<device id>&promo=morning&debug=1`.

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
| F1 | Play every promo ID (`sale`, `morning`, `afternoon`, `closed`, `christmas`, `new-years`, `australia-day`, `valentines-day`, `easter`, `anzac-day` and any you added) on a portrait screen, with no `orientation` in the URL | Each plays portrait, its scenes in order once, then stays on its last scene (a day template: its last beat), fully drawn, with no fade out; 30 s later it is still there. A day template's decorations keep moving | ☐ | ☐ |
| F1a | Switch to another tab and back (or reload) while a promotion holds its last scene; then add `&loop=1` to the URL | Shown again or reloaded, it plays from the first scene; with `loop=1` it goes back to the first scene after the last and loops, as before | ☐ | ☐ |
| F2 | The same URLs on a landscape screen; then add `&orientation=portrait` | Each plays landscape, with the brand arrow instead of the triangle; on Morning, Afternoon and Closed the arrow is narrow (under a third of the screen), the headline wraps inside it and the tiles or opening hours fill the rest. With `orientation=portrait` it plays portrait on the landscape screen | ☐ | ☐ |
| F2a | Play `promo=closed` in `orientation=landscape` and stand back from the screen | The opening hours card fills most of the screen right of the brand arrow (about half the screen's width, four fifths of its height), each day and its times in large type that reads from a distance, with the public holiday note and phone number under it; nothing touches the arrow or leaves the screen | ☐ | ☐ |
| F2b | In `orientation=landscape`, watch the left-hand brand panel on `morning`, `afternoon` and `closed` | The logo and the headline (with its accent line) are centred in the coloured panel, left to right and level with the arrow's point; the headline is large (about 96px on a 1080p screen, slightly smaller for a long word such as "Vaccinations") and no line leaves the panel | ☐ | ☐ |
| F3 | Day templates: open each of the six tabs in the editor and watch the preview; then play each code on the screen, with the campaign's playback duration as the editor shows (8 s with the seeded timings) | The editor shows **Loop 7s** for each (Christmas 3 + 4 s, New Year's and Australia Day 2 + 2 + 3, Valentine's Day and Anzac Day 3 + 2 + 2, Easter 2 + 3 + 2), and no dates; the screen plays its own full-screen animation, its copy as beats over those 7 s, played once through with the last beat then staying on screen while the decorations keep moving (`loop=1` loops them; the editor's preview loops) (Christmas: the tree photo with sparkles, 2 beats); no logo, brand panel or Open today bar; Anzac Day fades only | ☐ | ☐ |
| F3b | Any date: open each of the six codes with `&date=2026-07-01`, then `&date=2026-12-25` | The template named in the URL plays every time | ☐ | ☐ |
| F3c | Fallback: as a store user, give a template head office added a schedule that is not on now (its Schedules section), and open its URL for two pharmacies' devices | The Fallback plays: the pharmacy's brand colour fills the screen, "Thank you, <its suburb>" slides up (0–2 s), "for supporting your local pharmacy" comes in beneath (2–5 s), the logo and pharmacy name settle in at the bottom with a shimmer (5–7 s), then it holds; the logo is the same one, drawn the same way, as on that device's Morning and Afternoon; each device shows its own colours, logo, name and suburb; the screen is never blank | ☐ | ☐ |
| F3d | Christmas master: give Ocean Grove its own Christmas copy (**Edit for this pharmacy**), then change the first line in Promo preview → **Master template** | Within the config poll every other pharmacy's `promo=christmas` shows the new line and Ocean Grove's keeps its own; a dentist's does not change (its master is **Master template · Dentist**). **Revert to master** on Ocean Grove brings the master's line there too | ☐ | ☐ |
| F3e | Store segment (Personalisation Hub): a pharmacy outside the Christmas campaign's store segment | The campaign is not sent to its screens, so Christmas does not show there (targeting is set on the campaign in Personalisation Hub, not in this editor) | ☐ | ☐ |
| F3a | Timings: in the editor change the seconds of a Closed headline and of a Christmas beat, then set the campaign's playback duration to the one the editor shows | The timeline, Loop and Playback duration follow; on the screen that headline and that beat stay up for the new time, the last scene finishes, and Christmas's fades still play | ☐ | ☐ |
| F4 | Watch every scene of every promotion in both orientations | No headline, accent line or line leaves the brand panel or the screen (A2 checks the seeded copy automatically) | ☐ | ☐ |
| F5 | In the editor, make a headline very long | The preview shrinks it to stay inside the panel | ☐ | ☐ |
| F6 | `promo=nope`, then `promo=occasions` (the old Seasonal URL), then no `promo` | "Promotion not found" each time, never another template | ☐ | ☐ |
| F7 | Sales Promos: open the editor as an administrator, pick Beaumaris, open **Sales Promos** (the first tab) | Tabs read Sales Promos, Morning, Afternoon, Closed, Christmas, New Year's…; no promotion settings section. The preview plays scene 1 (BIG BRAND / SALE, four brand cards popping in one after another, the caption), the brand colour fills the screen, then scene 2 (UP TO, 30% counting up from 0 with a bounce, OFF, the pulsing "SALE FINISHES Wednesday 2nd December" panel, the brand line), with the sale footer band throughout; Loop 10s, playback duration 11 s | ☐ | ☐ |
| F7a | Change the offer value to 25, remove one brand and add another, pick a different end date with the date picker | The preview, caption line 2, the panel and the footer all follow, and the weekday shown is right for the date | ☐ | ☐ |
| F7b | Switch to Edithvale, then sign in as a store user (Retail Admin) | Edithvale shows the defaults in its own colours and logo, without Beaumaris's edits. The store user edits only their own pharmacy's Sales Promos copy, and it saves | ☐ | ☐ |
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
| H2 | Add a pharmacy with a store code that already exists | Refused: "Store code … is already used by another location." | ☐ | ☐ |
| H3 | Upload a logo (transparent PNG); change colours | The preview and the screen use them | ☐ | ☐ |
| H4 | In the full editor (`<site>/admin/`, without `?store=`), click Copy experience URL under the preview | The button says "Copied" (also inside Personalisation Hub) and pasting gives `<site>/pharmacy-screen.html?device=${UniqueDeviceID}&promo=<id>` for the promotion on the preview, the same in Portrait and Landscape, with Playback duration beside the button (the pharmacy view, H8, has neither) | ☐ | ☐ |
| H5 | Promo preview → Master template; change the Morning greeting's Line 2 | Every pharmacy whose greeting says "Inherited from master" shows it on screen within about 20 s; its logo and colours stay its own | ☐ | ☐ |
| H6 | On a pharmacy, Morning → greeting → Edit for this pharmacy; change Line 2; then change the master again | A message says the greeting is now managed separately; the screen keeps the pharmacy's copy; Revert to master brings the master's back | ☐ | ☐ |
| H7 | Open the editor in Personalisation Hub on a tablet (or a window about 1024–1180px wide); expand, then collapse, PH's left menu, in Portrait and Landscape | The preview stays on the right of the editor and in view in every state; it narrows with the menu expanded and never drops below the editor | ☐ | ☐ |
| H8 | Open `<site>/admin/?store=VIC-MP-002` and sign in; on Morning, Edit on the greeting, change Line 1; Edit on the promotion slots, delete one, then Add promotion → Blank promotion; on Morning, Afternoon and Closed look above the sections, below them and under the preview; open Christmas, **Edit**, and change its first line; reload; click Restore to default twice; then open `<site>/admin/?store=NOPE-1` | The page is titled "Display Promotions" and shows only the promotions: no Promo preview, no Settings; "Restore to default" replaces "shared by all pharmacies" at the top; each inherited section's action reads "Edit"; no scene shows a seconds-on-screen field; Add promotion is hidden at 3 slots and back after a delete; edits save and the screen shows them within about 20 s; Restore to default brings every section back to "Inherited from master" and the screen plays the master's copy; Morning, Afternoon and Closed show no promotion settings section (no promotion name, promo ID, template, Edit HTML or `promo=` line) and there is no New promotion or Delete promotion; no "Use ${Suburb} in any line…" hint and no "Remote config for this pharmacy" under the promotions; no Copy experience URL or Playback duration row under the preview; Christmas shows no promotion settings either, and its edited line plays on this pharmacy's screens only until Restore to default; the reload keeps the lock; NOPE-1 shows "Location not found" | ☐ | ☐ |
| H10 | Settings → Beaumaris Pharmacy → Screen device ID: one of its screens' device IDs. Then Promo preview → Beaumaris, Sales Promos, Portrait, click **Download MP4** under the preview | Download MP4 sits beside Pause and the "Live opening hours" on one line (also at 1024, 1180 and 390px windows); it shows "Preparing video…" with a percentage under the row and can't be clicked again; then `beaumaris-pharmacy-sales-promos-portrait-<n>s_android.mp4` downloads. Played, it matches the live screen for Beaumaris (its own name and hours, not the sample), runs one full loop and loops cleanly | ☐ | ☐ |
| H11 | Switch to Landscape and download again; then Edithvale (with its device ID) on Morning, and on each of the six day templates | 1920x1080 in the landscape layout; each file shows that pharmacy's and promotion's content (`edithvale-pharmacy-christmas-landscape-7s_android.mp4`) | ☐ | ☐ |
| H12 | Promo preview → Master template, hover Download MP4; then a pharmacy with no Screen device ID; then click Download MP4 in a second browser while a video is being made | Disabled, tooltip "Pick a pharmacy to download its video." / "Add this pharmacy's screen device ID in Settings to download its video."; the second browser says "A video is already being made. Try again in a minute." and its button is usable again | ☐ | ☐ |
| H13 | Load the downloaded portrait and landscape MP4s into campaigns on Android 12 DMP players | It plays and loops (A1 checks the format with ffprobe: `pharmacy-screen/test/e2e/video.test.mjs`) | ☐ | ☐ |
| H14 | Settings → Beaumaris Pharmacy: paste one of its screens' device IDs into **Screen device ID** (the first field) | Under it: Beaumaris Pharmacy, VIC-MP-001, the address, phone, timezone and today's hours, "Live from Personalisation Hub · read <time>"; name and store code unchanged, or a different name offered with "Use Personalisation Hub's" | ☐ | ☐ |
| H15 | Back to promotions, Beaumaris: Sales Promos, Morning, Afternoon, Closed and Christmas, Portrait and Landscape | The pill under the preview reads "Live opening hours"; Closed shows Beaumaris's own hours, Morning its suburb; a pharmacy with no device ID reads "Sample opening hours" and Settings prompts for the ID | ☐ | ☐ |
| H16 | Paste Beaumaris's device ID into Edithvale; then type `not a device!` and press Enter; then an unknown ID | "This device belongs to Beaumaris Pharmacy (VIC-MP-001), not this pharmacy."; "not a valid screen device ID"; "Personalisation Hub does not know this device"; none saved (reload shows the old ID) | ☐ | ☐ |
| H17 | Add location, paste a device ID of a store not set up yet | The pharmacy is created with the device ID and Personalisation Hub's name and store code, shown read-only under the device ID ("Brighton Pharmacy · VIC-MP-006 · Brighton 3186"); no name or store code input | ☐ | ☐ |
| H18 | A pharmacy with no device ID: check the inputs. Then paste Beaumaris's device ID `6890ee6121f42e90ded7baa4d80cc63b2a2b4eb4bfad71c88601712b5397aece`; reload; then clear the device ID | Before: name, store code, the Tokens inputs and the logo upload are shown and editable. Verified: the name, store code and the `${Suburb}` / `${State}` / `${Phone}` / `${StoreCode}` inputs disappear, "Beaumaris Pharmacy · VIC-MP-001 · Beaumaris" shows as read-only text under the ID; the logo upload stays (Beaumaris has no logo in PH); still so after the reload, and previews show PH's suburb. A save sent to the config API with another name, store code or suburb keeps PH's. Cleared: every input is back. On the iPad every Settings control still responds to taps | ☐ | ☐ |
| H9 | On a pharmacy, Morning, pause the preview; under Footer: Open today bar, tap each tab of "Open today bar in the preview" in turn; then Edit for this pharmacy on the bar, click into Before opening and type; then click the greeting's Line 1 | While open, Last 30 minutes, Before opening and After closing show "Open today until <close>", "Closing soon · <close>", "Opens today at <open>" and "Closed now" (or the pharmacy's wording) on the preview's bar, that message marked "In preview", also while the bar is inherited; clicking into Before opening selects its tab and the bar follows the typing; clicking Line 1 goes back to Store's time. A running screen is unaffected (E1–E4) | ☐ | ☐ |
| H19 | In Retail Admin (a store user), open **On your screens** from the left-hand menu | The page titled On your screens (info tooltip) shows first, with only that store's promotions in tab order (Sales Promos, Morning, Afternoon, Closed, Christmas…), each with "Portrait and landscape", its state and three dots, and "N promotions · N active". No Log buttons, Undo, counts, tiles, tabs, Results, records, brand campaigns or SKUs, no store drop-down, and nothing says a promotion is playing | ☐ | ☐ |
| H20 | Three dots on Afternoon → **Edit**; **← On your screens**; **Manage templates** | Edit opens Display Promotions on Afternoon; the back link returns; Manage templates opens the same editor | ☐ | ☐ |
| H21 | Switch **Morning** to Inactive; reload; open Morning in the editor; switch it on there; **← On your screens**. Check Closed and Christmas | The state holds after the reload and is the same in the editor and on the list; the active count follows. Closed and Christmas read "Set in Personalisation Hub", with no switch | ☐ | ☐ |
| H22 | In HQ Admin (an administrator), open **Pharmacy Promos** | It opens on **Templates**: a card each for Sales Promos, Morning, Afternoon, Closed, Christmas, New Year's, Australia Day, Valentine's Day, Easter and Anzac Day, each with a preview, its name, its code, Copy URL and seconds, then **Local promo**. Nothing says active or inactive, and no store is listed | ☐ | ☐ |
| H23 | Settings, as an administrator, with no sale waiting to be sent | There is no Transaction API section; the Personalisation Hub API section is unchanged | ☐ | ☐ |
| H24 | On an installation that logged sales: before the upgrade, with the Transaction API unreachable or its token removed, log a sale with a SKU so it is waiting. Upgrade; open Settings; save a working token and **Send pending now** | After the upgrade the Transaction API section shows "1 sale waiting to be sent."; it is sent once, the section goes away, and `GET <site>/api/admin/promo-activity` (administrator) shows the sale's `publish.status` as `sent`. Left without a token instead, it reads `failed`, with the reason, after about a day | ☐ | ☐ |
| H25 | With an administrator's session token, `POST <site>/api/admin/promo-taps` and `POST <site>/api/admin/brand-campaigns` with a JSON body; then `GET <site>/api/admin/promo-totals` and `GET <site>/api/admin/brand-campaigns` | Both writes answer `410` with code `retired` and a plain message; the reads still return everything logged and every brand campaign from before | ☐ | ☐ |
| H26 | Sales Promos in the editor, on a pharmacy whose brands had a SKU; change the headline | No SKU, RRP or Category under a brand and no SKU in the service picker; the change saves and the screen shows it | ☐ | ☐ |
| H27 | On Christmas, **Copy URL**; paste it into a campaign's Experience URL with the seconds beside it as the playback duration (the info tooltip says where), and open it with a test device's ID | The button says Copied. The URL holds `promo=christmas` with `${UniqueDeviceID}` as written; Christmas plays | ☐ | ☐ |
| H27a | Click the Morning card; **← Templates**; then **Edit** under Morning's three dots; pick a business type and a location in Promo preview | The Morning master opens both times, with no Active switch, Schedule or Schedules; the back link returns to the card | ☐ | ☐ |
| H27b | **New template**: name `Mother's Day`, start from Valentine's Day. Try the codes `morning`, `local-promo` and `mothers day` first, then save with the suggested one. Change its first line; open its URL on devices of two pharmacies; then do the same starting from the Opening hours layout | `mothers-day` is suggested. Each bad code is refused with its reason as you type. The card appears; both screens play it with their own suburb (the layout: in their own colours and logo); Valentine's Day is unchanged | ☐ | ☐ |
| H27c | **Duplicate** Christmas; **Delete** the copy: Cancel, then Delete; open its URL. Look under Christmas's own three dots | The copy plays Christmas under its own code. Delete asks first and warns about campaigns; afterwards the URL shows "Promotion not found". Christmas has no Delete | ☐ | ☐ |
| H27d | Add templates until there are 13; type part of a name in the search | The search shows from the 13th and filters by name | ☐ | ☐ |
| H27e | Templates with Personalisation Hub's left menu collapsed and expanded, on a tablet and on a phone | The cards re-flow; nothing is clipped, overlaps or scrolls sideways; every control is easy to tap | ☐ | ☐ |
| H27g | On the **Local promo** card (the last one): its info tooltip, then **Copy URL**, opened with the device ID of a location that has an active local promo | The tooltip says each location's own top active promo plays. The URL holds `promo=local-promo` with `${UniqueDeviceID}` as written, 11 seconds; that location's highest active promo plays. The card has no three dots, and clicking it opens nothing | ☐ | ☐ |
| H27f | With a store user's session token, `POST`, `PATCH` and `DELETE` on `<site>/api/admin/promotions` | 403 each time; in Retail Admin the store user lands on On your screens | ☐ | ☐ |
| H28 | On your screens with Personalisation Hub's left menu collapsed and expanded, on a tablet (landscape and portrait) and on a phone | No clipping, overlap or sideways scroll; the orientation moves under the name when it is narrow; every control is easy to tap | ☐ | ☐ |
| H29 | Open `<site>?store=VIC-MP-002` (the site root, as PH's Experience URL with `${StoreCode}` resolved) as a store user from Retail Admin, then as an administrator signed in with the fallback sign-in; then open `<site>?store=${StoreCode}` (unresolved, as outside PH) and `<site>?store=NOPE-1` | The address becomes `<site>/admin/?store=VIC-MP-002` and only VIC-MP-002's promotions show, for both; Manage templates opens that pharmacy's Display Promotions. The unresolved and unknown links show "Location not found" and no editor. On AWS the same, through CloudFront | ☐ | ☐ |
| H30 | As a store user, call `PUT <site>/api/admin/pharmacies/<another pharmacy's id>/promotions/<promotionId>/state` with `{"active": false}` and your own session's token; then the same for your own pharmacy | 403 for the other pharmacy, whose promotion is unchanged; your own answers 200 and its switch reads Inactive on On your screens (A1 also checks this: `config-api/test/store-scope.test.js`) | ☐ | ☐ |
| H48 | As an administrator, Settings: check Business type on the five launch stores; then **Add location**, Business type **Dentist**, a name and store code; open Morning, Afternoon and Closed; Edit the promotion slots and **Add promotion**, search "flu"; repeat with **Medical centre** | The launch stores read Pharmacy, their screens unchanged. The new ones show dental / medical content with no pharmacy wording, and only their own type's services (none for "flu" as a dentist); labels say Practice / Medical centre | ☐ | ☐ |
| H49 | On a test pharmacy, Edit the greeting for this pharmacy and change it, then change its Business type to Dentist: Cancel, then again and **Change type** | It asks first and names the services in use; Cancel changes nothing; after Change type the edited greeting is kept and inherited sections are the dentist master's | ☐ | ☐ |
| H50 | Run the seed again after editing a dentist service | No duplicates; the edit is kept | ☐ | ☐ |
| H51 | Before go-live: advertising review of the dentist and medical centre copy (AHPRA; TGA for therapeutic goods), services and master templates | Reviewed and approved, or edited | ☐ | ☐ |
| H52 | As an administrator add a template (**New template**, from the Promotion scenes layout, code `lunch`); as a store user open it, switch it to Active, then in **Schedules** add one: Specific time range 12:00 to 14:00, Weekdays, from last month to next year. Open `<site>/pharmacy-screen.html?device=<device>&promo=lunch&debug=1` with `&date=<a Tuesday>&now=tue-12:30`, then `now=tue-11:00`, then a Sunday | The table shows it and the count reads 1 Schedule Assigned. On the screen: the promotion on Tuesday at 12:30; the Fallback at 11:00 and on Sunday, with "Schedule: Scheduled" and the next start in the debug panel | ☐ | ☐ |
| H53 | Edit it to **Store's opening hours**, Daily; open the screen inside the store's hours, outside them, and with `date=` a special closed day. Then add a second schedule, then delete both | It follows the weekly hours and stays off on the closed day; with two, it plays when either matches; with none, it plays all the time | ☐ | ☐ |
| H54 | Save a schedule with no name and an end before its start; then, as a store user, call `POST <site>/api/admin/pharmacies/<another pharmacy's id>/templates/<promotion id>/schedules` | The dialog names both problems and saves nothing; the call answers 403 | ☐ | ☐ |
| H55 | On a test environment only: set `PS_PH_CORE_SCHEDULES=mock`, open the promotion on the store's `?store=` link as an administrator and set **Managed by** to Personalisation Hub, then back to This app | The same schedules and state show, read-only, with no Add New Schedule or three dots; then they can be edited again | ☐ | n/a |
| H56 | As a store user, **Manage templates** → **New template** → Full-screen image: a name and one photo for portrait. Drag, zoom, then look at Landscape; save, open it again | Portrait fills the screen; landscape shows the whole photo over a blurred copy; nothing is stretched; it opens as it was saved | ☐ | ☐ |
| H57 | Image with headline and offer: a very long headline with `${Suburb}`, an offer and small print, both orientations | The suburb shows (a location with a Screen device ID); the headline shrinks and stays in its area | ☐ | ☐ |
| H58 | At a dentist, Service spotlight | Only dental services are offered; the icon and wording fill in and can be changed | ☐ | ☐ |
| H59 | Upload a text file renamed to `.png`, then an image over 20 MB | Both refused with a clear message | ☐ | ☐ |
| H60 | As a store user, call `GET <site>/api/admin/pharmacies/<another pharmacy's id>/templates` with your own session's token | 403 | ☐ | ☐ |
| H61 | Rename, Duplicate and Delete a template; change one and leave without saving; as an administrator, also with Settings → Add location and a Business type change | Delete and leaving ask first, and Keep editing changes nothing; the copy keeps its image after the original is deleted | ☐ | ☐ |
| H62 | As an administrator, open a saved template of a location with a Screen device ID and Download MP4, both orientations | A 10 second file named after the template that matches the preview | ☐ | ☐ |
| H63 | After making templates, open the location's usual campaign URLs | Its promotions play as before | ☐ | ☐ |
| H64 | Image with headline and offer: set the headline's Effect to Typewriter and the offer's to Pop, then the offer's Order to First; then **Replay**; both orientations | The preview plays again at each change, the offer first; all copy is on by 3 seconds and stays; no line moves while the headline types, also with `${Suburb}` and a very long headline | ☐ | ☐ |
| H65 | Turn on reduced motion on the computer and open the same template; then turn it off and Download MP4 | The copy simply shows, with no movement; the video plays the same effects as the preview | ☐ | ☐ |
| H66 | Open a template saved before effects were added | Every text reads Fade, in the layout's order, with no changes to save | ☐ | ☐ |
| H67 | A location with three local promos, all Active: open `<site>/pharmacy-screen.html?device=<its device ID>&promo=local-promo` and reload it a few times | Priority 1 plays every time | ☐ | ☐ |
| H68 | With that screen open, switch 1 off, then 2, then 3; then move the third to the top and switch it on; then edit and save it | Within 15 seconds each time, with no reload: 2 plays, then 3, then the location's Fallback; then the third again; then its edit | ☐ | ☐ |
| H69 | Two people change the order of the same location's promos at the same moment | Both see one whole order after a reload, with every promo once | ☐ | ☐ |
| H70 | As a store user, call `PUT <site>/api/admin/pharmacies/<another pharmacy's id>/template-order` and `…/templates/<id>/state` | 403 | ☐ | ☐ |
| H71 | Unplug the network and reload the local promo screen | The same promo plays, with its image | ☐ | ☐ |
| H72 | Open `promo=own`; then, as an administrator, add a promotion with the code `local-promo` | "Promotion not found"; the code is refused as reserved | ☐ | ☐ |
| H73 | After the one-off set-up ([DEPLOYMENT.md](DEPLOYMENT.md) → "Set up the Local promo campaign"), turn the **Local promo** segment on for one store, then off | The campaign plays that store's top active promo for its full 10 seconds, then stops coming round; other stores are not affected | ☐ | ☐ |

## I. On the PH player (Android 12)

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| I1 | Set the campaign URL (portrait) on an Android 12 screen in PH, playback duration as the editor shows | It plays full screen with animations; the last scene finishes before the campaign moves on | ☐ | ☐ |
| I2 | The same in landscape on a landscape screen | It plays | ☐ | ☐ |
| I2a | Hold on the last frame, every campaign: on a portrait and a landscape screen, play Morning, Afternoon, Closed and a day template, each with its playback duration set 10 s longer than the editor shows | After its last scene (a day template: its last beat) it stays on screen, fully drawn, until the campaign moves on; the screen is never black after the last scene. Any black is only while the page first loads, before the first scene (A2 checks every campaign in both orientations automatically: `test/ui/hold-every-campaign.test.mjs`) | ☐ | ☐ |
| I3 | Leave it running for an hour | No freeze; hours and the bar stay current | ☐ | ☐ |
| I4 | Deploy a change, wait up to 30 minutes | The player picks up the new version by itself | ☐ | ☐ |
| I5 | On an Android 12 player and a Chrome OS player, open the campaign URL with `debug=1` and time the first paint, before and after this release | First paint is faster than before (the page no longer waits for 1.5 MB of stylesheets) | ☐ | ☐ |
| I6 | Restart the player with the network unplugged; then play Christmas (`promo=christmas`) the same way | Both still play offline; Christmas in its own fonts, with its photo | ☐ | ☐ |

## J. Tear down (AWS test account only)

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| J1 | `npm run destroy:aws -- --region <r>` | No stack, bucket, table, function, user pool or log group of it left; the KMS key shows "Pending deletion" | n/a | ☐ |

Signed off (miPharmacy): name ____________ date ____________
