# White Label Retail Media Platform page (3266): "white label retail media platform"

Source of truth for the features page at `/white-label-retail-media-platform/` on personalisationhub.com (page 3266; the old `/retail-media-platform/` 301s to it). The page lives in WordPress/Elementor, so the PH Website deploy session applies this through the personalisationhub.com WordPress MCP (`ph-mcp`). Never offline2online.com.

Rewritten 14 Dec 2026 (ticket caZ3r0V9DylWxr6e9Xn6: clean hero, tighter copy, SEO/GEO fixes). Every Elementor and SEOPress change below is already applied in the WordPress **draft page 10877** "White Label Retail Media Platform (preview caZ3r0V9DylWxr6e9Xn6)", a draft copy of 3266 (not public, not indexed). The blocks marked "code" are printed by PH Industry Enhancements (`industry-faq.php` / `industry-answers.php` / `ai-hygiene.php`, 10063) and the PH Agent Endpoint (`faq-data.php` / `lib.php`, 10646), never typed into Elementor.

## SEO fields (SEOPress)

| Field | Value |
| --- | --- |
| Slug | `/white-label-retail-media-platform/` |
| Title tag (55 chars) | White Label Retail Media Platform \| Personalisation Hub |
| Meta description | Run your own retail media network under your own brand. Self-hosted in your AWS VPC, live in about an hour, with advertiser self-service and closed loop measurement. |
| og:title / Twitter title | as the title tag |
| og:description / Twitter description | as the meta description |
| H1 | White Label Retail Media Platform (exactly one H1; `one_h1` prints any later `<h1>` as `<h2>`) |
| Canonical | the page URL |

Keyword rule: this is the only page that targets "white label retail media platform" (title, H1, slug, meta description and intro). `/industries/retail-media/` and `/run-your-own-rmn/` may link to it but never use the phrase in their own title, H1, slug or meta.

## Copy rules

"personalisation" with an S; "white label" never hyphenated on the page; every H2 in Title Case; no competitor, vendor, client or prospect names; only claims already live on the site or in the Help Centre; benefit-led; any screen shown displays content, never blank; the primary CTA is the AWS Marketplace free trial. "not ours" appears at most once (the FAQ's first answer); the install time is always "about 1 hour 15 minutes" (the AWS Marketplace listing's figure), never "an hour and a quarter".

## Page, top to bottom

