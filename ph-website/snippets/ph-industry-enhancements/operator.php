<?php
/**
 * Run Your Own RMN page (13 Nov 2026; renamed 14 Nov 2026; an Elementor page from 14 Nov 2026): personalisationhub.com/run-your-own-rmn/,
 * "Run Your Own RMN" (run your own retail media network), hidden 13 to 15 Nov 2026, LAUNCHED 15 Nov 2026. The offer is "network operator" and its leads are
 * "Network operator inquiry". The retired offer name appears nowhere: not in what a visitor sees, and not in a file, function,
 * constant, option, route, key, class, comment or test. Neither does the page's previous name.
 *
 * The page is an ELEMENTOR page, built and edited with "Edit with Elementor" from the build brief ph-website/elementor/run-your-own-rmn.md.
 * This code never creates, renames, moves or rewrites a page (no post is ever written for it). It only:
 * - resolves the page (operator_page_id()): the published top-level page on slug `run-your-own-rmn` that is an Elementor document
 *   (`_elementor_edit_mode` = builder). The id is cached in the option ph_operator_page and re-resolved when it stops matching. With no
 *   such page every hook below is a no-op: no menu item, no head tags, no noindex meta, no sitemap change, nothing for agents;
 * - puts the three interactive blocks (operator-content.php) into the page's empty Elementor mount containers, server-side, so they
 *   are in the first HTML response (operator_mount() on Elementor's frontend content filter; the Elementor MCP cannot add a Shortcode
 *   widget and atomic widgets do not run shortcodes): CSS ID ph-rmn-calculator gets the benefits calculator (the "I am" toggle,
 *   tooltips, 46x46 touch hit areas), ph-rmn-faq the "Running your own RMN" accordion with its FAQPage JSON-LD (generated together) and
 *   ph-rmn-tour the gate, the lead POST and the golf club tour iframe, and (15 Nov 2026) ph-rmn-request the "Register your
 *   interest" form at the bottom of the page (anchor #request-info; it posts to the same route with form "request"). Each block goes
 *   in at most once, a missing container is skipped, and other pages and ids are untouched. The shortcodes [ph_operator_calculator],
 *   [ph_operator_tour], [ph_operator_faq] and [ph_operator_request] stay
 *   registered and render the same blocks; a block already in the content (a Shortcode widget) is not mounted a second time.
 *   operator.css / operator.js are enqueued on that page only, once;
 * - keyed by the resolved id: noindex while hidden (wp_robots, SEOPress's own robots meta and X-Robots-Tag) and no sitemap entry; the
 *   header's "Run Your Own RMN" item only on the page while hidden; the title, meta description, canonical, Open Graph, Twitter card
 *   and JSON-LD (WebPage, Service, BreadcrumbList; the FAQPage comes with the FAQ block); llms.txt, the markdown twin, the agent endpoint
 *   and robots.txt only when live; the estimate_rmn_earnings WebMCP tool (operator.js).
 * Launched 15 Nov 2026 by that one change: OPERATOR_LIVE = true. The ph_operator_live filter returning false hides the page again.
 * - POST ph-site/v1/operator-lead: the product tour gate's lead, and (form "request") the request form's. One ph_lead per person
 *   (lead_find_existing / lead_add_activity / lead_insert in leads.php), fires ph_lead_captured so leads.php forwards it to the console
 *   as a "Network operator inquiry" (leadType "operator"). The "I am" select was removed from both forms on 15 Nov 2026: an `audience`
 *   in the body is ignored, and the lead, the admin email and the console payload carry none (the console stores a blank). The
 *   request form adds the industry they want to run their network in and an optional message.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const OPERATOR_LIVE          = true;
const OPERATOR_SLUG          = 'run-your-own-rmn';
const OPERATOR_PATH          = '/run-your-own-rmn/';
const OPERATOR_TITLE         = 'Run Your Own RMN';
const OPERATOR_DOC_TITLE     = 'Run Your Own Retail Media Network (RMN) | Personalisation Hub';
/** The page's public address (canonical, og:url, JSON-LD, llms.txt and the twin). */
const OPERATOR_URL           = 'https://personalisationhub.com/run-your-own-rmn/';
const OPERATOR_SITE          = 'https://personalisationhub.com';
const OPERATOR_META_DESC     = 'Run your own retail media network across venues you don\'t own, on a white label platform in your own AWS account. Estimate your earnings and take the tour.';
const OPERATOR_OG_TITLE      = 'Run Your Own Retail Media Network (RMN) | Personalisation Hub';
/** Used for og:image only when neither the home page nor SEOPress names a social image: the home hero, which shows content. */
const OPERATOR_OG_FALLBACK   = 'https://personalisationhub.com/wp-content/uploads/2026/11/home-hero-bg.webp';
const OPERATOR_LLMS_SUMMARY  = 'for people who want to start their own retail media network across venues they don\'t own: a white label retail media platform under your own brand with real-time in-store personalisation, in your own AWS account; estimate your earnings with the earnings estimator (benefits calculator) and take the interactive product tour. Beyond advertising income, personalised in-store offers are a bigger joint opportunity: incremental sales for the venues and the endemic brands that fund the offers.';
/** The blocks' shortcodes: block => tag. */
const OPERATOR_SHORTCODES    = array( 'calculator' => 'ph_operator_calculator', 'tour' => 'ph_operator_tour', 'faq' => 'ph_operator_faq', 'request' => 'ph_operator_request' );
/** The page's empty Elementor mount containers, in page order: block => the container's CSS ID (operator_mount_blocks()). */
const OPERATOR_MOUNTS        = array( 'calculator' => 'ph-rmn-calculator', 'faq' => 'ph-rmn-faq', 'tour' => 'ph-rmn-tour', 'request' => 'ph-rmn-request' );
/** Cache of the resolved page id (operator_page_id()); never the source of truth. */
const OPERATOR_PAGE_OPTION   = 'ph_operator_page';
const OPERATOR_STATE_OPTION  = 'ph_operator_state';
/** Internal key (ph_lead_source, industry, lead_type / leadType): the console routes network operator leads on it. */
const OPERATOR_SOURCE        = 'operator';
const OPERATOR_LABEL         = 'Network operator inquiry';
const OPERATOR_DETAIL        = 'Run Your Own RMN page – product tour';
/** The request form's source detail (form "request" on the same route). */
const OPERATOR_REQUEST_DETAIL = 'Run Your Own RMN page – register your interest';
/** The request form's optional message: at most this many characters. */
const OPERATOR_MESSAGE_MAX   = 1000;
/** The request form's last industry option; choosing it asks for the industry in a short text input. */
const OPERATOR_INDUSTRY_OTHER = 'Other (tell us)';
const OPERATOR_BACKGROUNDS   = array( 'Agency media or account management', 'Ad-tech sales or partnerships', 'Retail media', 'Creative agency', 'Retail business owner or manager', 'Marketing', 'Something else' );
const OPERATOR_TOUR_PATH     = '/run-your-own-rmn/tour/';
/**
 * Calculator shares of ad revenue: "Operator or team" mode, and "Retailer" mode (which also adds the extra sales in the retailer's own
 * stores to the income). Code only: never printed on the page, in a tooltip, the twin or anything an agent reads.
 */
