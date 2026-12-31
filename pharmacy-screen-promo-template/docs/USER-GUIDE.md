# Admin user guide

For the people who set up pharmacies and their screen content. The editor opens inside Personalisation Hub:
**Pharmacy Promos** in HQ Admin and **Display Promotions** in Retail Admin. There is no separate sign-in: it
uses your Personalisation Hub sign-in, and signing out of Personalisation Hub closes it.

- **HQ Admin users with the `ADMIN` role are administrators**: they land on [Templates](#templates), every
  template there is, and open the full editor from there: everything in this guide.
- **Retail Admin users are store users** for their own store: they land on [their display promotions](#your-display-promotions),
  where they make local promos, make their own version of head office's templates for their
  [Business type](#business-type) and, if they like, fill in their own [details](#your-settings). They cannot see another
  store, a template that is not for their business type, the master template or head office's Settings.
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
show its scene. The preview is always there. It shows head office's details of the pharmacy, from Settings: its name, suburb, phone, logo and
colours. One that is not filled in shows its token as written, such as `${Suburb}`, or "Pharmacy logo". Opening hours are always
a sample week, Monday to Friday 9:00 am to 5:30 pm and Saturday 9:00 am to 1:00 pm: the label to the right of the Pause button
says **Sample opening hours**. On a screen the tokens are filled in automatically. Each screen uses its own store's actual opening
and closing hours from Personalisation Hub, for the day and time the promotion plays, special hours included.
It stays beside the editor when Personalisation Hub's left menu is expanded (it just gets narrower), so you can
keep the menu open while you edit.

The editor has two pages. The **templates** page (the one a card opens) has the **Promo preview** drop-down at
the top: pick a pharmacy there to edit and preview its copy for each promotion. **Settings** (the cog beside
it) holds everything about the pharmacies themselves (adding one, its details and its branding) and the
Personalisation Hub API; **Settings** on the Templates page opens it too. **Back to editing** returns, and
**← Templates** goes back to every template.

## Templates

The page an administrator lands on: every template there is, ready to use as a campaign in Personalisation Hub. It says
nothing about which one is active or playing: Personalisation Hub decides that.

Each card shows a preview in portrait, as most screens are, the template's name and its code. To see a template in landscape,
open it and switch to **Landscape** above the preview: the editor starts in Portrait and then remembers your choice. The
campaign URL plays both.

- **Copy URL** copies its campaign URL. There is one per template, the same for every location and both orientations. Leave
  `${UniqueDeviceID}` in it as it is: Personalisation Hub fills it in for each screen. If your browser does not allow
  copying, the URL appears selected: press Ctrl+C, or Cmd+C on a Mac.
- **The seconds beside it** are the campaign's playback duration. In the campaign's **Creative** tab, turn on **Experience
  URL**, paste the URL in and set the playback duration to that number. It is long enough for the master
  template of every business type it is for. A location that made its own version longer needs more: pick it in Promo preview in the editor to see its
  own playback duration.
- **Click the card**, or **Edit** under its three dots, to change its [master template](#master-template). Pick a business type
  or a location in **Promo preview** there. **← Templates** comes back.
- **Available to** (three dots) says which business types the template is for: Pharmacy, Dentist, Medical centre, at least one.
  Locations of another type don't see it, and a screen of theirs that is sent its campaign plays the location's "Thank you"
  Fallback. A card names its types unless it is for all three. Sales Promos starts as Pharmacy only. A location's own version
  is kept while the template is hidden from it, and comes back with it.
- **Duplicate** (three dots) starts a new template as a copy of this one.
- **Delete** (three dots) asks first. Campaigns using its URL stop working: their screens show "Promotion not found". Take it
  out of those campaigns first. The ten built-in templates (Sales Promos, Morning, Afternoon, Closed, Christmas, New Year's,
  Australia Day, Valentine's Day, Easter and Anzac Day) can't be deleted.
- **Local promo**, the last card, has the URL and playback duration of the one campaign that plays each location's own
  active promo. There is nothing to edit here: locations make and switch on their promos themselves. Its info
  tooltip says how to set the campaign up, with the local promo store segment (**Show Local Promo**) as its target.
- **Settings** opens the locations, their details and branding, and the Personalisation Hub API.
- With more than 12 templates, **Search by name** shows at the top.

**To add a template**, for example for Mother's Day:

1. Click **New template** and type its **Name**. The **Code** fills in from it (`mothers-day`); change it now if you want to,
   as it can't be changed later. It is lower-case letters, digits and hyphens, and must not be in use.
2. **Start from** any template, to begin with a copy of its design and wording, or from a layout, to begin with sample
   wording: **Promotion scenes** (a greeting, services and a close) or **Opening hours**.
3. **Available to** starts with all three business types, or, for a copy, with its original's. Untick the ones it is not for.
4. **Save**. Its card appears, and its URL works for every location of those types, in each location's own colours and logo where the design
   shows them.
5. Click the card and edit the wording. The template you started from does not change.

## Add a pharmacy

1. Open **Settings** and click **Add location** in the *Locations* section.
2. Enter the **Store code** and choose the **[Business type](#business-type)**, which decides the templates and services it gets.
   Nothing is saved until both are given. Then add its name. Screens show the store name from Personalisation Hub's
   Location API as `${StoreName}`; the Pharmacy name is shown only when Personalisation Hub has no store name. The store code
   must be exactly the store's `store_code` in Personalisation Hub (e.g. `VIC-MP-006`): that is how a screen
   finds its pharmacy. It is checked as you type and must be unique.
3. The location is created as soon as the store code is valid and the business type is chosen. Carry on editing; nothing is lost.
4. The rest of **Pharmacy details** is optional. The colours, and the logo until Personalisation Hub has one, show on its
   screens; the suburb and phone only in the previews here. Only Download MP4 needs all of it.
5. In Personalisation Hub, register the pharmacy's screens to that store and add them to the campaign
   ([DEPLOYMENT.md](DEPLOYMENT.md) → "Register screens in PH"). Nothing else is needed: the campaign URL is the
   same for every pharmacy.

In Settings, switch pharmacies with the *Locations* picker; the promotions page's **Promo preview** drop-down
lists the same pharmacies and follows it. **Delete** asks you to click again to confirm. **Reset** puts a
launch pharmacy (VIC-MP-001 Beaumaris, 002 Aspendale, 003 Edithvale, 004 Ocean Grove, 005 the test pharmacy) back to
its sample content, logo and colours. New pharmacies are added one at a time as above.

## Master template

The **Promo preview** drop-down's first entry, **Master template**, holds the default content of every promotion: the
greeting, the promotion slots, the walk-in close, the Open today bar, the opening-hours headlines, and the copy of Christmas, New Year's and the other day templates. Edit it like a pharmacy's content; the preview uses the default colours and shows the tokens as written, so
`${Suburb}`, `${StoreName}` and `${Phone}` appear in the copy exactly as typed ("Good morning, ${Suburb}",
"Phone ${Phone}"); `${CloseTime}` / `${OpenTime}` show the sample hours' times. A pharmacy's preview fills in the details it has. Every pharmacy uses it, including each one you add, so a change here reaches every
screen that inherits it. A promotion with no master saved yet starts from a pharmacy's content (pick which one)
until you edit it or click **Save as master**.

On a pharmacy, each section of a promotion says where it comes from:

- **Inherited from master**: read-only here; edit it in the master template. **Edit for this pharmacy** makes it
  this pharmacy's own, starting from the master's copy. A message confirms the section is now managed
  separately: changes to the master no longer reach it.
- **Managed separately**: this pharmacy's own copy. **Revert to master** inherits the master's again (its own
  copy is replaced).

Name, store code, logo and colours are always each pharmacy's own.

## Business type

Each location is a **Pharmacy**, a **Dentist** or a **Medical centre**. Only an administrator sets it: when adding the
location, and afterwards in Settings → the location's details → **Business type**. The location sees it as text in its own
[Settings](#your-settings). Existing pharmacies are Pharmacy. The type decides:

- **Its templates.** It has only the ones [available to](#templates) its type. A dentist and a medical centre have no Big Brand Sale
  (Sales Promos) unless you make it available to them.
- **Its master template.** Promo preview lists **Master template** (pharmacies), **Master template · Dentist** and
  **Master template · Medical centre**. A new location starts with its type's Morning, Afternoon, Closed and day templates.
- **Its services.** Add promotion, and an older Service spotlight local promo, list only that type's services.
- **The wording** of its settings and its own page: Pharmacy, Practice or Medical centre.

To add a dentist or medical centre: **Add location**, type its store code, choose the Business type, then fill in its name.

Changing the type of a location keeps its own content (everything marked "Managed separately" and its
sale). Sections "Inherited from master" switch to the new type's master template. If services of the old type are
on its screens you are asked first, with their names; check that content afterwards. Its own version of a template that is not
for the new type is kept, and is there again if you change the type back.

**The dentist and medical centre copy needs advertising review before go-live** (AHPRA for dental and medical services,
TGA for therapeutic goods). If you make Sales Promos available to dentists or medical centres, it starts with the
pharmacies' sale: replace it in their master template before scheduling it.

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

A template on the [Templates](#templates) page is a **promotion** in the editor. Promotions are **shared by all pharmacies**: the tabs across the top. Each has a name, a **promo ID** (what the
campaign URL's `promo=` names) and a template. The defaults, in tab order, are Sales Promos (`sale`), Morning
(`morning`), Afternoon (`afternoon`), Closed (`closed`) and the [day templates](#christmas-new-years-and-the-other-day-templates):
Christmas (`christmas`), New Year's (`new-years`), Australia Day (`australia-day`), Valentine's Day (`valentines-day`),
Easter (`easter`) and Anzac Day (`anzac-day`). Each pharmacy fills in its own
copy for each one. The editor opens on the template you clicked.

- Make, duplicate and delete them on the [Templates](#templates) page.
- Rename one in **Template name**. Its **Code** is fixed, because campaign URLs in PH use it. (Sales Promos and the day
  templates can't be renamed.)
- **Copy experience URL** beside the preview gives the campaign URL for this promotion: one URL for every location, portrait and landscape
  screens alike, as each screen picks its orientation from its own shape (if
  your browser does not allow copying, the URL appears selected under the button: press Ctrl+C, or Cmd+C on a Mac);
  **Playback duration** is the number of seconds to enter in the campaign.

When a promotion plays is scheduled in Personalisation Hub, never here.

On a screen, a promotion plays once through and then stays on its last scene until the screen moves on to its
next campaign; the next time it comes round, it plays from the start. A screen that shows only this one campaign
can loop it instead: add `&loop=1` to the end of its campaign URL. The preview here always loops.

## Sales Promos

The first tab. A two-scene sale (a 10 s loop at the defaults, playback duration 11 s) drawn in each pharmacy's own
colours and logo: **Scene 1: The brands** (the headline pops into the brand panel, the brand cards pop in one after
another, then the caption) and **Scene 2: The offer** (the brand colour fills the screen, then "UP TO", the offer
counting up to its value, "OFF", the pulsing "SALE FINISHES" panel with the end date, and the brand list). The
footer band shows the sale instead of the opening hours. Campaign URL:
`…/pharmacy-screen.html?device=${UniqueDeviceID}&promo=sale`.

It is a built-in, like Morning, Afternoon and Closed: it has no promotion settings section (its name, promo ID and
template are fixed) and it can't be deleted. Its copy is **each pharmacy's own**: a pharmacy that has not changed it
shows the default (the Big Brand Sale, finishing Wednesday 2nd December); the first change makes it that pharmacy's,
and no other pharmacy's copy changes. A store changes it on its own page, on the card
[Big Brand Sale](#head-offices-promos). It can also make another sale as a [local promo](#local-promos), **Sales promo**, with the
same design.

| Card | What you edit |
|---|---|
| **Scene 1: The brands** | Headline line 1 and line 2; **Brands** (1 to 6: **Add brand**, the arrows to reorder, the bin to remove); Caption line 1. Caption line 2 ("Finishes …") is worked out from the end date. Seconds on screen (administrators only) |
| **Scene 2: The offer** | Offer lead-in ("UP TO"), **Offer value** (a whole number from 1 to 99, shown with %), Offer suffix ("OFF"); **End date**, chosen with the date picker: **Shown as** gives its wording with the weekday ("Wednesday 2nd December"), which is never typed, so it always matches the date; Panel label ("SALE FINISHES"). Seconds on screen (administrators only); the 0.65 s change between the scenes is added to scene 2 |
| **Footer band** | Its two lines are made from the headline, the offer and the end date ("BIG BRAND SALE · UP TO 30% OFF" / "Finishes Wednesday 2nd December", shown in capitals). Tick **Write my own** to type them yourself |

**When it plays.** Personalisation Hub's campaign schedules decide when Sales Promos plays, as they do for
every promotion. The end date is wording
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
ready-made services for this location's business type (28 for a pharmacy, 12 each for a dentist and a medical centre), grouped by category and searchable. Pick one to
add it with its copy and icon, then adjust the copy for this pharmacy. **Blank promotion** adds an empty scene.
Service copy needs advertising review before go-live (TGA; AHPRA for dental and medical services).

- **Reorder** scenes by dragging, or with the up/down buttons.
- **Delete** a scene (click again to confirm; one you have just added deletes with one click).
- **Timings**: each scene has its own seconds on screen (1–60). The timeline and Playback duration update as
  you change them. The Closed headlines and every day template's beats have the same control.

**Copy tips**

- Headlines are rich text: bold, italic, regular weight, accent colour and line breaks.
- **+ Add token**, on the right of the label of every field that takes copy (headlines, accent lines, Line 1 /
  Line 2, service chip labels, the Open today bar messages and the day templates' lines), lists the tokens you can use: Store name, Suburb, Store
  code and Phone number. Pick one to insert it where the cursor is (e.g. `${StoreCode}`). They come from the
  pharmacy's store data. Copy that already has `${State}` keeps it, and screens still fill it in. Copy that already uses `${LanguagesSpoken}` or `${LocalisedCopy}` still shows the value set
  for the pharmacy in **Settings → Tokens**, and nothing until one is set. It is there in the full editor and in
  on the store's page alike.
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
(1–60; by default 2.7, 2.7 and 2.6, an 8-second loop).
The weekly hours, the public holiday line and the phone number come from Personalisation Hub.

**Special hours** (Christmas, New Year, Australia Day and the like) are set in Personalisation Hub, not here. When
the store has some in the next 90 days, the screen lists the nearest six under the weekly hours as "Special hours",
for example "Thu 24 Dec  Christmas Eve  8.30am – 7.00pm" and "Fri 25 Dec  Christmas Day  Closed", in place of
"Public Holidays: Please call to confirm" (and the default "Public Holidays" headline is skipped while they are
shown). A date drops off the list once it has passed. On a special day the "Open today" bar on every promotion uses
that day's hours: closed all day when it is marked closed, or its own times when it has them. The editor's preview shows
sample hours, and this design has no video ([Download MP4](#download-mp4)).

## Christmas, New Year's and the other day templates

Christmas, New Year's, Australia Day, Valentine's Day, Easter and Anzac Day are six separate promotions, each with its own
tab and its own campaign URL:

| Template | Campaign URL ends in |
|---|---|
| Christmas | `promo=christmas` |
| New Year's | `promo=new-years` |
| Australia Day | `promo=australia-day` |
| Valentine's Day | `promo=valentines-day` |
| Easter | `promo=easter` |
| Anzac Day | `promo=anzac-day` |

**When they play.** Each plays whenever its campaign does, on any date. Set the dates in Personalisation Hub: one campaign
per template, for example Christmas from 15 to 27 December. Nothing here picks one by date.

**What they show.** Each is its own full-screen animation (Christmas: a lit tree; New Year's: fireworks; Australia Day: the
flag; Valentine's Day: rising hearts; Easter: bouncing eggs; Anzac Day: a dawn glow and a poppy), with no logo, brand
colours or Open today bar. Its copy plays as beats (Christmas has two, the others three); on the screen they play once and
the last one stays. As installed the beats take 7 seconds (**Loop 7s**), so the campaign's playback duration is **8 seconds**.

**Changing the copy.** For each beat: the **Main line**, the small label line where the design has one and, for an
administrator, its seconds on screen (1–60). It works like Morning and Afternoon: a location shows **Inherited from master**
until an administrator chooses **Edit for this pharmacy**, and **Revert to master** goes back. An edit to the
master template reaches every location of that business type that inherits it. Use `${Suburb}` in any line, and
`${StoreName}` in Christmas and New Year's. A line that is too long is made smaller to fit. Anzac Day is commemorative:
fades only.

**The Fallback.** "Thank you, ${Suburb}, for supporting your local pharmacy", in the pharmacy's colours with its logo and
name, is what a screen shows when there is nothing to play, for example when a location has no Active local promo. It has no tab
and no URL.

**If you used Seasonal.** It became these six on 28 December 2026. Copy edited there is on the matching template, for the
master and for each location. Season dates and **Activate on display** are gone, and so is `promo=occasions`: a screen sent
that URL shows "Promotion not found".

## Designs and Edit HTML

A design is the layout a template uses. Built-ins: **Promotion scenes**, **Opening hours**, **Sales promo** and
the six day templates. Built-ins are read-only; **Sales promo** and the day templates can't be cloned (they
have no editable HTML: change their copy on their own tabs).

1. Open the template and click **Edit HTML** beside its Design.
2. On a built-in, click **Clone template**, and give the copy a **Template name**.
3. Edit its **HTML**: click a token chip to insert it (`${Headline}`, `${Logo}`, `${Footer}`, …; the full list is in
   [DATA-CONTRACT.md](DATA-CONTRACT.md) → "Template tokens") and its **CSS** (applies only inside the screen).
   Scripts, frames and external styles are refused.
4. **Background**: upload a portrait and a landscape image (PNG, JPEG or WebP, up to 5 MB; 4 MB on AWS).
5. **Done**. **Reset to default** puts the HTML back to the built-in's.
6. Pick the design for any template in the Design drop-down: designs can be used by several templates.

Deleting a custom design moves the templates that used it back to the built-in of the same kind. A copy of Sales Promos or a
day template keeps that design: it has no Edit HTML and its Design can't be changed.

## Your display promotions

A store's own page. In Retail Admin it is **Display Promotions** in the left-hand menu. It opens on your promos, a
card each, as head office's Templates page does:

- **Local promos**: [the ones you make yourself](#local-promos), newest first. One is active at a time.
- **Default promos**: Good morning, Good afternoon, Sorry, we're closed and, for a pharmacy, Big Brand Sale. Head office makes
  them and they are always on, so they read **Active**. That is a label, not a switch.
- **Seasonal promos**: Christmas, New Year's, Australia Day, Valentine's Day, Easter and Anzac Day, then any that head office has
  added. Add the **Show Seasonal Campaign** store segment to turn them on for your location, or remove it to turn them off.

You see the ones head office has made available to your kind of business. You can [make your own version](#head-offices-promos) of any default or seasonal promo, for your store only. Personalisation Hub
decides when each one plays.

- **Click a card** to open it. More is under its three dots.
- **New local promo**, the dashed card in the first place, makes one. With none yet, it is in one row with the default promos.
- **Settings** has your business type and your details. You don't have to fill in anything.
- The pictures show your details where they are filled in, head office's where they are not, and a token such as `${Suburb}`
  where there are none. **On your screens they are filled in automatically**, from Personalisation Hub.

An administrator sees the same page for a store with its code in the link: `https://<site>/admin/?store=VIC-MP-002` (or
`?storeCode=`, or `https://<site>?store=VIC-MP-002`, the Experience URL in Personalisation Hub's CTA Settings). The link
narrows what the page shows; it gives nobody access. A store user whose store it is not sees "Access denied"
([PH-EMBED.md](PH-EMBED.md)); a code no location has, or a link opened outside Personalisation Hub (it still reads
`${StoreCode}`), shows "Location not found". `&promo=<code>` after the store code opens that template's editor, or says that it is not available
for the location.

### Your settings

Click **Settings** at the top of the page. **← Display Promotions** goes back; it asks first if something is not saved.

**Business type** comes first. Head office sets it, and it decides which templates and services you see: contact your
administrator to change it.

**The details under it only change the previews here**: your name, suburb, phone, colours and logo. Your screens use the details
held in Personalisation Hub, including your opening hours. If something on a screen is wrong, contact your administrator.

- **All of it is optional.** Where you have filled in nothing, the previews use head office's details, shown in grey in the
  field with **From head office** under it. With none there either, a token such as `${Suburb}` shows as written.
- Click **Save changes**, or **Cancel** to put everything back. You can save one field and leave the others. A logo is saved
  as soon as you upload it.
- To go back to head office's, clear the field and save. For a colour, choose **Use head office's**; for the logo, **Remove**.
- Head office's own details, and your screens, never change with what you fill in here. The previews always show sample opening
  hours.

### Local promos

They come first on the page, newest first. Each card has a preview, its name, a switch and three dots. **One can be active at a
time**; its card is outlined.

- **Switch** a promo to **Active** and the other one is switched off. A message names both: "Flu shots is active. Sun care is
  switched off."
- **Switch the active one off** and none is active: your screens show your Fallback ("Thank you").
- **Under the three dots**: Edit, Duplicate, Rename and Delete (asks first; it can't be undone). A copy starts Inactive.
- A switch is saved at once. If it could not be saved, for example with no network, both switches go back and the page says
  why. Switch it again once you are connected: it is not saved later by itself.

**Active** does not mean it is on your screens now: that also needs the **Show Local Promo** segment to be on for your location.
To turn it on:

1. Here, switch the promo you want to **Active**. Without one, your screens show your Fallback.
2. In Retail Admin, open **Store Info**, then **Store Segments**. The info icons beside **Local promos** and **Seasonal promos**
   have a link, **Go to Store Segments**.
3. Add **Show Local Promo** and save.

To stop showing local promos, remove **Show Local Promo** there and save. If it is not in the list, ask your administrator.

To make one, click **New local promo**. The editor opens at once, in your store's colours with your logo, and plays in the preview.
Type a heading and you can save; everything else is optional.

- **The preview** shows the promo as your screens draw it. **Portrait** and **Landscape** turn it, and **Play** plays it as a screen
  does, for its 8 seconds. Greyed text such as "Your heading" only shows where to type: it is never saved or played.
- **Text**: type the copy, then use the icons under it: animation, position, size, text colour and text background. The three
  dots add a token (the suburb, store name, phone number…) or remove the line. The buttons below add a Heading, Subheading, Offer
  or Small print, up to six lines. Long text gets smaller to fit.
- **Animation**: None, Fade, Slide up, Pop or Typewriter, with a slider from slow to fast. **Use for everything** gives the same to
  every line, the logo and the image (Typewriter becomes Fade on those two).
- **Position**: pick one of nine spots, move it **Up** or **Down** past the next thing on the screen, or use the fine-tune arrows.
- **On the preview**, press a line, the logo or the image to select it. The arrows beside it move it up and down, and dragging
  puts it exactly where you want. Moving it up or down, or picking a spot, lines it up again.
- **Logo**: switch it between **Shown** and **Hidden**, put a panel behind it, or use another logo for this promo.
- **Foreground image**: **Add image**, for example a product on a transparent background. Its size goes up to 400 per cent, past the
  edges of the screen; **Fill the screen** covers all of it. It can be in front of the copy or behind it.
- **Background**: **Colour**, with one or two colours, ready-made looks or your own, and how two colours move (Still, Drift, Blend or
  Glow); or **Image**, with a slider to darken it so the copy is easy to read.
- **Images** are PNG, JPEG or WebP, up to 20 MB.
- **Undo** and **Redo**, at the top, cover every change.
- **The name** follows your heading until you type one.
- **Save** goes back to your promos. A new one is Inactive: switch it on when you are ready. Saving the active one changes the
  screen. Leaving with unsaved changes asks first. If it can't be saved, for example with no network, it stays on screen: try again.

A location can have 20 local promos. Each plays for 8 seconds, and only on its own screens. An administrator can open any
location's (a template, then the location in Promo preview), with the same editor, and use **Download MP4** on a saved one.

#### Local promos made before 30 December 2026

They were made from a **Full-screen image**, an **Image with headline and offer**, a **Service spotlight** or a **Sales promo**. They
keep playing, and **Edit** opens the form they were made in. New ones can't be made this way, but these can be duplicated.

- **Images**: one for portrait and one for landscape. Drag the image in its frame, zoom, or use the arrow keys to choose the part
  that shows. With only one, the other way up shows it whole over a blurred background.
- **Text** is plain, and **+ Add token** puts in the suburb, store name and so on. Under each text, pick its **Effect** and its
  **Order**; **Replay** under the preview plays it again.
- **Sales promo**: your headline, 1 to 6 **brands**, the **offer** (1 to 99 per cent) and the **end date**, in two scenes of 10
  seconds together. The end date does not stop the promo: switch it off when the sale ends. The footer is made from the rest;
  tick **Write my own** to change it.
- **Save** keeps the form open; **Cancel** puts back what was last saved.

#### Which one plays

When Personalisation Hub plays the **Local promo** campaign, the location's screens show its **Active** local promo. There is only
ever one, so they never take turns.

- A change (a switch, an edit you saved, the active one deleted) is on the screens within 15 seconds.
- With none Active, the screens show the location's Fallback ("Thank you").
- When the campaign plays is set in Personalisation Hub: its schedule, and the location's **Show Local Promo** segment, which the
  location adds in Retail Admin → Store Info → Store Segments. Local promos have no schedules here.
- If the network drops, the same promo keeps playing.

An administrator sets the campaign up once: [DEPLOYMENT.md](DEPLOYMENT.md) → "Set up the Local promo campaign".

### Head office's promos

Head office makes the default and seasonal promos, and every location starts with the **HQ default**. To make your own version
of one:

1. Click the card.
2. Each section says **HQ default** until you choose its **Edit**. It is then **Your version**, for your screens only.
   **Big Brand Sale** has no sections: change anything (the brands, the offer, the end date) and the whole sale is yours.
3. In the promotion slots of Good morning and Good afternoon, add services from your business type's catalogue (**Add
   promotion**), remove them, and move them up or down. There can be at most 3. Every line can be edited, for landscape screens
   separately too.
4. Changes save as you type and reach your screens within about 20 seconds. **← Display Promotions** goes back.

- **A section you leave alone keeps following head office**: when they change it, your screens change. So does a sale you have
  not changed.
- **To go back**, choose **Use the HQ default** under the card's three dots (it asks first), or **Restore to default** at the top
  of the editor (click twice). **Use HQ default** on a section gives back that section.
- **When head office changes your business type**, what you changed yourself is kept. A card that still shows services from your old
  type says which, with **Use the HQ default**.
- **Sorry, we're closed** shows sample opening hours here, at any time of day. Your screens show your store's own hours from
  Personalisation Hub.
- There is no switch: Personalisation Hub decides when they play. How long each scene shows is set by an administrator.

## Download MP4

To put a promotion on the signage players as a video file instead of the live page: pick the pharmacy (Promo
preview), the promotion tab and Portrait or Landscape, then click **Download MP4** under the preview (in a narrow
preview only its download icon shows; its tooltip names it). The button reads "Preparing video…" and the line under
it shows how far it has got; after a few seconds to a minute the browser downloads the file, named like
`beaumaris-pharmacy-sales-promos-portrait-10s_android.mp4`. Load it into a campaign as you would any video. The
link under the button works for an hour and the file is deleted from the server after a day; make the video again
to get a new one.

- The video is one full loop of the promotion from its first scene, with head office's details of that pharmacy: its name,
  suburb, phone, colours and logo.
- **A design that shows opening hours has no video**, because the hours come from Personalisation Hub on the screen and a video
  would keep them for ever. That is Sorry, we're closed; Morning and Afternoon while they have the Open today bar; and a local
  promo with `${CloseTime}` or `${OpenTime}` in its copy. The button is greyed out and its tooltip says so.
- It uses what is saved: any change still being saved is saved first.
- The button is greyed out for the master template (pick a pharmacy) and for a pharmacy with any of head office's details
  missing, because a video can't fill them in later (its tooltip says which; they are under Settings → Pharmacy details).
- One video is made at a time: if someone else is making one, wait a minute and try again. A promotion longer than
  120 seconds can't be downloaded; shorten its scenes.
- The file plays on the Android 12 signage players: H.264 Main, 25 frames a second, no sound, a keyframe every 2
  seconds ([README.md](../README.md) → "Download MP4" has the full format).
- Administrators only, in the full editor: the store's page has no Download MP4.

## Settings

**Settings** (the cog beside Promo preview) shows:

- **Locations**: the location picker, **Add location**, **Reset** and **Delete** ("Add a pharmacy" above).
- **Pharmacy details** (Practice or Medical centre details for those types): store code and **Business type** (above), then
  the name, suburb, phone, colours and logo ("Branding and logo" above), all optional. Screens take the name, suburb, phone, logo
  and opening hours from Personalisation Hub first. The name and logo here show on them only when Personalisation Hub has none;
  the colours here always do. The suburb and phone are for the previews and Download MP4. Under each field is who saved it last
  and when. What the pharmacy fills in in its own Settings ([Your settings](#your-settings)) is kept apart: it changes only the
  previews on its own page, and never these fields.
- **Tokens**: every `${…}` token this pharmacy's promotions and templates use, including the master template's
  sections it inherits, with the promotions that use each. Leave a token blank to show the store's own data
  (the placeholder says where it comes from, e.g. "Suburb from store details": the suburb, phone number, state
  and store code from the store's details). `${StoreName}`
  (the store name from Personalisation Hub, else the Pharmacy name above) and `${CloseTime}` / `${OpenTime}` (today's hours, which change through the day) are
  filled in live and are not listed. Type a value to show it on this pharmacy's screens instead, for
  example when Personalisation Hub has the wrong suburb. A token only a custom template or your own copy uses
  (e.g. `${Website}`) shows nothing until it has a value here. Changes save as you type and show in the
  preview; clear the field to go back to the store's data. Available once the pharmacy is created.
- **Personalisation Hub API**: the **API base URL** and the **API token (x-api-key)**. The token is write-only;
  after saving you see only that it is set and its last 4 characters, with Replace and Remove. Usually set once
  by IT ([DEPLOYMENT.md](DEPLOYMENT.md) → "Set the PH API base URL and token").
- **Transaction API** (administrators; only while sales logged before 28 December 2026 are still waiting to be sent):
  says how many are waiting. They are retried by themselves for about a day; **Send pending now** tries at once. If
  the token is missing or refused, paste a new one (write-only, like the API token above) and use **Test connection**.
  The section goes away once every sale is sent or recorded as failed ([DEPLOYMENT.md](DEPLOYMENT.md) → "Retiring the
  Transaction API sender").
