<?php
/**
 * Connected retail experiences page: personalisationhub.com/connected-retail-experiences/ (15 Dec 2026, ticket owfhEJZ3iaLuz7HInaWQ,
 * "Search & AI: connected retail experiences page").
 *
 * The page itself is an ELEMENTOR page, built and edited with "Edit with Elementor" through the personalisationhub.com WordPress MCP
 * (ph-mcp) from cx_content() below, word for word (ph-website/README.md -> "Connected retail experiences page"). This file never
 * writes a post and prints nothing visible in a page's content. It is the one source of the page's text and prints, only once the page
 * is published (a public, top-level page on the slug, not noindex):
 * - the FAQPage JSON-LD in the page's head: the same questions and answers as the visible FAQ, word for word;
 * - the markdown twin (?format=md), generated from the same text;
 * - the page's line in the "## Platform" section of /llms.txt, and the page for the PH Agent Endpoint (ph_agent_extra_pages:
 *   describe_platform and /llms-full.txt) and the AI agents' robots.txt allow group;
 * - a "Connected Retail Experiences" item under "Features" in the header's main menu (ph-mcp cannot edit WordPress menus; the same
 *   pattern as Run Your Own RMN's item in operator.php).
 * Before the page is published every hook is a no-op, so this file can deploy ahead of the page.
 *
 * Every statement about the product comes from the Help Centre ("How QR Control works", "Why use QR Control: for retailers, brands and
 * advertisers", "Why create a mobile site for your stores?", "Let a visitor join the queue by scanning a QR code on a display") and
 * the feature questions in the PH Agent Endpoint's faq-data.php (pages 3566 /personalisation/ and 3477 /store-sites/).
 * Rules for every word (tests/connected.test.php): no client, prospect, vendor or brand named (AWS only as where the platform runs
 * and the trial channel); no city or country positioning; "personalisation" with an S; never "the only platform"; no figure other
 * than the 30-day trial; the CTA is "Try Free with AWS".
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const CX_SLUG    = 'connected-retail-experiences';
const CX_PATH    = '/connected-retail-experiences/';
const CX_URL     = 'https://personalisationhub.com/connected-retail-experiences/';
const CX_SITE    = 'https://personalisationhub.com';
const CX_TRIAL   = 'https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=59c672e4-15c4-4782-aee9-4352db108809&sc_channel=el&source=personalisationhub';
const CX_MENU_ID = -91064;

/** The page's text (Elementor carries the same words). Links are site paths. */
function cx_content() {
	return array(
		'page_title' => 'Connected Retail Experiences',
		'title'      => 'Connected Retail Experiences: QR Control and Phone-to-Screen | Personalisation Hub',
		'meta'       => 'Connected retail experiences link a shopper\'s phone, your store screens, app and website in one visit, with QR Control and mobile store sites.',
		'eyebrow'    => 'QR Control | Phone-to-Screen | Mobile Store Sites',
		'h1'         => 'Connected retail experiences, from phone to screen.',
		'subhead'    => 'One visit, one customer context, on every screen.',
		'definition' => array(
			'A connected retail experience is a store visit in which the shopper\'s phone, the store\'s screens, the retailer\'s app and website and the store team all work from the same customer context.',
			'What the shopper does on one of them changes what the others show, in the moment and without installing an app.',
		),
		'intro'      => 'Personalisation Hub is the platform that runs it, self-hosted in your own AWS account: QR Control, phone-to-screen browsing and a mobile store site for every store.',
		'sections'   => array(
			array(
				'id'    => 'qr-control',
				'h2'    => 'QR Control: the shopper scans to check in, then drives the screen',
				'p'     => array(
					'A store screen with QR Control shows a QR code that keeps changing. The shopper scans it with their phone camera to check in, with nothing to download, and the visit joins the customer context your website and app already use.',
					'From then on the phone is the remote control. The shopper picks a campaign on the phone and it plays on the screen, so they learn more about the products in that part of the store, and brands and advertisers get an engagement they can follow up through remarketing. You switch QR Control on for the screens and zones where attention matters most.',
				),
				'link'  => array( 'How QR Control works', '/support-centre/personalisation-and-ai/how-qr-control-works/' ),
			),
			array(
				'id'    => 'phone-to-screen',
				'h2'    => 'Phone-to-screen browsing',
				'p'     => array(
					'Phone-to-screen browsing means the shopper browses on their phone and the store screen shows what they choose. Once the phone is connected, the mobile store site lists the experiences that screen can play: a product guide, a demonstration, a game or a chat.',
					'What the shopper chooses to explore is real intent, such as an exact model, colour or service. Store staff can see it when they pick the shopper up, so the conversation starts from what the shopper wants.',
				),
				'link'  => array( 'Why use QR Control', '/support-centre/personalisation-and-ai/why-use-qr-control/' ),
			),
			array(
				'id'    => 'connected-store',
				'h2'    => 'The connected store: app, web and store share one customer context',
				'p'     => array(
					'In a connected store the app, the website and the store are not three separate journeys. Your own customer data reaches the platform from your CDP, CRM or loyalty system, and store check-in tells it who has arrived: a virtual queue, an appointment, click and collect or a QR scan.',
					'That one context then decides what each touch-point shows: the screen at the door, the mobile store site on the shopper\'s phone and the staff tablet. The data stays in your own cloud account.',
				),
				'link'  => array( 'In-store personalisation', '/personalisation/' ),
			),
			array(
				'id'    => 'mobile-store-sites',
				'h2'    => 'Mobile store sites: a page for every store, no app to install',
				'p'     => array(
					'A mobile store site is a mobile web page the platform creates for every store. Shoppers open it from the store\'s QR code, a code on a screen, a link in a queue or appointment message, or inside your own app.',
					'Its menu changes with where the shopper is: away from the store, checked in at the store, or connected to a screen. The same link offers directions on the way in, the queue on arrival and that screen\'s campaigns at the display.',
				),
				'link'  => array( 'Mobile store sites', '/store-sites/' ),
			),
		),
		'ind_h2'     => 'Connected experiences by industry',
		'industries' => array(
			array( 'Grocery', '/industries/grocery/', 'A shopper scans the screen at the deli counter, joins the queue from their phone and keeps shopping until they are called.', 'Grocery and supermarkets' ),
			array( 'Fuel and convenience', '/industries/convenience/', 'A driver scans a screen in the shop and browses today\'s food and drink offers on their phone while they wait.', 'Fuel and convenience' ),
			array( 'Pharmacy', '/industries/pharmacy/', 'A customer in a skincare zone scans the screen, explores advice on their phone and is handed to the pharmacist with their question known.', 'Pharmacy' ),
			array( 'Telco', '/industries/telco/', 'A customer scans the screen beside a new handset, compares models and colours from their phone, and staff see what they explored.', 'Telco retail' ),
			array( 'Hospitality', '/industries/hospitality/', 'A guest scans a screen in the venue and browses what is on, the menu and tonight\'s offers from their table.', 'Pubs and hospitality' ),
			array( 'Fashion', '/industries/fashion/', 'A shopper scans the screen beside a collection, browses the looks on the big screen from their phone and asks for their size.', 'Fashion and department stores' ),
		),
		'faq_h2'     => 'Connected retail experience questions',
		'faq'        => array(
			array(
				'What is a connected retail experience?',
				'A connected retail experience is a store visit in which the shopper\'s phone, the store\'s screens, the retailer\'s app and website and the store team all work from the same customer context. What the shopper does on one changes what the others show. On Personalisation Hub that means scanning a screen with QR Control, browsing from phone to screen and a mobile store site for every store.',
			),
			array(
				'What is a connected store?',
				'A connected store is a physical store that works as part of the same system as the retailer\'s app, website and customer data. Check-in tells the platform who has arrived, and the screens, the shopper\'s phone and the staff tablet respond to that person. The store stops being a separate channel and becomes one more place where the same journey continues.',
			),
			array(
				'How do you connect the online and in-store shopping experience?',
				'You connect them by giving the store the same customer context your app and website already use. Your CDP, CRM or loyalty system sends that data to the platform, a check-in such as a QR scan, a queue or an appointment links it to the visit, and the screens, the mobile store site and the staff tablet then show content chosen for that shopper.',
			),
			array(
				'How are QR codes used in retail stores?',
				'QR codes in stores open product information, offers, queues and bookings on the shopper\'s phone. On Personalisation Hub they do two more things: a store\'s QR code opens that store\'s mobile site, and a QR Control code on a screen connects the phone to that screen, so the shopper can choose what it plays and the retailer learns what they came for.',
			),
			array(
				'Do shoppers need an app to scan a QR code in store?',
				'No. Shoppers scan the code with their phone camera and the mobile store site opens in the browser, with nothing to install or sign up for. If you have your own app, the same site can be embedded in it, so shoppers who already use the app get the same connected experience there.',
			),
			array(
				'What is QR Control?',
				'QR Control lets a shopper scan a code on a store screen and take the screen over from their own phone. The screen and the phone then work together: the shopper picks an experience on the phone, it plays on the screen and a message with the next step appears on the phone. You enable it screen by screen.',
			),
			array(
				'What is phone-to-screen browsing?',
				'Phone-to-screen browsing is when a shopper browses on their phone and a store screen shows what they choose. After scanning the screen\'s QR code, the shopper sees the experiences that screen can play, such as a product guide, a demonstration or a game, and starts one with a tap. The phone is the controller and the screen is the display.',
			),
			array(
				'What is a mobile store site?',
				'A mobile store site is a mobile web page the platform creates for every store, with no app to install. Its menu changes with the shopper\'s context: directions and opening hours away from the store, the queue once they have checked in, and a screen\'s campaigns when they are connected to that screen.',
			),
			array(
				'Does a connected retail experience share our customer data?',
				'No. Personalisation Hub is self-hosted in your own AWS account, so customer data stays under your control. The platform uses your own first-party data, sent from your CDP, CRM or loyalty system, to choose what each shopper sees in store, and what shoppers do in store is reported back to you.',
			),
			array(
				'How do we get started with connected retail experiences?',
				'Start with one store. Take the 30-day free trial on AWS Marketplace, install the platform in your own AWS account, set up the store\'s mobile site and switch on QR Control for one screen. The screens you already have can be used, and you can add stores, zones and campaigns once the first one works.',
			),
		),
		'cta_h2'     => 'See it in your own store',
		'cta_p'      => 'Start with one store and one screen, on the 30-day free trial.',
		'cta'        => array( 'Try Free with AWS', CX_TRIAL ),
		'demo'       => 'Arrange a Demo',
		'menu'       => 'Connected Retail Experiences',
		'llms'       => 'what a connected retail experience is, with QR Control (the shopper scans a store screen to check in, then drives it from their phone), phone-to-screen browsing, the connected store (app, web and store sharing one customer context), mobile store sites, an example for grocery, fuel and convenience, pharmacy, telco, hospitality and fashion, and ten buyer questions.',
	);
}

