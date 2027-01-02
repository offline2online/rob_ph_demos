<?php
/**
 * Digital signage: one "alternatives for retail" page per vendor and the "best software" guide (24 Dec 2026, ticket e2bjXjHtFzeMNnhZG7Rd).
 * See ph-website/README.md -> "Digital signage alternatives pages and the best digital signage software guide".
 *
 *   /optisigns-alternatives/    OptiSigns alternatives for retail
 *   /yodeck-alternatives/       Yodeck alternatives for retail
 *   /screencloud-alternatives/  ScreenCloud alternatives for retail
 *   /best-digital-signage-software-for-retail/  the category by layer: signage CMS, managed service or turnkey solution, retail media, personalised or interactive signage
 *
 * The pages are ELEMENTOR pages built from this text by tools/signage-platform-pages.mjs. This file never writes a post and prints nothing
 * visible: once a page is published (cmp_page()) it adds its ?format=md twin, its line in /llms.txt's "## Comparisons", its PH Agent Endpoint
 * page and its robots.txt allow line. Before that every hook is a no-op, so this file can deploy ahead of the pages. It also adds to the twins
 * of /fusion-signage-alternative/ and /engagis-alternative/ the line that links here, once those pages carry it.
 *
 * Questions live in the PH Agent Console's Answer Engine only (data/signage-questions.json is what the build proposed). A page shows them, and
 * prints its one FAQPage (faq-entries.php), once they are published. Nothing here holds a question.
 *
 * Sourcing (binding, from the ticket): every statement about another vendor is in sigp_vendors() or in the vendor cells and 'vendor_suits' of
 * sigp_pages(), with that vendor's own pages shown as links beside it. Broadsign, onQ Digital, Fusion Signage and Engagis are taken from
 * alternatives.php, except the words sigp_vendors() replaces because their pages do not say them (26 Dec 2026, ticket 6zo4QzSCKE4F6Q8j2ScN). The build session could not open the vendors' sites: each new fact was read on 24 December 2026 as text a web
 * search returned from the page listed. No row shows a check date, and tools/signage-platform-pages.mjs refuses to publish until a
 * fact check in another run has passed every one (sigp_verify()). What was not found says "Not stated on the pages we checked."
 *
 * Rules (tests/signage-platforms.test.php): each page says when its own vendor is the better choice, and what that vendor can do beyond
 * scheduling; no price, customer or count of another vendor; nothing disparaging; no vendor is called insecure, and no page mentions a security
 * incident (the two cited ones are on /digital-signage/, which names no vendor in them, so that page links the guide only); no Vistar Media;
 * "personalisation" with an S; no city or country.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

require_once __DIR__ . '/security-claim.php'; // the one wording of the security point
require_once __DIR__ . '/alternatives.php';   // alt_vendors(), alt_labels(), alt_src_label()

const SIGP_SITE         = 'https://personalisationhub.com';
const SIGP_GUIDE        = 'best-digital-signage-software-for-retail';
const SIGP_CMS          = 'Signage CMS';
const SIGP_MANAGED      = 'Managed service or turnkey solution'; // Spectrio's page says "turnkey solution", never managed service
const SIGP_MEDIA        = 'Retail media';
const SIGP_PERSONALISED = 'Personalised or interactive signage'; // Scala's pages say interactive, never personalised
const SIGP_NS           = 'Not stated on the pages we checked.';
const SIGP_LINK_CLASS   = 'ph-sigp-more'; // in the Fusion Signage and Engagis pages' Elementor data once they link here

/** The options, one entry each: layer, what it is, when to choose it, the pages its facts come from (label => URL), its page on this site. */
function sigp_vendors() {
	$alt  = alt_vendors();
	// $own: the words these pages use where alternatives.php's are not on the vendor's pages (alternatives.php itself feeds other live pages and is not changed here).
	$from = function ( $k, $layer, $own = array() ) use ( $alt ) {
		return array( 'layer' => $layer ) + $own + array_diff_key( $alt[ $k ], array( 'checked' => 1 ) ); // no read date: no row here says "December 2026" beside a vendor
	};
	return array(
		'ph'          => array(
			'name'   => 'Personalisation Hub',
			'layer'  => SIGP_PERSONALISED,
			'what'   => 'Retail software you run in your own AWS account, on the screens you already have. Each screen plays the version of a campaign that fits the store, the local conditions, who is passing or a loyalty member who has checked in. Brands can buy ad slots on the same screens.',
			'choose' => 'You want screens personalised by store, audience and loyalty data, results compared with your point of sale data, and ad slots sold to brands. ' . sec_claim() . ' ' . sec_mirror(),
			'src'    => array(),
			'ph_src' => array( 'comparison.php cmp_content() rows "Security and hosting", "Personalisation at the screen", "Ways to sell slots"', 'signage-answers.php sa_content() (passer-by, hardware, POS data) and its Help Centre sources' ),
			'path'   => null, // the page links /digital-signage/ under "Read more"
		),
		'navori'      => array(
			'name'   => 'Navori',
			'layer'  => SIGP_PERSONALISED,
			'what'   => 'Digital signage software (Navori QL) that can change content by time of day, weather, point of sale data or audience demographics read by computer vision.',
			'choose' => 'You want to set rules, on live data and audience demographics, for what each screen plays.',
			'src'    => array( 'Content automation' => 'https://navori.com/content-automation/', 'Data-driven content' => 'https://navori.com/blog/data-driven-content-automation-software/' ),
			'path'   => null,
		),
		'scala'       => array(
			'name'   => 'Scala',
			'layer'  => SIGP_PERSONALISED,
			'what'   => 'Digital signage software for retail, with touch and sensor-based interactive displays that help shoppers explore and compare products.',
			'choose' => 'You want shoppers to use the display themselves to find a product.',
			'src'    => array( 'Interactive experiences' => 'https://www.scala.com/solutions/interactive-experiences/', 'IXM Platform' => 'https://www.scala.com/ixm-platform/' ),
			'path'   => null,
		),
		'broadsign'   => $from(
			'broadsign',
			SIGP_MEDIA,
			array(
				'what' => 'A digital signage and out-of-home advertising platform that sells screens programmatically through its own SSP.',
				'src'  => array_values( array_diff( $alt['broadsign']['src'], array( 'https://broadsign.com/security-statement/' ) ) ), // that page backed "hosted by Broadsign" only
			)
		),
		'onq'         => $from(
			'onq',
			SIGP_MEDIA,
			array(
				'what'   => 'A retail media infrastructure company with LCD and LED displays, fabrication and installation, a cloud CMS (onQ CMS) and a programmatic SSP.',
				'choose' => 'You want one company for screens, fabrication, installation and field service.',
			)
		),
		'mood'        => array(
			'name'   => 'Mood Media',
			'layer'  => SIGP_MANAGED,
			'what'   => 'Retail digital signage with installation, content made in its own studio, and a team that can schedule and manage the content for you.',
			'choose' => 'You want someone else to make, schedule and manage what your screens show.',
			'src'    => array( 'Retail digital signage' => 'https://us.moodmedia.com/sight/retail-digital-signage/' ),
			'path'   => null,
		),
		'spectrio'    => array(
			'name'   => 'Spectrio',
			'layer'  => SIGP_MANAGED,
			'what'   => 'Digital signage with hardware, creative content and customer service from one supplier.',
			'choose' => 'You want ready-made and custom content supplied together with the hardware.',
			'src'    => array( 'Retail' => 'https://www.spectrio.com/industries/retail/' ),
			'path'   => null,
		),
		'engagis'     => $from(
			'engagis',
			SIGP_MANAGED,
			array(
				'what'   => 'Digital signage and audiovisual (AV) solutions on its own Impress Plus platform, with Signage as a Service as a managed service.',
				'choose' => 'You want a managed service, with a team that creates the content and monitors playback.',
			)
		),
		'optisigns'   => array(
			'name'   => 'OptiSigns',
			'layer'  => SIGP_CMS,
			'what'   => 'Digital signage software with playlists, scheduling, templates and apps, managed remotely from web or mobile.',
			'choose' => 'You mainly need to schedule your own content.',
			'src'    => array( 'Pricing and plans' => 'https://www.optisigns.com/pricing' ),
			'path'   => '/optisigns-alternatives/',
		),
		'yodeck'      => array(
			'name'   => 'Yodeck',
			'layer'  => SIGP_CMS,
			'what'   => 'Cloud digital signage software, managed from one web dashboard, that plays promotions by time, day or location.',
			'choose' => 'You mainly need to schedule your own content, and want a player supplied for each screen.',
			'src'    => array( 'Retail' => 'https://www.yodeck.com/solutions/retail-digital-signage/', 'How it works' => 'https://www.yodeck.com/how-it-works/', 'Pricing and plans' => 'https://www.yodeck.com/pricing/' ),
			'path'   => '/yodeck-alternatives/',
		),
		'screencloud' => array(
			'name'   => 'ScreenCloud',
			'layer'  => SIGP_CMS,
			'what'   => 'Digital signage software with playlists, scheduled channels and apps, including dashboards of company data.',
			'choose' => 'You mainly need to schedule content, and want company dashboards on screens as well.',
			'src'    => array( 'ScreenCloud Studio' => 'https://screencloud.com/studio', 'Dashboards' => 'https://screencloud.com/dashboards' ),
			'path'   => '/screencloud-alternatives/',
		),
		'fusion'      => $from( 'fusion', SIGP_CMS, array( 'choose' => 'You only need to design, schedule and manage your own store content.' ) ),
		'telemetrytv' => array(
			'name'   => 'TelemetryTV',
			'layer'  => SIGP_CMS,
			'what'   => 'Cloud digital signage software for scheduling playlists and managing devices across stores, with an API that sends content to each location.',
			'choose' => 'You have developers who will send content to each store through an API.',
			'src'    => array( 'Retail' => 'https://www.telemetrytv.com/verticals/retail-digital-signage/', 'Features' => 'https://www.telemetrytv.com/digital-signage-software-features/' ),
			'path'   => null,
		),
	);
}

