# Personalisation Hub: External Brand Guidelines (ph-brand)

> The customer-facing / marketing brand system. This is **separate** from
> `ph-designer`, which governs the HQ Admin and Retail Admin **platform UI**
> (Ant Design). Use `ph-brand` for websites, concept pages, hero slides, sales decks,
> LinkedIn posts, PDFs, and any external artifact. Use `ph-designer` for the product
> (including product prototypes embedded inside a marketing page).
>
> North star: **Apple.** Restraint, whitespace, confident typography, one idea
> per view. When in doubt, remove something.
>
> Live template library (every template, both ratios, both surfaces):
> https://claude.ai/artifact/2A6tRmPMvenky5dvxsoyWo

---

## 1. The two-surface system

One brand, two surfaces. Pick the surface by **channel**, not by mood.

| Surface | Default for | Why |
|---|---|---|
| **Light** (default) | Websites, concept pages, docs | Airy, premium, Apple product-page feel |
| **Dark** | LinkedIn promos, hero slides, deck slides, title moments | Stands out in a feed or on a screen; a deliberate "moment" |

Same palette, type, spacing and accent logic across both. **Only the surface flips.**
Every template supports both, with a Dark / Light toggle, and exports follow the selected surface
(light exports get a `-light` filename suffix).

### Light surface tokens
- Paper `#F5F7FB` · Surface `#FFFFFF` · Ink `#1C2540` · Muted `#5A6479` · Line `#DCE1EB`
- Logo: **full colour** version.
- **Accent text uses the deeper shade** for contrast: teal `#0F7A9A`, pink `#C43D82`,
  green `#3B8F1C`, orange `#B85F08`. Fills (bars, dots, pills, diagram shapes, the loop) keep
  the true brand colours.

### Dark surface tokens
- Paper `#0F1424` · Surface `#171E33` · Ink `#E9EDF6` · Muted `#A3ACC0` · Line `#2A3350`
- Logo: **white** version. Accent text uses the true brand colours.

---

## 2. Colour: restraint is the rule

The brand palette comes straight from the logo mark:

| Colour | Hex | Position in mark |
|---|---|---|
| Teal | `#169BC2` | Left bar |
| Pink | `#EF60A7` | Top bar |
| Orange | `#FE9226` | Right bar |
| Green | `#60D838` | Bottom bar |
| Wordmark grey | `#7B7B7B` | Wordmark |

Rules:
- **One accent per view.** A whole page/section/slide/card leans on a single accent. Numbered
  steps, dots and markers in one view all use that accent; never step through the four colours.
- The four may appear **together only as the logo mark, a thin 4-segment bar, or the infinity loop**.
- **No gradients, no rainbows, no off-palette accents** (an old page used a blue `#2A7DE1` that is not
  a brand colour; it was replaced with teal). Everything else is ink / muted / line.
- **No highlight boxes behind headline words.** Emphasis comes from the eyebrow in the accent, not
  from colouring part of the headline.

### The infinity loop
Any loop (the closed loop, the optimisation loop, the loop that learns) is **always the infinity loop**
in the four brand colours, in mark order (teal, pink, orange, green), with small gaps that echo the
four bars of the logo. Never a gradient or rainbow loop.
- Build: lemniscate SVG path, four copies with `pathLength="100"`, `stroke-dasharray="23 77"`,
  dash offsets `-12.5 / -37.5 / -62.5 / -87.5`, butt caps, stroke ~22 on a 424×224 viewBox.
- Gaps sit off the crossing point. Gentle 14s flow on screen, honour `prefers-reduced-motion`,
  and **static (rest position) in every export** (add an `exporting` class to the export holder
  that sets `animation:none`).
- Labels may sit inside the lobes and a single accent chip on the crossing (e.g. "Launch").

---

## 3. Typography

- **Kantumruy Pro** (Google Fonts) is the marketing font. Weights 400/500/600/700 (no 800).
  Load: `https://fonts.googleapis.com/css2?family=Kantumruy+Pro:wght@400;500;600;700&display=swap`
  Fallback stack: `"Kantumruy Pro", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`.
