<?php
/**
 * Comparison page: "Personalisation Hub vs Broadsign for in-store retail media", personalisationhub.com/broadsign-alternative/
 * (14 Dec 2026, ticket T89jgtBB7yFC5cUzIu8h, Rob's yes on Staff Kanban PH-336; retail media plan week 3, brought forward).
 *
 * The page itself is an ELEMENTOR page, built and edited with "Edit with Elementor" through the personalisationhub.com WordPress MCP
 * (ph-mcp) from cmp_content() below, word for word, by the Deploy session after Rob approves the text (ph-website/README.md ->
 * "Comparison page: Personalisation Hub vs Broadsign"). This file never writes a post. It is the one source of the page's text and
 * prints, only once the page is published (a public, top-level page on the slug, not noindex):
 * - the FAQPage JSON-LD in the page's head, the same six questions and answers as the visible FAQ, word for word;
 * - the markdown twin (?format=md), generated from the same text;
 * - a "## Comparisons" section in /llms.txt, and the page for the PH Agent Endpoint (ph_agent_extra_pages: describe_platform and
 *   /llms-full.txt) and the AI agents' robots.txt allow group.
 * Before the page exists, every hook is a no-op, so this file can deploy ahead of the page. The page's Elementor table carries a
 * data-label on every cell so it stacks into one card per row on a phone (see README).
 *
 * Sourcing (binding, from the ticket): every Broadsign cell comes from broadsign.com's own pages, read on 14 Dec 2026, with its
 * source URL kept beside it ('bs_src'); a cell the site does not support says "Not stated on Broadsign's site". Every Personalisation
 * Hub cell comes from PH's own sources ('ph_src': the DSP integration API reference and requirements, the Release 5.0 copy on the
 * retail media pages in industry-faq.php, llms.php and the Help Centre). Paraphrased, never copied; no figure that is not in a source.
 * Rebuilt 14 Dec 2026 after Rob's product owner test: three Broadsign statements reworded to match their pages exactly (Hosting:
 * "leading public cloud providers" and SOC 2 Type 2 "for some of its products"; Free trial: "request a quote"; the 108 countries are
 * the network's reach, not where ads are served). Everything else is the text Rob read, word for word.
 * Repositioned 14 Dec 2026 (ticket N98EXzB14pyxehMcMp5G, Rob's review of the live page): slightly favourable to Personalisation Hub,
 * every Broadsign fact still sourced. A three-sentence opening that leads on PH (no DSP count); "When Personalisation Hub suits better"
 * (5 lines) above a trimmed "When Broadsign may suit better" (no 35 networks / 108 countries); rows reordered PH strengths first, each
 * Broadsign cell cut to answer only its row ("What a bid request carries" is now "Shopper data privacy"); a new "Pricing and billing"
 * row; the install time said once (Hosting); a CTA straight after the table as well as at the end; six questions. Every Broadsign
 * statement kept is one already on this page (read from broadsign.com on 14 Dec 2026, Rob's research note and his spot-check of
 * /global-programmatic-ssp/, /retail-digital-signage/, /plans/, /security-statement/ and the home page); nothing about Broadsign was
 * added, because broadsign.com was not reachable from the build session to re-check it. Every PH statement added has a 'ph_src'.
 * Second page, 16 Dec 2026 (ticket 0vOCmpLtu9QR53amxrhZ): "Personalisation Hub vs onQ Digital for in-store retail media",
 * /onq-digital-alternative/, text in cmp_onq_content(). The pages are a registry (cmp_pages(), keyed by slug); every function takes an
 * optional slug defaulting to the Broadsign page, whose output is unchanged. Each live page gets its own FAQPage, twin, agent-endpoint
 * page and robots.txt path, and its own line in the one "## Comparisons" section of /llms.txt. The Broadsign twin says "Also compare:
 * onQ Digital" once the onQ page is live (the Elementor page carries the same line). The onQ page names no other vendor.
 * Third page, 16 Dec 2026 (ticket frq5ya8Ktd702T5BArS9): "Personalisation Hub vs Fusion Signage for in-store retail media",
 * /fusion-signage-alternative/, text in cmp_fusion_content(). The Broadsign and onQ pages say "Also compare: ... Fusion Signage" once it
 * is live (the ticket asks for that link from both); the Fusion Signage page itself names no vendor other than Fusion Signage.
 * Fourth page, 16 Dec 2026 (ticket reep4SA9HAgo7TDEqigX): "Personalisation Hub vs Engagis for in-store retail media",
 * /engagis-alternative/, text in cmp_engagis_content(). The Broadsign and onQ pages say "Also compare: ... Engagis" once it is live (last
 * in each list); the Engagis page itself names no vendor other than Engagis (its own product name Impress Plus is described as such).
 * The guide, 16 Dec 2026 (ticket aAOJ3ZVetVScGaBOIcks): "Best in-store retail media platforms and CMS in 2027",
 * /best-retail-media-platforms/, text in cmp_guide_content(), every competitor statement taken from the four pages above. A scheduled
 * WordPress page that goes live at 12:01am on 1 January 2027, Sydney time; until then it has no FAQPage, twin, /llms.txt line (first
 * in "## Comparisons" once live), agent-endpoint page or robots.txt line, and the "See all retail media platforms compared" link on
 * the retail media page and the comparison pages (an empty Elementor mount, id CMP_GUIDE_MOUNT) and in their twins stays empty.
 * FAQ entries, 16 Dec 2026 (ticket jBmGSHtgmj2i3j9IpTKR): a page whose Elementor FAQ is the FAQ loop (faq-entries.php) and that has published
 * ph_faq entries has "moved": its FAQPage comes from the entries and its twin's questions too (cmp_faq_moved(), cmp_faq_md()). The
 * /broadsign-alternative/ pilot moves first, with the same six questions as 'faq' below (bank ids broadsign-alternative-01..06).
 * The category difference, 2 Jan 2027 (ticket 9z2TCoDkAvHJ7785fnRx): 'category' is the sentence after the opening on the Broadsign and onQ
 * pages, and a row or line with 'read' was read on the vendor's own site on that day and shows its 'links' with the date. 'three_way' holds
 * the vendor's cells that only /onq-vs-broadsign/ shows. The retailers named (Bunnings, David Jones, JB Hi-Fi) are the vendors' own published
 * references, named on purpose: it concedes what each vendor has done. No other brand is named. Never write that onQ Digital has no software or
 * no retail media customers, or that Broadsign does not do in-store.
 * Rules for every word (tests/comparison.test.php): never say or suggest Personalisation Hub works with, integrates with or runs
 * alongside Broadsign (it competes with it); no disparaging wording; no other competitor, client, prospect, DSP or brand named
 * (Broadsign's own product names are described, not named); never "the only platform"; "personalisation" with an S; no city or
 * country positioning; the CTA is "Try Free with AWS".
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

require_once __DIR__ . '/security-claim.php'; // the one wording of the security point

const CMP_SLUG    = 'broadsign-alternative';
const CMP_PATH    = '/broadsign-alternative/';
const CMP_URL     = 'https://personalisationhub.com/broadsign-alternative/';
const CMP_CHECKED = '14 December 2026';
const CMP_BS      = 'https://broadsign.com';
const CMP_READ    = '2 January 2027'; // the day the category facts of ticket 9z2TCoDkAvHJ7785fnRx were read, shown beside each
const CMP_READ_NOTE = 'A date beside a source is the day we read it.';
const CMP_TRIAL   = 'https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=59c672e4-15c4-4782-aee9-4352db108809&sc_channel=el&source=personalisationhub';

/* The second comparison page (16 Dec 2026, ticket 0vOCmpLtu9QR53amxrhZ): Personalisation Hub vs onQ Digital. */
const CMP_ONQ_SLUG    = 'onq-digital-alternative';
const CMP_ONQ_PATH    = '/onq-digital-alternative/';
const CMP_ONQ_URL     = 'https://personalisationhub.com/onq-digital-alternative/';
const CMP_ONQ_CHECKED = '16 December 2026';
const CMP_ONQ         = 'https://onqdigitalgroup.com.au';
const CMP_ONQ_WWW     = 'https://www.onqdigitalgroup.com.au'; // the host every visible link to onQ Digital uses

/* The third comparison page (16 Dec 2026, ticket frq5ya8Ktd702T5BArS9): Personalisation Hub vs Fusion Signage. */
const CMP_FUSION_SLUG    = 'fusion-signage-alternative';
const CMP_FUSION_PATH    = '/fusion-signage-alternative/';
const CMP_FUSION_URL     = 'https://personalisationhub.com/fusion-signage-alternative/';
const CMP_FUSION_CHECKED = '16 December 2026';
const CMP_FUSION         = 'https://fusionsignage.com.au';

/* The fourth comparison page (16 Dec 2026, ticket reep4SA9HAgo7TDEqigX): Personalisation Hub vs Engagis. */
const CMP_ENG_SLUG    = 'engagis-alternative';
const CMP_ENG_PATH    = '/engagis-alternative/';
const CMP_ENG_URL     = 'https://personalisationhub.com/engagis-alternative/';
const CMP_ENG_CHECKED = '16 December 2026';
const CMP_ENG         = 'https://engagis.com';

/*
 * The guide page (16 Dec 2026, ticket aAOJ3ZVetVScGaBOIcks): "Best in-store retail media platforms and CMS in 2027",
 * /best-retail-media-platforms/, text in cmp_guide_content(). It is not a comparison page (no two-column table), so it is not in
 * cmp_pages(); it uses the same gate (cmp_page(): published, public, top-level, not noindex). WordPress publishes it by itself at
 * 12:01am on 1 January 2027, Sydney time (a scheduled page, status "future", is not live). Until then every hook below is a no-op:
 * no FAQPage, no twin, no /llms.txt line, no agent-endpoint page, no robots.txt line, no link from the retail media page or the
 * comparison pages (CMP_GUIDE_MOUNT), and its "Last updated" is CMP_GUIDE_UPDATED, never the date it was scheduled.
 */
const CMP_GUIDE_SLUG      = 'best-retail-media-platforms';
const CMP_GUIDE_PATH      = '/best-retail-media-platforms/';
const CMP_GUIDE_URL       = 'https://personalisationhub.com/best-retail-media-platforms/';
const CMP_GUIDE_UPDATED   = '1 January 2027';
const CMP_GUIDE_LIVE_AT   = '2027-01-01 00:01:00';
const CMP_GUIDE_TZ        = 'Australia/Sydney';
const CMP_GUIDE_MOUNT     = 'ph-rmp-guide-link';
const CMP_GUIDE_LINK_TEXT = 'See all retail media platforms compared';
const CMP_RETAIL_MEDIA    = '/industries/retail-media/';