/** Personalisation Hub's side of the side by side tables: topic => text. The same on every page. */
function sigp_ph_cells() {
	return array(
		SEC_ROW                         => sec_cell( 'your' ),
		'Scheduling content'            => 'Campaigns play all day, at set times or during each store\'s own opening hours, and repeat as you choose.', // Help Centre: Schedule a campaign
		'Personalisation at the screen' => 'The screen plays the version that fits the moment: the store, the local conditions, who is passing, or a loyalty member who has checked in.',
		'Selling ad slots to brands'    => 'Each screen\'s rotation is split into slots. You keep some for your own campaigns and sell the rest as direct deals, programmatic guaranteed deals or open auction. Nothing plays until you approve it.',
		'Hardware'                      => 'The player is a progressive web app that runs on any digital signage hardware, so you can keep the screens you have.',
	);
}

/** "When Personalisation Hub suits better": the same lines on every alternatives page. */
function sigp_ph_suits() {
	return array(
		sec_suits(),
		'You want each screen to play the version that fits the store, the local conditions or a loyalty member who has checked in.',
		'You want to run your screens as retail media: brands choose stores, screens and dates, and book ad slots themselves.',
		'You want to compare what played with your point of sale data, in the same store and hour.',
		'You want screens, queues, appointments and mobile store sites on one platform.',
	);
}

