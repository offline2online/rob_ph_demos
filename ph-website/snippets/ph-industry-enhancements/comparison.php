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
 * Rules for every word (tests/comparison.test.php): never say or suggest Personalisation Hub works with, integrates with or runs
 * alongside Broadsign (it competes with it); no disparaging wording; no other competitor, client, prospect, DSP or brand named
 * (Broadsign's own product names are described, not named); never "the only platform"; "personalisation" with an S; no city or
 * country positioning; the CTA is "Try Free with AWS".
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const CMP_SLUG    = 'broadsign-alternative';
const CMP_PATH    = '/broadsign-alternative/';
const CMP_URL     = 'https://personalisationhub.com/broadsign-alternative/';
const CMP_CHECKED = '14 December 2026';
const CMP_BS      = 'https://broadsign.com';
const CMP_TRIAL   = 'https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=59c672e4-15c4-4782-aee9-4352db108809&sc_channel=el&source=personalisationhub';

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
		'ph_suits_h2' => 'When Personalisation Hub suits better',
		'ph_suits'    => array(
			array( 'text' => 'You want shopper and loyalty data to stay in your own cloud: the platform runs in your own AWS account, and bid requests carry no shopper data.', 'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "What happens to shoppers\' loyalty data?", "Can DSPs see our shopper or loyalty data?")', 'dsp-integration/docs/dsp-integration/api/API.md ("Never included: any visitor data ...; no user object")' ) ),
			array( 'text' => 'You want advertisers and shoppers to see your brand, with your name, logo and domain on the platform.', 'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (white-label-retail-media-platform, "Brand it as yours")' ) ),
			array( 'text' => 'You want sales attribution built in, with closed-loop measurement against your own checkout and sales data, store by store and screen by screen.', 'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "How is in-store retail media measured against sales (closed-loop measurement)?")' ) ),
			array( 'text' => 'You want personalised and localised creative at the screen, so each screen plays the version that fits the store, the local conditions or a loyalty member who has checked in.', 'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "Can a programmatic campaign be personalised to the shopper at the screen?")' ) ),
			array( 'text' => 'You want your own campaigns and paid media on one platform, together with store sites, queue management and appointment booking.', 'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "Each screen\'s rotation is split into slots ...")', 'Help Centre: "Why create a mobile site for your stores?", "Enable virtual store queueing", "Enable appointment bookings" (faq/data/articles)' ) ),
		),
		'table_h2'    => 'Side by side',
		'cols'        => array( 'Personalisation Hub', 'Broadsign' ),
		'rows'        => array(
			array(
				'topic'  => 'Personalisation at the screen',
				'ph'     => 'Advertisers set up localised and personalised versions of a campaign, and the screen plays the one that fits the moment: the store, the local conditions, or a loyalty member who has checked in.',
				'ph_src' => array( 'snippets/ph-industry-enhancements/industry-faq.php (retail-media, "Can a programmatic campaign be personalised to the shopper at the screen?")', 'ph-website/README.md (Release 5.0, "Real-time targeting for advertisers")' ),
				'bs'     => 'Rule-based delivery on triggers such as weather and location, and loyalty and point-of-sale data can be connected for campaigns. Content personalised to an individual shopper: Not stated on Broadsign\'s site.',
				'bs_src' => array( '/in-store-retail-platform/', '/retail-digital-signage/' ),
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
				'topic'  => 'Hosting',
				'ph'     => 'Self-hosted in the retailer\'s own AWS account (VPC), installed from AWS Marketplace and typically live in about 1 hour 15 minutes, as stated on the AWS Marketplace listing.',
				'ph_src' => array( 'snippets/ph-industry-enhancements/llms.php (Key facts: Deployment)', 'snippets/ph-agent-endpoint/install-spec.php (totalInstallTime, "Stated on the listing")' ),
				'bs'     => 'Cloud-hosted by Broadsign with leading public cloud providers, and SOC 2 Type 2 compliance for some of its products. Deployment in the retailer\'s own cloud account: Not stated on Broadsign\'s site.',
				'bs_src' => array( '/security-statement/', '/in-store-retail-platform/' ),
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
			array( 'text' => 'You want a platform hosted and run by its vendor rather than deployed in your own cloud account.', 'bs_src' => array( '/security-statement/', '/in-store-retail-platform/' ) ),
			array( 'text' => 'You sell static and digital out-of-home across many venue types, not only your own stores.', 'bs_src' => array( '/ad-server/', '/retail-digital-signage/' ) ),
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
		'llms'        => 'how Personalisation Hub and Broadsign compare for in-store retail media: when Personalisation Hub suits better, side by side (personalisation at the screen, sales attribution, shopper data privacy, white label, advertiser self-service, approvals, ways to sell slots, how DSPs connect, hosting, free trial, pricing and billing), when Broadsign may suit better, and six questions.',
	);
}

/** A Broadsign source path as its full URL. */
function cmp_bs_url( $path ) {
	return CMP_BS . $path;
}

/** The FAQPage node: exactly the visible questions and answers (plain text), part of the page's WebPage. */
function cmp_faq_ld() {
	$items = array();
	foreach ( cmp_content()['faq'] as $qa ) {
		$items[] = array( '@type' => 'Question', 'name' => $qa[0], 'acceptedAnswer' => array( '@type' => 'Answer', 'text' => $qa[1] ) );
	}
	return array( '@context' => 'https://schema.org', '@type' => 'FAQPage', '@id' => CMP_URL . '#faq', 'url' => CMP_URL, 'inLanguage' => 'en-GB', 'isPartOf' => array( '@id' => CMP_URL . '#webpage' ), 'mainEntity' => $items );
}