/** The page's text (Elementor carries the same words). Broadsign sources are paths on CMP_BS; PH sources are repo paths or Help Centre articles. */
function cmp_content() {
	return array(
		'title'       => 'Personalisation Hub vs Broadsign for in-store retail media',
		'meta'        => 'Personalisation Hub and Broadsign compared for in-store retail media: hosting, white label, ways to sell slots, DSPs, approvals, personalisation at the screen, sales attribution and free trial.',
		'h1'          => 'Personalisation Hub vs Broadsign for in-store retail media',
		'opening'     => array(
			'Personalisation Hub lets a retailer run its own retail media network, white-labelled under its own brand and self-hosted in its own AWS account.',
			'Advertisers book campaigns themselves through self-service, and closed-loop measurement matches every exposure to the retailer\'s own sales data.',
			'Broadsign is a digital signage and out-of-home advertising platform, hosted by Broadsign, that sells screens programmatically through its own SSP.',
		),
		'opening_bs_src' => array( '/security-statement/', '/global-programmatic-ssp/', '/' ),
		'category'    => array(
			'text'   => 'Broadsign describes itself as a platform for managing and monetising out-of-home media, and has an in-store platform for retailers; Personalisation Hub is built for the store, and can personalise to the individual shopper once they check in.',
			'bs_src' => array( '/who-we-are/', '/in-store-retail-platform/' ),
			'ph_src' => array( 'cmp_content() rows "Personalisation at the screen", "Built for"' ),
			'links'  => array( CMP_BS . '/who-we-are/', CMP_BS . '/in-store-retail-platform/' ),
			'read'   => CMP_READ,
		),
		'ph_suits_h2' => 'When Personalisation Hub suits better',
		'ph_suits'    => array(
			array( 'text' => sec_suits(), 'ph_src' => array_merge( sec_src(), array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "What happens to shoppers\' loyalty data?", "Can DSPs see our shopper or loyalty data?")', 'dsp-integration/docs/dsp-integration/api/API.md ("Never included: any visitor data ...; no user object")' ) ) ),
			array( 'text' => 'You want advertisers and shoppers to see your brand, with your name, logo and domain on the platform.', 'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (white-label-retail-media-platform, "Brand it as yours")' ) ),
			array( 'text' => 'You want sales attribution built in, with closed-loop measurement against your own checkout and sales data, store by store and screen by screen.', 'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "How is in-store retail media measured against sales (closed-loop measurement)?")' ) ),
			array( 'text' => 'You want personalised and localised creative at the screen, so each screen plays the version that fits the store, the local conditions or a loyalty member who has checked in.', 'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "Can a programmatic campaign be personalised to the shopper at the screen?")' ) ),
			array( 'text' => 'You want your own campaigns and paid media on one platform, together with store sites, queue management and appointment booking.', 'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "Each screen\'s rotation is split into slots ...")', 'Help Centre: "Why create a mobile site for your stores?", "Enable virtual store queueing", "Enable appointment bookings" (faq/data/articles)' ) ),
		),
		'table_h2'    => 'Side by side',
		'cols'        => array( 'Personalisation Hub', 'Broadsign' ),
		'rows'        => array(
			array(
				'topic'  => SEC_ROW,
				'ph'     => sec_cell() . ' Installed from AWS Marketplace and typically live in about 1 hour 15 minutes, as stated on the AWS Marketplace listing.',
				'ph_src' => array_merge( sec_src(), array( 'snippets/ph-industry-enhancements/llms.php (Key facts: Deployment)', 'snippets/ph-agent-endpoint/install-spec.php (totalInstallTime, "Stated on the listing")' ) ),
				'bs'     => 'Cloud-hosted by Broadsign with leading public cloud providers, and SOC 2 Type 2 compliance for some of its products. Deployment in the retailer\'s own cloud account: Not stated on Broadsign\'s site.',
				'bs_src' => array( '/security-statement/', '/in-store-retail-platform/' ),
				'links'  => array( CMP_BS . '/security-statement/', CMP_BS . '/in-store-retail-platform/' ), // shown in the cell
			),
			array(
				'topic'  => 'Personalisation at the screen',
				'ph'     => 'Advertisers set up localised and personalised versions of a campaign, and the screen plays the one that fits the moment: the store, the local conditions, or a loyalty member who has checked in.',
				'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "Can a programmatic campaign be personalised to the shopper at the screen?")', 'ph-website/README.md (Release 5.0, "Real-time targeting for advertisers")' ),
				'bs'     => 'Rule-based delivery on triggers such as weather and location, and loyalty and point-of-sale data can be connected for campaigns. Content personalised to an individual shopper: Not stated on Broadsign\'s site.',
				'bs_src' => array( '/in-store-retail-platform/', '/retail-digital-signage/' ),
			),
			array(
				'topic'  => 'Built for',
				'ph'     => 'Retailers\' physical stores: one platform for the screens in the store, the mobile store site, queue management and appointment booking.',
				'ph_src' => array( 'Help Centre: "Why create a mobile site for your stores?", "Enable virtual store queueing", "Enable appointment bookings", "Enable digital signage" (faq/data/articles)' ),
				'bs'     => 'Out-of-home media owners and buyers, and retailers\' in-store screens. Broadsign describes itself as a "platform for managing and monetizing OOH media", and has an in-store platform for retailers.',
				'bs_src' => array( '/who-we-are/', '/in-store-retail-platform/' ),
				'links'  => array( CMP_BS . '/who-we-are/', CMP_BS . '/in-store-retail-platform/' ),
				'read'   => CMP_READ,
			),
			array(
				'topic'  => 'Sales attribution',
				'ph'     => 'Built in and first-party. Closed-loop measurement matches every exposure to the retailer\'s own checkout and sales data, store by store and screen by screen, so advertisers see the incremental result.',
				'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, closed-loop measurement and incremental lift answers)' ),
				'bs'     => 'Reach and impressions in its retail platform. Linking exposure to point-of-sale data is available through third-party data partners.',
				'bs_src' => array( '/in-store-retail-platform/', '/measurement-attribution/' ),
			),
			array(
				'topic'  => 'Shopper data privacy',
				'ph'     => 'Shopper and loyalty data never leaves the retailer\'s AWS account. A bid request carries only the slot, the screen\'s location and venue type, the deal and the floor price: there is no user object.',
				'ph_src' => array( 'dsp-integration/docs/dsp-integration/api/API.md ("Never included: any visitor data ...; no user object")', 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "What happens to shoppers\' loyalty data?", "Can DSPs see our shopper or loyalty data?")' ),
				'bs'     => 'Not stated on Broadsign\'s site.',
				'bs_src' => array( '/global-programmatic-ssp/' ),
			),
			array(
				'topic'  => 'White label',
				'ph'     => 'Yes. The platform carries your name, logo and domain, so advertisers and shoppers see your retail media network, not ours.',
				'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (white-label-retail-media-platform, "Brand it as yours")', 'snippets/ph-agent-endpoint/faq-data.php (page 3266)' ),
				'bs'     => 'Not stated on Broadsign\'s site. Its pages say retailers own their media relationships and pricing.',
				'bs_src' => array( '/llms.txt', '/in-store-retail-platform/', '/retail-digital-signage/', '/broadsign-platform/', '/plans/' ),
			),
			array(
				'topic'  => 'Advertiser self-service',
				'ph'     => 'Brands and suppliers sign in, choose stores, screens and dates, upload their creative and book campaigns themselves, targeting only with the criteria the retailer offers.',
				'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "How do brands and suppliers buy screen time in our stores?", "How do retailers sell in-store screen advertising to brands?")' ),
				'bs'     => 'Buyers can find inventory and book direct deals from their DSP with a booking tool that is in pilot. A retailer-branded advertiser portal: Not stated on Broadsign\'s site.',
				'bs_src' => array( '/broadsign-in-advance/', '/llms.txt' ),
			),
			array(
				'topic'  => 'Approvals',
				'ph'     => 'Nothing plays until the retailer approves it. A winning programmatic bid can only play a creative the retailer has already approved.',
				'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "How do retailers sell in-store screen advertising to brands?")', 'dsp-integration/docs/dsp-integration/api/API.md (bid.crid: an approved creative)' ),
				'bs'     => 'The media owner approves programmatic ads, with controls over each deal and creative, and an optional two-person rule for promoting media.',
				'bs_src' => array( '/broadsign-platform/', '/global-programmatic-ssp/', '/security-statement/' ),
			),
			array(
				'topic'  => 'Ways to sell slots',
				'ph'     => 'Each screen\'s rotation is split into slots. The retailer keeps some for its own campaigns and sells the rest as direct deals, programmatic guaranteed deals through a DSP, or open auction to maximise yield on remaining slots.',
				'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "How do retailers sell in-store screen advertising to brands?")' ),
				'bs'     => 'By location, share of voice, impressions or budget, including guaranteed bookings, with programmatic sales through its own SSP.',
				'bs_src' => array( '/retail-digital-signage/', '/ad-server/', '/global-programmatic-ssp/' ),
			),
			array(
				'topic'  => 'How DSPs connect',
				'ph'     => 'Built in. The platform sends OpenRTB 2.6 bid requests, with the DOOH object, to each DSP the retailer connects. The retailer is the seller of record for its screens, with its own sellers.json on its own domain, and invites named buyers to its own deals.',
				'ph_src' => array( 'dsp-integration/docs/dsp-integration/api/API.md ("OpenRTB: what we send and accept", "sellers.json", deals for invited seats)', 'dsp-integration/docs/dsp-integration/REQUIREMENTS.md (Exchange settings: seller of record; "DSP setup: what the retailer supplies per DSP")', 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "Can in-store screens be sold programmatically through DSPs?")' ),
				'bs'     => 'Through Broadsign\'s own SSP, which is connected to more than 55 DSPs.',
				'bs_src' => array( '/global-programmatic-ssp/' ),
			),
			array(
				'topic'  => 'Free trial',
				'ph'     => 'Yes. A 30-day free trial on AWS Marketplace, in your own AWS account, and you can cancel any time.',
				'ph_src' => array( 'Help Centre: "Is there a free trial?" (faq/data/articles/faq-art-free-trial.json)', 'snippets/ph-industry-enhancements/llms.php (Pricing and trial)' ),
				'bs'     => 'Not stated on Broadsign\'s site.',
				'bs_src' => array( '/plans/', '/broadsign-platform/' ),
			),
			array(
				'topic'  => 'Pricing and billing',
				'ph'     => 'Prices are published on the AWS Marketplace listing, and the platform is billed through your AWS bill.',
				'ph_src' => array( 'Help Centre: "Is there a free trial?" ("Current pricing and billing dimensions are on the AWS Marketplace listing")', 'snippets/ph-agent-endpoint/install-spec.php (pricing model: billed through AWS Marketplace)' ),
				'bs'     => 'Plans are Standard, Professional and Enterprise, with no prices shown, and the pages invite you to request a quote.',
				'bs_src' => array( '/plans/' ),
			),
		),
		'suits_h2'    => 'When Broadsign may suit better',
		'suits'       => array(
			array( 'text' => 'Your screen network already uses Broadsign\'s software, and you want to keep it.', 'bs_src' => array( '/plans/', '/global-programmatic-ssp/' ) ),
			array( 'text' => sec_vendor_suits(), 'bs_src' => array( '/security-statement/', '/in-store-retail-platform/' ) ),
			array( 'text' => 'You sell static and digital out-of-home across many venue types, not only your own stores.', 'bs_src' => array( '/ad-server/', '/retail-digital-signage/' ) ),
			array(
				'text'   => 'You want a platform that retailers use for in-store networks: JB Hi-Fi is deploying it to build and scale its network, which spans over 200 stores.',
				'bs_src' => array( '/blog/broadsign-partners-with-jb-hi-fi-to-accelerate-retail-media-network/' ),
				'links'  => array( CMP_BS . '/blog/broadsign-partners-with-jb-hi-fi-to-accelerate-retail-media-network/' ),
				'read'   => CMP_READ,
			),
		),
		'three_way'   => array(
			'Published customer projects' => array(
				'text'  => 'Its site names JB Hi-Fi as a retailer deploying its platform to build and scale its in-store retail media network, which spans over 200 stores, and publishes campaign results for programmatic out-of-home advertising.',
				'links' => array( CMP_BS . '/blog/broadsign-partners-with-jb-hi-fi-to-accelerate-retail-media-network/', CMP_BS . '/case-studies/' ),
				'read'  => CMP_READ,
			),
		),
		'faq_h2'      => 'Questions',
		'faq'         => array(
			array(
				'What is the difference between Personalisation Hub and Broadsign?',
				'Personalisation Hub is retail media software that a retailer runs in its own AWS account, under its own brand, with advertiser self-service. Broadsign is a digital signage and out-of-home advertising platform hosted by Broadsign, selling screens programmatically through its own SSP. Personalisation Hub also plays the personalised version of each campaign that fits the moment at the screen, and measures every exposure against the retailer\'s own sales in a closed loop.',
			),
			array(
				'Is Personalisation Hub an alternative to Broadsign for in-store retail media?',
				'Yes. Personalisation Hub is an alternative for retailers that want to run their own in-store retail media network: self-hosted in their own AWS account, white-labelled with their own name, logo and domain, and selling slots through direct deals, programmatic guaranteed deals and open auction. You can start with the 30-day free trial on AWS Marketplace.',
			),
			array(
				'Do DSPs see shopper data on Personalisation Hub?',
				'No. A bid request carries the slot, the screen\'s location and venue type, the deal and the floor price, and nothing about your shoppers. Your audiences and targeting rules stay inside your own AWS account, and the screen decides which approved campaign plays.',
			),
			array(
				'Why does self-hosting matter for retail media?',
				'Because your shopper data is what makes your screens worth buying, and self-hosting keeps it yours. Personalisation Hub runs in your own AWS account, so audiences are built from your CDP, CRM and loyalty data inside your own cloud, advertisers see results rather than the raw data, and bid requests to DSPs carry nothing about your shoppers.',
			),
			array(
				'Can Personalisation Hub run on my existing screens?',
				'Yes. Its player is a progressive web app that runs on any digital signage hardware, such as a signage stick plugged into a screen you already have, or kiosk devices managed through your device management (MDM) solution. You register each screen to a store and a display type, and it plays that display type\'s playlist and your campaigns.',
			),
			array(
				'Can I try Personalisation Hub before I buy?',
				'Yes. Start a 30-day free trial on AWS Marketplace and run it in one store, in your own AWS account. After the trial it is added to your AWS bill, and you can cancel the subscription at any time if you decide not to continue.',
			),
		),
		'faq_src'     => array(
			'Why does self-hosting matter for retail media?' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "What happens to shoppers\' loyalty data?", "Can DSPs see our shopper or loyalty data?"; first steps, "Connect your first-party data")' ),
			'Can Personalisation Hub run on my existing screens?' => array( 'Help Centre: "How displays and devices work in Personalisation Hub" and "Enable digital signage" (faq/data/articles/faq-art-51000290789.json, faq-art-51000491524.json)' ),
		),
		'cta'         => array( 'Try Free with AWS', CMP_TRIAL ),
		'llms'        => 'how Personalisation Hub and Broadsign compare for in-store retail media: when Personalisation Hub suits better, side by side (security and hosting, personalisation at the screen, what each is built for, sales attribution, shopper data privacy, white label, advertiser self-service, approvals, ways to sell slots, how DSPs connect, free trial, pricing and billing), when Broadsign may suit better, and six questions.',
	);
}