/** The lines of "When <vendor> is the better choice" that are about the reader and Personalisation Hub, not about the vendor. */
function sigp_reader_lines() {
	return array(
		'You only need to schedule your own content, and have no ad slots to sell. Personalisation Hub does more than that job needs.',
		'You have only a few screens. Personalisation Hub charges a base platform licence as well as a price for each display.',
		sec_vendor_suits(),
	);
}

/** The four pages, keyed by slug. 'options' are the rows, by layer; 'side' the vendor's cells: topic => [text, sources]. */
function sigp_pages() {
	$alt = function ( $vendor, $seo, $meta, $answer, $options, $side, $suits, $ids ) {
		$name = sigp_vendors()[ $vendor ]['name'];
		return array(
			'kind'         => 'alternatives',
			'vendor'       => $vendor,
			'label'        => $name . ' alternatives',
			'h1'           => $name . ' alternatives for retail',
			'title'        => $seo,
			'meta'         => $meta,
			'answer'       => $answer,
			'options'      => $options,
			'side'         => $side,
			'vendor_suits' => $suits,
			'targets'      => $ids,
		);
	};
	return array(
		'optisigns-alternatives'   => $alt(
			'optisigns',
			'OptiSigns Alternatives for Retail Stores | Personalisation Hub',
			'OptiSigns alternatives for retail by layer: signage CMS, managed service, retail media and personalised signage, with sources and when each suits.',
			'The best OptiSigns alternative depends on the job. To schedule content, consider Yodeck, ScreenCloud or Fusion Signage. For a managed service, consider Mood Media or Engagis. For screens personalised by store, audience and loyalty data, with ad slots sold to brands, choose Personalisation Hub. If scheduling is all you need, OptiSigns may already be enough.',
			array( 'ph', 'navori', 'broadsign', 'onq', 'mood', 'engagis', 'yodeck', 'screencloud', 'fusion' ),
			array(
				SEC_ROW                         => array( 'Hosted on Amazon AWS, Google Cloud Platform and Digital Ocean. OptiSigns lists a SOC 2 Type 2 report, and its pricing page lists an on-premise or private cloud option.', array( 'Trust center' => 'https://www.optisigns.com/trust-center', 'Pricing and plans' => 'https://www.optisigns.com/pricing' ) ),
				'Scheduling content'            => array( 'Playlists and schedules, with templates and apps to make the content.', array( 'Pricing and plans' => 'https://www.optisigns.com/pricing' ) ),
				'Personalisation at the screen' => array( 'Its AI camera feature estimates the gender and age group of the viewer and can change the content to match. Its API tools can update content from point of sale data. Offers for a known loyalty member: ' . SIGP_NS, array( 'AI camera FAQs' => 'https://support.optisigns.com/hc/en-us/articles/360058259834-Audience-Intelligence-AI-Camera-FAQs', 'API and workflow integration' => 'https://www.optisigns.com/product/paas/api-and-workflow-integration' ) ),
				'Selling ad slots to brands'    => array( 'Its Ads Portal is for selling ad campaigns on your screens. The page describes it as a beta for selected enterprise networks.', array( 'Ads Portal' => 'https://www.optisigns.com/ads-portal' ) ),
				'Hardware'                      => array( 'Runs on its own players and on Windows, macOS, Linux and Raspberry Pi devices.', array( 'Free plan' => 'https://support.optisigns.com/hc/en-us/articles/33940834613139-What-Do-I-Get-With-an-OptiSigns-Free-Plan' ) ),
			),
			array( array( 'You want to try it on a few screens first: OptiSigns has a free plan. Scheduling comes with its paid plans.', array( 'Free plan' => 'https://support.optisigns.com/hc/en-us/articles/33940834613139-What-Do-I-Get-With-an-OptiSigns-Free-Plan' ) ) ),
			array( 'retail-digital-signage-08' )
		),
		'yodeck-alternatives'      => $alt(
			'yodeck',
			'Yodeck Alternatives for Retail Stores | Personalisation Hub',
			'Yodeck alternatives for retail by layer: signage CMS, managed service, retail media and personalised signage, with sources and when each one suits.',
			'The best Yodeck alternative depends on the job. To schedule content, consider OptiSigns, ScreenCloud or Fusion Signage. For a managed service, consider Engagis. For screens personalised by store, audience and loyalty data, with ad slots sold to brands, choose Personalisation Hub. If scheduling is all you need, Yodeck may already be enough.',
			array( 'ph', 'scala', 'broadsign', 'onq', 'spectrio', 'engagis', 'optisigns', 'screencloud', 'fusion' ),
			array(
				SEC_ROW                         => array( 'Hosted on AWS. Yodeck says it is ISO 27001 certified, and that data is encrypted in transit and at rest.', array( 'Security' => 'https://www.yodeck.com/digital-signage-security/', 'How secure is Yodeck?' => 'https://www.yodeck.com/docs/user-manual/how-secure-is-yodeck/' ) ),
				'Scheduling content'            => array( 'Playlists, promotions and seasonal updates play automatically by time, day or location.', array( 'Retail' => 'https://www.yodeck.com/solutions/retail-digital-signage/' ) ),
				'Personalisation at the screen' => array( 'Media tags filter what each screen plays, and its API can change content from outside systems such as inventory, CRM or weather services. Offers for a known loyalty member: ' . SIGP_NS, array( 'Media filtering' => 'https://www.yodeck.com/docs/user-manual/media-filtering/', 'API' => 'https://www.yodeck.com/use-cases/digital-signage-api/' ) ),
				'Selling ad slots to brands'    => array( 'You can run out-of-home advertising campaigns on it from one dashboard, by location, moment or condition. Brands booking slots themselves: ' . SIGP_NS, array( 'DOOH advertising' => 'https://www.yodeck.com/solutions/dooh-advertising/' ) ),
				'Hardware'                      => array( 'Its own player is a Raspberry Pi set up in advance. An annual subscription includes a player for each screen.', array( 'Players' => 'https://www.yodeck.com/digital-signage-players/', 'Pricing and plans' => 'https://www.yodeck.com/pricing/' ) ),
			),
			array( array( 'You want the player supplied: an annual Yodeck subscription includes one for each screen.', array( 'Pricing and plans' => 'https://www.yodeck.com/pricing/' ) ) ),
			array( 'retail-digital-signage-09' )
		),
		'screencloud-alternatives' => $alt(
			'screencloud',
			'ScreenCloud Alternatives for Retail | Personalisation Hub',
			'ScreenCloud alternatives for retail by layer: signage CMS, managed service, retail media and personalised signage, with sources and when each suits.',
			'The best ScreenCloud alternative depends on the job. To schedule content, consider OptiSigns, Yodeck or TelemetryTV. For a managed service, consider Mood Media or Engagis. For screens personalised by store, audience and loyalty data, with ad slots sold to brands, choose Personalisation Hub. If scheduling and dashboards are all you need, ScreenCloud may already be enough.',
			array( 'ph', 'navori', 'broadsign', 'onq', 'mood', 'engagis', 'optisigns', 'yodeck', 'fusion', 'telemetrytv' ),
			array(
				SEC_ROW                         => array( 'ScreenCloud says it is audited every year for SOC 2 Type 2, and that data is encrypted in transit and at rest.', array( 'Security' => 'https://screencloud.com/security' ) ),
				'Scheduling content'            => array( 'Channels hold the content and its schedule, and playlists can go to one screen or a group of screens.', array( 'ScreenCloud Studio' => 'https://screencloud.com/studio', 'Scheduling' => 'https://screencloud.com/digital-signage/scheduling' ) ),
				'Personalisation at the screen' => array( 'Data feeds can go into a layout, and its API can cast content to a screen automatically. Offers for a known loyalty member: ' . SIGP_NS, array( 'ScreenCloud Studio' => 'https://screencloud.com/studio', 'Scheduling' => 'https://screencloud.com/digital-signage/scheduling' ) ),
				'Selling ad slots to brands'    => array( 'Its guide explains how to set up an advertising network on your screens, and its Vengo app lets national programmatic campaigns bid for spots on them.', array( 'Ad networks' => 'https://screencloud.com/digital-signage/ad-network' ) ),
				'Hardware'                      => array( 'Works with many media players, and sells devices that run its own ScreenCloud OS.', array( 'ScreenCloud OS' => 'https://screencloud.com/os', 'Ad networks' => 'https://screencloud.com/digital-signage/ad-network' ) ),
			),
			array( array( 'You also want company dashboards on screens, such as Power BI or Tableau reports.', array( 'Dashboards' => 'https://screencloud.com/dashboards' ) ) ),
			array( 'retail-digital-signage-10' )
		),
		SIGP_GUIDE                 => array(
			'kind'      => 'guide',
			'label'     => 'Best digital signage software for retail',
			'h1'        => 'Best digital signage software for retail',
			'title'     => 'Best Digital Signage Software for Retail | Personalisation Hub',
			'meta'      => 'The best digital signage software for retail, grouped by job: signage CMS, managed service, retail media and personalised signage, with sources.',
			'answer'    => 'The best digital signage software for a retailer depends on the job. To schedule content, look at OptiSigns, Yodeck, ScreenCloud or Fusion Signage. For a managed service, look at Mood Media or Engagis. To sell screen time, look at Broadsign or onQ Digital. For personalised screens in your own AWS account, look at Personalisation Hub.',
			'method_h2' => 'How this list works',
			'method'    => 'We make Personalisation Hub, so read this list with that in mind. It is grouped by the job to be done and in alphabetical order inside each group, not ranked. Every other vendor is described from its own website, and the source is beside it.',
			'groups'    => array(
				array( 'layer' => SIGP_CMS, 'h2' => 'Signage CMS: schedule your own content', 'intro' => 'Start here if you only need to put your own content on your screens at the right time. You do not need a personalisation or retail media platform for that.', 'options' => array( 'fusion', 'optisigns', 'screencloud', 'telemetrytv', 'yodeck' ) ),
				array( 'layer' => SIGP_MANAGED, 'h2' => 'Managed service or turnkey solution: a supplier provides it for you', 'intro' => 'Choose from these when you want a supplier to provide the hardware, the content or the day-to-day running.', 'options' => array( 'engagis', 'mood', 'spectrio' ) ),
				array( 'layer' => SIGP_MEDIA, 'h2' => 'Retail media: sell time on the screens', 'intro' => 'Choose from these when brands will pay for time on your screens. Personalisation Hub sells ad slots too; it is listed once, in the next group.', 'options' => array( 'broadsign', 'onq' ) ),
				array( 'layer' => SIGP_PERSONALISED, 'h2' => 'Personalised or interactive signage: each screen responds', 'intro' => 'Choose from these when two stores, or two shoppers, should see different content.', 'options' => array( 'navori', 'ph', 'scala' ) ),
			),
			'ph_h2'     => 'Personalisation Hub, checked against the same questions',
			'targets'   => array( 'retail-digital-signage-06', 'retail-digital-signage-07' ),
		),
	);
}

