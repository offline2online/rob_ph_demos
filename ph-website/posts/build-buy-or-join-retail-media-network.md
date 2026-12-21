# Build, buy or join: how a retailer should start a retail media network

Written for week 2 of the six-week retail media plan (ticket jR7mqxXPpikEn50pHs6G) and held for a later week on 21 Dec 2026 (ticket uTHt578cqPVqGVHvaLL0: the endemic retail media post took week 2): the full answer to "Should a retailer build, buy or join a retail media network?". Rob approves it from the preview draft on the approval ticket that the week 2 LinkedIn/video ticket (QcJceKDmeLdSuW8RBf37) creates once both week 2 items are done; nothing goes live without that approval. The preview draft on personalisationhub.com is post **10881** (draft, created through `ph-blog/create-post` as `ph-mcp`); its content is the Gutenberg markup this text was converted to, and the deploy publishes that draft itself (it does not create a second post). Everything below the line is the post body word for word in markdown: the "In short" box (`<section class="ph-blog-short">`), `##` headings, one bulleted list and one numbered list with bold lead-ins, one pull quote, the "One thing to do this quarter" box (`<aside class="ph-blog-act">` starting with an empty `<span class="ph-blog-ic" aria-hidden="true"></span>`, which PH Blog 1.2.1 turns into the check icon), the FAQ (`<section class="ph-blog-faq">`: `<h2>`, then `<h3>` question and `<p>` answer; PH Blog 1.2.1 prints its FAQPage JSON-LD from it), the closing CTA, Related (`<div class="ph-blog-rel">`) and Sources (`<div class="ph-blog-src">`).