/**
 * The onQ Digital page's text, /onq-digital-alternative/ (16 Dec 2026, ticket 0vOCmpLtu9QR53amxrhZ), the same shape as cmp_content()
 * with the competitor's side under 'vs' / 'vs_src' (paths on onqdigitalgroup.com.au). Every onQ statement is one of the facts listed
 * in the ticket, read by Rob from onQ's own pages on 16 Dec 2026 and quoted as given, or "Not stated on onQ's site" where the ticket
 * says so; nothing else about onQ is said. onQ's site could not be reached from the build session (CONNECT 403), so nothing was
 * added from it. Every PH statement is one already verified on /broadsign-alternative/ (cmp_content()) or in industry-faq.php.
 * Rules (tests/comparison.test.php): no vendor other than onQ Digital and Personalisation Hub, no client, prospect, DSP or SSP partner
 * named; "personalisation" with an S; no city or country in PH's own lines (onQ's "Australian-owned and Melbourne-based" is onQ's own
 * claim, in the "When onQ Digital may suit better" list only); media revenue first, the joint incremental sales opportunity second.
 */
function cmp_onq_content() {
	$base = cmp_content();
	$phRow = function ( $topic ) use ( $base ) {
		foreach ( $base['rows'] as $r ) {
			if ( $topic === $r['topic'] ) {
				return $r;
			}
		}
		return array( 'ph' => '', 'ph_src' => array() );
	};
	$faq_ld = 'snippets/ph-industry-enhancements/industry-faq.php';
	return array(
		'title'       => 'Personalisation Hub vs onQ Digital for in-store retail media',
		'meta'        => 'Personalisation Hub and onQ Digital compared for in-store retail media: personalisation at the screen, sales attribution, security and hosting, white label, advertiser self-service, DSPs, audience analytics, hardware, pricing and free trial.',
		'h1'          => 'Personalisation Hub vs onQ Digital for in-store retail media',
		'opening'     => array(
			'Personalisation Hub lets a retailer run its own retail media network, white-labelled under its own brand and self-hosted in its own AWS account.',
			'Advertisers book campaigns themselves through self-service, each screen plays the personalised version that fits the moment, and closed-loop measurement matches every exposure to the retailer\'s own sales data.',
			'onQ Digital is a supplier of screens and installation, with a cloud CMS and a programmatic SSP.',
		),
		'opening_vs_src' => array( '/', '/services/build', '/services/retail-media-cms', '/digital-signage-software' ),
		'category'    => array(
			'text'   => 'onQ Digital supplies, fabricates and installs digital signage hardware, with its own CMS, and describes itself as "a vertically integrated retail media infrastructure company"; Personalisation Hub is software that runs on the screens a retailer already has.',
			'vs_src' => array( '/services/build', '/' ),
			'ph_src' => $base['faq_src']['Can Personalisation Hub run on my existing screens?'],
			'links'  => array( CMP_ONQ_WWW . '/services/build', CMP_ONQ_WWW . '/' ),
			'read'   => CMP_READ,
		),
		'ph_suits_h2' => 'When Personalisation Hub suits better',
		'ph_suits'    => array(
			$base['ph_suits'][0],
			$base['ph_suits'][1],
			$base['ph_suits'][2],
			array( 'text' => 'You want personalised creative at the screen, so each screen plays the version that fits the store, the local conditions or a loyalty member who has checked in, and personalised offers drive incremental sales for you and the brands that fund them.', 'ph_src' => array( $faq_ld . ' (retail-media, "Can a programmatic campaign be personalised to the shopper at the screen?", "Is retail media only about selling ad space?")' ) ),
			array( 'text' => 'You want to keep the screens you already have, or choose your own hardware: the player is a progressive web app that runs on any digital signage hardware.', 'ph_src' => array( 'Help Centre: "How displays and devices work in Personalisation Hub" and "Enable digital signage" (faq/data/articles/faq-art-51000290789.json, faq-art-51000491524.json)', 'cmp_content() faq "Can Personalisation Hub run on my existing screens?"' ) ),
		),
		'table_h2'    => 'Side by side',
		'cols'        => array( 'Personalisation Hub', 'onQ Digital' ),
		'rows'        => array(
			array(
				'topic'  => SEC_ROW,
				'ph'     => $phRow( SEC_ROW )['ph'] . ' Shopper and loyalty data never leaves that account, and bid requests to DSPs carry nothing about your shoppers.',
				'ph_src' => array_merge( $phRow( SEC_ROW )['ph_src'], $phRow( 'Shopper data privacy' )['ph_src'] ),
				'vs'     => 'onQ CMS is "a cloud-based digital signage platform", and onQ describes itself as ISO 27001 certified. Whose cloud it runs in, and who owns the shopper data: Not stated on onQ\'s site.',
				'vs_src' => array( '/services/retail-media-cms', '/products/e-paper-displays' ),
				'links'  => array( CMP_ONQ_WWW . '/services/retail-media-cms', CMP_ONQ_WWW . '/products/e-paper-displays' ),
			),
			array(
				'topic'  => 'Personalisation at the screen',
				'ph'     => $phRow( 'Personalisation at the screen' )['ph'],
				'ph_src' => $phRow( 'Personalisation at the screen' )['ph_src'],
				'vs'     => 'onQ CMS adjusts content "based on time, audience patterns, demand signals, or campaign triggers".',
				'vs_src' => array( '/services/retail-media-cms' ),
			),
			array(
				'topic'  => 'Sales attribution',
				'ph'     => $phRow( 'Sales attribution' )['ph'],
				'ph_src' => $phRow( 'Sales attribution' )['ph_src'],
				'vs'     => 'A full-funnel view of campaigns "from bookings and scheduling through to impressions, delivery, proof-of-play, and ROI/ROAS". Closed-loop measurement against the retailer\'s own sales: Not stated on onQ\'s site.',
				'vs_src' => array( '/digital-signage-software' ),
			),
			array(
				'topic'  => 'White label',
				'ph'     => $phRow( 'White label' )['ph'],
				'ph_src' => $phRow( 'White label' )['ph_src'],
				'vs'     => 'Not stated on onQ\'s site.',
				'vs_src' => array( '/', '/services/retail-media-cms', '/digital-signage-software' ),
			),
			array(
				'topic'  => 'Advertiser self-service',
				'ph'     => $phRow( 'Advertiser self-service' )['ph'],
				'ph_src' => $phRow( 'Advertiser self-service' )['ph_src'],
				'vs'     => 'onQ offers "self-service access for advertisers who want direct control".',
				'vs_src' => array( '/digital-signage-software' ),
			),
			array(
				'topic'  => 'How DSPs connect',
				'ph'     => $phRow( 'How DSPs connect' )['ph'],
				'ph_src' => $phRow( 'How DSPs connect' )['ph_src'],
				'vs'     => 'Through onQ\'s own SSP, which connects to "over 35 demand-side platforms".',
				'vs_src' => array( '/digital-signage-software' ),
			),
			array(
				'topic'  => 'Audience analytics',
				'ph'     => 'Optional computer vision runs on the display\'s own device at the edge, uses only anonymous audience attributes such as age and gender, and stores no images of shoppers.',
				'ph_src' => array( $faq_ld . ' (retail-media, "How do computer vision and edge AI improve in-store retail media results?")' ),
				'vs'     => 'onQ uses Bluetooth proximity data and camera vision analytics.',
				'vs_src' => array( '/digital-signage-software' ),
			),
			array(
				'topic'  => 'Hardware and installation',
				'ph'     => 'Runs on the screens you already have: its player is a progressive web app that runs on any digital signage hardware, such as a signage stick plugged into an existing screen, or kiosk devices managed through your device management (MDM) solution.',
				'ph_src' => $base['faq_src']['Can Personalisation Hub run on my existing screens?'],
				'vs'     => 'onQ supplies LCD, LED, transparent LED, kiosks and outdoor displays, with fabrication and nationwide installation.',
				'vs_src' => array( '/', '/services/build' ),
			),
			array(
				'topic'  => 'Published customer projects',
				'ph'     => 'None published on this site as of 2 January 2027. The software is listed on AWS Marketplace with a 30-day free trial, so you can run it in one store, in your own AWS account, first.',
				'ph_src' => array_merge( $phRow( 'Free trial' )['ph_src'], array( 'cmp_content() faq "Can I try Personalisation Hub before I buy?"', 'personalisationhub.com, read ' . CMP_READ . ': no customer project or case study page' ) ),
				'vs'     => 'onQ\'s case studies page listed 72 projects on 2 January 2027, described as "digital signage and LED display installations". Most are for one store, showroom or venue. The projects name two retail media networks: Hammer Media for Bunnings (300 screens across 150 warehouses) and Amplify for David Jones. Advertising revenue or campaign results from these projects: Not stated on onQ\'s site.',
				'vs_src' => array( '/case-studies', '/project/bunnings-digital-signage', '/project/david-jones-qeii-elizabeth-street-sydney' ),
				'links'  => array( CMP_ONQ_WWW . '/case-studies', CMP_ONQ_WWW . '/project/bunnings-digital-signage', CMP_ONQ_WWW . '/project/david-jones-qeii-elizabeth-street-sydney' ),
				'read'   => CMP_READ,
			),
			array(
				'topic'  => 'Pricing and billing',
				'ph'     => $phRow( 'Pricing and billing' )['ph'],
				'ph_src' => $phRow( 'Pricing and billing' )['ph_src'],
				'vs'     => 'Not stated on onQ\'s site.',
				'vs_src' => array( '/', '/services/retail-media-cms', '/digital-signage-software' ),
			),
			array(
				'topic'  => 'Free trial',
				'ph'     => $phRow( 'Free trial' )['ph'],
				'ph_src' => $phRow( 'Free trial' )['ph_src'],
				'vs'     => 'Not stated on onQ\'s site.',
				'vs_src' => array( '/', '/services/retail-media-cms', '/digital-signage-software' ),
			),
		),
		'suits_h2'    => 'When onQ Digital may suit better',
		'suits'       => array(
			array( 'text' => 'You want one supplier for screens, fabrication, installation and field support.', 'vs_src' => array( '/', '/services/build' ) ),
			array( 'text' => sec_vendor_suits(), 'vs_src' => array( '/services/retail-media-cms' ) ),
			array( 'text' => 'You want managed in-store audio alongside your screens, or a supplier based in Australia with local field coverage: onQ describes itself as Australian-owned and Melbourne-based.', 'vs_src' => array( '/' ) ),
			array(
				'text'   => 'You want a supplier that has delivered a national screen rollout: onQ publishes its rollout for Bunnings, 300 screens across 150 warehouses, and its installation at one David Jones store.',
				'vs_src' => array( '/project/bunnings-digital-signage', '/project/david-jones-qeii-elizabeth-street-sydney' ),
				'links'  => array( CMP_ONQ_WWW . '/project/bunnings-digital-signage', CMP_ONQ_WWW . '/project/david-jones-qeii-elizabeth-street-sydney' ),
				'read'   => CMP_READ,
			),
		),
		'three_way'   => array(
			'Built for' => array(
				'text'  => 'Screen networks "across retail, automotive, corporate, and public sector environments", with screen hardware, content management, in-store audio and programmatic monetisation from one supplier.',
				'links' => array( CMP_ONQ_WWW . '/' ),
				'read'  => CMP_READ,
			),
		),
		'faq_h2'      => 'Questions',
		'faq'         => array(
			array(
				'What is the difference between Personalisation Hub and onQ Digital?',
				'Personalisation Hub is retail media software that a retailer runs in its own AWS account, under its own brand, with advertiser self-service. onQ Digital supplies screens and installation, with a cloud CMS and its own programmatic SSP. Personalisation Hub also plays the personalised version of each campaign that fits the moment at the screen, and measures every exposure against the retailer\'s own sales in a closed loop.',
			),
			array(
				'Is there an alternative to onQ CMS for retail media?',
				'Yes. Personalisation Hub is an alternative for retailers that want to run their own in-store retail media network: self-hosted in their own AWS account, white-labelled with their own name, logo and domain, with advertiser self-service and closed-loop sales measurement built in. It runs on the screens you already have, and you can start with the 30-day free trial on AWS Marketplace.',
			),
			array(
				'Can I run retail media on my existing screens without replacing hardware?',
				'Yes. Personalisation Hub\'s player is a progressive web app that runs on any digital signage hardware, such as a signage stick plugged into a screen you already have, or kiosk devices managed through your device management (MDM) solution. You register each screen to a store and a display type, and it plays that display type\'s playlist and your campaigns.',
			),
			$base['faq'][3],
			array(
				'Does Personalisation Hub include sales attribution?',
				'Yes. Closed-loop measurement is built in: every exposure is matched to the retailer\'s own checkout and sales data, store by store and screen by screen, so advertisers see the incremental result rather than a count of plays. Beyond media revenue, personalised offers shown at the moment of decision drive incremental sales for you and the brands that fund them.',
			),
			array(
				'Which is better for a retailer launching its own retail media network?',
				'Personalisation Hub suits a retailer that wants to own its network: run it in its own AWS account under its own brand, sell slots to advertisers through self-service and DSPs, and prove every campaign against its own sales. That media revenue comes first, and personalised offers then add incremental sales shared with the brands that fund them. onQ Digital may suit a retailer that wants one supplier for screens and installation.',
			),
		),
		'faq_src'     => array(
			'Is there an alternative to onQ CMS for retail media?' => array( 'cmp_content() faq "Is Personalisation Hub an alternative to Broadsign for in-store retail media?"', 'Help Centre: "How displays and devices work in Personalisation Hub"' ),
			'Can I run retail media on my existing screens without replacing hardware?' => $base['faq_src']['Can Personalisation Hub run on my existing screens?'],
			'Why does self-hosting matter for retail media?' => $base['faq_src']['Why does self-hosting matter for retail media?'],
			'Does Personalisation Hub include sales attribution?' => array( $faq_ld . ' (retail-media, closed-loop measurement; "Is retail media only about selling ad space?"; "How do personalised in-store offers increase sales for retailers and brands?")' ),
			'Which is better for a retailer launching its own retail media network?' => array( $faq_ld . ' (retail-media, "How do retailers sell in-store screen advertising to brands?", closed-loop measurement, "Is retail media only about selling ad space?")', 'ph-website/README.md ("The bigger joint opportunity on the three retail media pages")' ),
		),
		'cta'         => array( 'Try Free with AWS', CMP_TRIAL ),
		'llms'        => 'how Personalisation Hub and onQ Digital compare for in-store retail media: when Personalisation Hub suits better, side by side (personalisation at the screen, sales attribution, security and hosting, white label, advertiser self-service, how DSPs connect, audience analytics, hardware and installation, published customer projects, pricing and billing, free trial), when onQ Digital may suit better, and six questions.',
	);
}

