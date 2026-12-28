<?php
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * SEO hygiene (14 Dec 2026, UPkAasDk3dMe8emMeJwY). Required from main.php.
 *
 * - Tag archives are noindex,follow and the tag sitemap leaves SEOPress's sitemap index.
 *   SEOPress has no settings write over the WordPress MCP, so its two settings are set
 *   here, at read time, for the post_tag taxonomy only: Titles & Metas → Taxonomies →
 *   Tags "noindex", and XML sitemap → Taxonomies → Tags not included. Category archives
 *   keep whatever the settings say (indexed, in the sitemap). The SEOPress screens show
 *   the stored values; these filters win on every read.
 * - A header menu item whose link is "#" (the "Features" mega menu parent) is a label,
 *   not a link: no href, role="button", keyboard focus kept, so its dropdown still opens.
 * - The "Interactive product tour" band on an industry page is no longer empty in the
 *   first HTML response: its mount gets one line with a link to the tour, which
 *   enhance.js replaces with the framed tour.
 * - Alt text for the meaningful images on /industries/retail-media/, /industries/convenience/,
 *   /industries/grocery/ and /white-label-retail-media-platform/ (/run-your-own-rmn/ has no
 *   images). Elementor's image widgets take a Media Library image's alt from the attachment
 *   (the e-image schema: "Media Library images (id) use the attachment's alt text"), and the
 *   WordPress MCP has no media edit, so image_alt_map() supplies it, per attachment, wherever
 *   WordPress reads it. The Material icons (ph-ind-ic-*) are decorative and keep an empty alt.
 */

/**
 * Attachment ID => alt text: what the screen, mockup or illustration shows, with no client or
 * brand names. Product mockups had their marketing tagline as alt ("Sparkling and ice-cold.");
 * each one is the creative shown on the website, app and store screens next to its label.
 * Logos are "Personalisation Hub" everywhere.
 */
function image_alt_map() {
	return [
		// Logos.
		65    => 'Personalisation Hub', // header logo
		57    => 'Personalisation Hub', // footer logo
		9610  => 'Personalisation Hub', // ph-ind-mark, the journey cards
		// Retail Media journeys (website, mobile app, entrance screen, smart shelf).
		9634  => 'Sparkling water promotion: bottles of sparkling water in an ice bucket with lime slices',
		9635  => 'Breakfast cereal promotion: a bowl of cereal with strawberries and blueberries',
		9636  => 'Skincare launch promotion: a serum bottle with a dropper on a stone stand',
		// Fuel & Convenience journeys (mobile app, fuel pump screen, shopfront screen, counter screen).
		9616  => 'Coffee promotion: a takeaway coffee and a pastry on a counter at a fuel station',
		9617  => 'Frozen drinks promotion: a red and a blue frozen drink with striped straws',
		9618  => 'Late-night meal promotion: a toasted sandwich and a can of drink by a store window at night',
		// Grocery journeys (website, mobile app, entrance screen, smart shelf).
		9622  => 'Soup promotion: bowls of vegetable soup with crusty bread',
		9623  => 'Barbecue promotion: sausages, corn and vegetables on a grill with salads',
		9624  => 'Lunch promotion: plant-based wraps and salad bowls on a chilled counter',
		// White Label Retail Media Platform.
		10518 => 'A shopper with a phone in a fashion store, where screens show new arrivals and a personalised welcome offer',
		10519 => 'Platform set-up complete screen on a desktop monitor, with a self-hosted, 100% secure badge',
		10520 => 'Illustration: a shopper with a phone is recognised on arrival, and the entrance screen shows a sale offer',
		10521 => 'Large in-store screens in a drinks aisle showing a beach-themed advertisement, with shoppers nearby',
		10522 => 'Illustration: a shopper pays by phone at the checkout and the sale is matched back to the campaign',
		10523 => 'Illustration: an offer on a phone linked back to the store',
		10524 => 'Diagram: Personalisation Hub connecting retailers (HQ), retailers (stores), advertisers and customers',
		// The Arrange a Demo pop-up, on every page.
		2552  => 'Personalisation Hub screens on a desktop, tablet and phone, including a visitor check-in and a queue screen',
	];
}

/** get_post_metadata: the image_alt_map() alt for a listed attachment's _wp_attachment_image_alt; anything else unchanged. */
function image_alt_meta( $value, $object_id, $meta_key, $single ) {
	if ( '_wp_attachment_image_alt' !== $meta_key ) {
		return $value;
	}
	$map = image_alt_map();
	$id  = (int) $object_id;
	if ( ! isset( $map[ $id ] ) ) {
		return $value;
	}
	return $single ? $map[ $id ] : [ $map[ $id ] ];
}

add_filter( 'get_post_metadata', __NAMESPACE__ . '\\image_alt_meta', 20, 4 );

/** SEOPress Titles & Metas option with tag archives set to noindex. Other keys unchanged. */
function seo_titles_option( $opt ) {
	$opt = is_array( $opt ) ? $opt : [];
	$tax = isset( $opt['seopress_titles_tax_titles'] ) && is_array( $opt['seopress_titles_tax_titles'] ) ? $opt['seopress_titles_tax_titles'] : [];
	$tag = isset( $tax['post_tag'] ) && is_array( $tax['post_tag'] ) ? $tax['post_tag'] : [];
	$tag['noindex'] = '1';
	unset( $tag['nofollow'] ); // noindex,follow: links on a tag archive are still followed.
	$tax['post_tag']                   = $tag;
	$opt['seopress_titles_tax_titles'] = $tax;
	return $opt;
}

