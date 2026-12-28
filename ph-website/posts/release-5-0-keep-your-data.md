# Release 5.0: sell your screens to any DSP and keep your data to yourself

Approved text for the Release 5.0 blog post (Rob approved this exact text; ticket j8412XmF0hPmSjpKvtCI, from Staff Kanban PH-334 STEP 3). The PH Website deploy session schedules it through `ph-wordpress` as `ph-mcp` with `ph-blog/upload-image` and `ph-blog/create-post` or `ph-blog/update-post` (PH Blog 1.2.0, `date_gmt`); see `ph-website/README.md` → "Release 5.0 on the three retail media pages and the 5.0 blog post". Everything below the line is the post body, word for word: `##` lines are headings (`wp:heading`, level 2), `- ` lines one bulleted list with the lead-in words up to the first full stop in bold, `1. 2. 3.` lines one numbered list, every other line a paragraph.

- **Title**: Release 5.0: sell your screens to any DSP and keep your data to yourself
- **Slug**: `release-5-0-keep-your-data`
- **Category**: Retail Media (an existing category slug; never created), standalone (no `ph_series`)
- **Author**: Rob Geerdink. **Publish time**: 7:00am Tuesday 15 December 2026 Sydney time, `date_gmt` `2026-12-14T20:00:00Z` (the site's timezone is Australia/Sydney, UTC+11 in December). **Status**: `publish` with that `date_gmt`, which WordPress stores as `future` (scheduled); a deploy at or after that time publishes it at once (ticket OBqfZM2WVXWUrLOLnsrl)
- **Comments and pingbacks**: closed (`comment_status` and `ping_status` closed; `create-post` closes both)
- **Featured image**: a generic in-store image (for example a shopper at a cooler or checkout screen), no text on it; any screen in it shows content, never blank or off
- **Closing CTA** (after the body): the standard "Try Free with AWS" label and link, plus the standard demo link

---

Retailers are sitting on the most valuable data in advertising. Who bought what, in which store, how often. And who is standing at the cooler right now.

They are also the least willing to share it. Rightly so.

That tension has held in-store retail media back. To sell a targeted audience to an outside buyer, the usual answer is to send something out. A segment to an ad platform. A loyalty file to a clean room. A cohort label in the bid request. Each one is a copy of your customer data, or a description of it, sitting in somebody else's system.

Release 5.0 of Personalisation Hub takes a different route. The buyer bids on the slot. Your environment decides what plays.

## What's new in 5.0

5.0 turns the screens in your stores into programmatic inventory, on your terms.

- Slots you can sell. Every display has rotation slots. Keep some for your own campaigns and assign the rest to advertisers.
- Three ways to sell them. A direct deal with a brand, a guaranteed programmatic deal through a DSP, or open auction for whatever is left unsold.
- Standard programmatic. DSPs connect over OpenRTB, so buyers use the tools they already have.
- Advertiser login. Brands sign in to your platform, build their own campaigns and target them with the criteria you choose to offer. Nothing else.
- Your approval. No campaign plays until you have approved it.

## How a bid becomes a personalised ad

This is the part I'm most proud of.

1. An advertiser builds their campaigns in your platform. A default, plus versions for a hot day, for a regional store, for a loyalty member who buys the category. You approve them.
2. The DSP bids on a slot under the deal. The bid carries a price, the advertiser and a creative reference. Nothing about your shoppers.
3. The bid wins, and the screen decides. It looks at what it knows in that moment: the store, the local conditions, the shopper who has just checked in. Then it plays the version that fits. If nothing fits, the default plays.

That decision is made on the device, in the store, in real time. A programmatic buy, personalised to the customer standing in front of the display.

## What the DSP never sees

The DSP sees the slot, the screen's location and venue type, the deal and a price.

It does not see your loyalty data. It does not see your audiences. It does not see the rules that decided which version played. Advertisers get reach and sales results, never the shoppers behind them.

And because Personalisation Hub is self-hosted in your own AWS account, there is no vendor cloud in the middle either. Your data doesn't leave, because there is nowhere for it to go.

## Why it matters

Plenty of platforms will tell you the advertiser never gets your data. Far fewer can tell you it never leaves your environment at all.

For a retailer, that changes the conversation. Targeted slots sell at a premium, without a data-sharing agreement behind every campaign. Your own promotions and your advertisers' campaigns run on the same screens, under the same rules. And results are measured against real sales, inside your own cloud.

For an advertiser, it's the thing in-store has always promised and rarely delivered. The right message, for the customer at the shelf, bought through the DSP they already use.

Release 5.0 is rolling out now. If you want to see it running on your own screens, try it free with AWS or book a demo.