/**
 * The Fusion Signage page's text, /fusion-signage-alternative/ (16 Dec 2026, ticket frq5ya8Ktd702T5BArS9), the same shape as
 * cmp_onq_content() with the competitor's side under 'vs' / 'vs_src' (paths on fusionsignage.com.au). Every Fusion Signage statement is
 * one of the facts listed in the ticket, read by Rob from Fusion Signage's own pages on 15 and 16 Dec 2026 and quoted as given, or
 * "Not stated on Fusion Signage's site" where the ticket says so; nothing else about Fusion Signage is said (no dollar prices, no client,
 * screen or player maker or integration named: its hardware list is "common media players and smart screens", as the ticket says).
 * fusionsignage.com.au could not be reached from the build session (CONNECT 403), so nothing was added from it. Every PH statement is
 * one already verified on /broadsign-alternative/ (cmp_content()), /onq-digital-alternative/ (cmp_onq_content()) or in industry-faq.php.
 * Angle: Fusion Signage is a signage CMS for scheduling store content; Personalisation Hub runs a retail media network. Media revenue
 * first, the joint incremental sales opportunity the clear second layer. Rules (tests/comparison.test.php): no vendor other than Fusion
 * Signage and Personalisation Hub named; "personalisation" with an S; no city or country in PH's own lines ("Australia" only in Fusion
 * Signage's own claim, in "When Fusion Signage may suit better").
 */
function cmp_fusion_content() {
	$base  = cmp_content();
	$onq   = cmp_onq_content();
	$find  = function ( $rows, $topic ) {
		foreach ( $rows as $r ) {
			if ( $topic === $r['topic'] ) {
				return $r;
			}
		}
		return array( 'ph' => '', 'ph_src' => array() );
	};
	$bs    = function ( $topic ) use ( $base, $find ) {
		return $find( $base['rows'], $topic );
	};
	$oq    = function ( $topic ) use ( $onq, $find ) {
		return $find( $onq['rows'], $topic );
	};
	$faq_ld = 'snippets/ph-industry-enhancements/industry-faq.php';
	$ns     = 'Not stated on Fusion Signage\'s site.';
	return array(
		'title'       => 'Personalisation Hub vs Fusion Signage for in-store retail media',
		'meta'        => 'Personalisation Hub and Fusion Signage compared for in-store retail media: personalisation at the screen, advertiser self-service, programmatic demand, sales attribution, security and hosting, white label, AI and audience analytics, hardware, pricing and free trial.',
		'h1'          => 'Personalisation Hub vs Fusion Signage for in-store retail media',
		'opening'     => array(
			$onq['opening'][0],
			$onq['opening'][1],
			'Fusion Signage is a cloud-based digital signage CMS for designing, scheduling and managing content across screens.',
		),
		'opening_vs_src' => array( '/', '/features' ),
		'ph_suits_h2' => 'When Personalisation Hub suits better',
		'ph_suits'    => array(
			$base['ph_suits'][0],
			array( 'text' => 'You want to sell your screen inventory to brands as your own retail media network, keeping some slots for your own campaigns and selling the rest as direct deals, programmatic guaranteed deals through a DSP, or open auction.', 'ph_src' => $bs( 'Ways to sell slots' )['ph_src'] ),
			array( 'text' => 'You want advertisers to book campaigns themselves through self-service under your brand, with your name, logo and domain on the platform.', 'ph_src' => array_merge( $bs( 'Advertiser self-service' )['ph_src'], $base['ph_suits'][1]['ph_src'] ) ),
			$onq['ph_suits'][3],
			$base['ph_suits'][2],
		),
		'table_h2'    => 'Side by side',
		'cols'        => array( 'Personalisation Hub', 'Fusion Signage' ),
		'rows'        => array(
			array(
				'topic'  => SEC_ROW,
				'ph'     => $oq( SEC_ROW )['ph'],
				'ph_src' => $oq( SEC_ROW )['ph_src'],
				'vs'     => 'Cloud-based: "access your account from anywhere, anytime". It lists SOC 2 Type II and ISO 27001. Hosting provider and who owns the shopper data: ' . $ns,
				'vs_src' => array( '/features', '/' ),
				'links'  => array( CMP_FUSION . '/features', CMP_FUSION . '/' ),
			),
			array(
				'topic'  => 'Personalisation at the screen',
				'ph'     => $bs( 'Personalisation at the screen' )['ph'],
				'ph_src' => $bs( 'Personalisation at the screen' )['ph_src'],
				'vs'     => 'Scheduling and dayparting, which "updates content based on the time of day". Audience-based personalisation: ' . $ns,
				'vs_src' => array( '/features' ),
			),
			array(
				'topic'  => 'Retail media and advertiser self-service',
				'ph'     => $bs( 'Advertiser self-service' )['ph'],
				'ph_src' => $bs( 'Advertiser self-service' )['ph_src'],
				'vs'     => $ns,
				'vs_src' => array( '/', '/features', '/solutions/retail' ),
			),
			array(
				'topic'  => 'Programmatic demand',
				'ph'     => $bs( 'How DSPs connect' )['ph'],
				'ph_src' => $bs( 'How DSPs connect' )['ph_src'],
				'vs'     => $ns,
				'vs_src' => array( '/', '/features', '/solutions/retail' ),
			),
			array(
				'topic'  => 'Sales attribution',
				'ph'     => $bs( 'Sales attribution' )['ph'],
				'ph_src' => $bs( 'Sales attribution' )['ph_src'],
				'vs'     => $ns . ' Reports are included in its Pro tier, and it lists BI and POS integrations.',
				'vs_src' => array( '/', '/features' ),
			),
			array(
				'topic'  => 'White label',
				'ph'     => $bs( 'White label' )['ph'],
				'ph_src' => $bs( 'White label' )['ph_src'],
				'vs'     => $ns,
				'vs_src' => array( '/', '/features', '/solutions/retail' ),
			),
			array(
				'topic'  => 'AI and audience analytics',
				'ph'     => $oq( 'Audience analytics' )['ph'],
				'ph_src' => $oq( 'Audience analytics' )['ph_src'],
				'vs'     => $ns,
				'vs_src' => array( '/solutions/retail' ),
			),
			array(
				'topic'  => 'Hardware',
				'ph'     => $oq( 'Hardware and installation' )['ph'],
				'ph_src' => $oq( 'Hardware and installation' )['ph_src'],
				'vs'     => 'Hardware-agnostic: "Use a screen you already have". Runs on common media players and smart screens.',
				'vs_src' => array( '/features' ),
			),
			array(
				'topic'  => 'Pricing and billing',
				'ph'     => $bs( 'Pricing and billing' )['ph'],
				'ph_src' => $bs( 'Pricing and billing' )['ph_src'],
				'vs'     => 'Licences are "generally per screen or media player", with prices listed on its site.',
				'vs_src' => array( '/' ),
			),
			array(
				'topic'  => 'Free trial',
				'ph'     => $bs( 'Free trial' )['ph'],
				'ph_src' => $bs( 'Free trial' )['ph_src'],
				'vs'     => 'A 21-day free trial, with no credit card required.',
				'vs_src' => array( '/solutions/retail' ),
			),
		),
		'suits_h2'    => 'When Fusion Signage may suit better',
		'suits'       => array(
			array( 'text' => 'You only need to schedule your own store content, with no advertising sales.', 'vs_src' => array( '/features' ) ),
			array( 'text' => sec_vendor_suits(), 'vs_src' => array( '/features' ) ),
			array( 'text' => 'You want a simple self-serve signage CMS with published per-screen pricing, or a supplier with local support in Australia: Fusion Signage describes itself as Australian.', 'vs_src' => array( '/' ) ),
		),
		'faq_h2'      => 'Questions',
		'faq'         => array(
			array(
				'What is the difference between Personalisation Hub and Fusion Signage?',
				'Personalisation Hub is retail media software that a retailer runs in its own AWS account, under its own brand, with advertiser self-service. Fusion Signage is a cloud-based digital signage CMS for designing, scheduling and managing content across screens. Personalisation Hub also plays the personalised version of each campaign that fits the moment at the screen, and measures every exposure against the retailer\'s own sales in a closed loop.',
			),
			array(
				'Is there an alternative to Fusion Signage for retail media?',
				$onq['faq'][1][1],
			),
			array(
				'Can I sell ads on my store screens with a digital signage CMS?',
				'Yes. With Personalisation Hub, each screen\'s rotation is split into slots: you keep some for your own campaigns and sell the rest as direct deals, programmatic guaranteed deals through a DSP, or open auction. Brands and suppliers sign in, choose stores, screens and dates, upload their creative and book campaigns themselves, and nothing plays until you approve it.',
			),
			array(
				'Can I keep my existing screens?',
				$onq['faq'][2][1],
			),
			$onq['faq'][4],
			array(
				'Which is better for a retailer launching its own retail media network?',
				'Personalisation Hub suits a retailer that wants to own its network: run it in its own AWS account under its own brand, sell slots to advertisers through self-service and DSPs, and prove every campaign against its own sales. That media revenue comes first, and personalised offers then add incremental sales shared with the brands that fund them. Fusion Signage may suit a retailer that only needs to schedule its own store content.',
			),
		),
		'faq_src'     => array(
			'Is there an alternative to Fusion Signage for retail media?' => $onq['faq_src']['Is there an alternative to onQ CMS for retail media?'],
			'Can I sell ads on my store screens with a digital signage CMS?' => array( $faq_ld . ' (retail-media, "How do retailers sell in-store screen advertising to brands?", "How do brands and suppliers buy screen time in our stores?")', 'cmp_content() rows "Ways to sell slots", "Advertiser self-service", "Approvals"' ),
			'Can I keep my existing screens?' => $onq['faq_src']['Can I run retail media on my existing screens without replacing hardware?'],
			'Does Personalisation Hub include sales attribution?' => $onq['faq_src']['Does Personalisation Hub include sales attribution?'],
			'Which is better for a retailer launching its own retail media network?' => $onq['faq_src']['Which is better for a retailer launching its own retail media network?'],
		),
		'cta'         => array( 'Try Free with AWS', CMP_TRIAL ),
		'llms'        => 'how Personalisation Hub and Fusion Signage compare for in-store retail media: when Personalisation Hub suits better, side by side (personalisation at the screen, retail media and advertiser self-service, programmatic demand, sales attribution, security and hosting, white label, AI and audience analytics, hardware, pricing and billing, free trial), when Fusion Signage may suit better, and six questions.',
	);
}