/** Source list as [{label, url}]: a label given here, or the address itself for a list reused from alternatives.php. */
function sigp_src( $src ) {
	$out = array();
	foreach ( $src as $label => $url ) {
		$out[] = array( 'label' => is_int( $label ) ? alt_src_label( $url ) : $label, 'url' => $url );
	}
	return $out;
}

/** Table rows for vendor keys. $stay: the page's own vendor, last, as "Staying with <vendor>". */
function sigp_rows( $keys, $stay = null ) {
	$v    = sigp_vendors();
	$rows = array();
	foreach ( $stay ? array_merge( $keys, array( $stay ) ) : $keys as $k ) {
		$o      = $v[ $k ];
		$rows[] = array( 'key' => $k, 'option' => ( $k === $stay ? 'Staying with ' : '' ) . $o['name'], 'src' => sigp_src( $o['src'] ) ) + $o;
	}
	return $rows;
}

/** The links under a page: [label, path]. $live: the slugs of these pages that a link may go to. */
function sigp_links( $slug, $live ) {
	$out = array();
	foreach ( sigp_pages() as $s => $p ) {
		if ( $s !== $slug && 'alternatives' === $p['kind'] && in_array( $s, (array) $live, true ) ) {
			$out[] = array( $p['label'], '/' . $s . '/' );
		}
	}
	foreach ( array( CMP_FUSION_SLUG, CMP_ENG_SLUG ) as $s ) {
		$out[] = array( alt_pages()[ $s ]['label'], '/' . $s . '/' );
	}
	return $out;
}

