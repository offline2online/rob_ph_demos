<?php
/**
 * /self-hosted-retail-media-platform/ : self-hosted vs SaaS retail media, and the two objections AI answers raise against self-hosting (27 Dec
 * 2026, ticket mn2m9o5Txj04fyRlISVq; visibility questions retail-media-12 and retail-media-14, with -15 and -18 related).
 * See ph-website/README.md -> "Self-hosted vs SaaS retail media platform".
 *
 * The visible page and the lines that link to it are ELEMENTOR content built from this text by tools/self-hosted-retail-media-page.mjs. This
 * file never writes a post and prints nothing visible: once the page is published (cmp_page()) it adds its ?format=md twin, its /llms.txt line,
 * its PH Agent Endpoint page and its robots.txt allow line; once /industries/retail-media/ carries its line, that page's twin does too. Before
 * that every hook is a no-op, so this file can deploy ahead of the page.
 *
 * What may be said (binding, from the ticket):
 *   - Advertiser login, advertisers managing their own campaigns and seeing their own results ARRIVE WITH RELEASE 5.0. The live release is 4.2
 *     (faq/data/releases.json: 5.0 is a draft), so every such sentence names Release 5.0. When 5.0 is live, change the words here, run the tool
 *     again and change the two Answer Engine entries.
 *   - No engineering team is needed. Someone with basic AWS knowledge is, and the page says so ("AWS deployment: prerequisites").
 *   - The SaaS column is generic: no vendor is named and none is called worse.
 *   - Every row and item names its sources: shrm_help() keys, 'page:<path>' for our own published pages, or SHRM_DOC for the message house.
 * Questions live in the PH Agent Console's Answer Engine only (data/self-hosted-retail-media-questions.json is the preview's copy).
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

require_once __DIR__ . '/signage-angles.php'; // siga_help(), siga_md_links(), siga_md_table()

const SHRM_SLUG    = 'self-hosted-retail-media-platform';
const SHRM_LINE_ID = 'ph-shrm-more';
const SHRM_LINK    = 'Self-hosted vs SaaS retail media platform: which should a retailer choose?';
/** backlog-tracker/promote/brand-guidelines.md, "Message house": what advertiser self-service is. It does not say which release is live. */
const SHRM_DOC     = 'doc:message-house';
const SHRM_R5      = 'page:/release-5-0-keep-your-data/';

/** The Help Centre sentences the page rests on, on top of siga_proof(). The test fails when an article no longer says one. */
function shrm_proof() {
	return array(
		'prereq'    => array( 'guided step by step and needs no AWS expertise', 'Ongoing operation assumes the following baseline knowledge.', 'Managing user roles and permissions', 'Configuring DNS for a custom domain' ),
		'install'   => array( 'a little over an hour, of which roughly 7 minutes is hands-on', 'Add 2 CNAME records' ),
		'lifecycle' => array( 'announced on the AWS Marketplace product detail page', 'Version notes and migration guidance', 'Automated backups on by default', 'Point-in-time restore', 'Backup policy is yours to set', 'Billed separately by AWS; not included in the licence fee', 'Service status is visible in the AWS Console' ),
		'security'  => array( 'nothing about your stores, campaigns or customers is held by Personalisation Hub itself', 'nothing is pushed into your account automatically' ),
		'support'   => array( 'standard first-response target of 4 business hours' ),
		'trial'     => array( 'starts a 30-day free trial of the platform licence' ),
		'insights'  => array( 'select Download CSV or Download JSON', '1 row per line item' ),
		'uses'      => array( 'use their own first-party and loyalty data to target advertiser campaigns on in-store screens' ),
		'about'     => array( 'The player is a progressive web app (PWA) that runs on any digital signage hardware' ),
	);
}

/**
 * The page. 'intro': the hero's one paragraph. 'answer': the direct answer, first thing under the hero. 'sections' in page order: 'h2', then
 * 'p' (paragraphs), 'ul' (list) and 'table' (cols, rows; first cell the row heading), each text as [ text, sources ] and each row's sources in
 * 'row_src'. 'help' and 'more': the links at the end.
 */