/**
 * The Engagis page's text, /engagis-alternative/ (16 Dec 2026, ticket reep4SA9HAgo7TDEqigX), the same shape as cmp_onq_content() with
 * the competitor's side under 'vs' / 'vs_src'. Every Engagis statement is one of the facts listed in the ticket, read by Rob on
 * engagis.com on 16 Dec 2026 and quoted as given, or "Not stated on Engagis's site" where the ticket says so; nothing else about Engagis
 * is said (no client, figure or product name other than its own Impress Plus). engagis.com could not be reached from the build session
 * (CONNECT 403), so its sources are kept as the ticket names the pages ('vs_src': the Media Management & Content Services page, the
 * In-Store Retail Media Screens guide, the site navigation), not as guessed URLs. Every PH statement is one already verified on
 * /broadsign-alternative/ (cmp_content()) or /onq-digital-alternative/ (cmp_onq_content()), or built only from those sentences.
 * Angle: Engagis is a managed signage service on its own platform; Personalisation Hub is software a retailer runs itself to operate its
 * own retail media network. Media revenue first, the joint incremental sales opportunity the clear second layer. Rules
 * (tests/comparison.test.php): no vendor other than Engagis and Personalisation Hub named; "personalisation" with an S; no city or
 * country in PH's own lines.
 */
function cmp_engagis_content() {
	$base  = cmp_content();
	$onq   = cmp_onq_content();
	$find  = function ( $rows, $topic ) {
		foreach ( $rows as $r ) {
			if ( $topic === $r['topic'] ) {
				return $r;
			}
		}
		return array( 'ph' => '', 'ph_src' => array() );
	};
	$bs    = function ( $topic ) use ( $base, $find ) {
		return $find( $base['rows'], $topic );
	};
	$oq    = function ( $topic ) use ( $onq, $find ) {
		return $find( $onq['rows'], $topic );
	};
	$faq_ld = 'snippets/ph-industry-enhancements/industry-faq.php';
	$ns     = 'Not stated on Engagis\'s site.';
	$mm     = 'Media Management & Content Services page';
	$guide  = 'In-Store Retail Media Screens guide';
	$nav    = 'site navigation';
	$all    = array( $mm, $guide, $nav );
	return array(
		'title'       => 'Personalisation Hub vs Engagis for in-store retail media',
		'meta'        => 'Personalisation Hub and Engagis compared for in-store retail media: personalisation at the screen, advertiser self-service, programmatic demand, sales attribution, security and hosting, white label, how the network is run, platform, hardware and installation, pricing and free trial.',
		'h1'          => 'Personalisation Hub vs Engagis for in-store retail media',
		'opening'     => array(
			$onq['opening'][0],
			$onq['opening'][1],
			'Engagis provides managed digital signage and audiovisual services on its own Impress Plus platform.',
		),
		'opening_vs_src' => array( $mm, $nav ),
		'ph_suits_h2' => 'When Personalisation Hub suits better',
		'ph_suits'    => array(
			$base['ph_suits'][0],
			array( 'text' => 'You want to run your retail media network yourself, in your own cloud: advertisers book campaigns themselves through self-service under your brand, with your name, logo and domain on the platform, and nothing plays until you approve it.', 'ph_src' => array_merge( $bs( 'Advertiser self-service' )['ph_src'], $base['ph_suits'][1]['ph_src'], $bs( 'Approvals' )['ph_src'] ) ),
			array( 'text' => 'You want programmatic demand alongside your direct deals: keep some slots for your own campaigns and sell the rest as direct deals, programmatic guaranteed deals through a DSP, or open auction.', 'ph_src' => array_merge( $bs( 'Ways to sell slots' )['ph_src'], $bs( 'How DSPs connect' )['ph_src'] ) ),
			$base['ph_suits'][2],
			array( 'text' => 'You want to keep the screens you already have and choose your own installer: the player is a progressive web app that runs on any digital signage hardware.', 'ph_src' => $onq['ph_suits'][4]['ph_src'] ),
		),
		'table_h2'    => 'Side by side',
		'cols'        => array( 'Personalisation Hub', 'Engagis' ),
		'rows'        => array(
			array(
				'topic'  => SEC_ROW,
				'ph'     => $oq( SEC_ROW )['ph'],
				'ph_src' => $oq( SEC_ROW )['ph_src'],
				'vs'     => 'Engagis says it is ISO 27001 certified and that every Impress Plus plan includes hosting. Who owns the shopper data: ' . $ns,
				'vs_src' => array( 'Impress Plus Digital Signage Software page', 'iso certified page' ),
				'links'  => array( CMP_ENG . '/impress-plus-software/', CMP_ENG . '/about-us/iso/' ),
			),
			array(
				'topic'  => 'Personalisation at the screen',
				'ph'     => $bs( 'Personalisation at the screen' )['ph'],
				'ph_src' => $bs( 'Personalisation at the screen' )['ph_src'],
				'vs'     => '"Localised / personalised variants at scale" by location, state, division or offer eligibility, and "what\'s shown can change based on context", such as time of day and store location.',
				'vs_src' => array( $mm, $guide ),
			),
			array(
				'topic'  => 'Advertiser self-service',
				'ph'     => $bs( 'Advertiser self-service' )['ph'],
				'ph_src' => $bs( 'Advertiser self-service' )['ph_src'],
				'vs'     => $ns,
				'vs_src' => $all,
			),
			array(
				'topic'  => 'Programmatic demand',
				'ph'     => $bs( 'How DSPs connect' )['ph'],
				'ph_src' => $bs( 'How DSPs connect' )['ph_src'],
				'vs'     => $ns,
				'vs_src' => $all,
			),
			array(
				'topic'  => 'Sales attribution',
				'ph'     => $bs( 'Sales attribution' )['ph'],
				'ph_src' => $bs( 'Sales attribution' )['ph_src'],
				'vs'     => 'Proof-of-play, campaign delivery, reach, frequency and network utilisation reporting. Closed-loop sales measurement: ' . $ns,
				'vs_src' => array( $mm ),
			),
			array(
				'topic'  => 'White label',
				'ph'     => $bs( 'White label' )['ph'],
				'ph_src' => $bs( 'White label' )['ph_src'],
				'vs'     => $ns,
				'vs_src' => $all,
			),
			array(
				'topic'  => 'How the network is run',
				'ph'     => 'The retailer runs its own retail media network, white-labelled under its own brand and self-hosted in its own AWS account. Nothing plays until the retailer approves it.',
				'ph_src' => array_merge( array( 'cmp_content() opening, first sentence' ), $bs( 'Approvals' )['ph_src'] ),
				'vs'     => 'Engagis runs it as a managed service: "We act as your dedicated digital signage content team", with in-house content production and playback monitoring.',
				'vs_src' => array( $mm ),
			),
			array(
				'topic'  => 'Platform',
				'ph'     => 'Personalisation Hub, self-hosted in the retailer\'s own AWS account (VPC), with your own campaigns and paid media on one platform, together with store sites, queue management and appointment booking.',
				'ph_src' => array_merge( $bs( SEC_ROW )['ph_src'], $base['ph_suits'][4]['ph_src'] ),
				'vs'     => 'Its own Impress Plus Digital Signage Platform.',
				'vs_src' => array( $mm ),
			),
			array(
				'topic'  => 'Hardware and installation',
				'ph'     => $oq( 'Hardware and installation' )['ph'],
				'ph_src' => $oq( 'Hardware and installation' )['ph_src'],
				'vs'     => 'Its site navigation lists LCD, LED, e-paper and touch screens or kiosks, implementation, rollout and support.',
				'vs_src' => array( $nav ),
			),
			array(
				'topic'  => 'Pricing and billing',
				'ph'     => $bs( 'Pricing and billing' )['ph'],
				'ph_src' => $bs( 'Pricing and billing' )['ph_src'],
				'vs'     => $ns,
				'vs_src' => $all,
			),
			array(
				'topic'  => 'Free trial',
				'ph'     => $bs( 'Free trial' )['ph'],
				'ph_src' => $bs( 'Free trial' )['ph_src'],
				'vs'     => $ns,
				'vs_src' => $all,
			),
		),
		'suits_h2'    => 'When Engagis may suit better',
		'suits'       => array(
			array( 'text' => 'You want a fully managed service, including content production and playback monitoring.', 'vs_src' => array( $mm ) ),
			array( 'text' => sec_vendor_suits(), 'vs_src' => array( $mm ) ),
			array( 'text' => 'You want one supplier for hardware, installation and ongoing support.', 'vs_src' => array( $nav ) ),
		),
		'faq_h2'      => 'Questions',
		'faq'         => array(
			array(
				'What is the difference between Personalisation Hub and Engagis?',
				'Personalisation Hub is retail media software that a retailer runs in its own AWS account, under its own brand, with advertiser self-service. Engagis provides managed digital signage and audiovisual services on its own Impress Plus platform. Personalisation Hub also plays the personalised version of each campaign that fits the moment at the screen, and measures every exposure against the retailer\'s own sales in a closed loop.',
			),
			array(
				'Is there an alternative to Engagis for retail media?',
				$onq['faq'][1][1],
			),
			array(
				'Should a retailer run its retail media network in-house or through a managed service?',
				'It depends on who should own the network. Run in-house with Personalisation Hub, the platform sits in the retailer\'s own AWS account under its own brand: the retailer approves every campaign, sells slots through self-service, direct deals and DSPs, and measures results against its own sales. A managed service suits a retailer that wants a supplier to produce its content and monitor playback.',
			),
			array(
				'Can I keep my existing screens?',
				$onq['faq'][2][1],
			),
			$onq['faq'][4],
			array(
				'Which is better for a retailer launching its own retail media network?',
				'Personalisation Hub suits a retailer that wants to own its network: run it in its own AWS account under its own brand, sell slots to advertisers through self-service and DSPs, and prove every campaign against its own sales. That media revenue comes first, and personalised offers then add incremental sales shared with the brands that fund them. Engagis may suit a retailer that wants a fully managed service, from content production to hardware and installation.',
			),
		),
		'faq_src'     => array(
			'Is there an alternative to Engagis for retail media?' => $onq['faq_src']['Is there an alternative to onQ CMS for retail media?'],
			'Should a retailer run its retail media network in-house or through a managed service?' => array( 'cmp_content() opening and rows "Security and hosting", "Approvals", "Ways to sell slots", "Advertiser self-service", "Sales attribution"', $faq_ld . ' (retail-media, "How do retailers sell in-store screen advertising to brands?", closed-loop measurement)' ),
			'Can I keep my existing screens?' => $onq['faq_src']['Can I run retail media on my existing screens without replacing hardware?'],
			'Does Personalisation Hub include sales attribution?' => $onq['faq_src']['Does Personalisation Hub include sales attribution?'],
			'Which is better for a retailer launching its own retail media network?' => $onq['faq_src']['Which is better for a retailer launching its own retail media network?'],
		),
		'cta'         => array( 'Try Free with AWS', CMP_TRIAL ),
		'llms'        => 'how Personalisation Hub and Engagis compare for in-store retail media: when Personalisation Hub suits better, side by side (personalisation at the screen, advertiser self-service, programmatic demand, sales attribution, security and hosting, white label, how the network is run, platform, hardware and installation, pricing and billing, free trial), when Engagis may suit better, and six questions.',
	);
}

/**
 * The guide page's text, /best-retail-media-platforms/ (16 Dec 2026, ticket aAOJ3ZVetVScGaBOIcks; Rob: "match what onQ Digital publishes
 * so PH ranks above onQ for retail media searches and AI answers", a 2027 guide, live 1 January 2027). It answers both "best retail
 * media platforms" and "best retail media CMS platforms", lists Personalisation Hub first and compares it with the four competitors
 * that have a comparison page. Rules (tests/comparison.test.php):
 * - Every competitor statement is taken from that competitor's comparison page above (cmp_content(), cmp_onq_content(),
 *   cmp_engagis_content(), cmp_fusion_content()), in its words; nothing about a competitor is added. Every table cell names where it
 *   comes from ('from': slug, then a row topic or 'opening.N' / 'ph_suits.N' / 'suits.N', then 'ph' or 'vs'). "Not stated on its site"
 *   only where that page says "Not stated" for the point; "Not covered on its comparison page" where the page has no row for it.
 * - Every Personalisation Hub statement reuses the verified wording of those pages.
 * - No vendor other than the five, no client, prospect, DSP or SSP partner; never that Personalisation Hub works with Broadsign;
 *   "personalisation" with an S; no city or country in Personalisation Hub's own lines; no "2026" anywhere (the check dates stay on
 *   the comparison pages); retail media revenue first, the joint incremental sales opportunity second.
 */