/** A site path as its full URL. */
function cx_abs( $path ) {
	return CX_SITE . $path;
}

/** The FAQPage node: exactly the visible questions and answers (plain text). */
function cx_faq_ld() {
	$items = array();
	foreach ( cx_content()['faq'] as $qa ) {
		$items[] = array( '@type' => 'Question', 'name' => $qa[0], 'acceptedAnswer' => array( '@type' => 'Answer', 'text' => $qa[1] ) );
	}
	return array( '@context' => 'https://schema.org', '@type' => 'FAQPage', '@id' => CX_URL . '#faq', 'url' => CX_URL, 'inLanguage' => 'en-GB', 'isPartOf' => array( '@id' => CX_URL . '#webpage' ), 'mainEntity' => $items );
}

/** The FAQPage as one JSON string for a <script type="application/ld+json"> (safe inside a script tag). */
function cx_faq_ld_json() {
	return (string) json_encode( cx_faq_ld(), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
}

/** The markdown twin (?format=md): the page's text in page order. $updated is the page's modified date ("j F Y"). */
function cx_twin( $updated = '' ) {
	$c  = cx_content();
	$md = '# ' . $c['h1'] . "\n\n> " . $c['meta'] . "\n\nSource: " . CX_URL . "\n\n";
	if ( '' !== trim( (string) $updated ) ) {
		$md .= 'Last updated: ' . trim( (string) $updated ) . "\n\n";
	}
	$md .= implode( ' ', $c['definition'] ) . ' ' . $c['intro'] . "\n\n";
	foreach ( $c['sections'] as $s ) {
		$md .= '## ' . $s['h2'] . "\n\n" . implode( "\n\n", $s['p'] ) . "\n\nMore: [" . $s['link'][0] . '](' . cx_abs( $s['link'][1] ) . ")\n\n";
	}
	$md .= '## ' . $c['ind_h2'] . "\n\n";
	foreach ( $c['industries'] as $i ) {
		$md .= '- **' . $i[0] . '**: ' . $i[2] . ' See [' . $i[3] . '](' . cx_abs( $i[1] ) . ").\n";
	}
	$md .= "\n## " . $c['faq_h2'] . "\n\n";
	$p = cx_faq_moved() ? cx_page() : null; // the question bank's entries once the page moved its FAQ (faq-entries.php)
	foreach ( $p ? faq_entries_qa_md( (int) $p->ID ) : $c['faq'] as $qa ) {
		$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
	}
	return $md . 'Try it: [' . $c['cta'][0] . '](' . $c['cta'][1] . ")\n";
}

/**
 * llms.txt: the page's line in "## Platform", only once the page is live. It goes after the Store Sites line (or at the end of the
 * section; a "## Platform" section is added when the text has none). Never twice.
 */
function cx_llms_filter( $text, $live ) {
	$text = (string) $text;
	if ( ! $live || false !== strpos( $text, CX_URL ) ) {
		return $text;
	}
	$c    = cx_content();
	$line = '- [' . $c['page_title'] . '](' . CX_URL . '?format=md): ' . ucfirst( $c['llms'] ) . "\n";
	if ( preg_match( '/^- \[[^\]]*Store Sites\]\([^\n]*\n/m', $text, $m, PREG_OFFSET_CAPTURE ) ) {
		$at = $m[0][1] + strlen( $m[0][0] );
		return substr( $text, 0, $at ) . $line . substr( $text, $at );
	}
	if ( preg_match( '/^## Platform[ \t]*\n/m', $text, $m, PREG_OFFSET_CAPTURE ) ) {
		$from = $m[0][1] + strlen( $m[0][0] );
		$next = preg_match( '/^## /m', $text, $n, PREG_OFFSET_CAPTURE, $from ) ? $n[0][1] : strlen( $text );
		$body = rtrim( substr( $text, $from, $next - $from ) );
		$tail = substr( $text, $next );
		return substr( $text, 0, $from ) . ( '' === $body ? "\n" : $body . "\n" ) . $line . ( '' === $tail ? '' : "\n" . $tail );
	}
	return rtrim( $text ) . "\n\n## Platform\n\n" . $line;
}

/** The page for the PH Agent Endpoint (ph_agent_extra_pages: describe_platform, /llms-full.txt), or null until it is live. */
function cx_agent_page( $live, $updated = '' ) {
	if ( ! $live ) {
		return null;
	}
	$c = cx_content();
	return array( 'title' => $c['page_title'], 'url' => CX_URL, 'summary' => $c['meta'], 'md' => cx_twin( $updated ) );
}

/** robots.txt: the page's path in the AI agents' allow group (ph_ai_robots_allow), only once live. */
function cx_robots_allow( $paths, $live ) {
	$paths = (array) $paths;
	return ( $live && ! in_array( CX_PATH, $paths, true ) ) ? array_merge( $paths, array( CX_PATH ) ) : $paths;
}

/* ------------------------------------------------------------------ Header menu */

/** The menu item under "Features" (an object shaped like wp_setup_nav_menu_item's). */
function cx_menu_item( $parent_id, $page_id, $url, $current ) {
	$item = (object) array(
		'ID'                    => CX_MENU_ID,
		'db_id'                 => CX_MENU_ID,
		'menu_item_parent'      => (string) $parent_id,
		'object_id'             => (string) $page_id,
		'object'                => 'page',
		'type'                  => 'post_type',
		'type_label'            => 'Page',
		'post_type'             => 'nav_menu_item',
		'post_status'           => 'publish',
		'post_parent'           => 0,
		'title'                 => cx_content()['menu'],
		'url'                   => $url,
		'target'                => '',
		'attr_title'            => '',
		'description'           => '',
		'classes'               => array( 'menu-item', 'menu-item-type-post_type', 'menu-item-object-page', 'ph-cx-item' ),
		'xfn'                   => '',
		'menu_order'            => 0,
		'current'               => (bool) $current,
		'current_item_ancestor' => false,
		'current_item_parent'   => false,
	);
	if ( $current ) {
		$item->classes[] = 'current-menu-item';
		$item->classes[] = 'current_page_item';
	}
	return $item;
}

/**
 * wp_nav_menu_objects: adds "Connected Retail Experiences" as the last item under "Features" in the header's main menu (the platform
 * menu: the top-level item titled Features or Platform that has child items). Only while the page is live. A menu with no such
 * parent (the footer), or one that already links to the page, is returned unchanged.
 */
function cx_menu_objects( $items, $live, $page_id, $url, $current = false ) {
	if ( ! is_array( $items ) || ! $live || ! $page_id ) {
		return $items;
	}
	$items  = array_values( $items );
	$parent = 0;
	foreach ( $items as $it ) {
		if ( ! is_object( $it ) ) {
			continue;
		}
		if ( isset( $it->url ) && false !== strpos( (string) $it->url, CX_PATH ) ) {
			return $items;
		}
		$t = strtolower( trim( strip_tags( (string) ( isset( $it->title ) ? $it->title : '' ) ) ) );
		if ( ! $parent && 0 === (int) $it->menu_item_parent && in_array( $t, array( 'features', 'platform' ), true ) ) {
			$parent = (int) ( isset( $it->db_id ) ? $it->db_id : $it->ID );
		}
	}
	if ( ! $parent ) {
		return $items;
	}
	$last = -1;
	foreach ( $items as $i => $it ) {
		if ( is_object( $it ) && (int) $it->menu_item_parent === $parent ) {
			$last = $i;
		}
	}
	if ( $last < 0 ) {
		return $items; // "Features" with no child items is not the platform menu we know.
	}
	// Past the last child's own descendants, so the new item ends the Features list.
	$at = $last + 1;
	$in = array( (int) ( isset( $items[ $last ]->db_id ) ? $items[ $last ]->db_id : $items[ $last ]->ID ) => true );
	while ( $at < count( $items ) && is_object( $items[ $at ] ) && isset( $in[ (int) $items[ $at ]->menu_item_parent ] ) ) {
		$in[ (int) ( isset( $items[ $at ]->db_id ) ? $items[ $at ]->db_id : $items[ $at ]->ID ) ] = true;
		$at++;
	}
	if ( $current ) { // this page is the current one, not whatever else the menu marked current.
		foreach ( $items as $it ) {
			if ( is_object( $it ) && ! empty( $it->current ) ) {
				$it->current = false;
				$it->classes = array_values( array_diff( (array) $it->classes, array( 'current-menu-item', 'current_page_item' ) ) );
			}
		}
	}
	array_splice( $items, $at, 0, array( cx_menu_item( $parent, $page_id, $url, $current ) ) );
	foreach ( $items as $n => $it ) {
		if ( is_object( $it ) ) {
			$it->menu_order = $n + 1;
		}
	}
	return $items;
}

/** aria-current="page" on the item while it is the current page. */
function cx_menu_link_atts( $atts, $item ) {
	if ( is_object( $item ) && CX_MENU_ID === (int) $item->ID && ! empty( $item->current ) ) {
		$atts['aria-current'] = 'page';
	}
	return $atts;
}

/* ------------------------------------------------------------------ WordPress glue */

/** True when the page moved its FAQ to the question bank's loop (faq-entries.php faq_moved(), ticket he4yefXIPcFldnVaUng7). */
function cx_faq_moved() {
	$p = function_exists( __NAMESPACE__ . '\\faq_moved' ) ? cx_page() : null;
	return $p ? faq_moved( (int) $p->ID ) : false;
}

/** The published, public, top-level page on the slug (not noindex), or null. Reads posts only; never makes one. */
function cx_page() {
	static $done = false, $page = null;
	if ( $done ) {
		return $page;
	}
	$done = true;
	$p    = function_exists( 'get_page_by_path' ) ? get_page_by_path( CX_SLUG, OBJECT, 'page' ) : null;
	if ( $p instanceof \WP_Post && 'publish' === $p->post_status && 0 === (int) $p->post_parent && '' === (string) $p->post_password
		&& 'yes' !== get_post_meta( (int) $p->ID, '_seopress_robots_index', true ) ) {
		$page = $p;
	}
	return $page;
}

/** True when the page is published and public. */
function cx_live() {
	return null !== cx_page();
}

/** True on the page itself. */
function cx_is_page() {
	$p = cx_page();
	return $p && function_exists( 'is_page' ) && is_page( (int) $p->ID );
}

/** The page's modified date for the twin ("j F Y"), or ''. */
function cx_updated() {
	$p = cx_page();
	return $p && function_exists( 'get_the_modified_date' ) ? (string) get_the_modified_date( 'j F Y', $p ) : '';
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_CX_TEST' ) && ! function_exists( __NAMESPACE__ . '\\cx_hooked' ) ) {
	function cx_hooked() {
		return true;
	}
	add_action( 'wp_head', function () {
		if ( cx_is_page() ) {
			if ( ! cx_faq_moved() ) { // a moved page's one FAQPage comes from its FAQ entries (faq-entries.php)
				echo '<script type="application/ld+json">' . cx_faq_ld_json() . '</script>' . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- pre-encoded
			}
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( CX_URL . '?format=md' ) . '">' . "\n";
		}
	}, 21 );
	add_filter( 'ph_llms_txt', function ( $text ) {
		return cx_llms_filter( $text, cx_live() );
	}, 28 );
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		$p = cx_agent_page( cx_live(), cx_updated() );
		return $p ? array_merge( (array) $pages, array( $p ) ) : $pages;
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		return cx_robots_allow( $paths, cx_live() );
	} );
	add_filter( 'wp_nav_menu_objects', function ( $items ) {
		$p = cx_page();
		return $p ? cx_menu_objects( $items, true, (int) $p->ID, home_url( CX_PATH ), cx_is_page() ) : $items;
	}, 20 );
	add_filter( 'nav_menu_link_attributes', __NAMESPACE__ . '\\cx_menu_link_atts', 20, 2 );
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) || ! cx_is_page() ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . CX_URL . '>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo cx_twin( cx_updated() ); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
}
