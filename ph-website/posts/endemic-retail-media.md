# A home loan in the nappy aisle: why retail media should start with your suppliers

Week 2 of the six-week retail media plan, rewritten (ticket uTHt578cqPVqGVHvaLL0, Rob, 21 Dec 2026): it replaces "Build, buy or join: how a retailer should start a retail media network" (`posts/build-buy-or-join-retail-media-network.md`, post 10881) as this week's post. Post 10881 is held as a draft for a later week and "Own it or outsource it?" (10122) stays live, with no redirect, until 10881 is published. Rob approves this post and its LinkedIn post on one Staff Kanban approval ticket; nothing goes live without that approval. The preview is the WordPress draft made by the build through `ph-blog/create-post` as `ph-mcp`; its content is the Gutenberg markup this text was converted to (same blocks as the week 2 post: the "In short" box, `##` headings, one bulleted list with bold lead-ins, one pull quote, the "One thing to do this quarter" box, the closing CTA, Related and Sources), and the deploy publishes that draft itself (it does not create a second post). Everything below the line is the post body word for word in markdown.

- **Title**: A home loan in the nappy aisle: why retail media should start with your suppliers
- **Slug**: `endemic-retail-media`
- **Excerpt** (the /blog/ card, the twin's summary and the blog section of `/llms.txt`): Retail media earns the most when it serves the suppliers on your shelves. Why endemic advertising should come first, and where non-endemic fits.
- **Category**: Retail Media (`retail-media`, existing), standalone (no `ph_series`)
- **Author**: Rob Geerdink (WordPress user 7282, "Rob"; set it on the post if `create-post` made `ph-mcp` the author)
- **Go live**: 7:00am Tue 22 Dec 2026 Sydney = **2026-12-21T20:00:00Z** if Rob approves before then; otherwise the next 7:00am Sydney slot after his approval (20:00Z the day before). The deploy calls `ph-blog/update-post` on the draft with `status` `publish`, `featured_media_id` 11652 and that `date_gmt`, so it is scheduled (`future`).
- **Comments and pingbacks**: closed (`create-post` closes both)
- **Featured image**: media 11652, `endemic-retail-media-hero.webp` (1920x1072, made with Media Studio, Nano Banana Pro): a shopper in a bright supermarket aisle holding a sunscreen bottle beside a shelf-edge screen that shows a sunny beach with an unbranded sunscreen bottle. No text, logos or brands anywhere in it; the screen shows content. Alt text: "A shopper in a bright supermarket aisle holds a bottle of sunscreen beside a shelf-edge screen showing a sunny beach scene with a sunscreen bottle on the sand".
- **Sources**: every figure is from `data/retail-media-stats.json` (the in-store statistics page's checked list, last verified 15 Dec 2026), each re-read on 20 Dec 2026: IAB, The Commerce Media Connection Gap (2026) for in-store digital ranking first and brands 38% vs retail media networks 13%; FMI, Digital Engagement Is Transforming Grocery Shopping (April 2026) for about 80% of US grocery sales in store; FMI, U.S. Grocery Shopper Trends 2026: Holidays (November 2026) for 71% loyalty membership. Why networks favour non-endemic is the author's view, worded in the first person ("in my experience"), with no figure.
- **Naming rules**: no client, prospect, brand, retailer, competitor, DSP or retail media network names; no "the only platform"; British spelling.

---

> **In short.** Retail media earns the most for a retailer when it works for the suppliers whose products are on its shelves. Sell to them first and give them the tools to target well, with your data kept in your own environment.
>
> - An ad next to the product drives a sale through your till, so you earn twice.
> - Non-endemic advertising can fill unsold slots. It's the extra, not the strategy.

Picture a tired parent in the nappy aisle. Two packs in the trolley, a toddler negotiating for biscuits, and on the screen above the shelf: a home loan. Fixed rate, three years, apply today.

Someone sold that slot, and it probably paid well. But nobody is about to remortgage between the wipes and the baby food. The parent ignores it, the nappy brands on the shelf get nothing, and the store sells exactly what it would have sold anyway.

## Two kinds of advertiser

**Endemic** advertisers sell in your store: your suppliers, whose products are on your shelves. **Non-endemic** advertisers don't: banks, insurers, car brands, streaming services.

Both can buy your screens. They are not worth the same to you.

## Why the pitch often leads with non-endemic

Plenty of the companies offering to run a retail media network for a retailer lead with non-endemic advertising. I understand why: it brings in new budgets, and in my experience it makes more money for whoever runs the network. For their sales team, a home loan in the nappy aisle is a perfectly good booking.

But look at who gets the value. The network takes its cut and the retailer gets a share of the fee. The shopper gets an ad that has nothing to do with why they came in, and the suppliers on the shelf get nothing at all.

## Why endemic is worth more to the retailer

An endemic ad sits next to the product it's selling. The shopper can act on it within arm's reach, and the sale goes through your till. So you earn twice: once from the media, and again from the transaction it drives. Your supplier sells more too, so they come back and spend again.

The people paying for retail media already see it. In a 2026 IAB study, in-store digital ranked first when commerce media professionals were asked which channel creates the greatest incremental value when connected, and 38% of brands chose it, against just 13% of retail media networks ([IAB, 2026](https://www.iab.com/wp-content/uploads/2026/10/The-Commerce-Media-Connection-Gap.pdf)). And the store is still where the money is spent: physical stores account for about 80% of US grocery sales ([FMI, 2026](https://www.fmi.org/blog/view/fmi-blog/2026/04/29/digital-engagement-is-transforming-grocery-shopping)).

> The best ad on a screen by the shelf is an ad for something on that shelf.

## What it looks like in a store

- **The weather turns.** On the first hot day, a supplier's sunscreen ad plays on the screen beside the sunscreen, in the stores where it's hot, and stops when the weather changes.
- **A loyalty member reaches the shelf.** A shopper who often buys the category gets a relevant offer at the shelf, from a supplier that wants their next purchase. 71% of US grocery shoppers have joined the loyalty programme at their main store where one is offered ([FMI, 2026](https://www.fmi.org/newsroom/latest-news/view/2026/11/12/fmi-research--holiday-shoppers-put-family-meals-first---lean-on-grocery-loyalty-programs-to-save)).
- **The camera spots a gap.** Computer vision on the screen's own device shows how long shoppers stop in the aisle, or that the shelf has run empty, so a campaign pauses instead of advertising a gap.
- **An agent tunes the campaign.** An AI agent watches what's selling, store by store, and moves a supplier's targeting towards the stores, times and shoppers where the campaign is driving sales.

That's the job: give your suppliers the tools to target well and sell more, with your customer and loyalty data, AI agents, edge AI and computer vision.

## Keep the data at home

All of this runs on your customer and loyalty data, and none of it has to leave your environment. Run the platform in your own AWS account and the audiences, targeting rules and models stay there. Suppliers see the reach and the sales their campaigns drove, never the shoppers behind them. Our [Release 5.0 post](https://personalisationhub.com/release-5-0-keep-your-data/) explains how a buyer's DSP can bid on your screens without your data ever leaving your account.

## Non-endemic is the extra, not the strategy

None of this means turning the bank away. Slots your suppliers haven't bought can go to non-endemic advertisers, and that income is welcome. Put it where it fits, by the entrance rather than the nappy aisle, and treat it as the filler, not the plan.

Retail media should make your suppliers more successful in your stores. Get that right and the retailer, the suppliers and the shopper all win. The home loan can wait by the door.

**One thing to do this quarter.** Look at what played on your in-store screens last month. Count the slots that went to suppliers who sell in your store, and ask whether each of their campaigns was targeted with your own data and measured against your own sales.

**[Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=59c672e4-15c4-4782-aee9-4352db108809&sc_channel=el&source=personalisationhub)**  
Or [book a demo](https://calendly.com/rob-offline2online/30min) to see it running on your own screens.

Related on Personalisation Hub: [Retail Media](https://personalisationhub.com/industries/retail-media/), [Release 5.0: sell your screens to any DSP and keep your data to yourself](https://personalisationhub.com/release-5-0-keep-your-data/), [In-store retail media statistics](https://personalisationhub.com/in-store-retail-media-statistics/).

Sources: [IAB, The Commerce Media Connection Gap (2026)](https://www.iab.com/wp-content/uploads/2026/10/The-Commerce-Media-Connection-Gap.pdf); [FMI, Digital Engagement Is Transforming Grocery Shopping (April 2026)](https://www.fmi.org/blog/view/fmi-blog/2026/04/29/digital-engagement-is-transforming-grocery-shopping); [FMI, U.S. Grocery Shopper Trends 2026: Holidays (November 2026)](https://www.fmi.org/newsroom/latest-news/view/2026/11/12/fmi-research--holiday-shoppers-put-family-meals-first---lean-on-grocery-loyalty-programs-to-save).