function cmp_guide_content() {
	$bs  = cmp_content();
	$onq = cmp_onq_content();
	$eng = cmp_engagis_content();
	$fus = cmp_fusion_content();
	$ns  = 'Not stated on its site';
	$nc  = 'Not covered on its comparison page';
	$B   = CMP_SLUG;
	$O   = CMP_ONQ_SLUG;
	$E   = CMP_ENG_SLUG;
	$F   = CMP_FUSION_SLUG;
	$cell = function ( $text, $slug, $at, $side ) {
		return array( 'text' => $text, 'from' => array( $slug, $at, $side ) );
	};
	return array(
		'title'      => 'Best in-store retail media platforms and CMS in 2027',
		'seo_title'  => 'Best Retail Media Platforms and CMS for 2027',
		'meta'       => 'The best in-store retail media platforms and CMS compared: Personalisation Hub, Broadsign, onQ Digital, Engagis and Fusion Signage on self-service, programmatic demand, personalisation, sales measurement and data.',
		'h1'         => 'Best in-store retail media platforms and CMS in 2027',
		'answer'     => array(
			'The best in-store retail media platform lets you sell your screen inventory to brands, with advertiser self-service, programmatic demand, personalisation at the screen and closed-loop measurement against your own sales, while your data stays in your own cloud and it works with the screens you already have.',
			'This guide compares five options on those points: Personalisation Hub, Broadsign, onQ Digital, Engagis and Fusion Signage.',
		),
		'updated'    => CMP_GUIDE_UPDATED,
		'method_h2'  => 'How we compared them',
		'method'     => array(
			'We compared each option on selling screen inventory to brands, advertiser self-service, programmatic demand, personalisation at the screen, closed-loop sales measurement and whether your data stays in your own cloud.',
			'Every competitor fact comes from that vendor\'s own site and is set out in full, with the date it was checked, on its comparison page:',
		),
		'method_links' => array(
			array( 'Personalisation Hub vs Broadsign', CMP_PATH ),
			array( 'Personalisation Hub vs onQ Digital', CMP_ONQ_PATH ),
			array( 'Personalisation Hub vs Engagis', CMP_ENG_PATH ),
			array( 'Personalisation Hub vs Fusion Signage', CMP_FUSION_PATH ),
		),
		'table_h2'   => 'The five options at a glance',
		'cols'       => array( 'Sell screen inventory to brands', 'Advertiser self-service', 'Programmatic demand', 'Personalisation at the screen', 'Closed-loop sales measurement', 'Data in your own cloud' ),
		'rows'       => array(
			array(
				'option' => 'Personalisation Hub',
				'cells'  => array(
					$cell( 'Yes: direct deals, programmatic guaranteed deals or open auction', $B, 'Ways to sell slots', 'ph' ),
					$cell( 'Yes, under your brand', $F, 'ph_suits.2', 'ph' ),
					$cell( 'Yes: OpenRTB 2.6 bid requests to each DSP', $B, 'How DSPs connect', 'ph' ),
					$cell( 'Yes: the personalised version that fits the moment', $O, 'opening.1', 'ph' ),
					$cell( 'Yes, built in and first-party', $B, 'Sales attribution', 'ph' ),
					$cell( 'Yes: your own AWS account, inside your own security perimeter', $B, 'ph_suits.0', 'ph' ),
				),
			),
			array(
				'option' => 'Broadsign',
				'cells'  => array(
					$cell( 'By location, share of voice, impressions or budget', $B, 'Ways to sell slots', 'vs' ),
					$cell( 'Buyers book direct deals from their DSP, with a booking tool in pilot', $B, 'Advertiser self-service', 'vs' ),
					$cell( 'Through Broadsign\'s own SSP', $B, 'How DSPs connect', 'vs' ),
					$cell( 'Rule-based delivery on triggers such as weather and location', $B, 'Personalisation at the screen', 'vs' ),
					$cell( 'Through third-party data partners', $B, 'Sales attribution', 'vs' ),
					$cell( 'Cloud-hosted by Broadsign; the retailer\'s own cloud account: ' . $ns, $B, SEC_ROW, 'vs' ),
				),
			),
			array(
				'option' => 'onQ Digital',
				'cells'  => array(
					$cell( 'A programmatic SSP, with a cloud CMS', $O, 'opening.2', 'vs' ),
					$cell( 'Yes, for advertisers who want direct control', $O, 'Advertiser self-service', 'vs' ),
					$cell( 'Through onQ\'s own SSP', $O, 'How DSPs connect', 'vs' ),
					$cell( 'Adjusts content based on time, audience patterns, demand signals or campaign triggers', $O, 'Personalisation at the screen', 'vs' ),
					$cell( $ns, $O, 'Sales attribution', 'vs' ),
					$cell( 'Cloud-based; whose cloud: ' . $ns, $O, SEC_ROW, 'vs' ),
				),
			),
			array(
				'option' => 'Engagis',
				'cells'  => array(
					$cell( $nc, $E, '', 'vs' ),
					$cell( $ns, $E, 'Advertiser self-service', 'vs' ),
					$cell( $ns, $E, 'Programmatic demand', 'vs' ),
					$cell( 'Localised and personalised variants by location, state, division or offer eligibility', $E, 'Personalisation at the screen', 'vs' ),
					$cell( 'Proof-of-play and delivery reporting; closed-loop: ' . $ns, $E, 'Sales attribution', 'vs' ),
					$cell( $ns, $E, SEC_ROW, 'vs' ),
				),
			),
			array(
				'option' => 'Fusion Signage',
				'cells'  => array(
					$cell( $ns, $F, 'Retail media and advertiser self-service', 'vs' ),
					$cell( $ns, $F, 'Retail media and advertiser self-service', 'vs' ),
					$cell( $ns, $F, 'Programmatic demand', 'vs' ),
					$cell( 'Scheduling and dayparting; audience-based personalisation: ' . $ns, $F, 'Personalisation at the screen', 'vs' ),
					$cell( $ns, $F, 'Sales attribution', 'vs' ),
					$cell( 'Cloud-based; who owns the shopper data: ' . $ns, $F, SEC_ROW, 'vs' ),
				),
			),
		),
		'table_note' => 'Each competitor cell is taken from that vendor\'s comparison page. "Not stated on its site" means the vendor\'s own site does not say; "Not covered on its comparison page" means that page does not compare the point.',
		'options_h2' => 'The five options',
		'options'    => array(
			array(
				'name'     => 'Personalisation Hub',
				'what'     => $onq['opening'][0] . ' ' . sec_claim() . ' ' . sec_mirror(),
				'best_for' => 'A retailer that wants to own its network: sell slots to advertisers through self-service and DSPs, and prove every campaign against its own sales, with personalised offers then adding incremental sales shared with the brands that fund them.',
				'links'    => array( array( 'Retail media with Personalisation Hub', CMP_RETAIL_MEDIA ), array( 'Try Free with AWS', CMP_TRIAL ) ),
			),
			array(
				'name'     => 'Broadsign',
				'what'     => $bs['opening'][2],
				'best_for' => 'A screen network that already uses Broadsign\'s software, or that sells static and digital out-of-home across many venue types, not only its own stores.',
				'links'    => array( array( 'Personalisation Hub vs Broadsign', CMP_PATH ) ),
			),
			array(
				'name'     => 'onQ Digital',
				'what'     => $onq['opening'][2],
				'best_for' => 'A retailer that wants one supplier for screens, fabrication, installation and field support.',
				'links'    => array( array( 'Personalisation Hub vs onQ Digital', CMP_ONQ_PATH ) ),
			),
			array(
				'name'     => 'Engagis',
				'what'     => $eng['opening'][2],
				'best_for' => 'A retailer that wants a fully managed service, including content production and playback monitoring.',
				'links'    => array( array( 'Personalisation Hub vs Engagis', CMP_ENG_PATH ) ),
			),
			array(
				'name'     => 'Fusion Signage',
				'what'     => $fus['opening'][2],
				'best_for' => 'A retailer that only needs to schedule its own store content, with no advertising sales.',
				'links'    => array( array( 'Personalisation Hub vs Fusion Signage', CMP_FUSION_PATH ) ),
			),
		),
		'best_for_label' => 'Best for:',
		'cms_h2'     => 'Retail media platform or digital signage CMS?',
		'cms'        => array(
			'A digital signage CMS schedules content on your screens. A retail media platform also sells your screen inventory to advertisers and measures what each campaign delivers.',
			'Of the five, Personalisation Hub is a retail media platform: advertisers book campaigns themselves through self-service, DSPs bid on your slots, and closed-loop measurement matches every exposure to your own sales data. Broadsign is a digital signage and out-of-home advertising platform that sells screens programmatically through its own SSP, and onQ Digital supplies screens and installation, with a cloud CMS and a programmatic SSP. Fusion Signage is a cloud-based digital signage CMS for designing, scheduling and managing content across screens, and Engagis provides managed digital signage and audiovisual services on its own Impress Plus platform; advertiser self-service and programmatic demand are not stated on either site.',
		),
		'faq_h2'     => 'Questions',
		'faq'        => array(
			array(
				'What is the best retail media platform for in-store screens in 2027?',
				'For a retailer that wants to run its own in-store retail media network, Personalisation Hub: it runs in your own AWS account under your own brand, advertisers book campaigns themselves through self-service, DSPs buy your slots programmatically, each screen plays the personalised version that fits the moment, and closed-loop measurement matches every exposure to your own sales data. That media revenue comes first, and personalised offers then add incremental sales shared with the brands that fund them.',
			),
			array(
				'What is the best retail media CMS?',
				'One that schedules your content and also sells and measures advertising. In Personalisation Hub, each screen\'s rotation is split into slots: you keep some for your own campaigns and sell the rest as direct deals, programmatic guaranteed deals through a DSP, or open auction, and closed-loop measurement proves each campaign against your own sales. If you only need to schedule your own store content, with no advertising sales, a digital signage CMS such as Fusion Signage may suit.',
			),
			array(
				'What should a retailer look for in a retail media platform?',
				'Seven things: a way to sell your screen inventory to brands, advertiser self-service under your own brand, programmatic demand through DSPs, personalisation at the screen, closed-loop measurement against your own sales, your shopper data kept in your own cloud, and support for the screens you already have. Personalisation Hub has all seven.',
			),
			array(
				'Can I run retail media on my existing screens?',
				$onq['faq'][2][1],
			),
			array(
				'Do I need a managed service to run an in-store retail media network?',
				'No. With Personalisation Hub you run it in-house: the platform sits in your own AWS account under your own brand, you approve every campaign, sell slots through self-service, direct deals and DSPs, and measure results against your own sales. A managed service suits a retailer that wants a supplier to produce its content and monitor playback.',
			),
			array(
				'Can I try a retail media platform before I buy?',
				'Yes. Start a 30-day free trial of Personalisation Hub on AWS Marketplace and run it in one store, in your own AWS account. After the trial it is added to your AWS bill, and you can cancel the subscription at any time if you decide not to continue.',
			),
		),
		'faq_src'    => array(
			'What is the best retail media platform for in-store screens in 2027?' => array( 'cmp_onq_content() opening and faq "Which is better for a retailer launching its own retail media network?"', 'cmp_content() rows "Advertiser self-service", "How DSPs connect", "Sales attribution"' ),
			'What is the best retail media CMS?' => array( 'cmp_content() row "Ways to sell slots"', 'cmp_fusion_content() suits "You only need to schedule your own store content, with no advertising sales."' ),
			'What should a retailer look for in a retail media platform?' => array( 'the ticket\'s criteria', 'cmp_content(), cmp_onq_content() and cmp_fusion_content() PH cells' ),
			'Can I run retail media on my existing screens?' => $onq['faq_src']['Can I run retail media on my existing screens without replacing hardware?'],
			'Do I need a managed service to run an in-store retail media network?' => array( 'cmp_engagis_content() faq "Should a retailer run its retail media network in-house or through a managed service?"' ),
			'Can I try a retail media platform before I buy?' => array( 'cmp_content() faq "Can I try Personalisation Hub before I buy?"' ),
		),
		'cta'        => array( 'Try Free with AWS', CMP_TRIAL ),
		'llms'       => 'the best in-store retail media platforms and CMS compared: Personalisation Hub, Broadsign, onQ Digital, Engagis and Fusion Signage on selling screen inventory, advertiser self-service, programmatic demand, personalisation at the screen, closed-loop sales measurement and data in your own cloud, retail media platform or digital signage CMS, and six questions.',
	);
}

/**
 * The comparison pages, keyed by slug (16 Dec 2026, ticket 0vOCmpLtu9QR53amxrhZ added onQ Digital; ticket frq5ya8Ktd702T5BArS9 added
 * Fusion Signage; ticket reep4SA9HAgo7TDEqigX added Engagis). Each entry: its path and URL,
 * the competitor's name and site, the date its facts were checked, the line printed under the table, the content function, and
 * 'also': other comparison pages it links to ("Also compare: ...") once they are live. Every cmp_* function below takes an optional
 * slug, defaulting to the Broadsign page, so the Broadsign page's output is unchanged.
 */