- **Title**: Build, buy or join: how a retailer should start a retail media network
- **Slug**: `build-buy-or-join-retail-media-network`
- **Excerpt** (the /blog/ card, the twin's summary and the blog section of `/llms.txt`): Most retailers with their own stores should buy a platform and run the network themselves. Who should build, who should join, and the trade-offs that decide it.
- **Category**: Retail Media (`retail-media`, existing), standalone (no `ph_series`)
- **Author**: Rob Geerdink (set it on the post if `create-post` made `ph-mcp` the author)
- **Go live**: held (Rob, 21 Dec 2026, ticket uTHt578cqPVqGVHvaLL0). It was scheduled for 7:00am Tue 22 Dec 2026 Sydney (2026-12-21T20:00:00Z) and was set back to draft on 20 Dec 2026 at 21:51 UTC; the endemic retail media post (`posts/endemic-retail-media.md`) took week 2. It is kept as a draft for a later week. When that week is chosen, the deploy calls `ph-blog/update-post` with `post_id` 10881, `status` `publish`, `featured_media_id` and a new `date_gmt` (the draft still carries the old 2026-12-21T20:00:00Z, which must not be reused).
- **Comments and pingbacks**: closed (`create-post` closes both)
- **Featured image**: a generic in-store image (for example a store aisle with a digital screen at the shelf edge or a checkout screen), no text on it; any screen in it shows content, never blank or off. Alt text describes the scene.
- **Replaces** `/own-or-outsource-in-store-media/` (post 10122, "Own it or outsource it? Choosing an in-store media model", 2 Nov 2026 UTC). Its accurate points are carried over: the three models, the "media partner sees your store as inventory" line, owning the platform and data while selling through the channels brands already use, and its three checks before signing a deal. Its one source (a news item about one media company closing an in-store unit in one country) is not carried over: it names a company and a country. PH Blog 1.2.1 (`POST_MOVES`) answers `/own-or-outsource-in-store-media/` with a 301 to this post from the moment this post is published, and sets post 10122 to draft at that moment, so it leaves /blog/, Read next and the blog's `/llms.txt` section. No published post, page content or snippet links to the old URL (checked 14 Dec 2026).

---

> **In short.** Most retailers with their own stores should buy a platform and run the network themselves. Build only if software is your business, and join an existing network only if you want media income without running anything.
>
> - Joining is the quickest start, but the network's owner sets the prices and keeps the advertisers.
> - Building gives full control, at the cost of an engineering team for as long as the network runs.
> - Buying a platform you run in your own cloud keeps the data and the margin without the build.

Most retailers with their own stores should buy a retail media platform and run the network themselves. Build the software only if you have a large engineering team and want the platform itself to be a product, and join someone else's network only if you want some media income without running anything at all.

The longer answer comes down to five things: how fast you need to launch, who controls the data and the inventory, who keeps the margin, the team you have, and what to check in any platform you might buy.

## The three options, in plain terms

- **Join.** A media company or an existing network puts its advertising on your screens, sells it and pays you a share. You run nothing.
- **Build.** Your own engineers build the booking, targeting, approvals, playback and reporting, and keep them running.
- **Buy.** You license a retail media platform and run the network yourself, under your own brand. The platform does the software. You decide what to sell, to whom and at what price.

## Time to launch

Joining looks like the quickest start. Someone else brings the sales team and the advertisers.

Building is the slowest by a distance. Before a single brand can book a slot, you need inventory management, campaign booking, creative approval, playback on the screens and reporting that a media buyer will accept.

Buying sits in between, and most of the time goes on your own commercial decisions, not software. Personalisation Hub installs from AWS Marketplace into your own AWS account, and typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. It runs on the screens you already have. What takes longer is choosing what to sell, signing your first advertisers and proving results in one store before you roll out.

## Control of data and inventory

This is the trade-off I'd weigh most heavily.

Your first-party data is the reason brands want to buy your stores: who bought what, where and how often. When you join a network, the link between your customer data, your shelves and your screens is usually handed to a business whose goal is to sell inventory. You see the same stores as the heart of your customer experience. Those goals don't always line up.

> A media partner sees your store as inventory. You see it as your customer experience.

Inventory is the other half. If you own the network, you decide when a slot is better used for your own promotion than sold to a brand.

Building and buying both keep that control. With a bought platform, ask where it runs: in the vendor's cloud, your data still leaves your environment.

## Revenue share, or own the margin

When you join an existing network, its owner sets the prices, keeps the advertiser relationships and decides what your stores earn. That can be a fair deal if you have no media team and no plan to build one. But you're renting out your most valuable asset at someone else's rate, and when the contract ends, the advertiser relationships stay with them.

When you run the network yourself, you price your own slots and keep the margin, less the cost of the platform and the people. Building keeps the margin too, but you also pay for the engineers who maintain the software, every year.

## The team and skills you need

Joining needs almost no one: a contract owner and someone to check what plays in your stores.

Building needs a product and engineering team for as long as the network exists, on top of a commercial team to sell it.

Buying needs a small commercial team: someone who owns the advertiser relationships, sets the prices and watches the results. Advertiser self-service does much of the day-to-day work. In Personalisation Hub, brands sign in, build their own campaigns and target them with only the criteria you choose to offer, and nothing plays until you have approved it.

## What to check in a platform

If you decide to buy, these are the questions I'd put to any vendor, including us.

1. **Who owns the audience data, and where does it sit?** Ideally in your own cloud account, never copied to the vendor or to the buyer.
2. **Who decides what plays on the screens?** You should approve every campaign and keep slots for your own.
3. **Do sales results come back to you?** Exposure should be matched to sales, so advertisers see what a campaign actually drove.
4. **Can you sell it the way buyers want to buy?** Direct deals with brands, programmatic guaranteed deals and open auction for slots left unsold.
5. **Is it measured to industry standards?** The IAB and the MRC published retail media measurement guidelines in January 2024 that cover in-store as well as online, and the IAB and IAB Europe followed with in-store retail media standards in 2024.
6. **Does it work with the screens you have?** Replacing hardware before you've sold a single slot is the wrong way round.

## Where Personalisation Hub fits

Personalisation Hub is for the retailer that wants its own white-label retail media network in its own AWS account. The network carries your brand, runs on your own domain and is billed through your AWS account.

Each screen's rotation is split into slots. You keep some for your own campaigns and sell the rest three ways: a direct deal with a brand, a programmatic guaranteed deal through a DSP, or open auction for slots left unsold. A DSP's bid carries a price, the advertiser and a creative reference, and nothing about your shoppers. Your audiences and targeting rules stay inside your own AWS account, and the screen decides which campaign plays. Your data and targeting rules are never sent to the buyer.

If you have your own stores, start with [Retail Media](https://personalisationhub.com/industries/retail-media/). If you are comparing platforms, the [White Label Retail Media Platform](https://personalisationhub.com/white-label-retail-media-platform/) page sets out what is included. And if you are building a network across venues you don't own, [Run Your Own RMN](https://personalisationhub.com/run-your-own-rmn/) is written for you.

## The hybrid I see working

The pattern I see working is a retailer owning the platform and the data, while selling through the channels brands already use: direct deals, programmatic buying and, where it helps, partner sales teams. You keep control without having to build an ad sales team from scratch.

So my advice is simple. Join if you never want to run it. Build if software is your business. For everyone else, buy a platform, run it in your own cloud, and keep the data, the inventory and the margin.

**One thing to do this quarter.** Before you sign or renew any in-store media deal, check three things: who owns the audience data, who decides what plays on the screens, and whether sales results come back to you.

## Frequently asked questions

### How long does it take to launch a retail media network?

The software can be the quick part. Personalisation Hub installs from AWS Marketplace into your own AWS account in about 1 hour 15 minutes, as stated on the AWS Marketplace listing, and runs on the screens you already have. Most of the time goes on commercial work: deciding what to sell, signing your first advertisers and proving results in one store.

### Do I need loyalty data to start a retail media network?

No. Screens can already change content by store, time of day, weather and stock. Connecting your loyalty, CRM and CDP data later adds audiences that advertisers can target and sales they can be measured against, all inside your own AWS account.

### Can advertisers see my shopper data?

No. Advertisers see reach and sales results, never the shoppers behind them. A DSP's bid carries a price, the advertiser and a creative reference, and nothing about your shoppers, and your audiences and targeting rules stay inside your own AWS account.

**[Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=59c672e4-15c4-4782-aee9-4352db108809&sc_channel=el&source=personalisationhub)**  
Or [book a demo](https://calendly.com/rob-offline2online/30min) to see it running on your own screens.

Related on Personalisation Hub: [Retail Media](https://personalisationhub.com/industries/retail-media/), [White Label Retail Media Platform](https://personalisationhub.com/white-label-retail-media-platform/), [Run Your Own RMN](https://personalisationhub.com/run-your-own-rmn/).

Sources: [IAB and MRC, Retail Media Measurement Guidelines (January 2024)](https://www.iab.com/wp-content/uploads/2024/01/IAB_Retail_Media_Measurement_Guidelines_January2024.pdf); [IAB and IAB Europe, In-Store Retail Media Standards (December 2024)](https://www.iab.com/wp-content/uploads/2024/12/IAB-Europe_IAB-In-Store-Retail-Media-Standards_FINAL-DECEMBER-2024.pdf).