/** One page's text with its derived parts: rows, side by side table, lists, links. */
function sigp_get( $slug, $live = null ) {
	$pages = sigp_pages();
	if ( ! isset( $pages[ $slug ] ) ) {
		return null;
	}
	$p         = $pages[ $slug ];
	$l         = alt_labels();
	$ph        = sigp_ph_cells();
	$live      = null === $live ? array_keys( $pages ) : $live;
	$p['slug'] = $slug;
	$p['path'] = '/' . $slug . '/';
	$p['url']  = SIGP_SITE . $p['path'];
	$p['note'] = 'Facts about other vendors come from the pages linked in their row.';
	$p['cta']  = $l['cta'];
	if ( 'alternatives' === $p['kind'] ) {
		$name        = sigp_vendors()[ $p['vendor'] ]['name'];
		$p['tables'] = array( array( 'h2' => $p['label'] . ' by layer', 'rows' => sigp_rows( $p['options'], $p['vendor'] ) ) );
		$rows        = array();
		foreach ( $p['side'] as $topic => $c ) {
			$rows[] = array( 'topic' => $topic, 'cells' => array( array( 'text' => $c[0], 'src' => sigp_src( $c[1] ) ), array( 'text' => $ph[ $topic ], 'src' => array() ) ) );
		}
		$p['head']     = array( 'h2' => $name . ' and Personalisation Hub side by side', 'cols' => array( $name, 'Personalisation Hub' ), 'rows' => $rows, 'note' => 'Facts about ' . $name . ' come from the pages linked in each row.' );
		$reader        = sigp_reader_lines();
		$plain         = function ( $t ) { return array( 'text' => $t, 'src' => array() ); };
		$own           = array_map( function ( $s ) { return array( 'text' => $s[0], 'src' => sigp_src( $s[1] ) ); }, $p['vendor_suits'] );
		$p['sections'] = array(
			array( 'h2' => 'When ' . $name . ' is the better choice', 'items' => array_merge( array( $plain( $reader[0] ) ), $own, array_map( $plain, array_slice( $reader, 1 ) ) ) ),
			array( 'h2' => $l['ph_h2'], 'items' => array_map( $plain, sigp_ph_suits() ) ),
		);
	} else {
		$p['tables'] = array_map( function ( $g ) { return array( 'h2' => $g['h2'], 'intro' => $g['intro'], 'rows' => sigp_rows( $g['options'] ) ); }, $p['groups'] );
		$rows        = array();
		foreach ( $ph as $topic => $text ) {
			$rows[] = array( 'topic' => $topic, 'cells' => array( array( 'text' => $text, 'src' => array() ) ) );
		}
		$p['head']     = array( 'h2' => $p['ph_h2'], 'cols' => array( 'Personalisation Hub' ), 'rows' => $rows, 'note' => sec_claim() . ' ' . sec_mirror() );
		$p['sections'] = array();
	}
	$p['also'] = sigp_links( $slug, $live );
	$p['more'] = array();
	if ( SIGP_GUIDE !== $slug && in_array( SIGP_GUIDE, $live, true ) ) {
		$p['more'][] = array( $pages[ SIGP_GUIDE ]['label'], '/' . SIGP_GUIDE . '/' );
	}
	$p['more'][] = array( 'Digital signage with Personalisation Hub', '/digital-signage/' );
	return $p;
}