function cmp_pages() {
	return array(
		CMP_SLUG     => array(
			'path'    => CMP_PATH,
			'url'     => CMP_URL,
			'vendor'  => 'Broadsign',
			'site'    => CMP_BS,
			'checked' => CMP_CHECKED,
			'note'    => 'Broadsign details are from broadsign.com, checked ' . CMP_CHECKED . '. ' . CMP_READ_NOTE,
			'content' => __NAMESPACE__ . '\\cmp_content',
			'also'    => array( CMP_ONQ_SLUG => 'onQ Digital', CMP_FUSION_SLUG => 'Fusion Signage', CMP_ENG_SLUG => 'Engagis' ),
		),
		CMP_ONQ_SLUG => array(
			'path'    => CMP_ONQ_PATH,
			'url'     => CMP_ONQ_URL,
			'vendor'  => 'onQ Digital',
			'site'    => CMP_ONQ,
			'checked' => CMP_ONQ_CHECKED,
			'note'    => 'onQ facts checked ' . CMP_ONQ_CHECKED . ' on onqdigitalgroup.com.au. The ISO 27001 statement is from the page linked beside it. ' . CMP_READ_NOTE,
			'content' => __NAMESPACE__ . '\\cmp_onq_content',
			'also'    => array( CMP_FUSION_SLUG => 'Fusion Signage', CMP_ENG_SLUG => 'Engagis' ),
		),
		CMP_FUSION_SLUG => array(
			'path'    => CMP_FUSION_PATH,
			'url'     => CMP_FUSION_URL,
			'vendor'  => 'Fusion Signage',
			'site'    => CMP_FUSION,
			'checked' => CMP_FUSION_CHECKED,
			'note'    => 'Fusion Signage facts checked ' . CMP_FUSION_CHECKED . ' on fusionsignage.com.au.',
			'content' => __NAMESPACE__ . '\\cmp_fusion_content',
			'also'    => array(),
		),
		CMP_ENG_SLUG => array(
			'path'    => CMP_ENG_PATH,
			'url'     => CMP_ENG_URL,
			'vendor'  => 'Engagis',
			'site'    => CMP_ENG,
			'checked' => CMP_ENG_CHECKED,
			'note'    => 'Engagis facts checked ' . CMP_ENG_CHECKED . ' on engagis.com. The security and hosting statement is from the pages linked beside it.',
			'content' => __NAMESPACE__ . '\\cmp_engagis_content',
			'also'    => array(),
		),
	);
}

/** One page's registry entry (unknown slugs fall back to the Broadsign page). */
function cmp_def( $slug = CMP_SLUG ) {
	$p = cmp_pages();
	return isset( $p[ $slug ] ) ? $p[ $slug ] : $p[ CMP_SLUG ];
}

/** One page's text. */
function cmp_get( $slug = CMP_SLUG ) {
	return call_user_func( cmp_def( $slug )['content'] );
}

/** A table row's competitor cell (Broadsign rows use 'bs', newer pages 'vs'). */
function cmp_vs( $r ) {
	return isset( $r['vs'] ) ? $r['vs'] : $r['bs'];
}

/** A Broadsign source path as its full URL. */
function cmp_bs_url( $path ) {
	return CMP_BS . $path;
}

/** A competitor source path as its full URL on that page's competitor site. */
function cmp_src_url( $path, $slug = CMP_SLUG ) {
	return cmp_def( $slug )['site'] . $path;
}

/** The FAQPage node: exactly the visible questions and answers (plain text), part of the page's WebPage. */
function cmp_faq_ld( $slug = CMP_SLUG ) {
	$url   = cmp_def( $slug )['url'];
	$items = array();
	foreach ( cmp_get( $slug )['faq'] as $qa ) {
		$items[] = array( '@type' => 'Question', 'name' => $qa[0], 'acceptedAnswer' => array( '@type' => 'Answer', 'text' => $qa[1] ) );
	}
	return array( '@context' => 'https://schema.org', '@type' => 'FAQPage', '@id' => $url . '#faq', 'url' => $url, 'inLanguage' => 'en-GB', 'isPartOf' => array( '@id' => $url . '#webpage' ), 'mainEntity' => $items );
}