function shrm_page() {
	$wl = 'page:/white-label-retail-media-platform/';
	return array(
		'h1'       => 'Self-hosted vs SaaS retail media platform',
		'title'    => 'Self-Hosted vs SaaS Retail Media Platform | Personalisation Hub',
		'meta'     => 'Self-hosted vs SaaS retail media platform: who runs it, what advertisers get, where shopper data is stored and what you pay, compared side by side.',
		'targets'  => array( 'retail-media-12', 'retail-media-14', 'retail-media-15', 'retail-media-18' ),
		'intro'    => 'Retailers raise the same two doubts about hosting it themselves: who will run it, and what will advertisers get? Here is a plain answer to both.',
		'answer_h' => 'The short answer',
		'answer'   => 'Choose self-hosted if you want shopper data and campaigns in your own cloud, and SaaS if you want a vendor to host everything. Personalisation Hub is pre-built and launches into your own AWS account, so you do not need an engineering team to run it. Arriving with Release 5.0: advertisers get their own login, manage their own campaigns and see their own results.',
		'src'      => array( 'security', 'install', 'prereq', SHRM_R5, SHRM_DOC ),
		'image'    => array( 'id' => 10073, 'url' => SIGA_SITE . '/wp-content/uploads/2026/11/ph-blog-hero-in-store-retail-media-explained.jpg', 'alt' => 'Shoppers in a supermarket aisle, beside screens showing a fresh produce campaign' ),
		'sections' => array(
			array(
				'h2'    => 'Do we need our own engineers to run a self-hosted retail media platform?',
				'p'     => array(
					array( 'No. The engineering work is already done. The platform is pre-built and launches into your own AWS account from AWS Marketplace, so there is nothing for your team to develop. You do need someone in IT with basic AWS knowledge to look after the account.', array( 'install', 'prereq' ) ),
				),
				'table' => array(
					'label'   => 'Who does what, day to day',
					'cols'    => array( 'Job', 'Who does it', 'What it takes' ),
					'rows'    => array(
						array( 'Building and testing the software', 'Personalisation Hub', 'Nothing from your team. Each release comes with version notes and migration guidance.' ),
						array( 'Installing it', 'Your IT team, guided step by step', 'A little over an hour, about 7 minutes of it hands-on. No AWS expertise is needed. Two DNS records are added afterwards.' ),
						array( 'Running the network each day', 'Your retail media team', 'Agreeing campaigns with advertisers, and choosing the stores and screens they play on.' ),
						array( 'Looking after the AWS account', 'Someone in IT with basic AWS knowledge', 'Permissions, networking, domains and the AWS bill. Service status shows in the AWS Console.' ),
						array( 'Installing updates', 'Your IT team, when you choose', 'Releases are announced on AWS Marketplace. Nothing is pushed into your account.' ),
						array( 'Backups', 'Your IT team sets the policy', 'Automated database backups are on by default, with point-in-time restore.' ),
						array( 'Solving a problem', 'Your IT team, with our support team', 'Support is by email, with a standard first response target of 4 business hours.' ),
					),
					'row_src' => array( array( 'lifecycle' ), array( 'install', 'prereq' ), array( 'target', 'segments' ), array( 'prereq', 'lifecycle' ), array( 'lifecycle', 'security' ), array( 'lifecycle' ), array( 'support', 'lifecycle' ) ),
				),
			),
			array(
				'h2'    => 'Can advertisers run their own campaigns on a self-hosted platform?',
				'p'     => array(
					array( 'Yes, with Release 5.0. Advertisers get their own login, manage their own campaigns and see their own results, inside your platform and under your brand. Until your platform is on Release 5.0, your team sets up campaigns and shares results for them.', array( SHRM_R5, SHRM_DOC, $wl, 'insights' ) ),
				),
				'table' => array(
					'label'   => 'What an advertiser gets',
					'cols'    => array( 'For the advertiser', 'Today', 'Arriving with Release 5.0' ),
					'rows'    => array(
						array( 'Signing in', 'Your team works in the platform for them.', 'Each brand or agency has its own login and sees only its own campaigns.' ),
						array( 'Managing campaigns', 'Your team sets up each campaign from the advertiser\'s brief.', 'They build their own campaigns. Nothing plays until you approve it.' ),
						array( 'Targeting', 'Your team targets campaigns with your own first-party and loyalty data.', 'They target with only the criteria you choose to offer.' ),
						array( 'Results', 'Your team downloads playback, audience and transaction reports as CSV or JSON and shares them.', 'They see their own reach and sales results, never the shoppers behind them.' ),
					),
					'row_src' => array( array( SHRM_R5, SHRM_DOC, 'security' ), array( SHRM_R5, SHRM_DOC, 'target' ), array( SHRM_R5, SHRM_DOC, 'uses' ), array( SHRM_R5, SHRM_DOC, 'insights' ) ),
				),
			),
			array(
				'h2'    => 'How do self-hosted and SaaS compare?',
				'table' => array(
					'label'   => 'Self-hosted and SaaS retail media platforms compared',
					'cols'    => array( 'What to compare', 'Self-hosted, with Personalisation Hub', 'SaaS, hosted by a vendor' ),
					'rows'    => array(
						array( 'Running effort', 'Pre-built software in your own AWS account. Someone with basic AWS knowledge looks after updates, backups and the AWS bill.', 'The vendor looks after hosting, updates and backups. Your team still runs the network and its advertisers.' ),
						array( 'Advertiser self-service', 'Arriving with Release 5.0: own login, own campaigns and own results. Today your team does this for advertisers.', 'Often included. Ask what advertisers can do themselves, and whose brand they see.' ),
						array( 'Data ownership', 'Store, campaign and customer data is stored in your own AWS account. Personalisation Hub itself holds none of it.', 'Usually stored in the vendor\'s cloud. Ask what is held, where, and who can see it.' ),
						array( 'Commercial model', 'A subscription for your own stores: a base licence plus a fee for each display, with no percentage of media sales in the published price. AWS bills you separately.', 'Varies: a subscription, a share of media sales, or both. Ask for the full cost of each.' ),
					),
					'row_src' => array( array( 'prereq', 'lifecycle' ), array( SHRM_R5, SHRM_DOC ), array( 'security' ), array( $wl, 'trial', 'lifecycle' ) ),
				),
			),
			array(
				'h2' => 'What should you look for in a self-hosted alternative to SaaS?',
				'p'  => array(
					array( 'Personalisation Hub is a self-hosted alternative for in-store screens. It runs on any digital signage hardware and starts with a 30-day free trial. Ask these questions of any option, ours included.', array( 'about', 'trial' ) ),
				),
				'ul' => array(
					array( 'Is it finished, supported software, or will your team have to build and maintain it?', array( 'install', 'support' ) ),
					array( 'Does it handle advertisers and their results, or only schedule content on screens?', array( SHRM_R5, 'insights' ) ),
					array( 'Can advertisers sign in themselves, and in which release?', array( SHRM_R5 ) ),
					array( 'Does shopper data stay in an account you own?', array( 'security' ) ),
					array( 'Does it run on the screens already in your stores?', array( 'about' ) ),
					array( 'Is any share of your media sales in the price?', array( $wl ) ),
				),
			),
			array(
				'h2' => 'Which one suits you?',
				'ul' => array(
					array( 'Self-hosted suits you when shopper data has to stay in an account you control, you want to decide when updates go in, and someone in IT can look after an AWS account.', array( 'security', 'lifecycle', 'prereq' ) ),
					array( 'SaaS suits you when you want a vendor to do all the hosting, or your advertisers need their own login before you can move to Release 5.0.', array( 'prereq', SHRM_R5 ) ),
				),
			),
		),
		'help'     => array( 'install', 'prereq', 'lifecycle', 'security', 'insights', 'support' ),
		'more'     => array(
			array( 'White label retail media platform', '/white-label-retail-media-platform/' ),
			array( 'In-store retail media network', '/industries/retail-media/' ),
			array( 'Self-hosted personalisation platform', '/' ),
			array( 'What Release 5.0 adds', '/release-5-0-keep-your-data/' ),
			array( 'Self-hosted digital signage for retail chains', '/' . SIGA_SELF . '/' ),
		),
	);
}