/**
 * What a fact check in another run must pass before the pages are published (tools/signage-platform-pages.mjs factcheck): each vendor's row,
 * its cells and its line in "When <vendor> is the better choice", and each page's opening answer. The shape is alternatives-pages.mjs's.
 */
function sigp_verify() {
	$v   = sigp_vendors();
	$out = array();
	// A source that backs one detail of a vendor's row goes with an answer only when the answer says that word: the checker refuses a source that says nothing about the answer.
	// null: a page that backs only its vendor's own row (its player, its price, its install work, its home page) and no clause of any answer.
	$only = array(
		'https://screencloud.com/dashboards'                 => 'dashboards',
		'https://www.yodeck.com/how-it-works/'               => null,
		'https://www.yodeck.com/pricing/'                    => null,
		'https://fusionsignage.com.au/'                      => null,
		'https://engagis.com/impress-plus-software/'         => null,
		'https://broadsign.com/security-statement/'          => null,
		'https://broadsign.com/ad-server/'                   => null,
		'https://broadsign.com/'                             => null,
		'https://www.onqdigitalgroup.com.au/services/build'  => null,
		'https://www.onqdigitalgroup.com.au/'                => null,
	);
	$add  = function ( $id, $name, $statement, $layer, $choose, $lines, $urls ) use ( &$out ) {
		$out[] = array( 'vendor' => $id, 'name' => $name, 'statement' => $statement, 'layer' => $layer, 'choose' => $choose, 'lines' => $lines, 'urls' => array_values( array_unique( $urls ) ) );
	};
	foreach ( $v as $k => $o ) {
		if ( 'ph' !== $k ) {
			$add( $k, $o['name'], $o['what'], $o['layer'], $o['choose'], array(), array_values( $o['src'] ) );
		}
	}
	foreach ( sigp_pages() as $slug => $p ) {
		if ( 'alternatives' === $p['kind'] ) {
			foreach ( $p['side'] as $topic => $c ) {
				$add( 'side:' . $p['vendor'] . ':' . $topic, $v[ $p['vendor'] ]['name'] . ', ' . $topic, $c[0], '', '', array(), array_values( $c[1] ) );
			}
			foreach ( $p['vendor_suits'] as $i => $s ) {
				$add( 'suits:' . $p['vendor'] . ':' . $i, $v[ $p['vendor'] ]['name'] . ', better choice', $s[0], '', '', array(), array_values( $s[1] ) );
			}
		}
		$urls = array();
		foreach ( $v as $o ) {
			$urls = false !== strpos( $p['answer'], $o['name'] ) ? array_merge( $urls, array_values( $o['src'] ) ) : $urls;
		}
		$urls = array_filter( $urls, function ( $u ) use ( $only, $p ) { return ! array_key_exists( $u, $only ) || ( null !== $only[ $u ] && false !== strpos( $p['answer'], $only[ $u ] ) ); } );
		$add( 'answer:' . $slug, 'The answer on /' . $slug . '/', $p['answer'], '', '', array(), $urls );
	}
	return $out;
}

