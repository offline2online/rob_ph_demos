# Omnichannel personalisation page: site layout, guided walkthrough and animated diagrams

Ticket CzF19shxuN94GBbYNMQj (15 Dec 2026). /personalisation/ (page 3566) is rebuilt on the industry pages' section pattern. It builds on nFeLypYPSzSufeVsJzDQ (`pages/search-ai-pages.md`): the SEO title, meta description, H1, two-sentence definition and the eleven-question FAQ are kept as that ticket set them.

Its sections, except the `ph-omni-howto` band below, are one file, `elementor/personalisation-page.json`, applied by `tools/omnichannel-page.mjs` (tests: `tests/omnichannel-page.test.mjs`, `tests/omnichannel-page.test.php`). The content is in Elementor; no snippet prints anything into the page.

**Do not re-apply that file as it is** (ticket 3P41p97Ib8sk3PFBzyfH): `omnichannel-page.mjs apply` would drop the `ph-omni-howto` band, which has its own file and tool, and the page's questions section added on 17 Dec 2026. See `README.md` → "Omnichannel personalisation page rebuilt on the industry page pattern", "One file, one tool".

## What is on the page

Elementor V4 elements styled with the industry pages' global classes (the same eyebrow, heading scale, cards, pills and buttons), sentence case throughout. In order:

| Band (CSS id) | What it holds |
| --- | --- |
| `ph-omni-hero` | Eyebrow, the one H1, the definition as the one intro paragraph, Try Free with AWS and Arrange a Demo, the hero image with alt text |
| `ph-omni-journey` | "One connected journey, from the first click to the store visit" with the animated check-in flow (`ph-omni-checkin`): online, check-in, in store |
| `ph-omni-ai` | "Every campaign improves the next one" with the animated closed loop (`ph-omni-loop`) and the same loop as four steps of text (`ph-omni-loop-steps`) |
| `ph-omni-first-party` | "Your data stays yours" with the animated first-party data diagram (`ph-omni-data`): everything inside the retailer's own cloud |
| `ph-omni-walkthrough` | The guided walkthrough (`ph-omni-tour`) with its three steps as text above it |
| `ph-omni-connect` | The four online and in-store points, once each, numbered 1 to 4 (the carousel repeated them) |
| `ph-omni-howto` (ticket 3P41p97Ib8sk3PFBzyfH, not in the file above) | Two answers as numbered steps: using online customer data in store, and using loyalty data for offers in store and online; one link to /best-omnichannel-personalisation-platforms/. From `elementor/personalisation-howto.json`, added by `tools/omni-platform-pages.mjs` |
| `ph-omni-features` | The six feature cards |
| `ph-omni-related` | Links to /digital-signage/, /white-label-retail-media-platform/, /industries/retail-media/ and /store-sites/ with descriptive anchor text |
| `ph-omni-industries` | A link to each industry page and to /industries/ |
| kept: `3f2b268`, `c0ec7ed` | The partner logos and the connected retail experiences line, as they are on the live page |
| `ph-omni-cta` | Closing band: Try Free with AWS and Arrange a Demo |
| kept: `f32c13f` | The pricing block, unchanged |

Removed: the "nightmare" quote, "We've re-imagined every Personalisation workflow" and its three campaign-launch steps with their screenshots, the three static section images, the carousel, the literal "->", "A.I.", "&/OR", "1st Party", Title Case headings, and the "80% of prospects visit your website before finalising their purchase in a retail store" figure (no named source could be linked, so it is gone rather than sourced).

### The guided walkthrough

The band frames the existing walkthrough the industry pages use, `/industries/fashion/tour/?embed=1` (a fictional fashion retailer; automated campaign creative, localisation and scheduling, personalisation). Nothing new is built: the same tour page, the same lead gate (unlocked when the visitor's details are already stored as `ph_lead`, otherwise the teaser and the form; the lead goes to the CRM through `ph-site/v1/tour-lead`; the visitor's company name and logo are used throughout), the same height and full-screen messages as `enhance.js` `mountTour()`. The frame is mounted when the band nears the viewport. The lead is labelled as the tour's own ("Interactive product tour: Fashion & Department Stores"). Without JavaScript the band shows a link to the walkthrough on the industry page. The three steps are also written out as three cards, so the content reads without running the tour.

### The three diagrams