const OPERATOR_INCOME_SHARE   = 0.5;
const OPERATOR_RETAILER_SHARE = 0.7;

require_once __DIR__ . '/operator-content.php';
/* The page's definition, "If you are a ..." pointers and main question with its steps (industry-faq.php 'run-your-own-rmn'). */
require_once __DIR__ . '/industry-answers.php';

/* ---------- Calculator (mirrors operator.js) ---------- */

function operator_defaults() {
	return array( 'ven' => 90, 'dis' => 3, 'vis' => 800, 'cpm' => 25, 'atv' => 25, 'view' => 60, 'up' => 15 );
}

/** $mode is the "I am" toggle's: 'operator' (the default) or 'retailer'. */
function operator_calc( array $s, $mode = 'operator' ) {
	$s              = array_merge( operator_defaults(), $s );
	$visitors_month = $s['ven'] * $s['vis'] * 365 / 12;
	$viewers        = $visitors_month * $s['view'] / 100;
	$views_month    = $viewers * $s['dis'];
	$ad_revenue     = $views_month * 12 / 1000 * $s['cpm'];
	$extra_sales    = $viewers * 12 * $s['atv'] * $s['up'] / 100;
	$displays       = $s['ven'] * $s['dis'];
	$op_income      = $ad_revenue * OPERATOR_INCOME_SHARE;
	return array(
		'venues'        => $s['ven'],
		'displays'      => $displays,
		'visitorsMonth' => $visitors_month,
		'viewsMonth'    => $views_month,
		'income'        => 'retailer' === $mode ? $ad_revenue * OPERATOR_RETAILER_SHARE + $extra_sales : $op_income,
		'extraSales'    => $extra_sales,
		// Earnings per display per month (operator mode only on the page): the operator's potential income a year ÷ displays ÷ 12, in the
		// same order as operator.js, so both round the same; null with no displays (shown as "–", never NaN or Infinity).
		'perDisplay'    => $displays > 0 ? $op_income / $displays / 12 : null,
	);
}

function operator_money( $n ) {
	if ( $n >= 1e6 ) {
		return '$' . number_format( $n / 1e6, 1, '.', '' ) . 'M';
	}
	if ( $n >= 1e3 ) {
		return '$' . round( $n / 1e3 ) . 'K';
	}
	return '$' . round( $n );
}

function operator_count( $n ) {
	return number_format( (float) $n, ( floor( $n ) == $n ) ? 0 : 1, '.', ',' ); // phpcs:ignore WordPress.PHP.StrictComparisons
}

function operator_view( array $c ) {
	return array(
		'yours'      => operator_money( $c['income'] ),
		'venues'     => operator_count( $c['venues'] ),
		'displays'   => operator_count( $c['displays'] ),
		'visitors'   => operator_count( round( $c['visitorsMonth'] ) ),
		'views'      => operator_count( round( $c['viewsMonth'] ) ),
		'extraSales' => operator_money( $c['extraSales'] ),
		'perDisplay' => operator_per_display( isset( $c['perDisplay'] ) ? $c['perDisplay'] : null ),
	);
}

/** Earnings per display per month as shown: whole dollars, rounded half up ($183; operator_money() from $1K), or "–" with no displays. */
function operator_per_display( $n ) {
	return null === $n || ! is_finite( (float) $n ) ? '–' : operator_money( round( $n ) ); // rounded to the dollar first: $999.50 is $1K
}

/* ---------- The page ---------- */

function operator_is_live() {
	return (bool) apply_filters( 'ph_operator_live', OPERATOR_LIVE );
}

/**
 * True when $post is THE page: a published top-level page on the Run Your Own RMN slug that is an Elementor document
 * (`_elementor_edit_mode` = builder). A plain WordPress page on the slug is not it.
 */
function operator_page_ok( $post ) {
	return $post instanceof \WP_Post && 'page' === $post->post_type && 'publish' === $post->post_status
		&& OPERATOR_SLUG === $post->post_name && 0 === (int) $post->post_parent
		&& 'builder' === (string) get_post_meta( (int) $post->ID, '_elementor_edit_mode', true );
}

/**
 * The page's id, or 0 when there is no such page. Resolves it, never makes it: the cached id (ph_operator_page) while it still names
 * the page, else the page on the slug (the cache is then updated, or deleted when there is none). Reads posts only.
 */
function operator_page_id() {
	$id = (int) get_option( OPERATOR_PAGE_OPTION, 0 );
	if ( $id && operator_page_ok( get_post( $id ) ) ) {
		return $id;
	}
	$p     = function_exists( 'get_page_by_path' ) ? get_page_by_path( OPERATOR_SLUG, OBJECT, 'page' ) : null;
	$found = operator_page_ok( $p ) ? (int) $p->ID : 0;
	if ( $found !== $id ) {
		if ( $found ) {
			update_option( OPERATOR_PAGE_OPTION, $found, true );
		} else {
			delete_option( OPERATOR_PAGE_OPTION );
		}
	}
	return $found;
}

/** The page's modified time (ISO 8601, GMT), or '' when the page is not found. */
function operator_modified_iso() {
	$id = function_exists( 'get_post_modified_time' ) ? operator_page_id() : 0;
	return $id ? (string) get_post_modified_time( 'c', true, $id ) : '';
}

/** True on the page itself (the queried object is the resolved page). False everywhere when there is no page. */
function operator_is_page() {
	if ( ! function_exists( 'is_page' ) || ! is_page() ) {
		return false;
	}
	$post = get_queried_object();
	if ( ! $post instanceof \WP_Post ) {
		return false;
	}
	$id = operator_page_id();
	return $id > 0 && $id === (int) $post->ID;
}

/**
 * Keeps SEOPress's own per-page noindex (`_seopress_robots_index` = yes, which also drops the page from its XML sitemap and is what the
 * agent endpoint reads) in step with OPERATOR_LIVE. Runs only when the state changes (OPERATOR_STATE_OPTION).
 */