/** The line each linking page carries: text and [ label, path ] in order. The link text is the visibility question, word for word. */
function shrm_lines() {
	$link = array( SHRM_LINK, '/' . SHRM_SLUG . '/' );
	return array(
		'white-label'  => array( 'Weighing this up against a hosted service? Read ', $link ),
		'home'         => array( 'Hosting retail media in your own cloud: ', $link ),
		'retail-media' => array( 'On hosting it yourself: ', $link ),
	);
}

/* ------------------------------------------------------------------ Markdown twins and llms.txt */

/** The page's twin (?format=md), in page order. $faq: [[question, answer markdown], ...], the published entries; $updated "j F Y". */
function shrm_twin( $updated = '', $faq = array() ) {
	$p   = shrm_page();
	$cta = alt_labels()['cta'];
	$md  = '# ' . $p['h1'] . "\n\n> " . $p['meta'] . "\n\nSource: " . SIGA_SITE . '/' . SHRM_SLUG . "/\n\n" . $p['intro'] . "\n\n";
	$md .= '' !== trim( (string) $updated ) ? 'Last updated: ' . trim( (string) $updated ) . "\n\n" : '';
	$md .= '[' . $cta[0] . '](' . $cta[1] . ")\n\n## " . $p['answer_h'] . "\n\n" . $p['answer'] . "\n\n";
	foreach ( $p['sections'] as $s ) {
		$md .= '## ' . $s['h2'] . "\n\n";
		foreach ( $s['p'] ?? array() as $i ) {
			$md .= $i[0] . "\n\n";
		}
		if ( isset( $s['ul'] ) ) {
			$md .= '- ' . implode( "\n- ", array_column( $s['ul'], 0 ) ) . "\n\n";
		}
		if ( isset( $s['table'] ) ) {
			$md .= siga_md_table( $s['table']['cols'], $s['table']['rows'] ) . "\n";
		}
	}
	if ( $faq ) {
		$md .= "## Questions\n\n";
		foreach ( $faq as $qa ) {
			$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
		}
	}
	$md .= 'Help Centre: ' . siga_md_links( siga_help_links( $p['help'] ) ) . "\n\nRead more: " . siga_md_links( $p['more'] ) . "\n\n";
	return $md . 'Try it: [' . $cta[0] . '](' . $cta[1] . ")\n";
}