/* ------------------------------------------------------------------ Markdown twin */

function sigp_md_src( $src ) {
	return $src ? ' Source: ' . implode( ', ', array_map( function ( $s ) { return '[' . $s['label'] . '](' . $s['url'] . ')'; }, $src ) ) : '';
}

function sigp_md_links( $links ) {
	return implode( ', ', array_map( function ( $l ) { return '[' . $l[0] . '](' . SIGP_SITE . $l[1] . ')'; }, $links ) );
}

/** The twin (?format=md), in page order. $faq: [[question, answer markdown], ...], the published entries; $updated "j F Y". */
function sigp_twin( $slug, $updated = '', $faq = array(), $live = null ) {
	$c    = sigp_get( $slug, $live );
	$cols = alt_labels()['cols'];
	$md   = '# ' . $c['h1'] . "\n\n> " . $c['meta'] . "\n\nSource: " . $c['url'] . "\n\n" . $c['answer'] . "\n\n";
	$md  .= '' !== trim( (string) $updated ) ? 'Last updated: ' . trim( (string) $updated ) . "\n\n" : '';
	$md  .= '[' . $c['cta'][0] . '](' . $c['cta'][1] . ")\n\n";
	$md  .= isset( $c['method'] ) ? '## ' . $c['method_h2'] . "\n\n" . $c['method'] . "\n\n" : '';
	foreach ( $c['tables'] as $t ) {
		$md .= '## ' . $t['h2'] . "\n\n" . ( isset( $t['intro'] ) ? $t['intro'] . "\n\n" : '' );
		$md .= '| Option | ' . implode( ' | ', $cols ) . " |\n| --- | --- | --- | --- |\n";
		foreach ( $t['rows'] as $r ) {
			$src = $r['src'] ? sigp_md_src( $r['src'] ) . '.' : '';
			$md .= '| **' . cmp_md_cell( $r['option'] ) . '** | ' . $r['layer'] . ' | ' . cmp_md_cell( $r['what'] ) . $src . ' | ' . cmp_md_cell( $r['choose'] ) . " |\n";
		}
		$md .= "\n" . $c['note'] . "\n\n";
	}
	$h   = $c['head'];
	$md .= '## ' . $h['h2'] . "\n\n| | " . implode( ' | ', $h['cols'] ) . " |\n|" . str_repeat( ' --- |', count( $h['cols'] ) + 1 ) . "\n";
	foreach ( $h['rows'] as $r ) {
		$md .= '| **' . $r['topic'] . '** | ' . implode( ' | ', array_map( function ( $x ) { return cmp_md_cell( $x['text'] ) . ( $x['src'] ? sigp_md_src( $x['src'] ) . '.' : '' ); }, $r['cells'] ) ) . " |\n";
	}
	$md .= "\n" . $h['note'] . "\n\n";
	foreach ( $c['sections'] as $s ) {
		$md .= '## ' . $s['h2'] . "\n\n";
		foreach ( $s['items'] as $i ) {
			$md .= '- ' . $i['text'] . ( $i['src'] ? sigp_md_src( $i['src'] ) . '.' : '' ) . "\n";
		}
		$md .= "\n";
	}
	if ( $faq ) {
		$md .= "## Questions\n\n";
		foreach ( $faq as $qa ) {
			$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
		}
	}
	$md .= 'Also compare: ' . sigp_md_links( $c['also'] ) . "\n\nRead more: " . sigp_md_links( $c['more'] ) . "\n\n";
	return $md . 'Try it: [' . $c['cta'][0] . '](' . $c['cta'][1] . ")\n";
}

/** The line that the Fusion Signage and Engagis pages carry: [label, path] for each live page here, the guide first. */
function sigp_more_links( $live ) {
	$out = array();
	foreach ( array_merge( array( SIGP_GUIDE ), array_diff( array_keys( sigp_pages() ), array( SIGP_GUIDE ) ) ) as $s ) {
		if ( in_array( $s, (array) $live, true ) ) {
			$out[] = array( sigp_pages()[ $s ]['label'], '/' . $s . '/' );
		}
	}
	return $out;
}