function operator_sync_state() {
	$id = operator_page_id();
	if ( ! $id ) {
		return;
	}
	$want = operator_is_live() ? 'live' : 'hidden';
	if ( get_option( OPERATOR_STATE_OPTION ) === $want . ':' . $id ) {
		return;
	}
	if ( 'hidden' === $want ) {
		update_post_meta( $id, '_seopress_robots_index', 'yes' );
	} else {
		delete_post_meta( $id, '_seopress_robots_index' );
	}
	update_option( OPERATOR_STATE_OPTION, $want . ':' . $id, true );
}

/** Runs on init: keeps the SEOPress noindex in step. Writes no post; with no page it does nothing. */
function operator_init() {
	if ( ( defined( 'WP_CLI' ) && WP_CLI ) || ( function_exists( 'wp_doing_cron' ) && wp_doing_cron() ) ) {
		return;
	}
	operator_sync_state();
}

/** wp_robots: noindex on the page while it is not live. */
function operator_robots( array $robots ) {
	if ( operator_is_page() && ! operator_is_live() ) {
		unset( $robots['index'] );
		$robots['noindex'] = true;
	}
	return $robots;
}

/** The browser and SEOPress title on the page: "How to Start a Retail Media Network | Personalisation Hub" (14 Dec 2026, target search "start a retail media network"). Other pages are untouched. */
function operator_document_title( $title ) {
	return operator_is_page() ? OPERATOR_DOC_TITLE : $title;
}

/** Sitemap query args (WordPress core and SEOPress): leave the page out while it is not live. */
function operator_sitemap_args( $args ) {
	$id = operator_page_id();
	if ( ! is_array( $args ) || ! $id || operator_is_live() ) {
		return $args;
	}
	$not                 = isset( $args['post__not_in'] ) ? (array) $args['post__not_in'] : array();
	$not[]               = $id;
	$args['post__not_in'] = array_values( array_unique( array_map( 'intval', $not ) ) );
	return $args;
}

/* ---------- Header menu ---------- */