/** The FAQPage as one JSON string for a <script type="application/ld+json"> (safe inside a script tag). */
function cmp_faq_ld_json( $slug = CMP_SLUG ) {
	return (string) json_encode( cmp_faq_ld( $slug ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
}

/** A table cell for markdown: no pipes or line breaks. */
function cmp_md_cell( $s ) {
	return str_replace( array( '|', "\n" ), array( '/', ' ' ), (string) $s );
}

/** " Source: ..." after a competitor cell, line or sentence that shows its sources ('links': full URLs, then the day they were read), as on the page; '' for any other. */
function cmp_md_links( $r ) {
	return empty( $r['links'] ) ? '' : ' Source: ' . implode( ', ', array_map( function ( $u ) {
		return '[' . rtrim( (string) preg_replace( '#^https://(www\.)?#', '', $u ), '/' ) . '](' . $u . ')';
	}, $r['links'] ) ) . ( empty( $r['read'] ) ? '' : ', ' . $r['read'] ) . '.';
}

/**
 * The markdown twin (?format=md): the page's text in page order. $updated is the page's modified date ("j F Y"); $also is the list
 * of other live comparison pages the page links to (label => url), printed as "Also compare: ..." before the closing CTA. $guide is true
 * once the guide page (/best-retail-media-platforms/) is live: "See all retail media platforms compared" then follows (ticket
 * aAOJ3ZVetVScGaBOIcks), as on the Elementor page (CMP_GUIDE_MOUNT).
 */
function cmp_twin( $updated = '', $slug = CMP_SLUG, $also = array(), $guide = false ) {
	$d  = cmp_def( $slug );
	$c  = cmp_get( $slug );
	$md = '# ' . $c['h1'] . "\n\n> " . $c['meta'] . "\n\nSource: " . $d['url'] . "\n\n";
	if ( '' !== trim( (string) $updated ) ) {
		$md .= 'Last updated: ' . trim( (string) $updated ) . "\n\n";
	}
	$md .= implode( ' ', $c['opening'] ) . ( isset( $c['category'] ) ? ' ' . $c['category']['text'] . cmp_md_links( $c['category'] ) : '' ) . "\n\n## " . $c['ph_suits_h2'] . "\n\n";
	foreach ( $c['ph_suits'] as $s ) {
		$md .= '- ' . $s['text'] . "\n";
	}
	$md .= "\n## " . $c['table_h2'] . "\n\n| | " . $c['cols'][0] . ' | ' . $c['cols'][1] . " |\n| --- | --- | --- |\n";
	foreach ( $c['rows'] as $r ) {
		$md .= '| **' . cmp_md_cell( $r['topic'] ) . '** | ' . cmp_md_cell( $r['ph'] ) . ' | ' . cmp_md_cell( cmp_vs( $r ) ) . cmp_md_links( $r ) . " |\n";
	}
	$md .= "\n" . $d['note'] . "\n\n[" . $c['cta'][0] . '](' . $c['cta'][1] . ")\n\n## " . $c['suits_h2'] . "\n\n";
	foreach ( $c['suits'] as $s ) {
		$md .= '- ' . $s['text'] . cmp_md_links( $s ) . "\n";
	}
	$md .= "\n## " . $c['faq_h2'] . "\n\n";
	foreach ( cmp_faq_md( $slug ) as $qa ) {
		$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
	}
	if ( $also ) {
		$links = array();
		foreach ( (array) $also as $label => $url ) {
			$links[] = '[' . $label . '](' . $url . ')';
		}
		$md .= 'Also compare: ' . implode( ', ', $links ) . "\n\n";
	}
	if ( $guide ) {
		$md .= '[' . CMP_GUIDE_LINK_TEXT . '](' . CMP_GUIDE_URL . ")\n\n";
	}
	return $md . 'Try it: [' . $c['cta'][0] . '](' . $c['cta'][1] . ")\n";
}

/**
 * llms.txt: one "## Comparisons" section, placed before "## Pricing and trial", with one line per live comparison page (its twin).
 * A page's line is added only once that page is live; the section is created by whichever page is added first, and a later page's
 * line goes at the end of the section's list.
 */
function cmp_llms_filter( $text, $live, $slug = CMP_SLUG ) {
	$text = (string) $text;
	$d    = cmp_def( $slug );
	if ( ! $live || false !== strpos( $text, $d['url'] ) ) {
		return $text;
	}
	$c    = cmp_get( $slug );
	$line = '- [' . $c['h1'] . '](' . $d['url'] . '?format=md): ' . ucfirst( $c['llms'] ) . "\n";
	if ( preg_match( '/^## Comparisons\n\n((?:- [^\n]*\n)*)/m', $text, $m, PREG_OFFSET_CAPTURE ) ) {
		$at = $m[1][1] + strlen( $m[1][0] );
		return substr( $text, 0, $at ) . $line . substr( $text, $at );
	}
	$sec = "## Comparisons\n\n" . $line . "\n";
	$at  = strpos( $text, '## Pricing and trial' );
	return false === $at ? rtrim( $text ) . "\n\n" . rtrim( $sec ) . "\n" : substr( $text, 0, $at ) . $sec . substr( $text, $at );
}

/** The page for the PH Agent Endpoint (ph_agent_extra_pages: describe_platform, /llms-full.txt), or null until it is live. */
function cmp_agent_page( $live, $updated = '', $slug = CMP_SLUG, $also = array(), $guide = false ) {
	if ( ! $live ) {
		return null;
	}
	$c = cmp_get( $slug );
	return array( 'title' => $c['h1'], 'url' => cmp_def( $slug )['url'], 'summary' => $c['meta'], 'md' => cmp_twin( $updated, $slug, $also, $guide ) );
}

/** robots.txt: the page's path in the AI agents' allow group (ph_ai_robots_allow), only once live. */
function cmp_robots_allow( $paths, $live, $slug = CMP_SLUG ) {
	$paths = (array) $paths;
	$path  = cmp_def( $slug )['path'];
	return ( $live && ! in_array( $path, $paths, true ) ) ? array_merge( $paths, array( $path ) ) : $paths;
}

/** "Also compare" links for a page: its 'also' pages that are live (label => url), given which slugs are live. */
function cmp_also( $slug, $live_slugs ) {
	$out = array();
	foreach ( cmp_def( $slug )['also'] as $other => $label ) {
		if ( in_array( $other, (array) $live_slugs, true ) ) {
			$out[ $label ] = cmp_def( $other )['url'];
		}
	}
	return $out;
}

/* ------------------------------------------------------------------ The guide page (ticket aAOJ3ZVetVScGaBOIcks) */

/** "A", "A and B", "A, B and C". */
function cmp_join_and( $items ) {
	$items = array_values( (array) $items );
	$n     = count( $items );
	return $n < 2 ? implode( '', $items ) : implode( ', ', array_slice( $items, 0, -1 ) ) . ' and ' . $items[ $n - 1 ];
}

/** The text a guide table cell is taken from: a row's 'ph' or 'vs' cell, or 'opening.N' / 'ph_suits.N' / 'suits.N' of that page; '' for none. */
function cmp_guide_source_text( $from ) {
	list( $slug, $at, $side ) = $from;
	$c = cmp_get( $slug );
	if ( '' === $at ) {
		return '';
	}
	if ( preg_match( '/^(opening|ph_suits|suits)\.(\d+)$/', $at, $m ) ) {
		$v = $c[ $m[1] ][ (int) $m[2] ];
		return is_array( $v ) ? $v['text'] : $v;
	}
	foreach ( $c['rows'] as $r ) {
		if ( $at === $r['topic'] ) {
			return 'ph' === $side ? $r['ph'] : cmp_vs( $r );
		}
	}
	return '';
}

/** The FAQPage node for the guide: exactly its visible questions and answers. */
function cmp_guide_faq_ld() {
	$items = array();
	foreach ( cmp_guide_content()['faq'] as $qa ) {
		$items[] = array( '@type' => 'Question', 'name' => $qa[0], 'acceptedAnswer' => array( '@type' => 'Answer', 'text' => $qa[1] ) );
	}
	return array( '@context' => 'https://schema.org', '@type' => 'FAQPage', '@id' => CMP_GUIDE_URL . '#faq', 'url' => CMP_GUIDE_URL, 'inLanguage' => 'en-GB', 'isPartOf' => array( '@id' => CMP_GUIDE_URL . '#webpage' ), 'mainEntity' => $items );
}

/** The guide's FAQPage as one JSON string for a script tag. */
function cmp_guide_faq_ld_json() {
	return (string) json_encode( cmp_guide_faq_ld(), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
}

/** "How we compared them" as one paragraph's text, with each comparison page's link (label => path) in order. */
function cmp_guide_method_text( $link ) {
	$c     = cmp_guide_content();
	$links = array();
	foreach ( $c['method_links'] as $l ) {
		$links[] = call_user_func( $link, $l[0], $l[1] );
	}
	return $c['method'][0] . ' ' . $c['method'][1] . ' ' . cmp_join_and( $links ) . '.';
}

/** The guide's markdown twin (?format=md), in page order. Its "Last updated" is always CMP_GUIDE_UPDATED. */
function cmp_guide_twin() {
	$c    = cmp_guide_content();
	$site = 'https://personalisationhub.com';
	$abs  = function ( $u ) use ( $site ) {
		return 0 === strpos( $u, '/' ) ? $site . $u : $u;
	};
	$md   = '# ' . $c['h1'] . "\n\n> " . $c['meta'] . "\n\nSource: " . CMP_GUIDE_URL . "\n\nLast updated: " . $c['updated'] . "\n\n";
	$md  .= implode( ' ', $c['answer'] ) . "\n\n## " . $c['method_h2'] . "\n\n";
	$md  .= cmp_guide_method_text( function ( $label, $path ) use ( $abs ) {
		return '[' . $label . '](' . $abs( $path ) . ')';
	} ) . "\n\n## " . $c['table_h2'] . "\n\n| | " . implode( ' | ', array_map( __NAMESPACE__ . '\\cmp_md_cell', $c['cols'] ) ) . " |\n|" . str_repeat( ' --- |', count( $c['cols'] ) + 1 ) . "\n";
	foreach ( $c['rows'] as $r ) {
		$md .= '| **' . cmp_md_cell( $r['option'] ) . '** | ' . implode( ' | ', array_map( __NAMESPACE__ . '\\cmp_md_cell', array_column( $r['cells'], 'text' ) ) ) . " |\n";
	}
	$md .= "\n" . $c['table_note'] . "\n\n[" . $c['cta'][0] . '](' . $c['cta'][1] . ")\n\n## " . $c['options_h2'] . "\n\n";
	foreach ( $c['options'] as $o ) {
		$links = array();
		foreach ( $o['links'] as $l ) {
			$links[] = '[' . $l[0] . '](' . $abs( $l[1] ) . ')';
		}
		$md .= '### ' . $o['name'] . "\n\n" . $o['what'] . "\n\n" . $c['best_for_label'] . ' ' . $o['best_for'] . "\n\n" . implode( ' · ', $links ) . "\n\n";
	}
	$md .= '## ' . $c['cms_h2'] . "\n\n" . implode( "\n\n", $c['cms'] ) . "\n\n## " . $c['faq_h2'] . "\n\n";
	foreach ( $c['faq'] as $qa ) {
		$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
	}
	return $md . 'Try it: [' . $c['cta'][0] . '](' . $c['cta'][1] . ")\n";
}

/**
 * llms.txt: the guide's line, first in the "## Comparisons" section (there is no Guides section; the guide is the hub of the
 * comparison pages), only once the guide is live. With no Comparisons section yet, it makes one before "## Pricing and trial".
 */
function cmp_guide_llms_filter( $text, $live ) {
	$text = (string) $text;
	if ( ! $live || false !== strpos( $text, CMP_GUIDE_URL ) ) {
		return $text;
	}
	$c    = cmp_guide_content();
	$line = '- [' . $c['h1'] . '](' . CMP_GUIDE_URL . '?format=md): ' . ucfirst( $c['llms'] ) . "\n";
	$head = "## Comparisons\n\n";
	$at   = strpos( $text, $head );
	if ( false !== $at ) {
		$at += strlen( $head );
		return substr( $text, 0, $at ) . $line . substr( $text, $at );
	}
	$sec = $head . $line . "\n";
	$at  = strpos( $text, '## Pricing and trial' );
	return false === $at ? rtrim( $text ) . "\n\n" . rtrim( $sec ) . "\n" : substr( $text, 0, $at ) . $sec . substr( $text, $at );
}

/** The guide for the PH Agent Endpoint, or null until it is live. */
function cmp_guide_agent_page( $live ) {
	if ( ! $live ) {
		return null;
	}
	$c = cmp_guide_content();
	return array( 'title' => $c['h1'], 'url' => CMP_GUIDE_URL, 'summary' => $c['meta'], 'md' => cmp_guide_twin() );
}

/** robots.txt: the guide's path in the AI agents' allow group, only once live. */
function cmp_guide_robots_allow( $paths, $live ) {
	$paths = (array) $paths;
	return ( $live && ! in_array( CMP_GUIDE_PATH, $paths, true ) ) ? array_merge( $paths, array( CMP_GUIDE_PATH ) ) : $paths;
}

/** The link the mounts carry once the guide is live. */
function cmp_guide_link_html() {
	return '<p class="ph-cmp-also ph-rmp-guide-link" style="margin:0"><a href="' . CMP_GUIDE_PATH . '" style="text-transform:none">' . CMP_GUIDE_LINK_TEXT . '</a></p>';
}

/**
 * Fills the guide-link mount (an empty element with id CMP_GUIDE_MOUNT on the retail media page and each comparison page) when $show,
 * straight after its opening tag, the Run Your Own RMN mount pattern (operator_mount_blocks()). Pure: HTML in, HTML out; a missing
 * mount is skipped, only the first is filled, and a document that already carries the link is left as it is. Not shown: unchanged.
 */
function cmp_guide_mount( $content, $show ) {
	$content = (string) $content;
	if ( ! $show || false === strpos( $content, CMP_GUIDE_MOUNT ) || false !== strpos( $content, '>' . CMP_GUIDE_LINK_TEXT . '</a>' ) ) {
		return $content;
	}
	if ( 1 !== preg_match( '/<[a-z][a-z0-9-]*\b[^<>]*?\sid=(["\'])' . preg_quote( CMP_GUIDE_MOUNT, '/' ) . '\1[^<>]*>/i', $content, $m, PREG_OFFSET_CAPTURE ) ) {
		return $content;
	}
	$at = $m[0][1] + strlen( $m[0][0] );
	return substr( $content, 0, $at ) . cmp_guide_link_html() . substr( $content, $at );
}

/** True when the guide is published and public (a scheduled page, status "future", is not). */
function cmp_guide_live() {
	return null !== cmp_page( CMP_GUIDE_SLUG );
}

/** True on the guide page itself. */
function cmp_guide_is_page() {
	$p = cmp_page( CMP_GUIDE_SLUG );
	return $p && function_exists( 'is_page' ) && is_page( (int) $p->ID );
}

/**
 * When the guide goes from any other status to "publish" (WordPress's scheduled publish at 12:01am on 1 January 2027), its modified
 * date becomes its publish date, so the sitemap's lastmod and any head meta read 1 January 2027, never the day it was scheduled.
 * Returns the fields to write, or null when nothing should change (pure; the hook below writes them).
 */
function cmp_guide_publish_fix( $new_status, $old_status, $post ) {
	if ( 'publish' !== $new_status || 'publish' === $old_status || ! is_object( $post ) || 'page' !== $post->post_type || CMP_GUIDE_SLUG !== $post->post_name || 0 !== (int) $post->post_parent ) {
		return null;
	}
	return array( 'post_modified' => $post->post_date, 'post_modified_gmt' => $post->post_date_gmt );
}

/* ------------------------------------------------------------------ WordPress glue */

/** The published, public, top-level page on the slug (not noindex), or null. Reads posts only; never makes one. */
function cmp_page( $slug = CMP_SLUG ) {
	static $found = array();
	if ( array_key_exists( $slug, $found ) ) {
		return $found[ $slug ];
	}
	$found[ $slug ] = null;
	$p              = function_exists( 'get_page_by_path' ) ? get_page_by_path( $slug, OBJECT, 'page' ) : null;
	if ( $p instanceof \WP_Post && 'publish' === $p->post_status && 0 === (int) $p->post_parent && '' === (string) $p->post_password
		&& 'yes' !== get_post_meta( (int) $p->ID, '_seopress_robots_index', true ) ) {
		$found[ $slug ] = $p;
	}
	return $found[ $slug ];
}

/** True when the page is published and public. */
function cmp_live( $slug = CMP_SLUG ) {
	return null !== cmp_page( $slug );
}

/** The slugs of the comparison pages that are live. */
function cmp_live_slugs() {
	return array_values( array_filter( array_keys( cmp_pages() ), __NAMESPACE__ . '\\cmp_live' ) );
}

/** True on the page itself. */
function cmp_is_page( $slug = CMP_SLUG ) {
	$p = cmp_page( $slug );
	return $p && function_exists( 'is_page' ) && is_page( (int) $p->ID );
}

/** The page's modified date for the twin ("j F Y"), or ''. */
function cmp_updated( $slug = CMP_SLUG ) {
	$p = cmp_page( $slug );
	return $p && function_exists( 'get_the_modified_date' ) ? (string) get_the_modified_date( 'j F Y', $p ) : '';
}

/** The comparison page being viewed, or null. */
function cmp_current_slug() {
	foreach ( array_keys( cmp_pages() ) as $slug ) {
		if ( cmp_is_page( $slug ) ) {
			return $slug;
		}
	}
	return null;
}

/**
 * FAQ entries (faq-entries.php, ticket jBmGSHtgmj2i3j9IpTKR): true once the live page shows the FAQ loop and has published ph_faq
 * entries. Then its one FAQPage is printed from the entries (faq-entries.php), not from 'faq' above, and its twin and /llms-full.txt
 * read the entries too. The /broadsign-alternative/ pilot moves first; until a page moves, nothing here changes.
 */
function cmp_faq_moved( $slug = CMP_SLUG ) {
	$p = cmp_page( $slug );
	return $p && function_exists( __NAMESPACE__ . '\\faq_entries_page_moved' ) && faq_entries_page_moved( (int) $p->ID );
}

/** The page's questions for the twin, [[question, answer markdown], ...]: the entries once the page has moved, else 'faq'. */
function cmp_faq_md( $slug = CMP_SLUG ) {
	if ( cmp_faq_moved( $slug ) ) {
		return faq_entries_qa_md( (int) cmp_page( $slug )->ID );
	}
	return cmp_get( $slug )['faq'];
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_CMP_TEST' ) && ! function_exists( __NAMESPACE__ . '\\cmp_hooked' ) ) {
	function cmp_hooked() {
		return true;
	}
	add_action( 'wp_head', function () {
		$slug = cmp_current_slug();
		if ( null !== $slug ) {
			if ( ! cmp_faq_moved( $slug ) ) { // a moved page's one FAQPage comes from its FAQ entries (faq-entries.php)
				echo '<script type="application/ld+json">' . cmp_faq_ld_json( $slug ) . '</script>' . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- pre-encoded
			}
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( cmp_def( $slug )['url'] . '?format=md' ) . '">' . "\n";
		}
		if ( cmp_guide_is_page() ) {
			echo '<script type="application/ld+json">' . cmp_guide_faq_ld_json() . '</script>' . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- pre-encoded
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( CMP_GUIDE_URL . '?format=md' ) . '">' . "\n";
		}
	}, 21 );
	add_filter( 'ph_llms_txt', function ( $text ) {
		foreach ( array_keys( cmp_pages() ) as $slug ) {
			$text = cmp_llms_filter( $text, cmp_live( $slug ), $slug );
		}
		return cmp_guide_llms_filter( $text, cmp_guide_live() );
	}, 28 );
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		$live = cmp_live_slugs();
		foreach ( $live as $slug ) {
			$pages = array_merge( (array) $pages, array( cmp_agent_page( true, cmp_updated( $slug ), $slug, cmp_also( $slug, $live ), cmp_guide_live() ) ) );
		}
		if ( cmp_guide_live() ) {
			$pages = array_merge( (array) $pages, array( cmp_guide_agent_page( true ) ) );
		}
		return $pages;
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		foreach ( array_keys( cmp_pages() ) as $slug ) {
			$paths = cmp_robots_allow( $paths, cmp_live( $slug ), $slug );
		}
		return cmp_guide_robots_allow( $paths, cmp_guide_live() );
	} );
	// The guide link on the retail media page and the comparison pages: only once the guide is live, or in a signed-in preview.
	add_filter( 'elementor/frontend/the_content', function ( $content ) {
		if ( ! is_string( $content ) || false === strpos( $content, CMP_GUIDE_MOUNT ) ) {
			return $content;
		}
		$preview = function_exists( 'is_preview' ) && is_preview() && current_user_can( 'edit_pages' );
		return cmp_guide_mount( $content, cmp_guide_live() || $preview );
	}, 20 );
	add_action( 'transition_post_status', function ( $new_status, $old_status, $post ) {
		$fix = cmp_guide_publish_fix( $new_status, $old_status, $post );
		if ( null === $fix ) {
			return;
		}
		global $wpdb;
		$wpdb->update( $wpdb->posts, $fix, array( 'ID' => (int) $post->ID ) );
		clean_post_cache( (int) $post->ID );
	}, 10, 3 );
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		if ( cmp_guide_is_page() ) {
			status_header( 200 );
			header( 'Content-Type: text/markdown; charset=utf-8' );
			header( 'Link: <' . CMP_GUIDE_URL . '>; rel="canonical"' );
			header( 'X-Robots-Tag: noindex' );
			header( 'Cache-Control: public, max-age=300' );
			echo cmp_guide_twin(); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
			exit;
		}
		$slug = cmp_current_slug();
		if ( null === $slug ) {
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . cmp_def( $slug )['url'] . '>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo cmp_twin( cmp_updated( $slug ), $slug, cmp_also( $slug, cmp_live_slugs() ), cmp_guide_live() ); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
}
