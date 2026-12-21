# A home loan in the nappy aisle: why retail media should start with your suppliers and shoppers

Week 2 of the six-week retail media plan, rewritten (ticket uTHt578cqPVqGVHvaLL0, Rob, 21 Dec 2026): it replaces "Build, buy or join: how a retailer should start a retail media network" (`posts/build-buy-or-join-retail-media-network.md`, post 10881) as this week's post. Post 10881 is held as a draft for a later week and "Own it or outsource it?" (10122) stays live, with no redirect, until 10881 is published. Rob approves this post and its LinkedIn post on one Staff Kanban approval ticket; nothing goes live without that approval. The preview is the WordPress draft made by the build through `ph-blog/create-post` as `ph-mcp`; its content is the Gutenberg markup this text was converted to (same blocks as the week 2 post: the "In short" box, `##` headings, one bulleted list with bold lead-ins, one pull quote, the "One thing to do this quarter" box, the closing CTA, Related and Sources), and the deploy publishes that draft itself (it does not create a second post). Revised on 21 Dec 2026 after Rob's review: a shopper thread and two sections, "What the shopper gets" and "The right version for the shopper in front of the screen" (personalisation by store, local conditions, a checked-in loyalty member and what's on the shelf); draft 11653 was updated in place. Revised again on 21 Dec 2026 after Rob's comments (10:24 to 10:33am Sydney): the in-store section now keeps every example in the baby aisle, with suppliers changing their campaigns on local events, weather and the retailer's own data (game day, a sunny day by the beach, carols in the park, and lift and learn, the one camera-based example, framed as lift and learn); the sunscreen and sold-out shelf examples are gone; and a new section, "Amazon learned this online", tells Amazon's marketplace story from Andy Jassy's December 2026 All-In interview, with the point about the moment of purchase intent given as Rob's own takeaway. Draft 11653 was updated in place again. Rob's approval link is a no-login preview made with PH Blog 1.3.0's `ph-blog/create-preview-link` (README → "Blog approvals carry a no-login preview link"). Everything below the line is the post body word for word in markdown.

- **Title**: A home loan in the nappy aisle: why retail media should start with your suppliers and shoppers
- **Slug**: `endemic-retail-media`
- **Excerpt** (the /blog/ card, the twin's summary and the blog section of `/llms.txt`): Retail media earns the most when it serves the suppliers on your shelves and the shoppers in front of them. Why endemic advertising should come first, and where non-endemic fits.
- **Category**: Retail Media (`retail-media`, existing), standalone (no `ph_series`)
- **Author**: Rob Geerdink (WordPress user 7282, "Rob"; set it on the post if `create-post` made `ph-mcp` the author)
- **Go live**: 7:00am Tue 22 Dec 2026 Sydney = **2026-12-21T20:00:00Z** if Rob approves before then; otherwise the next 7:00am Sydney slot after his approval (20:00Z the day before). The deploy calls `ph-blog/update-post` on the draft with `status` `publish`, `featured_media_id` 11652 and that `date_gmt`, so it is scheduled (`future`).
- **Comments and pingbacks**: closed (`create-post` closes both)
- **Featured image**: media 11652, `endemic-retail-media-hero.webp` (1920x1072, made with Media Studio, Nano Banana Pro): a shopper in a bright supermarket aisle holding a sunscreen bottle beside a shelf-edge screen that shows a sunny beach with an unbranded sunscreen bottle. No text, logos or brands anywhere in it; the screen shows content. Alt text: "A shopper in a bright supermarket aisle holds a bottle of sunscreen beside a shelf-edge screen showing a sunny beach scene with a sunscreen bottle on the sand". **Kept on the 21 Dec 2026 revision, and flagged for Rob on PH-448**: the post no longer has a sunscreen example, so the image is a generic in-store screen scene rather than a picture of the post's examples; no nappy-aisle image exists in the media library and the build makes no new media. If Rob wants a baby-aisle hero (a parent beside a shelf-edge screen showing unbranded nappy content, no text), it is made with Media Studio and uploaded with `ph-blog/upload-image` before publishing.
- **Sources**: the Amazon marketplace history (auctions, zShops as a "cul-de-sac", third-party offers on the same product pages, about 60% of units) is from Andy Jassy's All-In interview with David Friedberg (posted 16 Dec 2026), linked inline to the transcript Rob named (https://singjupost.com/all-in-interview-w-andy-jassy-on-amazons-ai-buildout-transcript/, about 58:35 to 1:05:42); the build's network could not open that page, so the details were checked against two independent write-ups of the same passage (a BigGo Finance summary of the episode and a published case study quoting the "cul-de-sac" line), and nothing beyond Rob's paraphrase is stated. Every other figure is from `data/retail-media-stats.json` (the in-store statistics page's checked list, last verified 15 Dec 2026), each re-read on 20 Dec 2026: IAB, The Commerce Media Connection Gap (2026) for in-store digital ranking first and brands 38% vs retail media networks 13%; FMI, Digital Engagement Is Transforming Grocery Shopping (April 2026) for about 80% of US grocery sales in store; FMI, U.S. Grocery Shopper Trends 2026: Holidays (November 2026) for 71% loyalty membership. Why networks favour non-endemic is the author's view, worded in the first person ("in my experience"), with no figure.
- **Naming rules**: no client, prospect, brand, retailer, competitor, DSP or retail media network names, except Amazon and Andy Jassy in the marketplace section (Rob's deliberate exception for that one public, historical example, kept factual and positive); no "the only platform"; British spelling.

---

> **In short.** Retail media earns the most when it works for the suppliers on your shelves and the shoppers in front of them. Sell to your suppliers first and keep your data at home.
>
> - An ad next to the product helps the shopper choose and drives a sale through your till.
> - Non-endemic advertising fills unsold slots. It's the extra, not the strategy.

Picture a tired parent in the nappy aisle, a toddler negotiating for biscuits, and on the screen above the shelf: a home loan. Fixed rate, apply today.

Someone sold that slot, and it probably paid well. But nobody remortgages between the wipes and the baby food. The parent learns nothing that helps them choose, and the nappy brands on the shelf get nothing.

## Two kinds of advertiser

**Endemic** advertisers sell in your store: your suppliers, whose products are on your shelves. **Non-endemic** advertisers don't: banks, insurers, car brands, streaming services.

Both can buy your screens. They aren't worth the same.

## Why the pitch often leads with non-endemic

Plenty of the companies offering to run a retail media network for a retailer lead with non-endemic advertising. I understand why: in my experience it makes more money for whoever runs the network. But the suppliers on the shelf get nothing, and the shopper gets an ad that has nothing to do with why they came in.

## Why endemic is worth more to the retailer

An endemic ad sits next to the product it's selling, and the sale goes through your till. So you earn twice: from the media and from the sale it drives. Your supplier sells more too, so they spend again.

In a 2026 IAB study, in-store digital ranked first when commerce media professionals were asked which channel creates the greatest incremental value when connected, and 38% of brands chose it, against just 13% of retail media networks ([IAB, 2026](https://www.iab.com/wp-content/uploads/2026/10/The-Commerce-Media-Connection-Gap.pdf)). And physical stores account for about 80% of US grocery sales ([FMI, 2026](https://www.fmi.org/blog/view/fmi-blog/2026/04/29/digital-engagement-is-transforming-grocery-shopping)).

> The best ad on a screen by the shelf is an ad for something on that shelf.

## Amazon learned this online

Amazon's marketplace makes the same point. In a December 2026 All-In interview, Andy Jassy described how its first tries at third-party selling were dead ends: an auctions business that was a me-too, then zShops, a separate area he called a cul-de-sac that hardly anyone visited ([All-In interview with Andy Jassy, 2026](https://singjupost.com/all-in-interview-w-andy-jassy-on-amazons-ai-buildout-transcript/)). What worked, a few years later, was putting third-party sellers' offers on the same product pages as Amazon's own, where shoppers already were. Today about 60% of Amazon's units come through its marketplace, he says ([All-In, 2026](https://singjupost.com/all-in-interview-w-andy-jassy-on-amazons-ai-buildout-transcript/)).

My takeaway: the most valuable moment is when someone is already deciding what to buy. Serve it with relevant options and the shopper, the retailer and the suppliers all win. In a store, that moment is at the shelf.

## What the shopper gets

Endemic retail media helps the person holding the basket too. A screen beside the product can say what the pack can't: which size suits, how to use it, what's new. That's relevant information at the point of sale, so they make a better, more informed choice. The more campaigns and creative your suppliers bring to the shelf, the better informed your shoppers become. The home loan in the nappy aisle teaches them nothing.

## The right version for the shopper in front of the screen

Personalisation turns a screen of ads into help, and it's where Personalisation Hub is different. Your suppliers get the tools to change their campaigns in real time, based on local events, the weather and your own data. Stay in the baby aisle:

- **Game day.** A big local match means a long day at the ground. Instead of its one default product, the nappy brand shows its overnight, extra-absorbent nappies, with travel wipes alongside.
- **A sunny day by the beach.** In stores near the coast, the screen switches to swim nappies.
- **Carols in the park.** With a local carols night that evening, the screen shows baby ear muffs and a grab-and-go pack of wipes and nappy bags.
- **Lift and learn.** A parent picks up a pack of nappies and the screen shows that pack's size guide, the next size up and how they compare. It runs as edge AI on the screen's own device.

Your loyalty data sharpens it further: 71% of US grocery shoppers have joined the loyalty programme at their main store where one is offered ([FMI, 2026](https://www.fmi.org/newsroom/latest-news/view/2026/11/12/fmi-research--holiday-shoppers-put-family-meals-first---lean-on-grocery-loyalty-programs-to-save)). An AI agent watches sales store by store and moves each supplier's targeting towards where the campaign is working.

## Keep the data at home

All of this runs on your customer, loyalty and local data, and none of it leaves your environment. Run the platform in your own AWS account and the audiences, rules and models stay there. Our [Release 5.0 post](https://personalisationhub.com/release-5-0-keep-your-data/) shows how a buyer's DSP can bid on your screens while your data stays in your account.

## Non-endemic is the extra, not the strategy

None of this means turning the bank away. Slots your suppliers haven't bought can go to non-endemic advertisers, and that income is welcome. Treat it as the filler, not the plan. Better informed shoppers and busier suppliers are the plan. The home loan can wait by the door.

**One thing to do this quarter.** Look at what played on your in-store screens last month. For each supplier slot, ask: did it help the shopper, and was it targeted with your data?

**[Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=59c672e4-15c4-4782-aee9-4352db108809&sc_channel=el&source=personalisationhub)**  
Or [book a demo](https://calendly.com/rob-offline2online/30min) to see it running on your own screens.

Related on Personalisation Hub: [Retail Media](https://personalisationhub.com/industries/retail-media/), [Release 5.0: sell your screens to any DSP and keep your data to yourself](https://personalisationhub.com/release-5-0-keep-your-data/), [In-store retail media statistics](https://personalisationhub.com/in-store-retail-media-statistics/).

Sources: [IAB, The Commerce Media Connection Gap (2026)](https://www.iab.com/wp-content/uploads/2026/10/The-Commerce-Media-Connection-Gap.pdf); [FMI, Digital Engagement Is Transforming Grocery Shopping (April 2026)](https://www.fmi.org/blog/view/fmi-blog/2026/04/29/digital-engagement-is-transforming-grocery-shopping); [FMI, U.S. Grocery Shopper Trends 2026: Holidays (November 2026)](https://www.fmi.org/newsroom/latest-news/view/2026/11/12/fmi-research--holiday-shoppers-put-family-meals-first---lean-on-grocery-loyalty-programs-to-save); [All-In interview with Andy Jassy, Amazon's AI buildout (transcript, December 2026)](https://singjupost.com/all-in-interview-w-andy-jassy-on-amazons-ai-buildout-transcript/).
