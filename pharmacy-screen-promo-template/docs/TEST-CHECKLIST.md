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
| F3c | Fallback: open `promo=local-promo` for the devices of two pharmacies that have no Active local promo | The Fallback plays: the pharmacy's brand colour fills the screen, "Thank you, <its suburb>" slides up (0–2 s), "for supporting your local pharmacy" comes in beneath (2–5 s), the logo and pharmacy name settle in at the bottom with a shimmer (5–7 s), then it holds; the logo is the same one, drawn the same way, as on that device's Morning and Afternoon; each device shows its own colours, logo, name and suburb; the screen is never blank | ☐ | ☐ |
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
| H4 | In the full editor (`<site>/admin/`, without `?store=`), click Copy experience URL under the preview | The button says "Copied" (also inside Personalisation Hub) and pasting gives `<site>/pharmacy-screen.html?device=${UniqueDeviceID}&promo=<id>` for the promotion on the preview, the same in Portrait and Landscape, with Playback duration beside the button (the store's page, H8, has neither) | ☐ | ☐ |
| H5 | Promo preview → Master template; change the Morning greeting's Line 2 | Every pharmacy whose greeting says "Inherited from master" shows it on screen within about 20 s; its logo and colours stay its own | ☐ | ☐ |
| H6 | On a pharmacy, Morning → greeting → Edit for this pharmacy; change Line 2; then change the master again | A message says the greeting is now managed separately; the screen keeps the pharmacy's copy; Revert to master brings the master's back | ☐ | ☐ |
| H7 | Open the editor in Personalisation Hub on a tablet (or a window about 1024–1180px wide); expand, then collapse, PH's left menu, in Portrait and Landscape | The preview stays on the right of the editor and in view in every state; it narrows with the menu expanded and never drops below the editor | ☐ | ☐ |
| H8 | Open `<site>/admin/?store=VIC-MP-002` and sign in; Good morning → three dots → **Edit**; Edit on the greeting, change Line 1; Edit on the promotion slots, delete one, then Add promotion → a service; look above the sections, below them and under the preview; reload and open Good morning again; click Restore to default twice; then open `<site>/admin/?store=NOPE-1` | Only that template is there: no tabs, Promo preview, Settings, switch, schedule, seconds on screen, Copy experience URL or Download MP4. Sections read "HQ default", then "Your version"; Add promotion is hidden at 3 slots and back after a delete; edits save and the screen shows them within about 20 s; Restore to default brings every section back to "HQ default", on the screen too; the unknown code shows "Location not found" | ☐ | ☐ |
| H10 | Settings → Beaumaris Pharmacy → Pharmacy details: fill in every field. Then Promo preview → Beaumaris, Sales Promos, Portrait, click **Download MP4** under the preview | Download MP4 sits beside Pause and "Sample opening hours" on one line (also at 1024, 1180 and 390px windows); it shows "Preparing video…" with a percentage under the row and can't be clicked again; then `beaumaris-pharmacy-sales-promos-portrait-<n>s_android.mp4` downloads. Played, it matches the preview for Beaumaris, runs one full loop and loops cleanly | ☐ | ☐ |
| H11 | Switch to Landscape and download again; then Edithvale (all of its details filled in) on each of the six day templates; then hover Download MP4 on Closed and Morning | 1920x1080 in the landscape layout; each file shows that pharmacy's and promotion's content (`edithvale-pharmacy-christmas-landscape-7s_android.mp4`). On Closed and Morning it is disabled: "This design shows opening hours. On the screen they come from Personalisation Hub, so it has no video." | ☐ | ☐ |
| H12 | Promo preview → Master template, hover Download MP4; then Christmas for a pharmacy with no phone filled in; then click Download MP4 in a second browser while a video is being made | Disabled, tooltip "Pick a pharmacy to download its video." / "Add this pharmacy's phone in Settings to download its video."; the second browser says "A video is already being made. Try again in a minute." and its button is usable again | ☐ | ☐ |
| H13 | Load the downloaded portrait and landscape MP4s into campaigns on Android 12 DMP players | It plays and loops (A1 checks the format with ffprobe: `pharmacy-screen/test/e2e/video.test.mjs`) | ☐ | ☐ |
| H14 | Settings → any pharmacy; hover the info icon beside Pharmacy details | Nothing is locked and nothing but the store code is marked *. Pharmacy details has store code, business type, name, suburb, phone, colours and logo, and no address, state or opening hours; under each field, who saved it last and when. The tooltip says which details screens take from Personalisation Hub first | ☐ | ☐ |
| H15 | Leave Aspendale (VIC-MP-002) without a suburb, phone and logo in head office's Settings. Sign in as Aspendale in Retail Admin → Display Promotions; then open Good morning | No form, warning or list of what is missing. The preview reads "Good morning, ${Suburb}" with "Pharmacy logo"; in the editor the label says "Sample opening hours" | ☐ | ☐ |
| H16 | As Aspendale, **Settings**: look at the page; change the name, suburb, primary colour and logo and **Save changes**; look at the cards; reload. Look at Settings → Aspendale and at its real screen as an administrator | Business type, the notice "The details below only change the previews here", then name, suburb, phone, colours and logo. Every preview on Aspendale's page changes, also after the reload. Head office's Settings and previews, and the screen, do not | ☐ | ☐ |
| H17 | As an administrator change Aspendale's primary colour and suburb in Settings; then as Aspendale clear the suburb, choose **Use head office's** under the colour and save | The screen takes the new colour within about 20 s; Aspendale's previews keep its own until it is cleared, then show head office's, and the fields say "From head office" | ☐ | ☐ |
| H18 | As a store user, call `PUT <site>/api/admin/pharmacies/<another pharmacy's id>/details` with your own session's token; then your own with `{"address": "x", "state": "x", "hours": "x", "suburb": "Test"}`. Then open Closed's campaign URL with a real `device=` | 403. Then 200, with only the suburb saved, for your previews. The screen shows the store's name and actual hours from Personalisation Hub, the phone and no address | ☐ | ☐ |
| H9 | On a pharmacy, Morning, pause the preview; under Footer: Open today bar, tap each tab of "Open today bar in the preview" in turn; then Edit for this pharmacy on the bar, click into Before opening and type; then click the greeting's Line 1 | While open, Last 30 minutes, Before opening and After closing show "Open today until <close>", "Closing soon · <close>", "Opens today at <open>" and "Closed now" (or the pharmacy's wording) on the preview's bar, that message marked "In preview", also while the bar is inherited; clicking into Before opening selects its tab and the bar follows the typing; clicking Line 1 goes back to Store's time. A running screen is unaffected (E1–E4) | ☐ | ☐ |
| H19 | In Retail Admin (a store user), open **Display Promotions** from the left-hand menu, at a store with no local promos | The title, with **Settings** on the right. One row: New local promo (dashed), Good morning, Good afternoon, Sorry, we're closed, Big Brand Sale, all four **Active**; under it **Seasonal promos**: Christmas, New Year's, Australia Day, Valentine's Day, Easter, Anzac Day. All have portrait previews, none is blank while you scroll. No form, switch, schedule or URL, and nothing says a promo is playing | ☐ | ☐ |
| H20 | **New local promo**: type a heading only and **Save**. Then edit an older Sales promo, if there is one: your own headline, two brands, 25 and an end date | "… is saved. Switch it on when you are ready."; it is Inactive, named after the heading, beside New local promo under **Local promos**, and the default promos are a row lower under **Default promos**. No preview is blank. The Sales promo opens its own form and is not saved without a brand, an offer and an end date | ☐ | ☐ |
| H21 | Switch two local promos on in turn; reload; switch the active one off. Then turn the network off and switch one on; turn it on again and switch another on | Only the last one switched on is active and outlined, and the message names both; the same after the reload. Switched off, none is active. With no network both switches go back at once, with a message; afterwards only the last switch is saved | ☐ | ☐ |
| H21a | On a store's page, change the first headline of Sorry, we're closed and the end date of Big Brand Sale; look at another store; then **Use the HQ default** under the three dots of each | Both read Your version, on this store's screens only. Each goes back to HQ default. The preview of Sorry, we're closed shows sample opening hours at any time of day; the screen shows the store's own | ☐ | ☐ |
| H21b | On a store's page, change the first line of Christmas; then, as an administrator, change it on the master | This store keeps its version; another store follows head office | ☐ | ☐ |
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
| H27h | Look at every card on Templates, Local promo and one added with **New template** included | Each preview is portrait, whole and undistorted, never blank | ☐ | ☐ |
| H27i | In a new browser profile, open a template; switch to **Landscape**; **← Templates**; open another | The first opens in Portrait, the second in Landscape. The cards stay portrait, Copy URL gives the same URL as before, and a landscape screen still plays landscape | ☐ | ☐ |
| H27e | Templates with Personalisation Hub's left menu collapsed and expanded, on a tablet and on a phone | The cards re-flow (five or six across on a laptop, two on a phone); nothing is clipped, overlaps or scrolls sideways; every control is easy to tap | ☐ | ☐ |
| H27g | On the **Local promo** card (the last one): its info tooltip, then **Copy URL**, opened with the device ID of a location that has an active local promo | The tooltip says each location's own active promo plays. The URL holds `promo=local-promo` with `${UniqueDeviceID}` as written, 9 seconds; that location's active promo plays. The card has no three dots, and clicking it opens nothing | ☐ | ☐ |
| H27f | With a store user's session token, `POST`, `PATCH` and `DELETE` on `<site>/api/admin/promotions` | 403 each time; in Retail Admin the store user lands on their store's page | ☐ | ☐ |
| H28 | A store's page with Personalisation Hub's left menu collapsed and expanded, on a tablet (landscape and portrait) and on a phone | No clipping, overlap or sideways scroll; the cards re-flow, two across on a phone; every control is easy to tap | ☐ | ☐ |
| H29 | Open `<site>?store=VIC-MP-002` (the site root, as PH's Experience URL with `${StoreCode}` resolved) as a store user from Retail Admin, then as an administrator signed in with the fallback sign-in; then open `<site>?store=${StoreCode}` (unresolved, as outside PH) and `<site>?store=NOPE-1` | The address becomes `<site>/admin/?store=VIC-MP-002` and VIC-MP-002's own page shows, for both. The unresolved and unknown links show "Location not found" and no editor. On AWS the same, through CloudFront | ☐ | ☐ |
| H30 | As a store user, with your own session's token: `PUT <site>/api/admin/pharmacies/<another pharmacy's id>/content/<Morning's id>` with `{}`; `PUT <site>/api/admin/pharmacies/<your id>/promotions/<Morning's id>/state` with `{"active": false}` | 403 each time, and nothing changes (A1 also checks this: `config-api/test/store-scope.test.js`) | ☐ | ☐ |
| H48 | As an administrator, Settings: check Business type on the five launch stores; then **Add location**, Business type **Dentist**, a name and store code; open Morning, Afternoon and Closed; Edit the promotion slots and **Add promotion**, search "flu"; repeat with **Medical centre** | The launch stores read Pharmacy, their screens unchanged. The new ones show dental / medical content with no pharmacy wording, and only their own type's services (none for "flu" as a dentist); labels say Practice / Medical centre | ☐ | ☐ |
| H49 | On a test pharmacy, Edit the greeting for this pharmacy and change it, then change its Business type to Dentist: Cancel, then again and **Change type** | It asks first and names the services in use; Cancel changes nothing; after Change type the edited greeting is kept and inherited sections are the dentist master's | ☐ | ☐ |
| H49a | As a store user with nothing customised, in Display Promotions → **Settings** change **Business type** to Dentist and confirm; then, back on the cards, Good morning → **Edit** → the promotion slots → Edit → **Add promotion**. Add two services. Repeat with Medical centre | It names the pharmacy services in use first. Good morning and Good afternoon show the dental HQ default; the editor's tooltips say practice; only dental services are offered. The location's screen shows the two added; another location's is unchanged | ☐ | ☐ |
| H49b | As a store user with a pharmacy service of your own in Morning, change **Business type** to Dentist: Cancel, then again and **Change type**; then **Use the HQ default** on Morning | It names the services; Cancel changes nothing. After the change Morning keeps them and says so; the HQ default shows the dental services | ☐ | ☐ |
| H49c | After H49a, open the location in HQ Admin → Settings; change the type back; return to the store's page. Then, with the store user's session token, `PATCH <site>/api/admin/pharmacies/<another pharmacy's id>` with `{"businessType": "dentist", "confirmServices": true}` | HQ Admin shows the store's choice, and the store's page follows the change back. The request answers 403 and nothing changes | ☐ | ☐ |
| H50 | Run the seed again after editing a dentist service | No duplicates; the edit is kept | ☐ | ☐ |
| H51 | Before go-live: advertising review of the dentist and medical centre copy (AHPRA; TGA for therapeutic goods), services and master templates | Reviewed and approved, or edited | ☐ | ☐ |
| H52 | As a store user, Morning → **Edit** → the promotion slots → Edit: remove one, **Add promotion** and pick a service from the catalogue. Then, as an administrator, change the Morning master's greeting and slots. Then **Use HQ default** on the slots | That location's screen shows the service, another location's still the HQ default; after the master changes, the greeting follows and the location's slots stay; then the slots follow too | ☐ | ☐ |
| H56 | Edit a local promo made before the editor (Full-screen image): drag, zoom, then look at Landscape; save, open it again | Portrait fills the screen; landscape shows the whole photo over a blurred copy; nothing is stretched; it opens as it was saved | ☐ | ☐ |
| H57 | An older Image with headline and offer: a very long headline with `${Suburb}`, an offer and small print, both orientations | The suburb shows (a location with complete settings); the headline shrinks and stays in its area | ☐ | ☐ |
| H58 | At a dentist, edit an older Service spotlight | Only dental services are offered; the icon and wording fill in and can be changed | ☐ | ☐ |
| H59 | In the local promo editor, **Add image**: a text file renamed to `.png`, then an image over 20 MB | Both refused with a clear message, and the design is unchanged | ☐ | ☐ |
| H60 | As a store user, call `GET <site>/api/admin/pharmacies/<another pharmacy's id>/templates` with your own session's token | 403 | ☐ | ☐ |
| H61 | Rename, Duplicate and Delete a local promo; change one and leave without saving; as an administrator, also with Settings → Add location and a Business type change | Delete and leaving ask first, and Keep editing changes nothing; the copy keeps its image after the original is deleted | ☐ | ☐ |
| H62 | As an administrator, open a saved template of a location with complete settings and Download MP4, both orientations | An 8 second file (a Sales promo: 10) named after the template that matches the preview | ☐ | ☐ |
| H63 | After making templates, open the location's usual campaign URLs | Its promotions play as before | ☐ | ☐ |
| H64 | An older Image with headline and offer: set the headline's Effect to Typewriter and the offer's to Pop, then the offer's Order to First; then **Replay**; both orientations | The preview plays again at each change, the offer first; all copy is on by 3 seconds and stays; no line moves while the headline types, also with `${Suburb}` and a very long headline | ☐ | ☐ |
| H65 | Turn on reduced motion on the computer and open the same template; then turn it off and Download MP4 | The copy simply shows, with no movement; the video plays the same effects as the preview | ☐ | ☐ |
| H66 | Open a template saved before effects were added | Every text reads Fade, in the layout's order, with no changes to save | ☐ | ☐ |
| H67 | On an upgraded installation, a location that had three Active local promos: open `<site>/pharmacy-screen.html?device=<its device ID>&promo=local-promo` before and after the upgrade, then its page | The same promo plays before and after, every time; it is the only one Active on the page | ☐ | ☐ |
| H68 | With that screen open, switch another on; then switch it off; then switch it on, edit and save it | Within 15 seconds each time, with no reload: it plays, then the location's Fallback, then it again with its edit | ☐ | ☐ |
| H69 | Two people switch on two different promos of the same location at the same moment | After a reload both see the same one Active, and only that one | ☐ | ☐ |
| H70 | As a store user, call `PUT <site>/api/admin/pharmacies/<another pharmacy's id>/templates/<id>/state` and `…/content/<promotion id>`, `PATCH <site>/api/admin/promotions/<id>` with a `master`, then `PUT` your own sale's content with `s1: 60` | 403 for the first three; the last is saved with the scene's seconds unchanged | ☐ | ☐ |
| H71 | Unplug the network and reload the local promo screen | The same promo plays, with its image | ☐ | ☐ |
| H72 | Open `promo=own`; then, as an administrator, add a promotion with the code `local-promo` | "Promotion not found"; the code is refused as reserved | ☐ | ☐ |
| H73 | After the one-off set-up ([DEPLOYMENT.md](DEPLOYMENT.md) → "Set up the Local promo campaign"), add the **Show Local Promo** segment for one store (Retail Admin → Store Info → Store Segments, then save), then remove it | The campaign plays that store's active promo for its full 8 seconds, then stops coming round; other stores are not affected | ☐ | ☐ |
| H74 | The free design, through the API ([DATA-CONTRACT.md](DATA-CONTRACT.md) → "The free design"): `POST` one with a two-colour drifting background, a heading, an offer with a `highlight`, the logo and an image, all in the middle, `order` image, heading, logo, offer; switch it on and open `promo=local-promo` in both orientations | They show in that order from the top, one after another, with nothing overlapping; the colours go on moving | ☐ | ☐ |
| H75 | Six lines, the heading 60 characters long; then the heading one unbroken 60-letter word, both ways up; then every line `typewriter` at `speed` -100 | Everything fits and no word is cut; the long word is on one line, made smaller by itself, and the other lines keep their size; all copy is on by 4.5 seconds; a highlight grows with the letters, each line its own length | ☐ | ☐ |
| H76 | Its image at `size` 250 with `dx` 700; then `fill` true; then a white background with the store's logo | Cropped at the edge, at least half of what can show left; then the screen is covered with the copy in front; then dark text and the logo on a panel in the primary colour | ☐ | ☐ |
| H77 | Save one with 7 lines, with an unknown `animation`, with another location's `imageId`, and with a `<script>` in a line | 400 with a plain message for the first three; the script shows as typed | ☐ | ☐ |
| H78 | As a store user, **New local promo**; press **Play**; then **Save** with nothing typed | The editor at once, in the store's colours with its logo, its heading and subheading greyed; Play leaves them out; "Enter a heading, or add an image." and nothing is saved | ☐ | ☐ |
| H79 | Heading: Typewriter, slow, **Use for everything**, Play. Then give a two-line heading a text background | Every line types at that speed, the logo and an image fade; the background follows each line's own length | ☐ | ☐ |
| H80 | Add an image and press its up arrow until it stops; Undo three times. Drag the subheading, then press Down | It goes above the subheading, the heading, then the logo; Undo goes back one at a time; the subheading lines up again below the next element | ☐ | ☐ |
| H81 | Make the image larger than the screen, then **Fill the screen**, in both orientations; switch to **One colour** and back | Cropped at the edges, then covering the screen; the second colour returns | ☐ | ☐ |
| H82 | Change something and go back; then turn the network off and save; turn it on and save again | It asks first; the design stays on screen with a message; the second save works, once | ☐ | ☐ |
| H83 | The editor on a tablet and a phone (390 and 320 px), by touch, then with the keyboard alone; then with reduced motion on | The preview stays in view, everything can be reached and nothing overlaps; with reduced motion it moves only when Play is pressed | ☐ | ☐ |
| H84 | As an administrator, a template, then a location in Promo preview, then **New local promo**; save, open it again | The same editor; back to the same page; **Download MP4** under the preview of the saved one | ☐ | ☐ |
| H85 | In Retail Admin, at a store with at least one local promo, open the info icons beside **Local promos**, **Default promos** and **Seasonal promos**, by mouse and on a tablet; use **Go to Store Segments** in the first and the last | Local promos names **Show Local Promo**, Seasonal promos **Show Seasonal Campaign**; Default promos has no link. The tooltip stays open until the link is tapped, and the whole Retail Admin window goes to Store Info → Store Segments, not the frame | ☐ | ☐ |

## I. On the PH player (Android 12)

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| I1 | Set the campaign URL (portrait) on an Android 12 screen in PH, playback duration as the editor shows | It plays full screen with animations; the last scene finishes before the campaign moves on | ☐ | ☐ |
| I2 | The same in landscape on a landscape screen | It plays | ☐ | ☐ |
| I2a | Hold on the last frame, every campaign: on a portrait and a landscape screen, play Morning, Afternoon, Closed and a day template, each with its playback duration set 10 s longer than the editor shows | After its last scene (a day template: its last beat) it stays on screen, fully drawn, until the campaign moves on; the screen is never black after the last scene. Any black is only while the page first loads, before the first scene (A2 checks every campaign in both orientations automatically: `test/ui/hold-every-campaign.test.mjs`) | ☐ | ☐ |
| I2b | On a real Android 12 player, a free design with drift, then glow, an image and typewriter lines | Drawn as in the browser; the colours move smoothly and the letters come on evenly | ☐ | ☐ |
| I3 | Leave it running for an hour | No freeze; hours and the bar stay current | ☐ | ☐ |
| I4 | Deploy a change, wait up to 30 minutes | The player picks up the new version by itself | ☐ | ☐ |
| I5 | On an Android 12 player and a Chrome OS player, open the campaign URL with `debug=1` and time the first paint, before and after this release | First paint is faster than before (the page no longer waits for 1.5 MB of stylesheets) | ☐ | ☐ |
| I6 | Restart the player with the network unplugged; then play Christmas (`promo=christmas`) the same way | Both still play offline; Christmas in its own fonts, with its photo | ☐ | ☐ |

## J. Tear down (AWS test account only)

| # | Do | Expect | Ours | miPharmacy |
|---|---|---|---|---|
| J1 | `npm run destroy:aws -- --region <r>` | No stack, bucket, table, function, user pool or log group of it left; the KMS key shows "Pending deletion" | n/a | ☐ |

Signed off (miPharmacy): name ____________ date ____________