function shrm_line_md( $key ) {
	return implode( '', array_map( function ( $x ) { return is_array( $x ) ? siga_md_links( array( $x ) ) : $x; }, shrm_lines()[ $key ] ) );
}

/** The Retail Media twin with the line at the end of its connected section, once the page itself ($data, its Elementor JSON) carries it. The
 *  home and White Label twins are made from the pages' own text, so they need nothing here. */
function shrm_industry_twin( $md, $key, $data ) {
	$md = (string) $md;
	$h  = '## ' . IND_CONNECTED_H . "\n";
	$at = strpos( $md, $h );
	if ( 'retail-media' !== $key || false === $at || false === strpos( (string) $data, '"' . SHRM_LINE_ID . '"' ) || false !== strpos( $md, shrm_line_md( $key ) ) ) {
		return $md;
	}
	$end = strpos( $md, "\n## ", $at + strlen( $h ) );
	$end = false === $end ? strlen( $md ) : $end;
	return rtrim( substr( $md, 0, $end ) ) . "\n\n" . shrm_line_md( $key ) . "\n\n" . ltrim( substr( $md, $end ), "\n" );
}

/** One line at the end of "## Retail media" while the page is live. */
function shrm_llms_filter( $text, $live ) {
	$text = (string) $text;
	$p    = shrm_page();
	$line = '- [' . $p['h1'] . '](' . SIGA_SITE . '/' . SHRM_SLUG . '/?format=md): ' . $p['answer'];
	if ( ! $live || false !== strpos( $text, $line ) ) {
		return $text;
	}
	return (string) preg_replace_callback( '/^## Retail media[ \t]*\n.*?(?=^## |\z)/ms', function ( $m ) use ( $line ) {
		return rtrim( $m[0] ) . "\n" . $line . "\n\n";
	}, $text, 1 );
}

/* ------------------------------------------------------------------ WordPress glue (cmp_page() decides what is live) */

/** The live page's twin, with its published questions once it has any. */
function shrm_live_twin() {
	$p   = cmp_page( SHRM_SLUG );
	$faq = $p && function_exists( __NAMESPACE__ . '\\faq_entries_page_moved' ) && faq_entries_page_moved( (int) $p->ID ) ? faq_entries_qa_md( (int) $p->ID ) : array();
	return shrm_twin( cmp_updated( SHRM_SLUG ), $faq );
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_CMP_TEST' ) && ! function_exists( __NAMESPACE__ . '\\shrm_hooked' ) ) {
	function shrm_hooked() {
		return true;
	}
	add_action( 'wp_head', function () {
		if ( cmp_is_page( SHRM_SLUG ) ) {
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( SIGA_SITE . '/' . SHRM_SLUG . '/?format=md' ) . '">' . "\n";
		}
	}, 21 );
	add_filter( 'ph_llms_txt', function ( $text ) {
		return shrm_llms_filter( $text, cmp_live( SHRM_SLUG ) );
	}, 32 ); // after signage-angles.php (31)
	add_filter( 'ph_industry_twin', function ( $md, $key ) {
		return 'retail-media' === $key ? shrm_industry_twin( $md, $key, siga_industry_data( $key ) ) : $md;
	}, 11, 2 ); // after signage-angles.php (10)
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		if ( ! cmp_live( SHRM_SLUG ) ) {
			return $pages;
		}
		$p = shrm_page();
		return array_merge( (array) $pages, array( array( 'title' => $p['h1'], 'url' => SIGA_SITE . '/' . SHRM_SLUG . '/', 'summary' => $p['meta'], 'md' => shrm_live_twin() ) ) );
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		return cmp_live( SHRM_SLUG ) ? array_values( array_unique( array_merge( (array) $paths, array( '/' . SHRM_SLUG . '/' ) ) ) ) : $paths;
	} );
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) || ! cmp_is_page( SHRM_SLUG ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . SIGA_SITE . '/' . SHRM_SLUG . '/>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo shrm_live_twin(); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
}