Inline SVG animated with CSS (5 to 7 KB each, no video, no image file, no library). Each is paused until it scrolls into view (one small IntersectionObserver adds `.is-in`), shows a static, fully drawn diagram under `prefers-reduced-motion: reduce`, has `role="img"` with a `<title>` and `<desc>`, and has its description as visible text beside or beneath it, which is what the markdown twin carries (the twin drops SVG). Every device drawn shows content. No client, prospect or vendor name or brand imagery.

## Search and agents

- One H1; H2 per band with H3 beneath; alt text on every image; the hero image has its dimensions.
- The FAQ block, FAQPage JSON-LD, WebPage `dateModified` and the visible "Last updated" date are printed on the published page by the PH Agent Endpoint and `ai-hygiene.php`, from the same data as before; the draft preview does not show them (they print for allow-listed published pages only).
- `/personalisation/?format=md` is generated from the rendered page, so it follows the new page as soon as it is applied. `html_to_markdown()` (`snippets/ph-agent-endpoint/lib.php`) now keeps the address of a link that is a block of its own (a button, a linked card); before, such a link printed as its text alone, so the page's buttons and card links would have been missing from the twin. This applies to every twin the PH Agent Endpoint serves.
- `llms.txt` (`llms.php`): the Personalisation line names the walkthrough's three steps and the closed loop.

## Preview draft

Draft 11108, "Personalisation (preview CzF19shxuN94GBbYNMQj)", is in the trash: the ticket was deployed on 15 Dec 2026 (Deploy to Main clicked 19:25 UTC, page 3566 written at 19:36 to 19:37 UTC from train head 046afd71) and the Deploy session then moved the draft to the trash, so its preview address (`?page_id=11108&preview=true`) no longer opens. The live page, /personalisation/, is now the rebuilt page. The draft was made by `node ph-website/tools/omnichannel-page.mjs preview --ticket CzF19shxuN94GBbYNMQj`; the same command makes a new one. (The ticket's page 11063 was an earlier ticket's draft of the same page and is in the bin.)

## Test steps

1. Open the preview on desktop and phone: bands match the industry pages' layout and styles; no "->" in the copy; the four online and in-store points appear once each.
2. The old three-step campaign-launch block and the "nightmare" quote are gone. The guided walkthrough plays in their place: with no details given it shows the teaser and asks for details on Watch; with details already given it opens unlocked and uses the company name. The three steps are written above it.
3. The closed loop animates and loops; with reduced motion on it is a static diagram. The check-in flow and the first-party data diagram do the same.
4. After deploy, view source on /personalisation/: one `<h1>`, one FAQPage matching the on-page questions, a "Last updated" date; `/personalisation/?format=md` shows the definition, the walkthrough's three steps, the closed loop's four steps and the links; `/llms.txt` has the new Personalisation line.
5. The 80% figure is absent.
6. `node ph-website/tests/hero-layout.mjs --pages personalisation` passes at 1280x800 and 390x844.

## Deploy recipe

For the deploy session (personalisationhub.com WordPress MCP as `ph-mcp`; never offline2online.com):

1. Publish snippet 10063 (changed `llms.php`) and snippet 10646 (changed `lib.php`; replace every `__ID__`). Byte-check both against the train head.
2. `node ph-website/tools/omnichannel-page.mjs plan`, then `apply --snapshots <dir>`: it saves the live page's Elementor data, writes the new sections around the page's own partner, link-line and pricing bands, and reads the page back. `check` must then exit 0. Rollback: write `_elementor_data` from the snapshot back to page 3566.
3. Clear the Elementor cache (`node ph-website/tools/elementor-cache.mjs clear`, which also warms every page), then refresh the edge cache for /personalisation/, /personalisation/?format=md, /llms.txt and /llms-full.txt.
4. Run the test steps above in a private window, play the walkthrough once (with `?ph_test=1`, and delete the test lead), and run `node ph-website/tests/hero-layout.mjs --baseline <before.json> --strict personalisation`.
5. Delete preview draft 11108 (never the live page). Regenerate `MANIFEST.json` from the deploy snapshot.

Done on 15 Dec 2026: steps 1 to 3 and the checks of step 4 by the Deploy session (the walkthrough was not played through its lead form), draft 11108 moved to the trash, and `MANIFEST.json` records `llms.php` (8,461 bytes) and `lib.php` (20,129 bytes live). See `README.md` → "Omnichannel personalisation page rebuilt on the industry page pattern".