/** A top-level "Run Your Own RMN" menu item for /run-your-own-rmn/ (an object shaped like wp_setup_nav_menu_item's). */
function operator_menu_item( $current, $order ) {
	$id   = operator_page_id();
	$item = (object) array(
		'ID'                    => -91063,
		'db_id'                 => -91063,
		'menu_item_parent'      => '0',
		'object_id'             => (string) $id,
		'object'                => 'page',
		'type'                  => 'post_type',
		'type_label'            => 'Page',
		'post_type'             => 'nav_menu_item',
		'post_status'           => 'publish',
		'post_parent'           => 0,
		'title'                 => OPERATOR_TITLE,
		'url'                   => home_url( OPERATOR_PATH ),
		'target'                => '',
		'attr_title'            => '',
		'description'           => '',
		'classes'               => array( 'menu-item', 'menu-item-type-post_type', 'menu-item-object-page', 'ph-rmn-item' ),
		'xfn'                   => '',
		'menu_order'            => $order,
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

function operator_title_is( $item, array $names ) {
	$t = strtolower( trim( wp_strip_all_tags( (string) ( isset( $item->title ) ? $item->title : '' ) ) ) );
	return in_array( $t, $names, true );
}

/**
 * wp_nav_menu_objects: adds "Run Your Own RMN" to the header's main menu (the one whose top level has Industry and Support; the
 * ElementsKit widget in header 2330) between Industry and Support. Hidden build: only on /run-your-own-rmn/. Live: on every page. Any
 * other menu (the footer) is untouched, and a menu that already links to /run-your-own-rmn/ is left alone. With no page: unchanged.
 */
function operator_menu_objects( $items, $on_page, $live ) {
	if ( ! is_array( $items ) || ( ! $on_page && ! $live ) || ! operator_page_id() ) {
		return $items;
	}
	$industry = -1;
	$support  = -1;
	foreach ( array_values( $items ) as $i => $it ) {
		if ( ! is_object( $it ) ) {
			continue;
		}
		if ( isset( $it->url ) && false !== strpos( (string) $it->url, OPERATOR_PATH ) && 0 === (int) $it->menu_item_parent ) {
			return $items;
		}
		if ( 0 !== (int) $it->menu_item_parent ) {
			continue;
		}
		if ( operator_title_is( $it, array( 'industry', 'industries' ) ) ) {
			$industry = $i;
		} elseif ( operator_title_is( $it, array( 'support', 'support centre' ) ) ) {
			$support = $i;
		}
	}
	if ( $industry < 0 || $support < 0 || $support < $industry ) {
		return $items;
	}
	$items = array_values( $items );
	if ( $on_page ) { // this page is Run Your Own RMN, not whatever else the menu marked current.
		foreach ( $items as $it ) {
			if ( is_object( $it ) && ! empty( $it->current ) ) {
				$it->current = false;
				$it->classes = array_values( array_diff( (array) $it->classes, array( 'current-menu-item', 'current_page_item' ) ) );
			}
		}
	}
	array_splice( $items, $support, 0, array( operator_menu_item( $on_page, 0 ) ) );
	foreach ( $items as $n => $it ) {
		if ( is_object( $it ) ) {
			$it->menu_order = $n + 1;
		}
	}
	return $items;
}

/** aria-current="page" on the Run Your Own RMN link while it is the current page. */
function operator_menu_link_atts( $atts, $item ) {
	if ( is_object( $item ) && -91063 === (int) $item->ID && ! empty( $item->current ) ) {
		$atts['aria-current'] = 'page';
	}
	return $atts;
}

/* ---------- SEO, the markdown twin and agents ---------- */

/**
 * The social image: the site's own (the home page's SEOPress Facebook image, else SEOPress's default social image), else the home
 * hero (OPERATOR_OG_FALLBACK). Never the logo: it must show content. alt from the attachment when WordPress knows it.
 */
function operator_og_image() {
	$url   = '';
	$front = (int) get_option( 'page_on_front', 0 );
	if ( $front && function_exists( 'get_post_meta' ) ) {
		$url = trim( (string) get_post_meta( $front, '_seopress_social_fb_img', true ) );
	}
	if ( '' === $url ) {
		$o   = get_option( 'seopress_social_option_name' );
		$url = is_array( $o ) && ! empty( $o['seopress_social_facebook_img'] ) && is_string( $o['seopress_social_facebook_img'] ) ? trim( $o['seopress_social_facebook_img'] ) : '';
	}
	if ( '' === $url || ! preg_match( '#^https://#i', $url ) ) {
		$url = OPERATOR_OG_FALLBACK;
	}
	$alt = '';
	if ( function_exists( 'attachment_url_to_postid' ) ) {
		$aid = (int) attachment_url_to_postid( $url );
		$alt = $aid ? trim( (string) get_post_meta( $aid, '_wp_attachment_image_alt', true ) ) : '';
	}
	if ( '' === $alt ) {
		$alt = 'Personalisation Hub: screens that adapt in real time to the person in front of them';
	}
	return (array) apply_filters( 'ph_operator_og_image', array( 'url' => $url, 'alt' => $alt ) );
}

/**
 * The page's head JSON-LD: one @graph of Organization (the shared node's name, url, logo and sameAs, ind_org_node()), WebSite, WebPage, SoftwareApplication
 * (ind_retail_software_node()), Service and BreadcrumbList. The FAQPage is printed by the FAQ
 * block itself ([ph_operator_faq], operator_faq_ld()), from the same list as the visible questions, so the two cannot drift.
 * $modified: the page's modified time (ISO 8601, GMT), the WebPage dateModified and the same time as the "Last updated" line printed at
 * the end of the page (industry-answers.php, 'updated_end'); omitted when ''.
 */
function operator_graph( $modified = '' ) {
	$site = OPERATOR_SITE;
	return array(
		'@context' => 'https://schema.org',
		'@graph'   => array(
			// The shared Organization's identity (name, url, logo, sameAs); not its areaServed, which this page has never declared.
			array_merge( array( '@type' => 'Organization', '@id' => $site . '/#organization', 'name' => 'Personalisation Hub', 'url' => $site . '/' ), array_intersect_key( ind_org_node(), array_flip( array( 'name', 'url', 'logo', 'sameAs' ) ) ) ),
			array( '@type' => 'WebSite', '@id' => $site . '/#website', 'url' => $site . '/', 'name' => 'Personalisation Hub', 'inLanguage' => 'en-GB', 'publisher' => array( '@id' => $site . '/#organization' ) ),
			array(
				'@type'       => 'WebPage',
				'@id'         => OPERATOR_URL . '#webpage',
				'url'         => OPERATOR_URL,
				'name'        => OPERATOR_OG_TITLE,
				'description' => OPERATOR_META_DESC,
				'inLanguage'  => 'en-GB',
				'isPartOf'    => array( '@id' => $site . '/#website' ),
				'about'       => array( '@type' => 'Thing', 'name' => 'Retail media network' ),
				'breadcrumb'  => array( '@id' => OPERATOR_URL . '#breadcrumb' ),
				'mainEntity'  => array( '@id' => OPERATOR_URL . '#service' ),
			) + ( '' !== (string) $modified ? array( 'dateModified' => (string) $modified ) : array() ),
			// The page's SoftwareApplication: its definition, self-hosted, no trial offer (the page does not show the trial).
			ind_retail_software_node( 'run-your-own-rmn' ),
			array(
				'@type'       => 'Service',
				'@id'         => OPERATOR_URL . '#service',
				'name'        => 'Run your own retail media network',
				'serviceType' => 'White label retail media network platform',
				'description' => OPERATOR_META_DESC,
				'url'         => OPERATOR_URL,
				'provider'    => array( '@id' => $site . '/#organization' ),
			),
			array(
				'@type'           => 'BreadcrumbList',
				'@id'             => OPERATOR_URL . '#breadcrumb',
				'itemListElement' => array(
					array( '@type' => 'ListItem', 'position' => 1, 'name' => 'Home', 'item' => $site . '/' ),
					array( '@type' => 'ListItem', 'position' => 2, 'name' => OPERATOR_TITLE, 'item' => OPERATOR_URL ),
				),
			),
		),
	);
}

/** JSON for an inline script tag: no raw "</" or "&", so content can never end the tag. */
function operator_json_ld( array $graph ) {
	if ( isset( $graph['@graph'] ) && is_array( $graph['@graph'] ) ) {
		$graph['@graph'] = array_values( array_filter( $graph['@graph'] ) ); // a node that could not be built (null) is left out.
	}
	$j = json_encode( $graph, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
	return false === $j ? '' : $j;
}

/**
 * Everything the page puts in <head> for search engines, AI search and link previews: meta description, canonical, Open Graph,
 * Twitter card and the JSON-LD (and, once live, the twin's alternate link). Harmless while hidden: the page is noindex.
 */
function operator_head_html( array $img, $live ) {
	$a = function ( $v ) {
		return esc_attr( $v );
	};
	$h  = '<meta name="description" content="' . $a( OPERATOR_META_DESC ) . '">' . "\n";
	$h .= '<link rel="canonical" href="' . $a( OPERATOR_URL ) . '">' . "\n";
	$h .= '<meta property="og:type" content="website">' . "\n";
	$h .= '<meta property="og:site_name" content="Personalisation Hub">' . "\n";
	$h .= '<meta property="og:locale" content="en_GB">' . "\n";
	$h .= '<meta property="og:title" content="' . $a( OPERATOR_OG_TITLE ) . '">' . "\n";
	$h .= '<meta property="og:description" content="' . $a( OPERATOR_META_DESC ) . '">' . "\n";
	$h .= '<meta property="og:url" content="' . $a( OPERATOR_URL ) . '">' . "\n";
	$h .= '<meta property="og:image" content="' . $a( $img['url'] ) . '">' . "\n";
	$h .= '<meta property="og:image:alt" content="' . $a( $img['alt'] ) . '">' . "\n";
	$h .= '<meta name="twitter:card" content="summary_large_image">' . "\n";
	$h .= '<meta name="twitter:title" content="' . $a( OPERATOR_OG_TITLE ) . '">' . "\n";
	$h .= '<meta name="twitter:description" content="' . $a( OPERATOR_META_DESC ) . '">' . "\n";
	$h .= '<meta name="twitter:image" content="' . $a( $img['url'] ) . '">' . "\n";
	$h .= '<meta name="twitter:image:alt" content="' . $a( $img['alt'] ) . '">' . "\n";
	if ( $live ) {
		$h .= '<link rel="alternate" type="text/markdown" href="' . $a( OPERATOR_URL . '?format=md' ) . '">' . "\n";
	}
	return $h . '<script type="application/ld+json">' . operator_json_ld( operator_graph( operator_modified_iso() ) ) . '</script>' . "\n";
}

/**
 * The markdown twin (?format=md), built from the lists in operator-content.php: the calculator and FAQ the blocks render, and the copy
 * the Elementor page carries (word for word from the build brief; tests/operator.test.php checks the brief holds every line).
 * The calculator is described by its inputs, outputs, the defaults' figures in both modes and the page's own "How it's calculated"
 * text; neither share constant is ever in it. $updated: the page's modified date, printed as "Last updated: <date>" (ai-surface.php).
 */
function operator_twin( $updated = '' ) {
	$d     = operator_defaults();
	$cards = function ( array $rows ) {
		$md = '';
		foreach ( $rows as $r ) {
			$md .= '- **' . $r[1] . ':** ' . $r[2] . "\n";
		}
		return $md;
	};
	$md = '# ' . OPERATOR_H1 . "\n\n> " . OPERATOR_META_DESC . "\n\nSource: " . OPERATOR_URL . "\n\n"
		. '**' . OPERATOR_SUBLINE . ".**\n\n" . OPERATOR_HERO_P . "\n\n## Key facts\n\n" . $cards( operator_why_items() )
		. '- **Venues:** ' . OPERATOR_VENUES_P . ' For example: ' . strtolower( implode( ', ', OPERATOR_VENUE_TYPES ) ) . ".\n\n"
		. "## Your head start in a changing industry\n\n" . implode( "\n\n", OPERATOR_HEAD_START ) . "\n\n"
		. "## Three ways to run your own network\n\n" . OPERATOR_WAYS_INTRO . "\n\n" . $cards( operator_ways() );
	$md .= "\n## Built to fix retail media's fragmentation\n\n" . implode( "\n\n", OPERATOR_STANDARDS_LEADS ) . "\n\n" . $cards( operator_standards() )
		. "\n## Give independents a fighting chance\n\n" . implode( "\n\n", OPERATOR_INDEP_LEADS ) . "\n\n**" . OPERATOR_INDEP_BAND[0] . '** ' . OPERATOR_INDEP_BAND[1] . "\n\n" . $cards( operator_independents() )
		. "\n## " . OPERATOR_JOINT[0] . "\n\n" . operator_line_md( OPERATOR_JOINT[1] ) . "\n\n" . operator_line_md( OPERATOR_JOINT[2] ) . "\n"
		. "\n## Benefits calculator\n\nThe page's benefits calculator (\"What could it be worth to you?\") estimates what your network could earn. Choose \"" . OPERATOR_MODES['operator'] . '" or "' . OPERATOR_MODES['retailer'] . "\", change any input and the figures update.\n\nInputs (default in brackets):\n\n";
	foreach ( operator_calc_fields() as $k => $f ) {
		$v   = 'range' === $f['type'] ? $d[ $k ] . '%' : ( '' !== $f['prefix'] ? $f['prefix'] : '' ) . $d[ $k ];
		$md .= '- ' . $f['label'] . ' (' . $v . '): ' . $f['tip'] . "\n";
	}
	foreach ( OPERATOR_MODES as $mode => $label ) {
		$out = operator_view( operator_calc( $d, $mode ) );
		$md .= "\nWith the defaults, as \"" . $label . "\", the page shows:\n\n";
		foreach ( operator_calc_outputs( $mode ) as $k => $l ) {
			$md .= '- ' . $l . ': ' . $out[ $k ] . "\n";
		}
	}
	$md .= "\nHow it's calculated: " . OPERATOR_HOW_CALC . "\n\n**" . OPERATOR_CALC_JOINT[0] . '** ' . OPERATOR_CALC_JOINT[1] . "\n\nOn the page, a browser agent can run the calculator with the WebMCP tool `estimate_rmn_earnings` (its `audience` is \"operator\" or \"retailer\").\n\n## FAQ\n\n";
	$moved = operator_faq_moved() ? faq_entries_qa_md( operator_page_id() ) : null; // the question bank's entries once the page moved
	foreach ( null === $moved ? operator_faq() : $moved as $qa ) {
		$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n" . ( empty( $qa[2] ) ? '' : '[' . OPERATOR_FAQ_CTA[0] . '](' . OPERATOR_URL . OPERATOR_FAQ_CTA[1] . ")\n\n" );
	}
	$md .= "## Interactive product tour\n\n" . OPERATOR_TOUR_H . ': ' . OPERATOR_TOUR_P . ' Unlock it on the page (' . OPERATOR_URL . '#tour) with your full name, email, where you plan to operate, your background and your agreement to be contacted; our team will also follow up with more on the opportunity.' . "\n"
		. "\n## " . OPERATOR_REQUEST_EB . "\n\n" . OPERATOR_REQUEST_H . ': ' . OPERATOR_REQUEST_P . ' To register your interest, use the form at the bottom of the page (' . OPERATOR_URL . '#request-info): your full name, email, where you plan to operate, the industry you want to run your network in (' . strtolower( implode( ', ', OPERATOR_VENUE_TYPES ) ) . ', or another you name), your background, anything you\'d like us to know (optional) and your agreement to be contacted.' . "\n";
	// The pointer line and "How do I start my own retail media network?" with its five steps, before "## Key facts", as the page shows them (the intro is OPERATOR_HERO_P).
	$md = ind_twin_with_answers( $md, OPERATOR_SLUG );
	return function_exists( __NAMESPACE__ . '\\ai_twin_with_updated' ) ? ai_twin_with_updated( $md, $updated ) : $md;
}

/** The page's modified date for its twin ("12 December 2026"), or '' when the page is not found. */
function operator_updated_date() {
	$id = operator_page_id();
	return $id && function_exists( __NAMESPACE__ . '\\ai_post_modified_date' ) ? ai_post_modified_date( get_post( $id ) ) : '';
}

/**
 * The page's earnings calculator as one line of llms.txt's "## Business model calculator" section, generated from the fields and
 * outputs the calculator block renders (operator-content.php). It is not a calculators() entry: it has two modes and no workbook, so the
 * calculate_business_model tool does not run it; browser agents run it on the page with estimate_rmn_earnings.
 */
function operator_calc_llms_line() {
	$in = array();
	foreach ( operator_calc_fields() as $f ) {
		$in[] = lcfirst( $f['label'] );
	}
	$out = array();
	foreach ( operator_calc_outputs( 'operator' ) as $l ) {
		$out[] = lcfirst( $l );
	}
	return '- [Run Your Own RMN earnings calculator](' . OPERATOR_URL . '): Enter a few figures about a retail media network across venues (' . implode( ', ', $in ) . '), choose "' . OPERATOR_MODES['operator'] . '" or "' . OPERATOR_MODES['retailer'] . '", and get an instant estimate of what the network could earn. Outcome: ' . implode( ', ', $out ) . '. No workbook download; on the page, browser agents can run it with the WebMCP tool `estimate_rmn_earnings`.';
}

/** llms.txt: a "## Run your own RMN" section with the page's twin, only once the page is live. Placed before "## Pricing and trial". */
function operator_llms_filter( $text, $live ) {
	$text = (string) $text;
	if ( ! $live || false !== strpos( $text, '## Run your own RMN' ) ) {
		return $text;
	}
	// The earnings calculator joins the "## Business model calculator" section (calculators.php, an earlier ph_llms_txt filter), after its last line.
	$calc = strpos( $text, '## Business model calculator' );
	$sup  = false === $calc ? false : strpos( $text, "\nSupported industries:", $calc );
	if ( false !== $sup && false === strpos( $text, operator_calc_llms_line() ) ) {
		$text = substr( $text, 0, $sup ) . operator_calc_llms_line() . "\n" . substr( $text, $sup );
	}
	$sec = "## Run your own RMN\n\n- [Run your own retail media network (RMN)](" . OPERATOR_URL . '?format=md): ' . OPERATOR_LLMS_SUMMARY . " On the page, browser agents can run its earnings calculator with the WebMCP tool estimate_rmn_earnings.\n\n";
	$at  = strpos( $text, '## Pricing and trial' );
	return false === $at ? rtrim( $text ) . "\n\n" . rtrim( $sec ) . "\n" : substr( $text, 0, $at ) . $sec . substr( $text, $at );
}

/**
 * The page as the agent endpoint (ph-agent-endpoint, describe_platform and /llms-full.txt) sees it, through the ph_agent_extra_pages
 * filter: null until the page is live and exists.
 */
function operator_agent_page( $live ) {
	if ( ! $live || ! operator_page_id() ) {
		return null;
	}
	return array( 'title' => 'Run your own retail media network (RMN)', 'url' => OPERATOR_URL, 'summary' => ucfirst( OPERATOR_LLMS_SUMMARY ), 'md' => operator_twin( operator_updated_date() ) );
}

/** robots.txt: the page's path in the AI agents' allow group (ai-surface.php, ph_ai_robots_allow), only once live. */
function operator_robots_allow( $paths, $live ) {
	$paths = is_array( $paths ) ? $paths : array();
	if ( $live && ! in_array( OPERATOR_PATH, $paths, true ) ) {
		$paths[] = OPERATOR_PATH;
	}
	return $paths;
}

/** SEOPress's own description, canonical, Open Graph and Twitter tags: off on this page, where operator_head_html() prints them. */
function operator_seopress_off( $v ) {
	return operator_is_page() ? '' : $v;
}

/* ---------- Network operator lead ---------- */

/** LinkedIn is optional. Returns array( ok, normalised ): https:// added when missing; the host must be linkedin.com or a subdomain. */
function operator_linkedin( $v ) {
	$v = trim( (string) $v );
	if ( '' === $v ) {
		return array( true, '' );
	}
	if ( strlen( $v ) > 300 || preg_match( '/\s/', $v ) ) {
		return array( false, '' );
	}
	if ( ! preg_match( '#^[a-z][a-z0-9+.-]*://#i', $v ) ) {
		$v = 'https://' . ltrim( $v, '/' );
	}
	$p    = parse_url( $v ); // phpcs:ignore WordPress.WP.AlternativeFunctions
	$host = is_array( $p ) && isset( $p['host'] ) ? strtolower( $p['host'] ) : '';
	$sch  = is_array( $p ) && isset( $p['scheme'] ) ? strtolower( $p['scheme'] ) : '';
	if ( ! in_array( $sch, array( 'http', 'https' ), true ) || ( 'linkedin.com' !== $host && ! preg_match( '/\.linkedin\.com$/', $host ) ) ) {
		return array( false, '' );
	}
	$v = 'https://' . substr( $v, strlen( $sch ) + 3 );
	return array( true, strlen( $v ) > 300 ? '' : $v );
}

/** The request form's industries: the page's twelve venue types, then "Other (tell us)". */
function operator_industries() {
	return array_merge( OPERATOR_VENUE_TYPES, array( OPERATOR_INDUSTRY_OTHER ) );
}

/** A string's length in characters (the 1,000-character message limit counts characters, not bytes). */
function operator_len( $v ) {
	return function_exists( 'mb_strlen' ) ? mb_strlen( (string) $v, 'UTF-8' ) : strlen( (string) $v );
}

/**
 * Validates and stores a network operator lead. Returns array( status, body ). Pure of HTTP, so it is unit-tested.
 * `form` "request" is the "Register your interest" form at the bottom of the page: the same fields as the gate, validated the same
 * way, plus the industry they want to run their network in (required; "Other (tell us)" needs `industry_other`) and an optional message
 * of up to 1,000 characters. Its source detail is OPERATOR_REQUEST_DETAIL, its message goes on the lead (ph_lead_message, appended for
 * a returning person) and into the admin email. Anything else is the tour gate.
 */
function operator_handle( array $b ) {
	if ( ! empty( $b['website'] ) ) { // honeypot: pretend success.
		return array( 200, array( 'ok' => true ) );
	}
	if ( lead_throttled() ) {
		return array( 429, array( 'error' => 'Too many requests. Try again later.' ) );
	}
	$str  = function ( $k ) use ( $b ) {
		return isset( $b[ $k ] ) && is_string( $b[ $k ] ) ? trim( sanitize_text_field( $b[ $k ] ) ) : '';
	};
	$lead = array( 'name' => $str( 'name' ) );
	if ( '' === $lead['name'] || strlen( $lead['name'] ) > 120 ) {
		return array( 400, array( 'error' => 'Please enter your full name.', 'field' => 'name' ) );
	}
	$lead['email'] = isset( $b['email'] ) && is_string( $b['email'] ) ? sanitize_email( $b['email'] ) : '';
	if ( ! is_email( $lead['email'] ) || strlen( $lead['email'] ) > 120 ) {
		return array( 400, array( 'error' => 'Please enter a valid email address.', 'field' => 'email' ) );
	}
	list( $ok, $li ) = operator_linkedin( isset( $b['linkedin'] ) && is_string( $b['linkedin'] ) ? $b['linkedin'] : '' );
	if ( ! $ok ) {
		return array( 400, array( 'error' => 'Please enter a LinkedIn profile address, or leave it blank.', 'field' => 'linkedin' ) );
	}
	$lead['linkedin'] = $li;
	$lead['region']   = $str( 'region' );
	if ( '' === $lead['region'] || strlen( $lead['region'] ) > 120 ) {
		return array( 400, array( 'error' => 'Please tell us where you plan to operate.', 'field' => 'region' ) );
	}
	// No "I am" since 15 Nov 2026: an `audience` still sent by an old page or an agent is ignored, never an error.
	$lead['background'] = $str( 'background' );
	if ( ! in_array( $lead['background'], OPERATOR_BACKGROUNDS, true ) ) {
		return array( 400, array( 'error' => 'Please choose your background.', 'field' => 'background' ) );
	}
	$request = isset( $b['form'] ) && 'request' === $b['form'];
	$detail  = $request ? OPERATOR_REQUEST_DETAIL : OPERATOR_DETAIL;
	$message = '';
	if ( $request ) {
		$lead['network_industry'] = $str( 'industry' );
		if ( ! in_array( $lead['network_industry'], operator_industries(), true ) ) {
			return array( 400, array( 'error' => 'Please choose the industry you want to run your network in.', 'field' => 'industry' ) );
		}
		if ( OPERATOR_INDUSTRY_OTHER === $lead['network_industry'] ) {
			$other = $str( 'industry_other' );
			if ( '' === $other || operator_len( $other ) > 120 ) {
				return array( 400, array( 'error' => 'Please tell us the industry you want to run your network in.', 'field' => 'industry_other' ) );
			}
			$lead['network_industry'] = 'Other: ' . $other;
		}
		$raw = isset( $b['message'] ) && is_string( $b['message'] ) ? $b['message'] : '';
		if ( operator_len( trim( $raw ) ) > OPERATOR_MESSAGE_MAX ) {
			return array( 400, array( 'error' => 'Please keep your message to 1,000 characters or fewer.', 'field' => 'message' ) );
		}
		$message = trim( function_exists( 'sanitize_textarea_field' ) ? sanitize_textarea_field( $raw ) : sanitize_text_field( $raw ) );
	}
	if ( empty( $b['consent'] ) ) {
		return array( 400, array( 'error' => 'Please tick the box to continue.', 'field' => 'consent' ) );
	}
	$test = lead_is_test( isset( $b['test'] ) ? $b['test'] : false );
	$id   = lead_find_existing( $lead['email'], $test );
	if ( $id ) { // already a lead (an industry tour, a download, the gate or an earlier request): record it as activity, not a second lead.
		lead_add_activity( $id, OPERATOR_LABEL, $detail );
		foreach ( array( 'linkedin', 'region', 'background', 'network_industry' ) as $k ) {
			if ( isset( $lead[ $k ] ) && '' !== $lead[ $k ] && ! get_post_meta( $id, 'ph_lead_' . $k, true ) ) {
				update_post_meta( $id, 'ph_lead_' . $k, $lead[ $k ] );
			}
		}
		if ( '' !== $message ) { // every message is kept, newest last
			$old = (string) get_post_meta( $id, 'ph_lead_message', true );
			update_post_meta( $id, 'ph_lead_message', '' === $old ? $message : $old . "\n\n" . $message );
		}
	} else {
		$id = lead_insert( $lead['name'] . ' / ' . OPERATOR_LABEL ); // leads.php: the private ph_lead post.
		if ( $id ) {
			foreach ( $lead as $k => $v ) {
				update_post_meta( $id, 'ph_lead_' . $k, $v );
			}
			update_post_meta( $id, 'ph_lead_source', OPERATOR_SOURCE );
			update_post_meta( $id, 'ph_lead_source_label', OPERATOR_LABEL );
			update_post_meta( $id, 'ph_lead_consent', 1 );
			update_post_meta( $id, 'ph_lead_page', OPERATOR_PATH );
			if ( '' !== $message ) {
				update_post_meta( $id, 'ph_lead_message', $message );
			}
			if ( $test ) {
				update_post_meta( $id, 'ph_lead_test', '1' );
			}
			lead_add_activity( $id, OPERATOR_LABEL, $detail );
		}
	}
	do_action( 'ph_lead_captured', array(
		'company'          => $lead['name'], // kept for the console's ingest; leadType "operator" marks it as an individual, so it is ignored.
		'company_industry' => OPERATOR_LABEL,
		'industry'         => OPERATOR_SOURCE,
		'contact_name'     => $lead['name'],
		'name'             => $lead['name'],
		'email'            => $lead['email'],
		'linkedin'         => $lead['linkedin'],
		'countries'        => $lead['region'],
		'job_title'        => $lead['background'],
		'region'           => $lead['region'],
		'background'       => $lead['background'],
		'lead_type'        => OPERATOR_SOURCE,
		'source'           => OPERATOR_SOURCE,
		'source_label'     => OPERATOR_LABEL,
		'source_detail'    => $detail,
		'network_industry' => $request ? $lead['network_industry'] : '', // the request form's "Industry you want to run your network in"
		'message'          => $message,
		'form'             => $request ? 'request' : 'tour',
		'consent'          => true,
		'page'             => OPERATOR_PATH,
		'test'             => $test,
		'post_id'          => (int) $id,
	) );
	if ( ! $test ) {
		$mail = "Name: {$lead['name']}\nEmail: {$lead['email']}\nLinkedIn: {$lead['linkedin']}\nWhere they plan to operate: {$lead['region']}\n"
			. ( $request ? "Industry: {$lead['network_industry']}\n" : '' )
			. "Background: {$lead['background']}\n"
			. ( $request ? 'Message: ' . ( '' !== $message ? $message : '(none)' ) . "\n" : '' )
			. 'Source: ' . $detail . "\nPage: " . OPERATOR_PATH;
		wp_mail( get_option( 'admin_email' ), 'New network operator inquiry' . ( $request ? ' (registered interest)' : '' ) . ': ' . $lead['name'], $mail );
	}
	return array( 200, array( 'ok' => true ) );
}

/* ---------- Assets ---------- */

/**
 * Enqueues operator.css and operator.js (assets version, handle ph-operator-10063, window.PH_OPERATOR) on the page only, once per request.
 * Called at wp_enqueue_scripts (so the CSS is in the head), by the mount (operator_mount()) and by each block's shortcode.
 */
function operator_enqueue() {
	static $done = false;
	if ( $done || ! operator_is_page() ) {
		return;
	}
	$done = true;
	$ver  = PH_INDUSTRY_ENHANCEMENTS_ASSETS_VERSION_10063;
	wp_enqueue_style( 'ph-operator-10063', angie_cs_get_snippet_asset_url( __FILE__, 'operator.css' ), array(), $ver );
	wp_enqueue_script( 'ph-operator-10063', angie_cs_get_snippet_asset_url( __FILE__, 'operator.js' ), array(), $ver, true );
	wp_add_inline_script( 'ph-operator-10063', 'window.PH_OPERATOR = ' . wp_json_encode( array( 'endpoint' => '/wp-json/ph-site/v1/operator-lead', 'tour' => OPERATOR_TOUR_PATH ) ) . ';', 'before' );
}

/** True when the Run Your Own RMN page moved its FAQ to the question bank's loop (faq-entries.php faq_moved()); false in the tests. */
function operator_faq_moved() {
	return function_exists( __NAMESPACE__ . '\\faq_moved' ) && function_exists( 'get_page_by_path' ) && operator_page_id() > 0 && faq_moved( operator_page_id() );
}

/* ---------- Mount containers ---------- */

/** A block's HTML by name ('calculator', 'faq', 'tour', 'request'), or '' for any other name. */
function operator_block_html( $name ) {
	if ( 'calculator' === $name ) {
		return operator_calculator_html();
	}
	if ( 'faq' === $name ) { // nothing once the page moved its FAQ to the question bank (faq-entries.php, ticket he4yefXIPcFldnVaUng7)
		return operator_faq_moved() ? '' : operator_faq_html();
	}
	if ( 'request' === $name ) {
		return operator_request_html();
	}
	return 'tour' === $name ? operator_tour_html() : '';
}

/**
 * Fills the page's empty mount containers in Elementor's rendered HTML: for each of OPERATOR_MOUNTS, the block goes in straight after
 * the opening tag of the first element whose id attribute is that CSS ID, so it sits inside the container. Pure (HTML in, HTML out):
 * - a container that is not in the HTML is skipped silently, and every other element and id is left exactly as it was;
 * - each block goes in at most once per document: only the first element with the id is filled, and a block that is already in the
 *   HTML (its .phf wrapper, e.g. from a Shortcode widget) is not added again. The check is on the HTML, not a per-request flag, so a
 *   second render of the same document (some plugins render the content more than once) is filled the same way.
 */
function operator_mount_blocks( $content ) {
	$content = (string) $content;
	foreach ( OPERATOR_MOUNTS as $name => $css_id ) {
		if ( false === strpos( $content, $css_id ) || false !== strpos( $content, 'data-phf="' . $name . '"' ) ) {
			continue;
		}
		if ( 1 !== preg_match( '/<[a-z][a-z0-9-]*\b[^<>]*?\sid=(["\'])' . preg_quote( $css_id, '/' ) . '\1[^<>]*>/i', $content, $m, PREG_OFFSET_CAPTURE ) ) {
			continue;
		}
		$at      = $m[0][1] + strlen( $m[0][0] );
		$content = substr( $content, 0, $at ) . operator_block_html( $name ) . substr( $content, $at );
	}
	return $content;
}

/** elementor/frontend/the_content: on the resolved Run Your Own RMN page only, fill its mount containers. Elsewhere: unchanged. */
function operator_mount( $content ) {
	if ( ! is_string( $content ) || ! operator_is_page() ) {
		return $content;
	}
	operator_enqueue();
	return operator_mount_blocks( $content );
}

/* ---------- Hooks ---------- */

if ( function_exists( 'add_action' ) && ! defined( 'PH_OPERATOR_TEST' ) ) {
	add_action( 'init', __NAMESPACE__ . '\\operator_init', 25 );

	// The four blocks go into the page's empty Elementor mount containers, in the first HTML response.
	add_filter( 'elementor/frontend/the_content', __NAMESPACE__ . '\\operator_mount', 20 );
	// The same blocks as shortcodes, kept registered. Each enqueues the page's CSS and JS (only on the page; once).
	add_shortcode( OPERATOR_SHORTCODES['calculator'], function () {
		operator_enqueue();
		return operator_calculator_html();
	} );
	add_shortcode( OPERATOR_SHORTCODES['tour'], function () {
		operator_enqueue();
		return operator_tour_html();
	} );
	add_shortcode( OPERATOR_SHORTCODES['faq'], function () {
		operator_enqueue();
		return operator_faq_html();
	} );
	add_shortcode( OPERATOR_SHORTCODES['request'], function () {
		operator_enqueue();
		return operator_request_html();
	} );
	add_action( 'wp_enqueue_scripts', __NAMESPACE__ . '\\operator_enqueue' ); // in the head on the page, before the content renders.

	add_filter( 'wp_robots', __NAMESPACE__ . '\\operator_robots', 999 );
	add_action( 'wp_head', function () {
		if ( operator_is_page() ) {
			echo operator_head_html( operator_og_image(), operator_is_live() ); // phpcs:ignore WordPress.Security.EscapeOutput -- escaped in operator_head_html().
			do_action( 'ph_org_ld_printed' ); // the shared Organization is on this page (PH Agent Endpoint's site-wide fallback stays quiet).
		}
	}, 1 );
	foreach ( array( 'seopress_titles_desc', 'seopress_titles_canonical', 'seopress_social_og_title', 'seopress_social_og_desc', 'seopress_social_og_url', 'seopress_social_og_thumb', 'seopress_social_og_type', 'seopress_social_twitter_card_summary', 'seopress_social_twitter_card_title', 'seopress_social_twitter_card_desc', 'seopress_social_twitter_card_thumb' ) as $hook ) {
		add_filter( $hook, __NAMESPACE__ . '\\operator_seopress_off', 999 );
	}
	add_filter( 'ph_llms_txt', function ( $text ) {
		return operator_llms_filter( $text, operator_is_live() && operator_page_id() > 0 );
	}, 27 );
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		$p = operator_agent_page( operator_is_live() );
		return $p ? array_merge( (array) $pages, array( $p ) ) : $pages;
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		return operator_robots_allow( $paths, operator_is_live() && operator_page_id() > 0 );
	} );
	// The twin, only once live (hidden: ?format=md is the ordinary noindex page). Before main.php's industry twin (also priority 0).
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) || ! operator_is_page() || ! operator_is_live() ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . OPERATOR_URL . '>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo operator_twin( operator_updated_date() ); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
	add_filter( 'pre_get_document_title', __NAMESPACE__ . '\\operator_document_title', 999 );
	add_filter( 'seopress_titles_title', __NAMESPACE__ . '\\operator_document_title', 999 );
	add_action( 'template_redirect', function () {
		if ( ! operator_is_page() ) {
			return;
		}
		remove_action( 'wp_head', 'rel_canonical' ); // operator_head_html() prints the one canonical.
		if ( ! operator_is_live() && ! headers_sent() ) {
			header( 'X-Robots-Tag: noindex' );
		}
	}, 1 );
	add_filter( 'wp_sitemaps_posts_query_args', __NAMESPACE__ . '\\operator_sitemap_args', 99 );
	add_filter( 'seopress_sitemaps_single_query', __NAMESPACE__ . '\\operator_sitemap_args', 99 );
	add_filter( 'wp_nav_menu_objects', function ( $items ) {
		return operator_menu_objects( $items, operator_is_page(), operator_is_live() );
	}, 20 );
	add_filter( 'nav_menu_link_attributes', __NAMESPACE__ . '\\operator_menu_link_atts', 20, 2 );

	add_action( 'rest_api_init', function () {
		register_rest_route( 'ph-site/v1', '/operator-lead', array(
			'methods'             => 'POST',
			'permission_callback' => '__return_true',
			'callback'            => function ( \WP_REST_Request $req ) {
				$b = $req->get_json_params();
				list( $status, $out ) = operator_handle( is_array( $b ) ? $b : array() );
				return new \WP_REST_Response( $out, $status );
			},
		) );
	} );
}
