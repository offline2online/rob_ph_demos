# Search & AI: one page each for omnichannel personalisation and retail digital signage

Ticket nFeLypYPSzSufeVsJzDQ (15 Dec 2026). A Google check on 15 Dec 2026 found Personalisation Hub in none of 4 omnichannel searches and none of 5 retail signage searches. Three pages competed for "omnichannel personalisation" (home, /personalisation/, /ai-agents/), none of them said "retail" or "platform", /digital-signage/ had neither "retail" nor "software" in its title or H1, and "Professional Signage Made Simple" was a heading on the home page, /digital-signage/ and /amazon-signage/. Now each topic has one page.

| Page | Post | Role | Target search | SEO title | H1 |
| --- | --- | --- | --- | --- | --- |
| / | 2389 | brand page, links down | (brand) | unchanged | unchanged |
| /personalisation/ | 3566 | the omnichannel page | omnichannel personalisation (platform, retail) | Omnichannel Personalisation Platform for Retail \| Personalisation Hub | Omnichannel personalisation for retail, online and in-store. |
| /ai-agents/ | 6254 | AI agents, no longer competing | AI agents for retail personalisation | AI Agents for Retail Personalisation \| Personalisation Hub | An AI-First Platform Since Day One (unchanged; it never said Omnichannel) |
| /digital-signage/ | 7020 | the retail signage page | digital signage software (retail) | AI Digital Signage Software for Retail \| Personalisation Hub | Retail digital signage, made personal |
| /amazon-signage/ | 8877 | the hardware page | Amazon Signage Stick | Amazon Signage Stick for Retail Screens \| Personalisation Hub | Professional Signage Made Simple (its one H1; the only page that keeps the phrase) |

Titles, meta descriptions, targets and H1s are in `pages/seo-targets.json` (tests: `tests/seo-targets.test.php`). The titles are the ticket's, word for word, so /personalisation/ (69 characters) and /amazon-signage/ (61) run past the 60 the other pages keep.

## What changes on each page

The five pages are Elementor V3 widgets, which the Elementor MCP tools can neither read nor edit. So the copy changes are a one-time migration inside each page's own Elementor data, `snippets/ph-industry-enhancements/legacy-copy-v5.php` (PH Industry Enhancements 10063, same shape as v2 to v4; test `tests/legacy-copy-v5.test.php`). The content stays in Elementor; no code prints anything around a heading or hero.