/** That line in the page's twin, before its closing "Try it". */
function sigp_alt_twin( $twin, $live ) {
	$links = sigp_more_links( $live );
	$at    = strrpos( $twin, 'Try it: [' );
	return $links && false !== $at ? substr( $twin, 0, $at ) . 'Digital signage: ' . sigp_md_links( $links ) . "\n\n" . substr( $twin, $at ) : $twin;
}

/** llms.txt: a line per page at the end of "## Comparisons" (made before "## Pricing and trial" when there is none), never twice. $pages: h1, url and answer. */
function sigp_llms_add( $text, $pages ) {
	$text  = (string) $text;
	$lines = '';
	foreach ( $pages as $c ) {
		if ( false === strpos( $text, $c['url'] . '?format=md' ) ) {
			$lines .= '- [' . $c['h1'] . '](' . $c['url'] . '?format=md): ' . $c['answer'] . "\n";
		}
	}
	if ( '' === $lines ) {
		return $text;
	}
	if ( preg_match( '/^## Comparisons\n\n((?:- [^\n]*\n)*)/m', $text, $m, PREG_OFFSET_CAPTURE ) ) {
		$at = $m[1][1] + strlen( $m[1][0] );
		return substr( $text, 0, $at ) . $lines . substr( $text, $at );
	}
	$sec = "## Comparisons\n\n" . $lines . "\n";
	$at  = strpos( $text, '## Pricing and trial' );
	return false === $at ? rtrim( $text ) . "\n\n" . rtrim( $sec ) . "\n" : substr( $text, 0, $at ) . $sec . substr( $text, $at );
}

/** The live pages' lines, the guide first. */
function sigp_llms_filter( $text, $live ) {
	return sigp_llms_add( $text, array_map( function ( $l ) { return sigp_get( trim( $l[1], '/' ) ); }, sigp_more_links( $live ) ) );
}

/* ------------------------------------------------------------------ WordPress glue (cmp_page() decides what is live) */

function sigp_live_slugs() {
	return array_values( array_filter( array_keys( sigp_pages() ), __NAMESPACE__ . '\\cmp_live' ) );
}

/** A live page's twin, with its published questions once it has any. */
function sigp_live_twin( $slug ) {
	$p   = cmp_page( $slug );
	$faq = $p && function_exists( __NAMESPACE__ . '\\faq_entries_page_moved' ) && faq_entries_page_moved( (int) $p->ID ) ? faq_entries_qa_md( (int) $p->ID ) : array();
	return sigp_twin( $slug, cmp_updated( $slug ), $faq, sigp_live_slugs() );
}

function sigp_current_slug() {
	foreach ( array_keys( sigp_pages() ) as $slug ) {
		if ( cmp_is_page( $slug ) ) {
			return $slug;
		}
	}
	return null;
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_CMP_TEST' ) && ! function_exists( __NAMESPACE__ . '\\sigp_hooked' ) ) {
	function sigp_hooked() {
		return true;
	}
	add_action( 'wp_head', function () {
		$slug = sigp_current_slug();
		if ( null !== $slug ) {
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( SIGP_SITE . '/' . $slug . '/?format=md' ) . '">' . "\n";
		}
	}, 21 );
	add_filter( 'ph_llms_txt', function ( $text ) {
		return sigp_llms_filter( $text, sigp_live_slugs() );
	}, 30 ); // after omni-platforms.php and alternatives.php (29)
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		foreach ( sigp_live_slugs() as $slug ) {
			$c     = sigp_get( $slug );
			$pages = array_merge( (array) $pages, array( array( 'title' => $c['h1'], 'url' => $c['url'], 'summary' => $c['meta'], 'md' => sigp_live_twin( $slug ) ) ) );
		}
		return $pages;
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		return array_values( array_unique( array_merge( (array) $paths, array_map( function ( $s ) { return '/' . $s . '/'; }, sigp_live_slugs() ) ) ) );
	} );
	// The twins of the Fusion Signage and Engagis pages (alternatives.php), once the page itself carries the line.
	add_filter( 'ph_alt_twin', function ( $twin, $slug ) {
		$p = in_array( $slug, array( CMP_FUSION_SLUG, CMP_ENG_SLUG ), true ) ? cmp_page( $slug ) : null;
		return $p && false !== strpos( (string) get_post_meta( (int) $p->ID, '_elementor_data', true ), SIGP_LINK_CLASS ) ? sigp_alt_twin( $twin, sigp_live_slugs() ) : $twin;
	}, 10, 2 );
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		$slug = sigp_current_slug();
		if ( null === $slug ) {
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . SIGP_SITE . '/' . $slug . '/>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo sigp_live_twin( $slug ); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
}