/** The FAQPage as one JSON string for a <script type="application/ld+json"> (safe inside a script tag). */
function cmp_faq_ld_json() {
	return (string) json_encode( cmp_faq_ld(), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
}

/** A table cell for markdown: no pipes or line breaks. */
function cmp_md_cell( $s ) {
	return str_replace( array( '|', "\n" ), array( '/', ' ' ), (string) $s );
}

/** The markdown twin (?format=md): the page's text in page order. $updated is the page's modified date ("j F Y"). */
function cmp_twin( $updated = '' ) {
	$c  = cmp_content();
	$md = '# ' . $c['h1'] . "\n\n> " . $c['meta'] . "\n\nSource: " . CMP_URL . "\n\n";
	if ( '' !== trim( (string) $updated ) ) {
		$md .= 'Last updated: ' . trim( (string) $updated ) . "\n\n";
	}
	$md .= implode( ' ', $c['opening'] ) . "\n\n## " . $c['ph_suits_h2'] . "\n\n";
	foreach ( $c['ph_suits'] as $s ) {
		$md .= '- ' . $s['text'] . "\n";
	}
	$md .= "\n## " . $c['table_h2'] . "\n\n| | " . $c['cols'][0] . ' | ' . $c['cols'][1] . " |\n| --- | --- | --- |\n";
	foreach ( $c['rows'] as $r ) {
		$md .= '| **' . cmp_md_cell( $r['topic'] ) . '** | ' . cmp_md_cell( $r['ph'] ) . ' | ' . cmp_md_cell( $r['bs'] ) . " |\n";
	}
	$md .= "\nBroadsign details are from broadsign.com, checked " . CMP_CHECKED . ".\n\n[" . $c['cta'][0] . '](' . $c['cta'][1] . ")\n\n## " . $c['suits_h2'] . "\n\n";
	foreach ( $c['suits'] as $s ) {
		$md .= '- ' . $s['text'] . "\n";
	}
	$md .= "\n## " . $c['faq_h2'] . "\n\n";
	foreach ( $c['faq'] as $qa ) {
		$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
	}
	return $md . 'Try it: [' . $c['cta'][0] . '](' . $c['cta'][1] . ")\n";
}

/** llms.txt: a "## Comparisons" section naming the page's twin, only once the page is live. Placed before "## Pricing and trial". */
function cmp_llms_filter( $text, $live ) {
	$text = (string) $text;
	if ( ! $live || false !== strpos( $text, CMP_URL ) ) {
		return $text;
	}
	$c   = cmp_content();
	$sec = "## Comparisons\n\n- [" . $c['h1'] . '](' . CMP_URL . '?format=md): ' . ucfirst( $c['llms'] ) . "\n\n";
	$at  = strpos( $text, '## Pricing and trial' );
	return false === $at ? rtrim( $text ) . "\n\n" . rtrim( $sec ) . "\n" : substr( $text, 0, $at ) . $sec . substr( $text, $at );
}

/** The page for the PH Agent Endpoint (ph_agent_extra_pages: describe_platform, /llms-full.txt), or null until it is live. */
function cmp_agent_page( $live, $updated = '' ) {
	if ( ! $live ) {
		return null;
	}
	$c = cmp_content();
	return array( 'title' => $c['h1'], 'url' => CMP_URL, 'summary' => $c['meta'], 'md' => cmp_twin( $updated ) );
}

/** robots.txt: the page's path in the AI agents' allow group (ph_ai_robots_allow), only once live. */
function cmp_robots_allow( $paths, $live ) {
	$paths = (array) $paths;
	return ( $live && ! in_array( CMP_PATH, $paths, true ) ) ? array_merge( $paths, array( CMP_PATH ) ) : $paths;
}

/* ------------------------------------------------------------------ WordPress glue */

/** The published, public, top-level page on the slug (not noindex), or null. Reads posts only; never makes one. */
function cmp_page() {
	static $done = false, $page = null;
	if ( $done ) {
		return $page;
	}
	$done = true;
	$p    = function_exists( 'get_page_by_path' ) ? get_page_by_path( CMP_SLUG, OBJECT, 'page' ) : null;
	if ( $p instanceof \WP_Post && 'publish' === $p->post_status && 0 === (int) $p->post_parent && '' === (string) $p->post_password
		&& 'yes' !== get_post_meta( (int) $p->ID, '_seopress_robots_index', true ) ) {
		$page = $p;
	}
	return $page;
}

/** True when the page is published and public. */
function cmp_live() {
	return null !== cmp_page();
}

/** True on the page itself. */
function cmp_is_page() {
	$p = cmp_page();
	return $p && function_exists( 'is_page' ) && is_page( (int) $p->ID );
}

/** The page's modified date for the twin ("j F Y"), or ''. */
function cmp_updated() {
	$p = cmp_page();
	return $p && function_exists( 'get_the_modified_date' ) ? (string) get_the_modified_date( 'j F Y', $p ) : '';
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_CMP_TEST' ) && ! function_exists( __NAMESPACE__ . '\\cmp_hooked' ) ) {
	function cmp_hooked() {
		return true;
	}
	add_action( 'wp_head', function () {
		if ( cmp_is_page() ) {
			echo '<script type="application/ld+json">' . cmp_faq_ld_json() . '</script>' . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- pre-encoded
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( CMP_URL . '?format=md' ) . '">' . "\n";
		}
	}, 21 );
	add_filter( 'ph_llms_txt', function ( $text ) {
		return cmp_llms_filter( $text, cmp_live() );
	}, 28 );
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		$p = cmp_agent_page( cmp_live(), cmp_updated() );
		return $p ? array_merge( (array) $pages, array( $p ) ) : $pages;
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		return cmp_robots_allow( $paths, cmp_live() );
	} );
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) || ! cmp_is_page() ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . CMP_URL . '>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo cmp_twin( cmp_updated() ); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
}