1. **Hero** (Elementor):
   - Eyebrow: Own Cloud (VPC) | Own Data | Own Domain
   - H1: White Label Retail Media Platform (wraps to at most two lines at 1280px)
   - Subhead (a paragraph, not a heading): Your retail media network, under your own brand.
   - Intro (the page's answer-first definition, also the SoftwareApplication description): "A white label retail media platform lets a retailer run its own retail media network under its own brand. Personalisation Hub installs in your own AWS account in about 1 hour 15 minutes, so you can sell advertising on your in-store screens, app and website while shopper and sales data stay inside your environment."
   - Buttons: Try Free With AWS (primary, AWS Marketplace), Arrange A Demo (secondary).
   - Empty container, CSS ID `ph-ind-pointers` (code): one small muted line, "Launching media in your own stores? See Retail Media For Retailers. Building a network across venues you don't own? See Run Your Own RMN." (links to `/industries/retail-media/` and `/run-your-own-rmn/`). The links are the same size and weight as the rest of the line, underlined (`enhance.css`, 1.9.51).
   - No "Last updated" in the hero. At 1280x800 the intro and both buttons are visible without scrolling.
2. **Main question** (code, empty container CSS ID `ph-ind-howto`): "How Do You Launch A Retail Media Network On A White Label Platform?" as step tiles (eyebrow "Launch steps", five numbered cards); the HowTo JSON-LD is the same steps.
3. **Comparison table** (code, under the step tiles in the same section; the container with CSS ID `ph-ind-compare` stays empty): "Build, Join Or White Label: Which Retail Media Route Fits?", a real HTML table, columns Build in-house / Join a third-party network / White label platform, rows Time to launch, Brand advertisers see, Who owns the data, Who owns advertiser relationships, Upfront technology cost. Generic, no vendor names, the Join column hedged ("Typically ..."), the White label column only the page's own claims. Scrolls sideways on a phone.
4. **Six feature bands** (Elementor; band padding about a third less than before, 80px to 54px), each an H2 and two or three sentences:
   1. **Your Brand, Your Domain, Your Advertiser Relationships**: Run the network under your own name, logo and domain. Brands buy media from your retail media network and build the relationship with your team, while the platform stays in the background.
   2. **Launch A Retail Media Network In About An Hour**: Install Personalisation Hub from AWS Marketplace and it is typically running in about 1 hour 15 minutes. Start in one store on the 30-day free trial, prove the results to your first advertisers, then roll out across your stores.
   3. **Self-Hosted In Your Own AWS VPC**: The platform runs inside your own AWS account, with no shared multi-tenant service. Shopper and sales data never leave your environment, in the AWS Region you choose at installation.
   4. **Closed Loop Measurement Advertisers Can Trust**: Every ad exposure is connected to in-store and online sales. Advertisers see their results down to transaction level, never the underlying shopper data, so they can see exactly what their spend returned.
   5. **Advertiser Self-Service With Continuous Optimisation**: Advertisers create and launch their own campaigns, and the platform keeps optimising them as results come in. You decide which audiences and screens they can reach, so your own promotions keep their place.
   6. **First-Party Audience Targeting In Real Time**: Build audiences from your own loyalty and customer data, kept inside your environment. In-store screens change in real time for the audience in front of them, including a loyalty member who has checked in.
5. **Built-In SSP Features** (Elementor, Release 5.0 copy, no badge, no DSP named): Sell your screen slots to DSP buyers over standard OpenRTB, through direct deals, programmatic guaranteed and open auction. Buyers bid on the slot and your platform decides what plays, so shopper data and targeting rules never reach the buyer.
6. **And The Bigger Joint Opportunity** (Elementor, anchor `joint-opportunity`; added 15 Dec 2026, ticket KmslnZNbO5nA4kXK3Ftp): straight after "Built-In SSP Features", the SSP band's layout on a white background, an H2 and two paragraphs. Media revenue stays the lead story of the page; this band is the second layer. Put on the page by `node ph-website/tools/joint-opportunity-pages.mjs` (wording: `COPY.wl` in the tool; `ph-website/README.md` → "The bigger joint opportunity on the three retail media pages"), never typed into Elementor by hand. Each link keeps its paragraph's font, size, colour and case, underlined.
   - "Media revenue from your screens comes first. Beyond it is a bigger joint opportunity: personalised offers surfaced in store, at the moment of decision, drive incremental sales for you and for the endemic brands that fund them, using first-party and loyalty data, optional computer vision, edge models and agentic AI, with the platform in your own AWS account. " then the link "See the bigger joint prize" to `https://personalisationhub.com/industries/retail-media/#ph-joint-prize`, then ".".
   - "Illustrative example using the Personalisation Hub benefits calculator's method; your figures will differ: across 100 stores with 1,000 shoppers a day each, 20% buying at $30 a purchase, lifting conversion by 15% (to 23%) adds about $33M in sales a year, shared by you and the brands funding the offers. " then the link "See the example uplift" to `https://personalisationhub.com/industries/retail-media/#example-uplift`, then ".".
7. **Works With Your Existing Systems** (Elementor): its own heading and a divider above the partner logo carousel, so the logos no longer read as the SSP band's DSP list.
8. **Pricing** (Elementor): intro "For a retail media network, you pay the base platform licence plus a per-display fee for each screen that runs signage, and the per-store fee where store personalisation is used. 30-Day Free Trial, cancel any time. Simply Add to Your AWS Bill. Prices in USD."; cards $5,000 /instance/month (Base Platform Licence), $99 /store/month (Personalisation in Retail), $99 /display/month (AI-Native Digital Signage); "Billed Annually Save 20%"; negotiable for large store/display volumes and 1/2/3-year terms. The figures live once in code too (`retail_media_prices()` in `ph-agent-endpoint/lib.php`) for the JSON-LD offers and are stated in the FAQ answer "How is it priced?"; all three must match.
9. **Key facts** (code, `ai-hygiene.php`): "What Should I Know About Personalisation Hub?", opening "The white label retail media platform is part of Personalisation Hub, a self-hosted personalisation platform for businesses with physical locations."
10. **FAQ** (code, PH Agent Endpoint): "White Label Retail Media Platform Questions", ten questions, with the FAQPage JSON-LD equal to the visible text.
11. **Last updated** (code): once, after the FAQ, at the end of the main content; the same time as the WebPage `dateModified`.

## Images and alt text (Elementor widgets; the Media Library items are untouched)

| Band | Image | Alt text |
| --- | --- | --- |
| Hero | modern retail store interior | Modern retail store interior with digital screens showing campaigns above the shelves |
| 1 Your Brand | liquor store aisle with a promotional screen | Shoppers at a promotional display in a liquor store aisle, with a large in-store screen showing a beach campaign |
| 2 Launch (replaced) | supermarket aisle screens (media 10073) | In-store digital screens along a supermarket aisle showing a fresh produce campaign |
| 3 Self-hosted | platform diagram | Diagram of Personalisation Hub connecting retailer head office, stores, advertisers and customers |
| 4 Closed loop | checkout illustration | Illustration of a shopper paying by phone at a store checkout, with the sale matched back to the screen campaign that drove it |
| 5 Advertiser self-service (replaced) | Launch a New Campaign screen (media 10552) | The Launch a New Campaign screen in Personalisation Hub, where an advertiser describes a campaign and its details are captured |
| 6 First-party targeting | store entrance illustration | Illustration of a shopper with a phone walking into a store past an in-store screen showing a sale |

## Deploy recipe (deploy session, personalisationhub.com WordPress MCP as `ph-mcp`)

1. Publish snippets 10063 (1.9.49) and 10646 first (see `ph-website/README.md` → "White Label Retail Media Platform page: clean hero, tighter copy, SEO/GEO fixes"), so the `ph-ind-pointers`, `ph-ind-howto` and `ph-ind-compare` containers are filled the moment the page changes.
2. Snapshot page 3266 (Elementor data, page settings, SEOPress fields) so a failed apply can be restored.
3. Read draft page 10877 as `ph-mcp` (REST `context=edit`): status draft, title ending "(preview caZ3r0V9DylWxr6e9Xn6)". Copy its `_elementor_data` and `_elementor_page_settings` to 3266 (3266 keeps its id, slug, status and template), then its SEOPress title, description, og and Twitter title/description.
4. Clear the Elementor cache (the live hero was seen rendering without its Elementor atomic styles on 14 Dec 2026; a cache clear after the save regenerates them).
5. Delete draft 10877 once 3266 reads back with the changes.
6. Refresh the edge cache for the page, `?format=md`, `/llms.txt` and `/llms-full.txt`, run the test steps below, then `node ph-website/tests/e2e-live.mjs`.

## Test steps

1. At 1280x800: H1 "White Label Retail Media Platform" on at most two lines; intro and both buttons visible without scrolling; exactly one pointer line, under the buttons; no "Last updated" in the hero.
2. Search the visible page for "not ours": at most once. For "white-label": none.
3. Each of the six bands has its heading above and two or three sentences; no band image shows a blank screen; the Advertiser Self-Service image is the campaign screen.
4. The comparison table is an HTML table with three columns and five rows, and names no vendor.
5. The logo carousel has its own heading and sits apart from the SSP band.
   - Between them, straight after "Built-In SSP Features": the band "And The Bigger Joint Opportunity" on white, with two paragraphs; "See the bigger joint prize" opens `/industries/retail-media/#ph-joint-prize` and "See the example uplift" opens `/industries/retail-media/#example-uplift`; `/white-label-retail-media-platform/#joint-opportunity` scrolls to it; `node ph-website/tools/joint-opportunity-pages.mjs check` exits 0.
6. Pricing cards show $5,000 / $99 / $99 and "Prices in USD"; "How is it priced?" states the same figures.
7. The Key facts summary reads as one grammatical sentence.
8. View source: the title tag and meta description above; one H1; JSON-LD with SoftwareApplication (offers USD 0 trial, 5000, 99, 99), WebPage with dateModified, BreadcrumbList, HowTo (five steps) and FAQPage (ten questions, equal to the visible text). Google's Rich Results Test: FAQ valid; the software result is ineligible without reviews (expected).
9. At 390px: the hero order is the same, nothing overlaps, the table scrolls sideways inside its band.
10. `?format=md`, `/llms.txt` and `/llms-full.txt` carry the new intro, the table and the "How is it priced?" answer.