- (Roboto is the **product UI** font; that's `ph-designer`, not here. Figtree is retired.)
- Headlines big and confident, weight 700, tight letter-spacing (`-0.03em`). **Sentence case.**
  No all-caps headlines, no `>>>` chevrons or decorative prefixes.
- Eyebrows: small, 600, tracked caps, in the accent (deeper shade on light).
- Web body 17px, line-height ~1.55. Lede in muted.
- One font family does the whole job. No decorative faces.

---

## 4. Layout & feel (the Apple-ness)

- Generous whitespace; let elements breathe. Max web content width ~1080px.
- One idea per view. A slide/section makes a single point.
- Soft, large-radius cards, hairline borders (`--line`), faint shadows only on light.
- Motion is subtle and honours `prefers-reduced-motion`.
- A thin 4-colour accent bar is the signature flourish. Use it once, not repeated.
- Slides: thin accent bar across the top, logo top-left, eyebrow, headline, optional lede, body,
  footer row with an accent dot + personalisationhub.com. Every slide carries the footer.
- Photography sits in a large-radius card with a caption below: **bold label** + muted line.

---

## 5. Spacing & alignment: check every element, every time

Most "it just looks off" problems are spacing, not colour or copy. Treat alignment as a
hard rule, not a feeling. **The failure that triggered this section:** three cards each had
a bullet dot + a caption; because the row used `justify-content: space-between`, the gap
between the dot and its caption changed with each caption's length.

### Rules
- **Fixed gaps, not `space-between`, for a label + its text.** Reserve `space-between` for things
  that are genuinely meant to sit at opposite ends.
- **Draw shapes, don't use glyphs, for bullets/dots.** Use a real element (`width/height` +
  `border-radius`) so every instance is pixel-identical.
- **One spacing scale.** 4px base: 4, 8, 12, 16, 24, 32, 48, 64. Equivalent elements get identical
  padding and margins.
- **Align to a shared edge.** Repeated items share one left edge and one baseline.
- **Vertically centre paired items** with `align-items: center` and a consistent `line-height`.
- **Anchor content to a fixed top position.** Never let a block float between two `auto` margins.
  Give the top a fixed gap; only the footer takes `margin-top:auto`.
- **Consistency beats cleverness.** If three cards share a pattern, they share *exactly* the same
  markup and CSS. Never hand-tune one.
- **Dynamic templates must hold at every count.** When a template adds/removes items (spokes,
  stages, levels, channels, points), test every count in both ratios and switch to a compact
  (`dense`) style rather than letting anything overflow.

### Before publishing anything: run this checklist
1. Do all repeated elements (dots, captions, logos) have **identical** spacing to their neighbours?
2. Is any gap produced by `space-between` that should be a fixed `gap`?
3. Are bullets/dots real drawn shapes, not glyphs?
4. Do all left edges and baselines line up across the set?
5. Are all spacing values on the 4px scale?
6. One accent per view? Logo correct for the surface (white on dark, full colour on light, no chip)?
   Accent text using the deeper shade on light?
7. "Personalisation" with an S everywhere, including URLs?
8. Zero long dashes (em or en dash) anywhere in the copy? Search the file for them.
9. Headline ≤ 6 words and ≤ 3 lines; body ≤ 3 lines; footer 1 line? Measured on the render.
10. Does the eyebrow/headline start at the same height on every card/slide in the set?
11. Is it clearly for retailers, does it lead with a pain point or benefit, and does it show the
    in-store closed loop wherever that's relevant?
12. Does it carry **every pillar** of that product's core message (§7 table)?
13. LinkedIn carousel: does it end with the CTA slide, and does the PDF export to **1200×1500** pages?
14. Is the primary CTA "Try free on AWS Marketplace" (readable without a link), with
    "Or book a demo at personalisationhub.com" as the single secondary line, and only
    personalisationhub.com visible on the creative?
15. No internal names, no unsourced statistics, no gradients or highlight boxes, sentence-case headlines?
16. Measured with a script: zero overlaps, nothing outside the safe area, at every item count, both
    ratios, both surfaces, partner strip on and off? Exports render correctly (loop at rest)?

If any answer is no, fix it before shipping.

## 6. Logo: always use the real files, never redraw

**The mark** is a square frame of four bars: **teal left, pink top, orange right,
green bottom**. *Not* four quadrant squares. Wordmark "PersonalisationHub".

**Never recreate the mark in CSS/SVG by hand.** Always use the official files.

### Where the files are
**1. In this skill** (works everywhere, incl. Claude Code):
- `logos/ph_logo_full_color.svg` → light surfaces (default)
- `logos/ph_logo_white.svg` → dark surfaces
- `logos/ph_logo_mono.svg` → print, co-branding, watermarks