- **/personalisation/**: H1 above, set at 42px on desktop (was 80px: the ticket's 60-character H1 wrapped to five lines and pushed the buttons below the fold; tablet and phone sizes unchanged); the hero's three paragraphs and "Client Benefits" list become ONE intro paragraph (the one hero pattern) that opens with a two-sentence definition: "Omnichannel personalisation (also written omni-channel) gives each customer one connected experience across your website, app and stores, using the same first-party data in every channel. Personalisation Hub is the omnichannel personalisation platform for retail that carries it into the store, onto screens, store sites and staff tablets, from one campaign running in your own cloud." ("omni-channel" appears once in the body.) The same benefits are covered further down the page and in the FAQ.
- **/ai-agents/**: the eyebrow "Omnichannel Personalisation | Built for AI" becomes "AI Agents for Retail Personalisation"; the hero's three paragraphs become one: "Personalisation Hub has been built for real-time personalisation since 2018, long before AI became a buzzword. Today your own AI agents and models write the brief, storyboard and creative for each campaign and launch it on web, mobile and in-store screens, inside your own cloud, so customer data never leaves it."
- **/digital-signage/**: H1 above; one intro paragraph opening with the definition: "AI-native digital signage is screen software that chooses what each in-store screen plays from live store data and the shopper in front of it, instead of looping one fixed playlist. Personalisation Hub runs it for retail on the screens you already have, in your own AWS account, with AI agents that create the campaigns."; the hero's Try Free with AWS button is no longer hidden on tablets and phones (the hero had no primary button there); "Professional Signage Made Simple" becomes "Runs on the Screens You Already Have"; and a new band **Digital Signage by Industry** (CSS ID `ph-ds-industries`, an H2 and a text editor, inserted straight after the "Digital Signage Features" band) with one line per industry page: Grocery and supermarket, Fuel and convenience, Pharmacy, Telco retail, Pub and hospitality, Fashion and department store, Quick service restaurant and Bank branch digital signage, each linking `/industries/<slug>/`. (Ticket CxXjJCQ1xd1Wp6LxGYyW, 24 Dec 2026, not yet deployed: after the definition the intro reads "Hacked screens are a real risk for retailers, so Personalisation Hub runs in your own AWS account, inside your own security perimeter, on the screens you already have, with AI agents that create the campaigns."; `sa_page_edit()` in `signage-answers.php` holds it.)
- **/amazon-signage/**: the second H1, "Getting Started" (above the FAQ), becomes an H2.
- **Home**: stays the brand page. "Professional Signage Made Simple" becomes "AI Digital Signage on Any Screen"; that band's ">> Learn More" link to /digital-signage/ reads ">> AI digital signage software for retail"; "omnichannel personalisation" in "Self-Optimising Personalisation Eco-System" becomes a link, "omnichannel personalisation for retail", to /personalisation/.
- **FAQ** (PH Agent Endpoint `faq-data.php`, printed on the page, in the FAQPage JSON-LD and in the `?format=md` twin from the same data): /digital-signage/ ("Retail digital signage questions") and /personalisation/ ("Omnichannel personalisation questions") each open with five buyer questions, eleven questions each (test: `tests/faq.test.php`).
- **llms.txt**: the Digital Signage, Personalisation and AI Agents lines lead with their targets (`llms.php`).

## Where the buyer questions come from

Google itself cannot be reached from the build environment, so the questions were taken from the questions buyers search and the "People also ask" style answers that rank for these searches (15 Dec 2026):

- What is omnichannel personalisation? / the difference from multichannel / the in-store experience / benefits / data privacy: shopify.com/retail/omnichannel-personalization, salesforce.com/marketing/personalization/omnichannel/, mckinsey.com/featured-insights/mckinsey-explainers/what-is-omnichannel-marketing.
- What is retail digital signage software? / how much does it cost? / does it increase sales? / how do you measure it? / how do you keep content fresh?: softwareadvice.com/digital-signage, risevision.com/blog/how-much-does-digital-signage-cost, optisigns.com/post/digital-signage-cost-guide, yodeck.com/use-cases/questions-retail-managers-ask-about-digital-signage/, yodeck.com/news/digital-signage-roi-for-retailers/, onediversified.com/insights/blog/retail-digital-signage.

Value copy follows the ticket owner's comments of 15 Dec 2026 (and ticket KmslnZNbO5nA4kXK3Ftp): "Does digital signage increase sales?" and "What are the benefits of omnichannel personalisation for retailers?" lead with retail media revenue from the screens, then the joint incremental in-store sales that personalised offers drive for the retailer and the brand, as a clear second layer, with no new statistics. The hero intros and the industry band carry no value or ROI claims. The answers state only Personalisation Hub's own facts (the cost answer is the pricing cards, `retail_media_prices()`); no figure, vendor or brand from those sources is repeated.

## Preview drafts

Built 15 Dec 2026 (not public): each page's own `_elementor_data`, read over the REST API as `ph-mcp`, with exactly v5's targets applied, saved as a draft copy (same template, Elementor and SEOPress meta, the new SEO title and description): 11086 = Home, 11087 = /personalisation/, 11088 = /ai-agents/, 11089 = /digital-signage/, 11090 = /amazon-signage/, titled "... (preview nFeLypYPSzSufeVsJzDQ)". Open `https://personalisationhub.com/?page_id=<id>&preview=true` signed in to WordPress. The FAQ block, FAQPage and twin only print on the published pages (the PH Agent Endpoint serves allow-listed page ids), so the drafts show everything but the five new questions.

## Test steps

1. /personalisation/, /ai-agents/, /digital-signage/ and /amazon-signage/ each show the title and the single H1 in the table above (view source: one `<h1>`; `<title>`, og: and twitter: title equal to the table).
2. /personalisation/ and /digital-signage/ open with the definition paragraph straight under the H1; their FAQ opens with the five new questions; view source shows one FAQPage with the same eleven questions; `?format=md` shows the definition and the same questions.
3. /digital-signage/ shows "Digital Signage by Industry" after the features band with eight lines, linking /industries/grocery/, /industries/convenience/, /industries/pharmacy/, /industries/telco/, /industries/hospitality/, /industries/fashion/, /industries/qsr/ and /industries/banking/.
4. "Professional Signage Made Simple" is a heading on /amazon-signage/ only (not on / or /digital-signage/).
5. The home page links /personalisation/ ("omnichannel personalisation for retail") and /digital-signage/ ("AI digital signage software for retail").
6. `node ph-website/tests/hero-layout.mjs --pages personalisation,ai-agents,digital-signage` passes at 1280x800 and 390x844.

## Deploy recipe

For the deploy session (personalisationhub.com WordPress MCP as `ph-mcp`; never offline2online.com):

1. Publish snippet 10063 at the train head (new `legacy-copy-v5.php`, changed `main.php` and `llms.php`) and snippet 10646 (changed `faq-data.php`; replace every `__ID__`). Byte-check both against the train head.
2. Load any page once: v5 runs on `init` (priority 26, after v4) and writes the five pages' Elementor data. Read the option `ph_legacy_copy_v5`: expect `changed` 15, `skipped` 0, `missing` 0. A skipped target means that element was edited since 15 Dec 2026 (its marker is gone); `ph_legacy_copy_v5_rollback` names it with its current value. Record it on the ticket and make that one change in the Elementor editor by hand, from the text above. Rollback: put each row's `before` back (and delete element `b5d1a01` from 7020), from `ph_legacy_copy_v5_rollback`.
3. SEOPress, for the four pages added to `pages/seo-targets.json` (3566, 6254, 7020, 8877): `seopress-update-post-title-description` with `title` and `description`, then `seopress-update-post-social-settings` with the Facebook and X title and description equal to them. Read each back.
4. Clear the Elementor cache, then refresh the edge cache for /, /personalisation/, /ai-agents/, /digital-signage/, /amazon-signage/, the four allow-listed pages' `?format=md`, `/llms.txt` and `/llms-full.txt`.
5. Run the test steps above in a private window, and `node ph-website/tests/hero-layout.mjs --baseline <before.json> --strict personalisation,ai-agents,digital-signage` as part of the deploy's rendered layout check. Run `node ph-website/tests/e2e-live.mjs`.
6. Delete preview drafts 11086 to 11090 (never the live pages). Regenerate `MANIFEST.json` from the deploy snapshot.