/** SEOPress XML sitemap option without the tag sitemap. Other keys unchanged. */
function seo_sitemap_option( $opt ) {
	$opt = is_array( $opt ) ? $opt : [];
	if ( isset( $opt['seopress_xml_sitemap_taxonomies_list'] ) && is_array( $opt['seopress_xml_sitemap_taxonomies_list'] ) ) {
		unset( $opt['seopress_xml_sitemap_taxonomies_list']['post_tag'] );
	}
	return $opt;
}

add_filter( 'option_seopress_titles_option_name', __NAMESPACE__ . '\\seo_titles_option', 20 );
add_filter( 'option_seopress_xml_sitemap_option_name', __NAMESPACE__ . '\\seo_sitemap_option', 20 );

/**
 * Link attributes for a menu item: an item linking to "#" (or nothing) becomes a label
 * that still works as its dropdown's toggle. $has_children: the item has a submenu.
 */
function nav_label_atts( $atts, $has_children ) {
	$atts = is_array( $atts ) ? $atts : [];
	$href = isset( $atts['href'] ) ? trim( (string) $atts['href'] ) : '';
	if ( '#' !== $href ) {
		return $atts;
	}
	unset( $atts['href'] );
	$atts['role']     = 'button';
	$atts['tabindex'] = '0';
	if ( $has_children ) {
		$atts['aria-haspopup'] = 'true';
	}
	return $atts;
}

add_filter( 'nav_menu_link_attributes', function ( $atts, $item ) {
	if ( is_admin() ) {
		return $atts;
	}
	$classes = is_object( $item ) && isset( $item->classes ) ? (array) $item->classes : [];
	return nav_label_atts( $atts, in_array( 'menu-item-has-children', $classes, true ) );
}, 20, 2 );

/**
 * Fills an industry page's empty tour mount (div.ph-ind-tour-mount) with a no-JS line
 * linking to the tour. $tour_path: the tour's path, e.g. /industries/retail-media/tour.
 * A mount that already holds something, or a page without one, is left unchanged.
 */
function tour_fallback_fill( $html, $tour_path ) {
	if ( '' === (string) $tour_path || false === strpos( (string) $html, 'ph-ind-tour-mount' ) ) {
		return $html;
	}
	$line = '<p class="ph-ind-tour-fallback">Three short demos that run in your browser. '
		. '<a href="' . esc_url( home_url( trailingslashit( $tour_path ) ) ) . '">Open the interactive product tour</a></p>';
	$out  = preg_replace(
		'#(<div\b[^>]*\bclass="[^"]*\bph-ind-tour-mount\b[^"]*"[^>]*>)\s*(</div>)#',
		'$1' . str_replace( [ '\\', '$' ], [ '\\\\', '\\$' ], $line ) . '$2',
		(string) $html,
		1
	);
	return null === $out ? $html : $out;
}

add_filter( 'elementor/frontend/the_content', function ( $content ) {
	$key = page_key();
	if ( '' === $key || ! defined( __NAMESPACE__ . '\\TOUR_INDUSTRIES' ) ) {
		return $content;
	}
	$tours = constant( __NAMESPACE__ . '\\TOUR_INDUSTRIES' );
	return isset( $tours[ $key ]['path'] ) ? tour_fallback_fill( $content, $tours[ $key ]['path'] ) : $content;
}, 25 );

/*
 * The tour page's title (15 Dec 2026, ticket HUjKekXDdgYX69DEh6wy). Every walkthrough URL (/industries/<key>/tour, /run-your-own-rmn/tour)
 * serves the one tour page, whose static <title> reads "Interactive product tour · Telco Retail"; the page's script corrects it in the
 * browser, so crawlers and link previews saw "Telco Retail" on /industries/retail-media/tour/ and every other tour. tour_title_fix()
 * rewrites that <title> to the industry of the requested path on the server, with the same names the script uses (TOUR_INDUSTRIES, with
 * "Telco Retail" for telco). tour.php is not changed: it is too big for the deploy route, so the rewrite is an output buffer opened just
 * before tour.php answers the request (template_redirect, priority -1).
 */
function tour_title_name( $path ) {
	if ( ! defined( __NAMESPACE__ . '\\TOUR_INDUSTRIES' ) ) {
		return '';
	}
	$p = rtrim( (string) $path, '/' );
	foreach ( constant( __NAMESPACE__ . '\\TOUR_INDUSTRIES' ) as $key => $t ) {
		if ( isset( $t['path'] ) && $t['path'] === $p ) {
			return 'telco' === $key ? 'Telco Retail' : (string) $t['name'];
		}
	}
	return '';
}

/** The tour page HTML with its first <title> naming the industry of $path; unchanged for any other path. Pure apart from the constant. */
function tour_title_fix( $html, $path ) {
	$name = tour_title_name( $path );
	if ( '' === $name ) {
		return $html;
	}
	$title = '<title>Interactive product tour · ' . htmlspecialchars( $name, ENT_QUOTES, 'UTF-8' ) . ' | Personalisation Hub</title>';
	$out   = preg_replace( '#<title>[^<]*</title>#', str_replace( [ '\\', '$' ], [ '\\\\', '\\$' ], $title ), (string) $html, 1 );
	return null === $out ? $html : $out;
}

add_action( 'template_redirect', function () {
	$method = isset( $_SERVER['REQUEST_METHOD'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REQUEST_METHOD'] ) ) : 'GET';
	$uri    = isset( $_SERVER['REQUEST_URI'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REQUEST_URI'] ) ) : '';
	$path   = (string) wp_parse_url( $uri, PHP_URL_PATH );
	if ( 'GET' !== $method || '' === tour_title_name( $path ) ) {
		return;
	}
	ob_start( function ( $html ) use ( $path ) {
		return tour_title_fix( $html, $path );
	} );
}, -1 );