**2. Hosted asset sheet** (also has the icon PNG): https://claude.ai/artifact/5K3jjJfjyn7Dhzun3p5F8o
Copy a file into your container with the Artifact tool: action `read`, that url, `path` = asset ID.

| File | Use | Asset ID |
|---|---|---|
| Full colour SVG | Colour mark, grey wordmark → **light surfaces (default)** | `9fc093677d4c581658daa4f02bb7eb4b` |
| White SVG | Colour mark, white wordmark → **dark surfaces** | `ca08b28f375e1f9690139a24e813e36a` |
| Mono SVG | All grey `#7B7B7B` → print, co-branding, watermarks | `ba67bf7c47140b20559be3b24dd1ab82` |
| Icon PNG (134×132) | Mark alone → favicons, avatars | `ee4db0322cc0f1ce65f1338a6b47b464` |

### Usage
- Embed in published pages as inline SVG or a `data:` URI (cross-artifact `/_blob/` URLs don't resolve).
- On dark surfaces use the **white** version directly. **No white chip** behind the logo. On a page
  that follows the system theme, ship both and swap with `prefers-color-scheme`.
- Clear space: at least one bar's height on every side. Never recolour, rotate, stretch or re-space.
- One PH logo per slide, top-left. Spelling is always **Personalisation** with an S.

### Co-branding (partner strip)
- Partner co-branding is **optional and switched on per slide** ("Partner strip" toggle).
- It lives in the footer row: partner logo, a hairline divider, and the plain text
  **"Available in AWS Marketplace"**. In 9:16 it stacks above the URL line.
- The PH logo stays top-left; never add a second PH logo in the strip.
- Use the partner's own logo file (uploaded, never redrawn). Never draw or imitate the AWS logo.

---

## 7. Voice

- Confident, plain, a little visionary. Short sentences. No jargon soup.
- **Never use a long dash (em dash or en dash used as punctuation) in any copy.** Banned outright.
  Use a full stop, comma, colon, a middle dot `·`, or an arrow `→` instead. Ranges use "to".
- Tagline in play: **"Powered by agents. Agnostic by design."**
- **Never use internal names in external copy.** Refer to the platform capability instead.
  Banned so far: "menu board project", "Live Visitor Profile" (as a product name), "PH Core"
  (say "Decisioning" or "Personalisation Hub"), "Autonomous Shopfront" (say "Shopfront signage"),
  "Context360" (say "Smart shelves").
- **Statistics need a source** before they go to customers (e.g. the "76% of purchase decisions
  at the shelf edge" line is flagged until sourced).
- Lead with the three core products: **AI-Native Digital Signage**, **In-Store Personalisation**,
  **Auto Campaign Creation & Optimisation**.

### Messaging: every piece must land these
- **Audience is retailers.** Physical, bricks-and-mortar retail (store, shelf, shopper, till, in-store).
- **Lead with a pain point or a benefit.** No feature lists, no abstract tech claims.
- **Our core USP: closed loop in physical retail.** We personalise in store *and* close the loop when
  the shopper buys in store, so every in-store sale feeds back into what runs next.
- **Second USP: your data, your cloud.** Runs on the retailer's own first-party data, secure inside
  their own VPC.
- Good: "Every in-store sale closes the loop." Weak: "AI-powered campaign optimisation."

### Core message per product: never lose it
Every promo for a product must carry **all** of its pillars. When cutting for length, cut adjectives
and filler, never a pillar.

| Product | Business benefit to lead with | Pillars every promo must land |
|---|---|---|
| **AI-Native Digital Signage** | **More footfall**: pull more passers-by into the store. | 1. Knows **who's walking past** in real time. 2. Content **adapts in the moment** to draw them in. |
| **In-Store Personalisation** | **Higher in-store conversion**: more browsers become buyers. | 1. Personalised experiences in store / at the shelf edge. 2. Driven by the retailer's **own first-party data**. 3. Kept **secure in their own VPC**. |
| **Auto Campaign Creation & Optimisation** | **Lower campaign cost** plus **ongoing optimisation** of creative, scheduling and targeting. | 1. You *talk* to create a campaign, and the copy says it's a **campaign**. 2. It launches across **every touchpoint**. 3. It **self-optimises on real in-store transactions** (the closed loop). |

Say plainly **what** the thing does ("Say it. It launches everywhere." failed: nobody knew what "it" was).

Current references (headline / body):
- Signage: "Signage that knows who's walking past." / "Read who's passing in real time. Pull more
  shoppers into store."
- Shelf edge: "The shelf edge just got personal." / "Turn more browsers into buyers. Personalised
  on your first-party data, secure in your VPC."
- Campaigns: "Talk to launch a campaign everywhere." / "Lower campaign costs. Creative, scheduling
  and targeting keep optimising on real in-store sales."
- Deck headlines: "More foot traffic into your stores", "Personalise every arrival", "Check in, then
  keep shopping", "Win the sale at the shelf", "See what works in store", "One campaign, every
  touchpoint", "Optimisation that never stops", "Experiences evolve with intent".

### Call to action: free trial first, demo second
- **Primary CTA, always: the 30-day free trial on AWS Marketplace** ("try it for yourself": 30 days
  free, launches into the retailer's own cloud, minimal setup). Strongest action, orange.
- **Secondary CTA: book a demo**, visibly quieter. Never lead with "book a demo" or "contact sales".
- **CTA button label: "Try free on AWS Marketplace →"** (exact wording; must read without a link).
- **Secondary, one line: "Or book a demo at personalisationhub.com"**.
- **Trial deep link, always this URL** (keep the tracking parameters):
  `https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=176b570f-20dd-4b84-aa7e-cae53990fe91&sc_channel=el&source=personalisationhub`
  Use it wherever links click, and as the default QR target on CTA slides. Never print it on creative.
- **The creative itself only ever shows personalisationhub.com** as the visible URL.
- Use the words "AWS Marketplace" as plain text; never draw or imitate the AWS logo.

### Copy length: short, sharp, straight to the point
- **Headline:** max 6 words, max 3 lines at the rendered size. One idea, no clauses.
- **Body copy / each bullet:** max 3 lines at the rendered size. One or two short sentences.
- **Footer / tagline:** one line. Never wraps.
- **Sibling cards match** in length. If it doesn't fit, cut words; never shrink the type to fit.
- **Measure, don't guess.** Count rendered lines before shipping.

---

## 8. Build method and template library

For brand-exact artifacts, **hand-coded HTML/CSS beats Canva** every time. The reusable, on-brand
layer lives as code referencing the tokens above. All templates live on one page:
**https://claude.ai/artifact/2A6tRmPMvenky5dvxsoyWo** (new templates are added as sections there).

### Conventions every template follows
- **Named field contract:** every text slot carries `data-field` (`eyebrow`, `headline`, `lede`,
  `item1_title`/`item1_text` …, `stage1_title`/`stage1_text` …, `hub_title`, `spoke1_title` …,
  `level1_name`/`level1_mode`/`level1_text` …, `caption_title`, `caption_text`, `outcome_title`,
  `outcome_text`, `name`, `role`, `email`, `phone`), so content swaps in directly or maps to Canva autofill.
- **Both ratios:** 16:9 at **1920×1080** and 9:16 at **1080×1920**, from one set of copy.
- **Dark/light toggle** per section; exports follow it.
- **One-click PNG export** per slide at full resolution (html2canvas, `downloads` capability),
  filename `ph-<hero|deck>-<type>-<ratio>[-industry][-light].png`.
- Fixed design size scaled into a frame with `transform: scale()`; never replace a slide's whole
  style attribute (it holds the scale). Set `--a` with `style.setProperty`.
- Photos are embedded as data URIs (resized to ~960px). Inline SVG for icons, lines and the loop;
  set SVG fills from the resolved accent in script so exports match.

### Templates
1. **Concept landing page**: hero carousel + sections. The carousel renders **live slides** from a
   single `HERO_SLIDES` config (copy, accent, stage lists), not images, so copy can change in real
   time. Reference: Experience Templates https://claude.ai/artifact/X3WxRizZzcUtgFjADzffHA. Prefix
   the slide CSS (`ps-`) so the page's own styles can't leak in.
2. **Hero slide templates** (both ratios): Title / overview · Step / loop (infinity loop) · Cards ·
   Diagram / architecture · **Hub and spoke** (3 to 8 spokes, re-laid out on an ellipse, dense from 7) ·
   **Funnel** (3 to 8 tapering stages, fixed copy; an industry switch changes only the background
   photo, under a scrim; Replace image per industry).
3. **Deck slides** (both ratios), rebuilt from the Overview deck: **Cover** (headline, proof line,
   three benefit pillars) · **Feature and image** (2 to 5 points, dots or numbers, flip image side,
   presets for foot traffic, proximity, check-in, shelf edge, insights) · **One campaign, every channel**
   (creative fanning out to 3 to 6 channels) · **Closed loop** (four stages around the infinity loop) ·
   **Experience ladder** (3 to 6 levels, scheduled → interactive) · **Section divider** · **Call to
   action** (trial pill, demo line, contact card, live QR to the trial link). Every slide has the
   optional partner strip (§6).
4. **LinkedIn carousel**: dark, one accent per slide, fixed 368×460px design size (4:5), white logo
   26px with 48px gap. Always ends with the CTA slide (eyebrow "Try it yourself", "Try it free for 30
   days.", "Runs in your own cloud. Minimal setup.", orange no-wrap pill, footer demo line).
   **One-click PDF at 1200×1500 per page** (html2canvas + jsPDF, link annotations for the pill).
   Reference: https://claude.ai/artifact/DwRhkx69iR2Gb6u2Zr76ug
5. **Diagram / architecture sheet**: for PDFs, with logo footer.

### Testing
Render with Playwright (stub the CDN scripts locally, abort web fonts so the wider fallback gives a
conservative measure), then measure in-page: bounding-box collisions, safe-area breaches, rendered
line counts, at every item count, in both ratios and both surfaces. Check exports with real downloads.

---

## 9. The self-optimising loop

This skill is meant to **compound**. Every correction is written back here as a rule or example, so
the *next* generation already reflects it. Discuss changes on the **PH Brand** concept in the
Concept Incubator.

### Correction log
- 2026-10-06 → Palette corrected to the real logo hexes; earlier placeholder accents removed.
- 2026-10-06 → Typeface corrected to **Kantumruy Pro** (was Figtree).
- 2026-10-06 → Never redraw the logo; the mark is four bars in a square frame, not quadrants.
- 2026-10-06 → On dark surfaces use the white logo directly; no white chip.
- 2026-10-06 → Logo SVGs bundled in `logos/` for agents without the Artifact tool.
- 2026-10-06 → Spacing & alignment section (§5) + checklist, after dot-to-caption gaps came out inconsistent.
- 2026-10-06 → Long dashes banned from all copy (§7).
- 2026-10-06 → Copy length rules: headline ≤ 6 words and ≤ 3 lines, body ≤ 3 lines, footer 1 line.
- 2026-10-06 → Content anchored to a fixed top (§5).
- 2026-10-06 → Messaging rules: retailer audience, pain or benefit first, closed loop and own-VPC USPs.
- 2026-10-06 → Core-message pillars per product; length rules never override a pillar.
- 2026-10-06 → LinkedIn logo 22px → 26px; carousel gained the CTA slide and PDF export.
- 2026-10-06 → Primary CTA is the 30-day trial on AWS Marketplace; demo is secondary. Label "Try free on AWS Marketplace →"; deep link kept for clickable places only.
- 2026-10-06 → Each product leads with a business benefit (footfall, conversion, lower cost + optimisation).
- 2026-10-06 → LinkedIn PDF page size 1080×1350 → **1200×1500** (same 4:5, sharper on LinkedIn).
- 2026-10-06 → Light/dark toggle on every template; light uses the full-colour logo and deeper accent text shades.
- 2026-10-06 → Infinity-loop rule: any loop is the four-colour infinity loop, static in exports. A mid-animation export had shifted the gaps.
- 2026-10-06 → Hero slide templates (5, then 6 with Funnel) replace Canva carousel images; named field contract; hub and spoke 3 to 8 spokes.
- 2026-10-06 → Funnel industry presets cut back: stages and copy stay fixed, the industry switch only swaps the background photo.
- 2026-10-06 → Experience Templates page moved to live, config-driven hero slides; page colours corrected (off-brand blue and off-shade accents, Figtree, logo chip, multi-colour numbered steps); "PH Core" removed from copy.
- 2026-10-06 → Overview deck rebuilt as seven deck templates in both ratios. Removed: highlight boxes behind words, `>>>` chevrons, all-caps headlines, rainbow loop, gradient pyramid, blue gradient backgrounds, Roboto. Captions use capability names ("Autonomous Shopfront" and "Context360" are internal). Partner co-branding is an optional per-slide footer strip.
- 2026-12-04 → Retail media added everywhere (§10): fifth pillar "Run your own retail media network", outcomes-not-data foundation, two-ways business case, Retail media front door, per-stage lines, new rules (available now, no client or DSP names, no figures), AWS closing CTA set, AWS Marketplace logo large but smaller than ours. Five retail media slide templates. Brand Guidelines page became a self-serve promotion kit (quick start, touchpoint matrix, copy-ready blocks, do / don't, checklist, reference assets).

## Message house umbrella line

"Make every store visit worth more". Use this exact line wherever the umbrella line is needed (guidelines, message house, PH Brand concept). It replaced the earlier umbrella line; do not use any older wording.

---

## 10. Retail media and the promotion kit (4 Dec 2026)

Source of truth: Promote › Brand Guidelines (`backlog-tracker/promote/brand-guidelines.md`, read over MCP with
`get_project_document`). This section mirrors its rules and message blocks so agents and Aidan produce the same output.
The repo copy of this skill is `backlog-tracker/skill-sources/ph-brand.md`.

### Message house: fifth pillar, "Run your own retail media network" (retail media audiences only)
1. **Retail media network.** "Sell every screen slot, your way." Screens split into slots and sold through deals:
   direct advertiser (fixed price over a period, agreed with the brand or its agency), programmatic guaranteed (a slot
   sold outright to one buyer at an agreed rate), private and open auction (unsold slots go to real-time bidding with a
   floor price the retailer sets). Unsold time passes to auction automatically at a base CPM. Inventory is offered over
   the OpenRTB standard to the retailer's preferred DSPs.
2. **Advertiser self-service.** "Suppliers, brands and agencies run their own campaigns, under your rules." Own login
   (each brand or agency sees only its own campaigns and results) → targets only criteria the retailer approves
   (weather, time, store, loyalty segment, from a list the retailer sets) → every campaign sent to the retailer for
   approval before it plays → AI builds the creative to the brand's guidelines, the retailer's, or an agreed mix.
3. **In-depth retail media insights, with transaction-level attribution for advertisers.** Retail media team: revenue
   by DSP and deal type; fill rate and missed revenue by screen; performance by banner, store and screen; closed-loop
   attribution from screen to sale. Each advertiser: their own deals, bookings and spend; plays and reach by store and
   screen; sales outcomes at transaction level; scoped to their campaigns only. **Say explicitly:** advertisers get
   closed-loop, transaction-level results for their own campaigns; the calculation runs inside the retailer's AWS
   account, so the advertiser receives the outcome, never the underlying customer data.

**Foundation, for retail media: "Outcomes, not data."** Advertisers, agencies and DSPs receive results, never shopper
records; everything stays in the retailer's own AWS VPC.

**Business case: "Two ways your screens pay back."** (1) Retail media revenue: fixed-fee direct deals from day one,
auctions fill unsold slots, rates rise as more brands and DSPs bid, revenue grows with every screen. (2) In-store sales
uplift: personalised offers lift conversion, measured from screen to sale. No percentages or figures.

**Front door, Retail media:** retailer wants ad revenue from screens → sell slots through deals → advertisers
self-serve under the retailer's rules → transaction-level attribution proves it → the same screens also personalise the
retailer's own offers.

**Per stage:** awareness: screens as a revenue line · consideration: deal types, advertiser self-service, attribution ·
intent: runs in your VPC, 30-day free trial in AWS Marketplace.

### Rules (added)
- Retail media is presented as **available now in AWS Marketplace**. Never launch, pilot, coming-soon or roadmap wording.
- **Never name client or prospect companies** in presentations or generic collateral; tailor to the audience type
  (e.g. "diversified retail group").
- **No DSP names** in external copy: "your preferred DSPs" / "leading DSPs". Never call out Amazon (Amazon Signage
  Stick only in the AWS partner track).
- **No uplift percentages or revenue figures** in external copy unless sourced from a personalisationhub.com industry page.
- Retail media messaging is for **retail media audiences only**.

### Joint promotions with AWS (added)
- Closing CTA set, as three cards: (1) **Try it free**: 30-day free trial in AWS Marketplace, in your own AWS account;
  (2) **Take a virtual tour**: visit personalisationhub.com for a virtual tour of the business benefits or to arrange a
  demo; (3) **Talk to AWS**: your local AWS account manager.
- The official "Available in AWS Marketplace" logo sits in the footer, **large and clearly legible**, while staying
  smaller than the PH logo. Never draw or imitate it.

### Copy-ready message blocks (headline · benefit · three proof points · CTA)
| Pillar | Headline | Benefit | Proof points |
|---|---|---|---|
| Know who's in store | Know who's in store, and why | Turn every arrival into a moment you can personalise. | Check-in through your own app, beacons, QR codes, virtual queues and click and collect · Appointment booking, built in · Audience insights from computer vision, privacy aware |
| Personalise | Personalise every moment in store | Show each shopper what matters to them, on any screen. | AI-native digital signage on any device · Content adapts to who is in store and why · Shoppers control screens from their phone with QR Control |
| Campaigns | Campaigns that run themselves | Lower campaign costs, with creative that keeps getting better. | AI agents create campaigns for every touchpoint · Every in-store sale feeds the next campaign · Creative, scheduling and targeting keep optimising on real results |
| Prove it | Prove it, from screen to sale | See what works in every store, and why. | Closed-loop attribution from screen to sale · Dashboards for campaigns, visitors and stores · Remote monitoring across every screen in the estate |
| Retail media | Sell every screen slot, your way | Turn your store screens into a new revenue line, on your terms. | Direct, programmatic guaranteed and auction deals, with unsold time filled automatically · Suppliers, brands and agencies run their own campaigns, under your rules · Advertisers get transaction-level results, never your customer data |
| Foundation | Your data stays in your cloud | Runs in your own AWS VPC, on any signage device. | Customer data never leaves your AWS account · Outcomes, not data: advertisers, agencies and DSPs receive results, never shopper records · Works with any signage device and your existing systems |
| Business case | Two ways your screens pay back | New advertising income and more sales from every visit, on one platform. | Fixed-fee direct deals from day one, auctions fill every unsold slot · Rates rise as more brands and DSPs bid, revenue grows with every screen · Personalised offers lift conversion, measured from screen to sale |

CTA on every block: **Try free on AWS Marketplace →**.

### Retail media slide templates
Five slides, each in deck 16:9 (1920×1080), hero slide 16:9 and 9:16 (1080×1920) and LinkedIn carousel 4:5
(1200×1500), light and dark, drawn on the Brand Guidelines page (`public/js/brand-kit.js`) until they are added to the
Brand templates page: (a) retail media network / deal types (step flow, teal), (b) advertiser self-service (step flow,
pink), (c) insights: retail media team vs advertiser, with transaction-level attribution (two-column cards, teal),
(d) business case: two ways your screens pay back (two-column cards, orange), (e) outcomes, not data (statement + three
cards, green). Named slots: `eyebrow`, `headline`, `lede`, `step1_tag`/`step1_title`/`step1_text` …,
`col1_tag`/`col1_title`/`col1_item1` …, `card1_title`/`card1_text` …, `note`, `url`, and `aws_badge` on deck slides.

### Touchpoint matrix (template · size · surface; primary CTA always "Try free on AWS Marketplace")
- Deck: deck slides + retail media slides · 16:9 1920×1080 · light (dark cover, statements, close).
- One-pager PDF: diagram / architecture sheet · A4 portrait · light.
- LinkedIn carousel: carousel ending on its CTA slide · 4:5, 1200×1500 PDF · dark.
- LinkedIn post: one carousel slide or a hero slide · 4:5 1200×1500 (or 16:9) · dark.
- Email: hero slide header + library copy · 16:9, shown ~600px wide · light.
- Website section: concept landing page · responsive, ~1080px content · light.
- Hero slide: hero slide templates · 16:9 and 9:16 · dark (light on a light page).
- Video end card: deck call to action slide · 16:9 (9:16 for vertical) · dark.

### Pre-publish checklist (added to §5)
Launched features only; no client or competitor names; no AEM; no DSP or Amazon call-outs; founder tone of voice;
UK / AU spelling; correct logo for the surface; AWS logo rules; market page applied (if the audience has one); CTA present.

### Reference assets
- **PH and AWS Thailand Retail Media** (deck · retail media · AWS co-brand · Thailand):
  https://claude.ai/artifact/RwMWs176Y4VNbPcVHm8hXg
