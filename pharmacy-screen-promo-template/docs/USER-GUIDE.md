# Admin user guide

For the people who set up pharmacies and their screen content. The editor opens inside Personalisation Hub:
**Pharmacy Promos** in HQ Admin and **Promo Performance** in Retail Admin. There is no separate sign-in: it
uses your Personalisation Hub sign-in, and signing out of Personalisation Hub closes it.

- **HQ Admin users with the `ADMIN` role are administrators**: they land on [Brand Campaigns](#brand-campaigns),
  and **Manage templates** there opens the full editor: everything in this guide.
- **Retail Admin users are store users** for their own store: they land on [Promo Performance](#promo-performance)
  to log enquiries and sales, and **Manage promotions** opens the [pharmacy view](#pharmacy-view) of that one
  pharmacy. They edit its copy of each promotion, choose which sections it manages itself and can **Restore to
  default**. They cannot see another pharmacy, the master template or Settings.
- Anyone else, or the editor's address (`https://<site>/admin/`) opened outside Personalisation Hub, sees
  "Access denied".

The Firebase sign-in is the fallback while `PS_ADMIN_AUTH=ph+firebase`: where the Personalisation Hub page hands no session over, the editor at `https://<site>/admin/` asks you to sign in with your work account, and you need the admin role or you see "Admin role required".

On an AWS installation you sign in at `https://<site>/admin/` with your work account (admin role). How sign-in
from Personalisation Hub works is in [PH-EMBED.md](PH-EMBED.md).

Edits **save as you type**: "Saving…" then "All changes saved" beside the title. If someone else saved the same
record after you opened it, the editor asks you to reload instead of overwriting their change. Every save is
recorded in the audit log.

The right-hand side is a **live preview** drawn by the screen's own code: Portrait and Landscape tabs, the
scene timeline with its total time, Play and Pause. Click a scene to jump to its fields; click into a field to
show its scene. The label under the preview, to the right of the Pause button, says whose opening hours it shows. For a pharmacy
with a **Screen device ID** (Settings → Pharmacy details) it reads **Live opening hours**: every promotion, in both
orientations, is drawn with that store's own opening hours, suburb, store name and logo, read from Personalisation
Hub when you pick the pharmacy (its info tooltip says for which store and when). Without one, and for the master
template, it reads **Sample opening hours** (Monday to Friday 9:00 am to 5:30 pm, Saturday 9:00 am to 1:00 pm); its
tooltip says to add the Screen device ID in Settings for live data, and that each screen uses its own store's actual
opening and closing hours from Personalisation Hub, for the day and time the promotion plays.
It stays beside the editor when Personalisation Hub's left menu is expanded (it just gets narrower), so you can
keep the menu open while you edit.

The editor has two pages. The **promotions** page (the one it opens on) has the **Promo preview** drop-down at
the top: pick a pharmacy there to edit and preview its copy for each promotion. **Settings** (the cog beside
it) holds everything about the pharmacies themselves (adding one, its details and its branding) and the
Personalisation Hub API. **Back to promotions** returns.

## Add a pharmacy

1. Open **Settings** and click **Add location** in the *Pharmacies* section.
2. Enter the **Pharmacy name** and the **Store code**. Screens show the store name from Personalisation Hub's
   Location API as `${StoreName}`; the Pharmacy name is shown only when Personalisation Hub has no store name. The store code
   must be exactly the store's `store_code` in Personalisation Hub (e.g. `VIC-MP-006`): that is how a screen
   finds its pharmacy. It is checked as you type and must be unique.
3. The pharmacy is created as soon as both are valid. Carry on editing; nothing is lost.

Or start from the **Screen device ID** (the first field): paste it and the pharmacy is set up from Personalisation
Hub. Once the ID is verified, everything Personalisation Hub supplies for that store (the pharmacy name, store code,
suburb, state, phone number and, when it has one, the logo) is managed there: those fields and tokens disappear from
Settings, and their values show as read-only text under the device ID, e.g. "Beaumaris Pharmacy · VIC-MP-001 ·
Beaumaris 3193". A value Personalisation Hub has none for stays editable here. To edit them here again, clear the
device ID.
4. In Personalisation Hub, register the pharmacy's screens to that store and add them to the campaign
   ([DEPLOYMENT.md](DEPLOYMENT.md) → "Register screens in PH"). Nothing else is needed: the campaign URL is the
   same for every pharmacy.

In Settings, switch pharmacies with the *Locations* picker; the promotions page's **Promo preview** drop-down
lists the same pharmacies and follows it. **Delete** asks you to click again to confirm. **Reset** puts a
launch pharmacy (VIC-MP-001 Beaumaris, 002 Aspendale, 003 Edithvale, 004 Ocean Grove, 005 the test pharmacy) back to
its sample content, logo and colours. New pharmacies are added one at a time as above.

## Master template

The **Promo preview** drop-down's first entry, **Master template**, holds the default content of every promotion: the
greeting, the promotion slots, the walk-in close, the Open today bar, the opening-hours headlines and address
toggle, and the seasonal copy. Edit it like a pharmacy's content; the preview uses the default colours and shows the tokens as written, so
`${Suburb}`, `${StoreName}` and `${Phone}` appear in the copy exactly as typed ("Good morning, ${Suburb}",
"Phone ${Phone}"); `${CloseTime}` / `${OpenTime}` show the sample hours' times. A pharmacy's preview fills them in. Every pharmacy uses it, including each one you add, so a change here reaches every
screen that inherits it. Seasonal is the exception: the master's seasonal copy, dates and season are only where a
new pharmacy starts and what **Copy from master** copies; a change to them reaches no live store ([Seasonal](#seasonal)). A promotion with no master saved yet starts from a pharmacy's content (pick which one)
until you edit it or click **Save as master**.

On a pharmacy, each section of a promotion says where it comes from:

- **Inherited from master**: read-only here; edit it in the master template. **Edit for this pharmacy** makes it
  this pharmacy's own, starting from the master's copy. A message confirms the section is now managed
  separately: changes to the master no longer reach it.
- **Managed separately**: this pharmacy's own copy. **Revert to master** inherits the master's again (its own
  copy is replaced).

Name, store code, logo and colours are always each pharmacy's own.

## Business type

Each location is a **Pharmacy**, a **Dentist** or a **Medical centre**: Settings → the location's details → **Business
type** (administrators only). Existing pharmacies are Pharmacy. The type decides:

- **Its master template.** Promo preview lists **Master template** (pharmacies), **Master template · Dentist** and
  **Master template · Medical centre**. A new location starts with its type's Morning, Afternoon, Closed and Seasonal.
- **Its services.** Add promotion lists only that type's services.
- **The wording** of its settings: Pharmacy, Practice or Medical centre.

To add a dentist or medical centre: **Add location**, pick the Business type, then fill in its name and store code.

Changing the type of a location keeps its own content (everything marked "Managed separately", its seasonal copy and
its sale). Sections "Inherited from master" switch to the new type's master template. If services of the old type are
on its screens you are asked first, with their names; check that content afterwards.

**The dentist and medical centre copy needs advertising review before go-live** (AHPRA for dental and medical services,
TGA for therapeutic goods). Sales Promos starts with the same sale for every type: replace it before scheduling it
for a dentist or medical centre.

## Branding and logo

In **Settings** → *Branding*, for the pharmacy picked in *Locations*:

- **Primary** and **Accent** colours: the brand panel, text and highlights. Icon tiles use a brighter version
  of the primary automatically.
- **Upload logo**: a transparent PNG (or WebP), up to 2 MB.
  **Replace logo** or remove it the same way. Once Personalisation Hub's Location API returns a store logo,
  screens use that one instead. The logo sits on the brand colours, so use the white (reversed) version of a
  pharmacy's logo. Aspendale's and Edithvale's artwork is in `pharmacy-screen/seed/fixtures/logos/`: the
  full-colour logo, the reversed logo and the icon-only mark as SVG (export the one you need to PNG to upload it).
  When a store supplies its own branding, replacing the logo and colours here is all it takes.

## Promotions

Promotions are **shared by all pharmacies**: the tabs across the top. Each has a name, a **promo ID** (what the
campaign URL's `promo=` names) and a template. The defaults, in tab order, are Sales Promos (`sale`), Morning
(`morning`), Afternoon (`afternoon`), Closed (`closed`) and Seasonal (`occasions`). Each pharmacy fills in its own
copy for each one. The editor opens on the first tab, Sales Promos.

- **New promotion**: Name, Promo ID (lower-case letters, digits and hyphens, unique), Template, **Schedule** →
  **Create promotion**. It appears for every pharmacy. Schedule is **No schedule** by default; choose **Annual**
  to give it a start and an end date (day and month, inclusive) that repeat every year. A Seasonal template has no
  Schedule here: its seasons have their own dates (Dates card).
- Change an existing promotion's **Schedule** under its promo ID and template (No schedule, or Annual with
  Starts / Ends). Personalisation Hub Core still decides when a campaign plays; the dates go out with the
  promotion's screen config.
- Rename it or change its promo ID in **Promotion name** / **Promo ID**. Changing a promo ID means changing
  the campaign URL in PH too.
- **Delete promotion** (click again to delete for all pharmacies).
- **Copy experience URL** beside the preview gives the exact campaign URL for this promotion and orientation (if
  your browser does not allow copying, the URL appears selected under the button: press Ctrl+C, or Cmd+C on a Mac);
  **Playback duration** is the number of seconds to enter in the campaign.

Which promotion plays when is set in Personalisation Hub's scheduling, not here.

On a screen, a promotion plays once through and then stays on its last scene until the screen moves on to its
next campaign; the next time it comes round, it plays from the start. A screen that shows only this one campaign
can loop it instead: add `&loop=1` to the end of its campaign URL. The preview here always loops.

### Schedules for one pharmacy

A promotion you added with **New promotion** has a **Schedules** section under its settings, for the pharmacy you are
editing. A store user has it too, for their own store. Sales Promos, Morning, Afternoon, Closed and Seasonal don't: they are
scheduled in Personalisation Hub, or play by date.

1. Select the promotion's tab, then **Add New Schedule**.
2. Enter a **Name**, for example `Weekday lunch 12-2`.
3. Choose the **Mode**: **All day**, **Specific time range** (enter From and To; a To earlier than From runs past midnight),
   or **Store's opening hours**, which follows the store's special hours and closed days.
4. Set the start and end date and time, and **Repeat**. **Weekly** repeats on the start date's weekday.
5. **Save**. Screens follow it within about 20 seconds.

- With several schedules, the promotion plays when any one of them matches.
- Outside its schedules, the screen shows the pharmacy's Fallback ("Thank you") if Personalisation Hub plays the campaign.
- With no schedule, it plays whenever its campaign does. A schedule never switches a promotion on.
- Beside the count is its state now: **Live**, **Scheduled**, **Ended**, or **Off** (switched to Inactive), and when that next
  changes. Times are the store's own.
- To change or remove one, use its three dots: **Edit** or **Delete**.
- **Managed by Personalisation Hub** means the schedules are shown here but changed there.

The **Schedule** field in the promotion's settings (No schedule or Annual) is different: it is shared by every pharmacy and is
information for Personalisation Hub.

## Sales Promos

The first tab. A two-scene sale (a 10 s loop at the defaults, playback duration 11 s) drawn in each pharmacy's own
colours and logo: **Scene 1: The brands** (the headline pops into the brand panel, the brand cards pop in one after
another, then the caption) and **Scene 2: The offer** (the brand colour fills the screen, then "UP TO", the offer
counting up to its value, "OFF", the pulsing "SALE FINISHES" panel with the end date, and the brand list). The
footer band shows the sale instead of the opening hours. Campaign URL:
`…/pharmacy-screen.html?device=${UniqueDeviceID}&promo=sale&orientation=portrait`.

It is a built-in, like Morning, Afternoon and Closed: it has no promotion settings section (its name, promo ID and
template are fixed) and it can't be deleted. Its copy is **each pharmacy's own**: a pharmacy that has not changed it
shows the default (the Big Brand Sale, finishing Wednesday 2nd December); the first change makes it that pharmacy's,
and no other pharmacy's copy changes. An administrator can change any pharmacy's; in the pharmacy view a store
user changes their own.

| Card | What you edit |
|---|---|
| **Scene 1: The brands** | Headline line 1 and line 2; **Brands** (1 to 6: **Add brand**, the arrows to reorder, the bin to remove), each with its **SKU**, optional **RRP $** and **Category** underneath (stored with every sale logged for that brand on Promo Performance; renaming a brand keeps them); Caption line 1. Caption line 2 ("Finishes …") is worked out from the end date. Seconds on screen (administrators only) |
| **Scene 2: The offer** | Offer lead-in ("UP TO"), **Offer value** (a whole number from 1 to 99, shown with %), Offer suffix ("OFF"); **End date**, chosen with the date picker: **Shown as** gives its wording with the weekday ("Wednesday 2nd December"), which is never typed, so it always matches the date; Panel label ("SALE FINISHES"). Seconds on screen (administrators only); the 0.65 s change between the scenes is added to scene 2 |
| **Footer band** | Its two lines are made from the headline, the offer and the end date ("BIG BRAND SALE · UP TO 30% OFF" / "Finishes Wednesday 2nd December", shown in capitals). Tick **Write my own** to type them yourself |

**When it plays.** Personalisation Hub's campaign schedules decide when Sales Promos plays, as they do for
Morning, Afternoon and Closed; only Seasonal carries dates of its own here (each season's). The end date is wording
only: it fills "Finishes …" in caption line 2, the panel and the footer, and never starts or stops the sale. A
screen sent `promo=sale` plays the sale before, on and after its end date. If you choose a date that has already
passed, a small hint under the date field says so ("This date has passed. The screen still plays whenever
Personalisation Hub schedules it."); end the sale by ending its campaign schedule in Personalisation Hub.

## Promotion scenes (Morning, Afternoon and similar)

The scenes play in order:

| Part | What you edit |
|---|---|
| **Top: Greeting** | Headline (e.g. "Good morning,&lt;br&gt;${Suburb}"), the chips row title and subtitle, seconds |
| One scene per service | Headline, accent line, chip label, icon (searchable), line 1, line 2, seconds on screen |
| **Tail: Walk-in close** | Headline ("Walk in today"), accent line, line 1, line 2, seconds |
| **Footer: Open today bar** | Show or hide it, and its four messages: open, last 30 minutes, before opening, after closing |

**Landscape wording.** Landscape screens hang inside the pharmacy, above or near the dispensary; portrait screens
are outside it. So a promotion can say it differently in landscape: nothing asks the viewer to walk in, it lists
the services and points to the pharmacist. Choose **Landscape** on the orientation tabs above the preview: an
"Editing landscape wording" label appears above the scenes, and the intro's line 1 and line 2, each service's headline, accent
line, line 1 and line 2, and the close's copy are the landscape ones. A field left empty shows the portrait wording
greyed and plays it in landscape. The greeting, chip labels, icons and timings are shared by both. **Portrait**
shows and edits the portrait wording again, and the preview, the experience URL and Download MP4 follow the tab.
Morning and Afternoon come with in-store wording ("Our services", "Speak to your pharmacist", "Ask us this
morning", …). A service from the library brings its own landscape wording where it has some.

**Add promotions from the service library**: click **Add promotion** under the scenes. The picker lists the
ready-made services for this location's business type (28 for a pharmacy, 12 each for a dentist and a medical centre), grouped by category and searchable, each with its
SKU (`PHS-` and a short code, such as PHS-FLU-VACC: set by head office, the same at every pharmacy, and kept when a
service is renamed). Pick one to
add it with its copy and icon, then adjust the copy for this pharmacy. **Blank promotion** adds an empty scene.
Service copy needs advertising review before go-live (TGA; AHPRA for dental and medical services).

- **Reorder** scenes by dragging, or with the up/down buttons.
- **Delete** a scene (click again to confirm; one you have just added deletes with one click).
- **Timings**: each scene has its own seconds on screen (1–60). The timeline and Playback duration update as
  you change them. The Closed headlines and every season beat have the same control.

**Copy tips**

- Headlines are rich text: bold, italic, regular weight, accent colour and line breaks.
- **+ Add token**, on the right of the label of every field that takes copy (headlines, accent lines, Line 1 /
  Line 2, service chip labels, the Open today bar messages and the seasonal lines), lists the tokens you can use: Store name, Suburb, Store
  code, State and Phone number. Pick one to insert it where the cursor is (e.g. `${StoreCode}`). They come from the
  pharmacy's store data. Copy that already uses `${LanguagesSpoken}` or `${LocalisedCopy}` still shows the value set
  for the pharmacy in **Settings → Tokens**, and nothing until one is set. It is there in the full editor and in
  the pharmacy view alike.
- Under each copy field, the tokens it uses are shown (e.g. `${Suburb}`), and change as you type.
- `${Suburb}` becomes the store's suburb from Personalisation Hub. If a store has no suburb it disappears with
  the comma or line break before it.
- Bar messages use `${CloseTime}` and `${OpenTime}` (worked out in the store's time zone), e.g. "Open today until
  ${CloseTime}".
- To see each bar message in the preview, use **Open today bar in the preview** under the bar: Store's time (what
  screens do), While open, Last 30 minutes, Before opening or After closing. The message shown is marked "In
  preview". Clicking into a message you can edit shows it too; clicking anywhere else in the promotion goes back to
  the store's time. This only changes the preview: screens always show the message for the store's own time. A
  message is previewed on a real date when it happens, so a closed special day (Christmas Day) is never shown as
  "While open": the preview moves on to the next day the store opens.
- Long headlines shrink automatically to stay inside the brand panel; if one becomes very small, shorten it.
- "Public Holidays: Please call to confirm" is shown under the opening hours unless the store has special hours
  coming up (see Opening hours below); you don't need to write it.

## Opening hours (Closed)

Three rotating **headlines** (e.g. "Sorry, we're closed", "Serving ${Suburb}"), each with its own seconds on screen
(1–60; by default 2.7, 2.7 and 2.6, an 8-second loop), and **Show address under phone**.
The weekly hours, the public holiday line and the phone number come from Personalisation Hub.

**Special hours** (Christmas, New Year, Australia Day and the like) are set in Personalisation Hub, not here. When
the store has some in the next 90 days, the screen lists the nearest six under the weekly hours as "Special hours",
for example "Thu 24 Dec  Christmas Eve  8.30am – 7.00pm" and "Fri 25 Dec  Christmas Day  Closed", in place of
"Public Holidays: Please call to confirm" (and the default "Public Holidays" headline is skipped while they are
shown). A date drops off the list once it has passed. On a special day the "Open today" bar on every promotion uses
that day's hours: closed all day when it is marked closed, or its own times when it has them. The editor's preview
and Download MP4 show the same.

## Seasonal

The Seasonal promotion (`promo=occasions`) changes by itself through the year. Each season has dates, the same
every year: Christmas 15–27 December, New Year's 28 December–5 January, Australia Day 26 January, Valentine's
Day 14 February, Easter Good Friday to Easter Monday (Easter moves, so its dates are worked out each year) and
Anzac Day 25 April. On those dates, in the store's time zone, the screens play that season, and at midnight
they move on to the next season by themselves: nobody needs to change anything. To change a season's dates,
pick the season and set **Starts** and **Ends** in its **Dates** card (above its beats). The card's header shows
the schedule as it repeats, for example **Every year: 15 Dec to 27 Dec** (Easter: this year's Good Friday to
Easter Monday).

Outside every season's dates the screens play the **Fallback**: the pharmacy's brand colours fill the screen,
"Thank you, ${Suburb}" slides up, "for supporting your local pharmacy" comes in beneath it, then the pharmacy's
logo and name settle in at the bottom; exactly 7 seconds. A season takes over on its start date and the screens
come back to the Fallback the day after its end date, so a screen is never empty. Which pharmacies show these
promotions at all is set in Personalisation Hub: the campaign is targeted at the promotion store segment, and a
pharmacy outside it shows none of them.

In place of Template, the Seasonal promotion has a **Currently active promotion** drop-down: Fallback, Christmas,
New Year's, Australia Day, Valentine's Day, Easter, Anzac Day. It opens on what the pharmacy's screens play today
(the line ends in **· on display**). Picking another one previews and edits it here only: the screens do not
change. **Activate on display**, beside it, puts the one picked on that pharmacy's screens now. It is a one-off:
a season activated early still ends on its scheduled end date (the button's tooltip says which day), then the
screens go back to the Fallback, and next year it starts on its own dates again. Activating the Fallback during a
season shows the Fallback until that season would have ended. The button reads **On display** when the one picked
is already playing. The drop-down keeps one width, wide enough to read the whole line; in Retail Admin it has the
row to itself, and on a narrow screen Activate on display goes below it. Activate on display and "· on display" go
by the store's date (Melbourne time when the store's time zone is not known), as the screens do, not the date on
your own computer. The master template has no screens, so it has no Activate on display. Each season's line
shows its start and end dates in brackets after its
name, for example **Christmas (15 Dec – 27 Dec)** (one date for a one-day season: **Australia Day (26 Jan)**;
Easter shows this year's Good Friday to Easter Monday). They are the dates in the season's **Dates** card, and
change as soon as you change them there. Dates changed in the **Dates** card are that pharmacy's schedule from
then on, every year. The **Dates** card and **Activate on display** save to the pharmacy on
screen: only that pharmacy's screens follow. With **Master template** on screen they change only the master, which
is where a new pharmacy starts and reaches no live store. Each season is its own full-screen animation (Christmas: a lit tree; New Year's: fireworks;
Australia Day: the flag; Valentine's Day: rising hearts; Easter: bouncing eggs; Anzac Day: a dawn glow and a
poppy), with no logo, brand colours or Open today bar. Its copy plays as beats (Christmas has two, the others
three), each for its own seconds on screen; on the screen they play once and the last one stays. As installed
every season's beats take 7 seconds (the editor shows
**Loop 7s**): for each beat each pharmacy edits its seconds on screen (1–60), the **Main
line** and, where the design has one, the small label line. Set the campaign's playback duration to the one the
editor shows beside Copy experience URL (**8 seconds** with the installed timings). Every season keeps its own copy and dates, so
switching back and forth loses nothing. On a pharmacy the seasonal section reads **This pharmacy's own**: its season and every
season's copy, dates and timings belong to that pharmacy, and nothing done to the master template reaches them.
**Copy from master** (click twice) replaces the copy, dates and timings of the season on screen with the master's
as they are now. **Restore to default** leaves seasonal content alone. Use `${Suburb}` in any line, and `${StoreName}` in Christmas and New
Year's. A line that is too long is made smaller to fit. Anzac Day is commemorative: fades only.

## Templates

A template is the layout a promotion uses. Built-ins: **Promotion scenes**, **Opening hours**, **Sales promo** and
the six seasonal templates. Built-ins are read-only; **Sales promo** and the seasonal templates can't be cloned (they
have no editable HTML: change the sale's copy on the Sales Promos tab).

1. Select the promotion and click **Edit HTML** beside its Template.
2. On a built-in, click **Clone template**, and give the copy a **Template name**.
3. Edit its **HTML**: click a token chip to insert it (`${Headline}`, `${Logo}`, `${Footer}`, …; the full list is in
   [DATA-CONTRACT.md](DATA-CONTRACT.md) → "Template tokens") and its **CSS** (applies only inside the screen).
   Scripts, frames and external styles are refused.
4. **Background**: upload a portrait and a landscape image (PNG, JPEG or WebP, up to 5 MB; 4 MB on AWS).
5. **Done**. **Reset to default** puts the HTML back to the built-in's.
6. Pick the template for any promotion in the Template drop-down: templates are reusable across promotions.

Deleting a custom template moves the promotions that used it back to the built-in of the same kind.

## Promo Performance

Where a store user lands from Retail Admin (**Promo Performance** in its left-hand menu). Tap a button each time a
customer asks about, or buys, something your screens promote: a head-office brand campaign, or a service or brand
your own promotions feature. One tap logs one event. You are never asked for a product or an amount. You log against
what a promotion promotes, never against the promotion itself.

The page has two tabs: **On your screens** (where it opens: logging, described below) and [**Results**](#results)
(how it has gone over a period).

- **The counts on this tab are today's** (Sydney days): what you have logged so far today, the same taps Undo can
  take back. There is no period to choose here; earlier days and totals are on **Results**.
- **Brand campaigns** are listed first, exactly as head office set them up: the thumbnail, the brand, the campaign
  and "Managed by head office". You can't change them here, and their screens and dates are managed in
  Personalisation Hub. Each card shows today's enquiries and sales, and has two big buttons:
  **Log an enquiry** (Customer asked about it) and **Log a sale** (Customer bought it).
- **Mis-tapped?** A card's three dots → **Undo last enquiry** or **Undo last sale** takes back the most recent one
  logged today for that campaign at your store. It is greyed out when there is nothing logged today to undo.
- **What your screens are promoting** follows: one line for each service (from Morning, Afternoon and any promotion
  built on the same template) and each brand (from your Sales Promos) that your **Active** promotions feature. A
  service in both Morning and Afternoon is one line, marked "In: Morning, Afternoon", with its SKU after it ("SKU
  PHS-FLU-VACC", or "No SKU" for a brand without one or a service typed by hand). Each line shows today's enquiries
  and sales and has **Log an enquiry** (Customer asked about it) and **Log a sale** (Customer bought
  it); its three dots → **Undo last enquiry** / **Undo last sale** take back today's most recent one. A promotion with
  nothing to promote (Closed, Seasonal) adds nothing. Brands are listed first, then services.
- **Your promotions** follow: each of your promotions by its own name, in the editor's order (Sales Promos, Morning,
  Afternoon, Closed, Seasonal and any other). There are no counts and no Log buttons on a promotion. **Sales Promos,
  Morning and Afternoon** (and any promotion built from them) have an **Active / Inactive** switch on their line: switch
  one off when it stops running on your screens, and the services and brands only it featured leave **What your screens
  are promoting**; their counts are kept, and switching it on brings them back. **Closed** and **Seasonal** have no
  switch: Closed promotes nothing, and Seasonal plays by its season's dates. The launch promotions start Active; a
  promotion head office adds later starts Inactive until you switch it on. This is your own record of what runs on your
  screens: Personalisation Hub still schedules what plays.
- **Edit promotion** (in a promotion's three dots) opens the promotion editor on that promotion; **Manage
  promotions** opens it on the first one. Sales Promos, Morning and Afternoon (and promotions built from them) have the same **Active** switch there, above their content. It is the [pharmacy view](#pharmacy-view) below, unchanged.
  **← Promo Performance** at the top of the editor comes back.

The page fits the Retail Admin frame with its left menu collapsed or expanded, on a tablet and on a phone: on a
narrow screen a card's or a service's buttons move onto their own line, and on a phone they stack.

### Results

Which brands and services bring in enquiries and sales, and how that compares with the period before. Run something
for a few weeks, then look here to fine-tune what you run in the morning, the afternoon and in your brand sales.

- **Controls**: the date range (**Last 7 days**, **Last 14 days** (the default) or **Last 28 days**), **Compare to
  previous period** (on by default: the period of the same length just before) and **Sales / Enquiries**.
- **The four tiles** add up the range: **Brand enquiries logged** and **Brand-driven sales** for head office's brand
  campaigns, **Pharmacy enquiries logged** and **Pharmacy-driven sales** for the services and brands your own
  promotions feature (this store only). With compare on, each shows ▲ (green) or ▼ (red) and the change in percent.
- **The chart** shows sales (or enquiries) per day. **Show** picks the lines: **Brands and services** (one per brand
  campaign, brand and service), **By promotion** (Brand campaigns, Sales Promos, Morning, Afternoon and any other
  promotion featuring them) or **Total**. A service in both Morning and Afternoon counts in both, so those lines can
  add up to more than Total. Tap a name under the chart to hide or show its line. With compare on, each line has a
  dashed, lighter line for the previous period, day for day.
- **The table** lists each brand or service, its SKU, the promotions featuring it, this period, the previous period and the
  change, most first. On a phone it scrolls sideways in its own box.

Results always shows the latest numbers: an enquiry or sale you have just logged is in today's point.

### Celebrations and records

- **Every tap** you log floats a small **+1** beside that row's numbers and drops a short burst of confetti. It never
  gets in the way: tap again straight away. If your device is set to reduce motion, only the number changes.
- **Records**: each promotion keeps its best day and best week (Monday to Sunday) of sales: **Brand campaigns**,
  **Sales Promos**, **Morning** and **Afternoon**. A sale counts towards the promotion it belongs to; a service that is
  in both Morning and Afternoon counts towards Morning before 12:00 and Afternoon after. When a sale beats a best day
  or best week, a banner says so at the top of On your screens ("New daily record for Morning! 6 sales today, beating
  your best day of 5"), with more confetti. Close it with ×; each record is celebrated once that day or week.
- **Your records** on Results, under the chart: a tile per promotion with its best week (the big number), its best
  day, and a trophy if a record was set this week. Beside the heading, **Logged N days in a row** counts the days in a
  row your pharmacy has logged at least one enquiry or sale; a day with none starts it again.

Records and the streak are your pharmacy's own: head office does not see them.

## Brand Campaigns

For head office (administrators only): the brand campaigns pharmacies see at the top of their
[Promo Performance](#promo-performance) on one tab, and on another the enquiries and sales logged for them and for the
services and brands the pharmacies' own promotions feature, across all pharmacies or for one.
Administrators land here when they open the editor. **Manage templates** (top right, beside New Brand Campaign)
opens the template editor, with the master template and the pharmacies as before, and **← Brand Campaigns** at the
top of the editor comes back. Store users never see it.

Three tabs sit under the count line: **Brand campaigns** (the default), **Results** and **Activity log**. Manage
templates and New Brand Campaign stay at the top on all three (New Brand Campaign goes back to Brand campaigns with
the new card open).

### Brand campaigns tab

- **As pharmacies see them**: each card looks exactly as it does in store (without the Log buttons). No numbers are
  shown here; they are on the Results tab.
- **New Brand Campaign** adds a card with its fields open. Fill in **Brand** and **Campaign** (both required),
  **Thumbnail label** and **Thumbnail headline** (the text thumbnail), or upload a **Thumbnail image**: any photo
  (JPEG, PNG, WebP, a GIF's first frame, or an iPhone HEIC photo in Safari; up to 20 MB). It is cropped to
  330 × 400 px, the mobile store site / QR control banner ratio, and shows on the card at once; drag the picture in
  the small frame beside the upload (or use the arrow keys) to choose which part is kept. A browser that can't read
  the file (an HEIC photo in Chrome, say) says so: save it as JPEG or PNG and try again. The card changes as you type. **Done** saves it, and pharmacies see it at once.
- **SKU, RRP and Category**: each campaign has one **SKU** (stored with every sale logged for it, so the sale can be
  matched to campaign data), an optional **RRP $** and a **Category**. The card shows "SKU SKU-10021 · RRP $19.99 ·
  Antifungals"; pharmacies see the SKU on their card. A campaign without a SKU shows **No SKU**: its sales are still
  logged, but can't be matched until you add one.
- **To edit** a campaign, its three dots open the same fields; **Done** (or the three dots again) saves. **Use text
  thumbnail** removes the image. **Remove from pharmacies** asks first, then takes it off every pharmacy's Promo
  Performance; its enquiries and sales so far stay in the totals.

### Results tab

The same layout as a pharmacy's [Results](#results) tab, for every pharmacy or one, so head office sees what
pharmacies see. Everything on the tab follows the **Pharmacy** drop-down.

- **The controls**, left to right: **Pharmacy** (**All pharmacies**, the default, adds every pharmacy together; or
  pick one pharmacy), the **date range** (Last 7, 14 or 28 days), **Compare to previous period** and **Sales /
  Enquiries**.
- **The four tiles**: **Brand enquiries logged** and **Brand-driven sales** for the brand campaigns, **Pharmacy
  enquiries logged** and **Pharmacy-driven sales** for the services and brands the pharmacies' own promotions
  feature, each with ▲ / ▼ % against the previous period while compare is on.
- **The chart**: sales (or enquiries) per day, with **Show** (Brands and services, By promotion or Total), the
  buttons under it to hide or show each line, and dashed lines for the previous period.
- **Brands and services** (view only): **Brand or service**, **SKU**, **Promotion**, **Pharmacies** (for All pharmacies, how
  many logged it, as "3 of 5"; a brand campaign reads "All", since every pharmacy shows it; with one pharmacy chosen,
  its name), **Last N days**, **Previous period** and **Change**. Brand campaigns first, then brands, then services;
  within each, most this period first.

### Activity log tab

Every enquiry, sale and undo error staff logged, for every pharmacy or one, newest first.

- **Showing N of M transactions** under the heading says how many rows this page shows of how many match.
- **The filters**, left to right: **Pharmacy** (All pharmacies, or one), the **date range** (Today, Last 3 days,
  Last 7 days, or **Custom range** with a start and end date, up to 92 days), **Event** (everything, sales only,
  enquiries only or undo errors only) and **Campaign or promotion** (all, Brand campaigns, Sales Promos, Morning or
  Afternoon).
- **The table**: Date, Time (Sydney time), Store code, Pharmacy, Event (Enquiry, Sale or Undo (error)), Brand or
  service, SKU, Category, Campaign or promotion and Logged by. 25 rows a page; the page numbers are under the table.
- **Undo errors**: when staff log something by mistake and undo it, the original row stays and an **Undo (error)**
  row is added after it, so you can see how many mistakes each pharmacy makes. The totals elsewhere don't count the
  undone tap.
- **Transaction API** (the last column): whether each sale was published to the Personalisation Hub Transaction
  API, where it is matched to campaign playback by SKU. **Sent**, **Pending** (waiting to be sent: it is retried
  every few minutes), **Failed** (refused, not retried) or **Not sent** (no SKU, or undone before it was sent);
  **Not set up** means no Transaction API token was saved when the sale was logged. Point at the status (or tab to
  it) for the reason. Enquiries are never sent. On an **Undo (error)** row, **Not corrected** means the sale had
  already been sent: the Transaction API cannot take a sale back yet, so it stays there.
- **Export to Excel** (the download icon at the right of the filters) saves an Excel file of every row for the
  filters you have chosen, not just the page on screen, with the same columns.

Status, schedules, which pharmacies and which screens show a campaign are managed in Personalisation Hub, so they
are not on this page. The layout follows the frame, so it fits with HQ Admin's left menu open and on a tablet.

## Pharmacy view

Add a store code to the editor's link to open it for **one pharmacy only**:
`https://<site>/admin/?store=VIC-MP-002` (or `?storeCode=VIC-MP-002`). In Retail Admin, **Manage promotions** on
[Promo Performance](#promo-performance) opens this view for you, for your own store. The page is titled
**Display Promotions** and shows only that pharmacy's promotions and the live preview: there is no Promo preview
drop-down and no Settings. An administrator opening such a link lands first on that pharmacy's
[Promo Performance](#promo-performance), as the store sees it; **Manage promotions** opens this view, and
**← Promo Performance** goes back. The link keeps working after a reload and after signing in again. The site's own address with a store code,
`https://<site>?store=VIC-MP-002` (the Experience URL set in Personalisation Hub's CTA Settings), goes to the same
place: it opens that store's Promo Performance, for a store user or an administrator. A store code no pharmacy has, or
a link opened outside Personalisation Hub (its store code still reads `${StoreCode}`), shows
"Location not found"; the link without a store code opens [Brand Campaigns](#brand-campaigns), with Manage templates to the full editor.

In the pharmacy view:

- **Its own content is editable.** **Edit** makes any inherited section its own; edit every line, add
  promotions from the service library or blank, reorder and delete them, and **Revert to master** to inherit
  that section again. Edits save as you type and reach that pharmacy's screens as usual.
- **Restore to default**, at the top of the page in place of "shared by all pharmacies", puts every section of
  every promotion back to the master template ("Inherited from master") in one go. Click it twice: the second
  click discards the pharmacy's own changes. It is greyed out while every section already inherits. It leaves
  Seasonal alone: the season, its copy and its dates stay this pharmacy's own.
- **Timings are set by an administrator only.** No scene shows its seconds on screen (greeting, promotion slots,
  walk-in close, opening-hours headlines, season beats); the screens play the timings set in the full editor.
- **At most 3 promotion slots.** Add promotion is hidden once a promotion has 3 slots; delete one to add another.
- **Seasonal is the pharmacy's own.** The Currently active promotion drop-down previews the Fallback or any
  season, **Activate on display** puts it on this pharmacy's screens (until that season's end date), and the Dates
  card sets when each season plays by itself every year. Both, and the
  season's copy, belong to this pharmacy: changing them changes only its screens, and nothing an administrator
  does to the master template changes them. **Copy from master** (click twice) replaces the copy and dates of
  the season on screen with the master's as they are now.
- **Sales Promos is the pharmacy's own.** Change its headline, brands, offer, caption, end date (date picker),
  panel label and footer; the scene seconds are set by an administrator.
- **No promotion settings on Sales Promos, Morning, Afternoon or Closed.** The grey section with the promotion name, promo ID,
  template, **Edit HTML** and the `promo=` line is not shown on any promotion but Seasonal: they are shared by
  every pharmacy and only an administrator changes them, in the full editor.
- **Not shown**: the promotion name, promo ID and template section (except the Currently active promotion drop-down and Activate on display), scene timings, Promo preview, Settings (the pharmacy's details, tokens and branding, the other pharmacies and
  the Personalisation Hub API settings), the master template, New promotion and Delete promotion, the
  "Use ${Suburb} in any line…" hint and "Remote config for this pharmacy" under the promotions, and **Copy experience
  URL** with the **Playback duration** and its info tooltip under the preview. An administrator sets the
  pharmacy's details, tokens and branding, and sets up the campaign, in the full editor.

The link narrows what the editor shows; it does not give anyone access. An administrator can open the pharmacy
view for any pharmacy. A Retail Admin user opens it for their own store, from Promo Performance, without the admin role, and a store code
in the link that is not their store shows "Access denied" ([PH-EMBED.md](PH-EMBED.md)).

## Download MP4

To put a promotion on the signage players as a video file instead of the live page: pick the pharmacy (Promo
preview), the promotion tab and Portrait or Landscape, then click **Download MP4** under the preview (in a narrow
preview only its download icon shows; its tooltip names it). The button reads "Preparing video…" and the line under
it shows how far it has got; after a few seconds to a minute the browser downloads the file, named like
`beaumaris-pharmacy-sales-promos-portrait-10s_android.mp4`. Load it into a campaign as you would any video. The
link under the button works for an hour and the file is deleted from the server after a day; make the video again
to get a new one.

- The video is exactly what that pharmacy's screens play: one full loop of the promotion from its first scene,
  with the store's **own** name, opening hours and suburb from Personalisation Hub (not the sample hours the
  preview uses). The "Open today" bar shows the store's state at the moment the video is made. A Seasonal
  promotion plays the season shown in **Currently active promotion**.
- It uses what is saved: any change still being saved is saved first.
- The button is greyed out for the master template (pick a pharmacy) and for a pharmacy with no **Screen device
  ID** (add it in Settings → Pharmacy details).
- One video is made at a time: if someone else is making one, wait a minute and try again. A promotion longer than
  120 seconds can't be downloaded; shorten its scenes.
- The file plays on the Android 12 signage players: H.264 Main, 25 frames a second, no sound, a keyframe every 2
  seconds ([README.md](../README.md) → "Download MP4" has the full format).
- Administrators only: the pharmacy view (`?store=`) has no Download MP4.

## Settings

**Settings** (the cog beside Promo preview) shows:

- **Locations**: the location picker, **Add location**, **Reset** and **Delete** ("Add a pharmacy" above).
- **Pharmacy details** (Practice or Medical centre details for those types): **Screen device ID** first, then name, store code and **Business type** (above). Paste the Personalisation Hub device
  ID of one of the pharmacy's screens (or type it and press Enter; **Check** reads it again). Its store details
  appear under the field, marked "Live from Personalisation Hub" with the time they were read: store name, store
  code, address, phone, timezone, today's opening hours and logo. An empty name and store code are filled in for
  you, so a new pharmacy can be added from its device ID alone (**Add location** puts you in that field). A name you
  typed, or a `${Suburb}` you set by hand, that differs from Personalisation Hub's is never overwritten: click
  **Use Personalisation Hub's** beside it to take Personalisation Hub's (for the suburb, that clears your value so
  the store's own suburb shows). Opening hours, suburb and logo are always read live, never copied. The ID is
  saved only once Personalisation Hub confirms the device belongs to this pharmacy's store: a device of another
  store is refused ("This device belongs to Beaumaris Pharmacy (VIC-MP-001), not this pharmacy."), and a
  malformed ID, an ID Personalisation Hub does not know, Personalisation Hub not answering, or its API not set up
  below each say so under the field and save nothing. A pharmacy without an ID is marked "no screen device ID" in
  the pharmacy list and prompted here: its preview uses sample data and **Download MP4** is off ("Download MP4"
  below). On screens `${StoreName}` is the store name from Personalisation Hub for the screen's device; the
  **Pharmacy name** (the token is shown beside its label) is used only when Personalisation Hub has none.
- **Tokens**: every `${…}` token this pharmacy's promotions and templates use, including the master template's
  sections it inherits, with the promotions that use each. Leave a token blank to show the store's own data
  (the placeholder says where it comes from, e.g. "Suburb from store details": the suburb, phone number, state
  and store code from the store's details). `${StoreName}`
  (the store name from Personalisation Hub, else the Pharmacy name above) and `${CloseTime}` / `${OpenTime}` (today's hours, which change through the day) are
  filled in live and are not listed. Type a value to show it on this pharmacy's screens instead, for
  example when Personalisation Hub has the wrong suburb. A token only a custom template or your own copy uses
  (e.g. `${Website}`) shows nothing until it has a value here. Changes save as you type and show in the
  preview; clear the field to go back to the store's data. Available once the pharmacy is created.
- **Branding**: colours and logo ("Branding and logo" above).
- **Personalisation Hub API**: the **API base URL** and the **API token (x-api-key)**. The token is write-only;
  after saving you see only that it is set and its last 4 characters, with Replace and Remove. Usually set once
  by IT ([DEPLOYMENT.md](DEPLOYMENT.md) → "Set the PH API base URL and token").
- **Transaction API** (administrators): where every logged sale is published so Personalisation Hub can match it
  to campaign playback. **Transaction API address** (your Personalisation Hub address by default) and the
  **Transaction API token** (a "Transaction Ingest" token from the Personalisation Hub team), write-only like the
  API token above: after saving you see only its last 4 characters, with Replace and Remove. **Test connection**
  says whether the Transaction API can be reached and accepts the token. When sales are waiting to be sent (the
  Transaction API was down, say), the card says how many, and **Send pending now** sends them straight away
  instead of at the next retry. Leave **Correct undone sales in the Transaction API** off until Personalisation Hub
  supports it ([DEPLOYMENT.md](DEPLOYMENT.md) → "Set the Transaction API token").
