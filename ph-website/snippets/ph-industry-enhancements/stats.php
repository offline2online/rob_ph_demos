<?php
/**
 * In-store retail media statistics page: personalisationhub.com/in-store-retail-media-statistics/ (15 Dec 2026, ticket
 * Ln0LKfIbrUTiRubxMAtq, "Citable data: In-store retail media statistics page").
 *
 * Every figure is DATA. The one source of truth is ph-website/data/retail-media-stats.json; stats-data.php beside this file is that
 * JSON, embedded byte for byte by `node ph-website/tools/stats-build.mjs` (never edit it by hand; tests/stats.test.php fails when it
 * differs from the JSON). Changing a figure is a one-line change to the JSON plus that build, shipped through the train.
 *
 * The page itself is an ELEMENTOR page (hero, the answer-first opening, the "How to cite this page" line, the FAQ heading and the CTA,
 * typed from the JSON's "page" block by ph-website/tools/stats-pages.mjs) with three named, empty containers that this file fills on
 * the page's own document only (elementor/frontend/the_content), and nothing anywhere else:
 * - ph-stats-figures: the sections and figures, each sentence with its source link (publisher, title, year) opening the original;
 * - ph-stats-faq: the four questions, whose answers quote figures by id ({{figure-id}} in the JSON);
 * - ph-stats-updated: "Last updated: <the newest lastVerified among live figures>", at the end of the main content.
 * No figure is typed in Elementor. Once the page is published (public, top-level, slug in-store-retail-media-statistics, not noindex),
 * and only then, it also prints the FAQPage JSON-LD (the same four answers, word for word), serves the markdown twin (?format=md),
 * adds the page's line to "## Retail media" in /llms.txt, gives the page to the PH Agent Endpoint (ph_agent_extra_pages) and adds its
 * path to the AI agents' robots.txt allow group. Before that every hook is a no-op, so this file can deploy ahead of the page.
 *
 * Copy rules (tests/stats.test.php): no client, prospect, competitor, retailer, brand or DSP named in the page's own words (a cited
 * publisher's name in a source link is fine); "personalisation" with an S; no Sydney or Australia positioning; no claim about
 * Personalisation Hub beyond the live site.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const ST_SLUG          = 'in-store-retail-media-statistics';
const ST_PATH          = '/in-store-retail-media-statistics/';
const ST_URL           = 'https://personalisationhub.com/in-store-retail-media-statistics/';
const ST_MOUNT_FIGURES = 'ph-stats-figures';
const ST_MOUNT_FAQ     = 'ph-stats-faq';
const ST_MOUNT_UPDATED = 'ph-stats-updated';

/** The data (stats-data.php, generated from ph-website/data/retail-media-stats.json). $override is for tests. */
function st_data( ?array $override = null ) {
	static $d = null;
	if ( null !== $override ) {
		return $override;
	}
	if ( null === $d ) {
		$d = require __DIR__ . '/stats-data.php';
	}
	return is_array( $d ) ? $d : array( 'page' => array(), 'sections' => array(), 'figures' => array(), 'faq' => array() );
}

function st_esc( $s ) {
	return htmlspecialchars( (string) $s, ENT_QUOTES, 'UTF-8' );
}

/** Live figures by id. */
function st_live( array $d ) {
	$out = array();
	foreach ( (array) $d['figures'] as $f ) {
		if ( isset( $f['status'], $f['id'] ) && 'live' === $f['status'] ) {
			$out[ $f['id'] ] = $f;
		}
	}
	return $out;
}

/** [ [section id, label, [figures...]], ... ] in the JSON's section order, sections with no live figure left out. */
function st_sections( array $d ) {
	$live = st_live( $d );
	$out  = array();
	foreach ( (array) $d['sections'] as $s ) {
		$figs = array_values( array_filter( $live, function ( $f ) use ( $s ) {
			return $f['section'] === $s['id'];
		} ) );
		if ( $figs ) {
			$out[] = array( $s['id'], $s['label'], $figs );
		}
	}
	return $out;
}

/** The newest lastVerified among live figures (YYYY-MM-DD), or ''. */
function st_updated_iso( array $d ) {
	$max = '';
	foreach ( st_live( $d ) as $f ) {
		if ( preg_match( '/^\d{4}-\d{2}-\d{2}$/', (string) $f['lastVerified'] ) && $f['lastVerified'] > $max ) {
			$max = $f['lastVerified'];
		}
	}
	return $max;
}

/** The same date as "15 December 2026". */
function st_updated( array $d ) {
	$iso = st_updated_iso( $d );
	return '' === $iso ? '' : gmdate( 'j F Y', strtotime( $iso . 'T00:00:00Z' ) );
}

/** The source link's text: "Publisher, Title (year)", the year left out when the title already says it. */
function st_source_label( array $f ) {
	$title = (string) $f['sourceTitle'];
	return $f['publisher'] . ', ' . $title . ( false === strpos( $title, (string) $f['year'] ) ? ' (' . $f['year'] . ')' : '' );
}

/** A FAQ answer with every {{figure-id}} replaced by that figure's sentence; a retired or unknown figure's token is dropped. */
function st_answer( $tpl, array $d ) {
	$live = st_live( $d );
	$text = preg_replace_callback( '/\{\{([a-z0-9-]+)\}\}/', function ( $m ) use ( $live ) {
		return isset( $live[ $m[1] ] ) ? $live[ $m[1] ]['sentence'] : '';
	}, (string) $tpl );
	return trim( preg_replace( '/\s{2,}/', ' ', $text ) );
}

/** [ [question, answer], ... ] with the answers rendered. */
function st_faq( array $d ) {
	$out = array();
	foreach ( (array) $d['faq'] as $qa ) {
		$out[] = array( $qa['q'], st_answer( $qa['a'], $d ) );
	}
	return $out;
}

/* ------------------------------------------------------------------ the three blocks (HTML) */

function st_figures_html( array $d ) {
	$h = '<div class="ph-stats" data-phstats="figures">';
	foreach ( st_sections( $d ) as $s ) {
		$h .= '<section class="ph-stats-sec" id="' . st_esc( $s[0] ) . '" aria-labelledby="' . st_esc( $s[0] ) . '-h"><h2 class="ph-stats-h" id="' . st_esc( $s[0] ) . '-h">' . st_esc( $s[1] ) . '</h2><ul class="ph-stats-list">';
		foreach ( $s[2] as $f ) {
			$h .= '<li class="ph-stats-item" id="fig-' . st_esc( $f['id'] ) . '"><p class="ph-stats-fig">' . st_esc( $f['sentence'] ) . '</p>'
				. '<p class="ph-stats-src">Source: <a href="' . st_esc( $f['sourceUrl'] ) . '" target="_blank" rel="noopener">' . st_esc( st_source_label( $f ) ) . '</a></p></li>';
		}
		$h .= '</ul></section>';
	}
	return $h . '</div>';
}

function st_faq_html( array $d ) {
	$h = '<div class="ph-stats-faq" data-phstats="faq">';
	foreach ( st_faq( $d ) as $i => $qa ) {
		$h .= '<details class="ph-stats-faq-i" id="faq-' . ( $i + 1 ) . '"><summary class="ph-stats-faq-q">' . st_esc( $qa[0] ) . '</summary><div class="ph-stats-faq-a"><p>' . st_esc( $qa[1] ) . '</p></div></details>';
	}
	return $h . '</div>';
}

function st_updated_html( array $d ) {
	$u = st_updated( $d );
	return '' === $u ? '' : '<p class="ph-stats-updated" data-phstats="updated">Last updated: <time datetime="' . st_esc( st_updated_iso( $d ) ) . '">' . st_esc( $u ) . '</time></p>';
}

/** Insert $html straight after the opening tag of the element whose id is $css_id; null when there is no such element. */
function st_fill_mount( $content, $css_id, $html ) {
	if ( false === strpos( $content, $css_id ) || 1 !== preg_match( '/<[a-z][a-z0-9-]*\b[^<>]*?\sid=(["\'])' . preg_quote( $css_id, '/' ) . '\1[^<>]*>/i', $content, $m, PREG_OFFSET_CAPTURE ) ) {
		return null;
	}
	$at = $m[0][1] + strlen( $m[0][0] );
	return substr( $content, 0, $at ) . $html . substr( $content, $at );
}

/** The page document with the three containers filled, each once (checked on the HTML). A missing container prints nothing. */
function st_fill( $content, ?array $d = null ) {
	$d       = $d ?: st_data();
	$content = (string) $content;
	foreach ( array( array( 'figures', ST_MOUNT_FIGURES, st_figures_html( $d ) ), array( 'faq', ST_MOUNT_FAQ, st_faq_html( $d ) ), array( 'updated', ST_MOUNT_UPDATED, st_updated_html( $d ) ) ) as $b ) {
		if ( '' !== $b[2] && false === strpos( $content, 'data-phstats="' . $b[0] . '"' ) ) {
			$filled  = st_fill_mount( $content, $b[1], $b[2] );
			$content = null === $filled ? $content : $filled;
		}
	}
	return $content;
}

/** The blocks' styles, printed in the page head only (the site's type and link colour; no icons, no fixed positioning). */
function st_css() {
	return '.ph-stats{display:flex;flex-direction:column;gap:48px;width:100%}'
		. '.ph-stats h2.ph-stats-h{font-family:"Kantumruy Pro",sans-serif;font-weight:700;font-size:32px;line-height:1.2;color:#181A1F;margin:0 0 16px;text-transform:none!important;letter-spacing:0}'
		. '.ph-stats-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:16px}'
		. '.ph-stats-item{border-left:3px solid #169BC2;padding:4px 0 4px 16px;margin:0}'
		. '.ph-stats-fig{font-family:"Kantumruy Pro",sans-serif;font-size:18px;line-height:28px;color:#181A1F;margin:0}'
		. '.ph-stats-src{font-size:14px;line-height:22px;color:#4A4F5C;margin:4px 0 0}'
		. '.ph-stats-src a,.ph-stats-updated a{color:#169BC2;text-decoration:underline;text-transform:none;font-family:inherit;font-size:inherit;font-weight:inherit;line-height:inherit;overflow-wrap:anywhere}'
		. '.ph-stats-faq{display:flex;flex-direction:column;gap:12px;width:100%}'
		. '.ph-stats-faq-i{border:1px solid #E1E4EA;border-radius:8px;padding:16px 20px;background:#fff}'
		. '.ph-stats-faq-q{text-transform:none!important;font-family:"Kantumruy Pro",sans-serif;font-weight:600;font-size:18px;line-height:26px;color:#181A1F;cursor:pointer;min-height:44px;display:flex;align-items:center}'
		. '.ph-stats-faq-a p{font-size:16px;line-height:26px;color:#181A1F;margin:12px 0 0}'
		. '.ph-stats-updated{font-size:14px;line-height:22px;color:#4A4F5C;margin:24px 0 0}'
		. '@media (max-width:767px){.ph-stats h2.ph-stats-h{font-size:26px}.ph-stats-fig{font-size:17px;line-height:26px}}';
}

/* ------------------------------------------------------------------ JSON-LD, twin, llms.txt, agent page, robots */

/** The FAQPage node: exactly the visible questions and answers (plain text). */
function st_faq_ld( ?array $d = null ) {
	$d     = $d ?: st_data();
	$items = array();
	foreach ( st_faq( $d ) as $qa ) {
		$items[] = array( '@type' => 'Question', 'name' => $qa[0], 'acceptedAnswer' => array( '@type' => 'Answer', 'text' => $qa[1] ) );
	}
	$node = array( '@context' => 'https://schema.org', '@type' => 'FAQPage', '@id' => ST_URL . '#faq', 'url' => ST_URL, 'inLanguage' => 'en-GB', 'mainEntity' => $items );
	$iso  = st_updated_iso( $d );
	if ( '' !== $iso ) {
		$node['dateModified'] = $iso;
	}
	return $node;
}

function st_faq_ld_json( ?array $d = null ) {
	return (string) json_encode( st_faq_ld( $d ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
}

/** The markdown twin (?format=md): the page's text in page order, every figure with its source link. */
function st_twin( ?array $d = null ) {
	$d  = $d ?: st_data();
	$p  = $d['page'];
	$md = '# ' . $p['h1'] . "\n\n> " . $p['meta'] . "\n\nSource: " . ST_URL . "\n\n";
	$u  = st_updated( $d );
	if ( '' !== $u ) {
		$md .= 'Last updated: ' . $u . "\n\n";
	}
	$md .= implode( ' ', (array) $p['opening'] ) . "\n\n" . $p['cite'] . "\n\n";
	foreach ( st_sections( $d ) as $s ) {
		$md .= '## ' . $s[1] . "\n\n";
		foreach ( $s[2] as $f ) {
			$md .= '- ' . $f['sentence'] . ' Source: [' . st_source_label( $f ) . '](' . $f['sourceUrl'] . ")\n";
		}
		$md .= "\n";
	}
	$md .= '## ' . $p['faq_h2'] . "\n\n";
	foreach ( st_faq( $d ) as $qa ) {
		$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
	}
	return $md;
}

/** llms.txt: the page's line at the end of "## Retail media" (a section is added when the text has none), only once live. Never twice. */
function st_llms_filter( $text, $live, ?array $d = null ) {
	$text = (string) $text;
	if ( ! $live || false !== strpos( $text, ST_URL ) ) {
		return $text;
	}
	$d    = $d ?: st_data();
	$n    = count( st_live( $d ) );
	$u    = st_updated( $d );
	$line = '- [' . $d['page']['page_title'] . '](' . ST_URL . '?format=md): ' . str_replace( '{{count}}', (string) $n, $d['page']['llms'] ) . ( '' === $u ? '' : ' Last updated ' . $u . '.' ) . "\n";
	if ( preg_match( '/^## Retail media[ \t]*\n/m', $text, $m, PREG_OFFSET_CAPTURE ) ) {
		$from = $m[0][1] + strlen( $m[0][0] );
		$next = preg_match( '/^## /m', $text, $x, PREG_OFFSET_CAPTURE, $from ) ? $x[0][1] : strlen( $text );
		$body = rtrim( substr( $text, $from, $next - $from ) );
		$tail = substr( $text, $next );
		return substr( $text, 0, $from ) . ( '' === $body ? "\n" : $body . "\n" ) . $line . ( '' === $tail ? '' : "\n" . $tail );
	}
	return rtrim( $text ) . "\n\n## Retail media\n\n" . $line;
}

/** The page for the PH Agent Endpoint (describe_platform, /llms-full.txt), or null until it is live. */
function st_agent_page( $live, ?array $d = null ) {
	if ( ! $live ) {
		return null;
	}
	$d = $d ?: st_data();
	return array( 'title' => $d['page']['page_title'], 'url' => ST_URL, 'summary' => $d['page']['meta'], 'md' => st_twin( $d ) );
}

function st_robots_allow( $paths, $live ) {
	$paths = (array) $paths;
	return ( $live && ! in_array( ST_PATH, $paths, true ) ) ? array_merge( $paths, array( ST_PATH ) ) : $paths;
}

/* ------------------------------------------------------------------ WordPress glue */

/** The published, public, top-level page on the slug (not noindex), or null. Reads posts only; never makes one. */
function st_page() {
	static $done = false, $page = null;
	if ( $done ) {
		return $page;
	}
	$done = true;
	$p    = function_exists( 'get_page_by_path' ) ? get_page_by_path( ST_SLUG, OBJECT, 'page' ) : null;
	if ( $p instanceof \WP_Post && 'publish' === $p->post_status && 0 === (int) $p->post_parent && '' === (string) $p->post_password
		&& 'yes' !== get_post_meta( (int) $p->ID, '_seopress_robots_index', true ) ) {
		$page = $p;
	}
	return $page;
}

function st_live_page() {
	return null !== st_page();
}

/** True when the queried page is the statistics page (published, or its draft opened as a preview by someone signed in). */
function st_is_page() {
	if ( ! function_exists( 'get_queried_object' ) ) {
		return false;
	}
	$q = get_queried_object();
	return $q instanceof \WP_Post && 'page' === $q->post_type && ST_SLUG === $q->post_name;
}

/** elementor/frontend/the_content: fill the statistics page's own document only (never the header, footer or another page). */
function st_mount( $content ) {
	if ( ! is_string( $content ) || ! st_is_page() ) {
		return $content;
	}
	$q = get_queried_object();
	if ( false === strpos( $content, 'data-elementor-id="' . (int) $q->ID . '"' ) ) {
		return $content;
	}
	return st_fill( $content );
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_ST_TEST' ) && ! function_exists( __NAMESPACE__ . '\\st_hooked' ) ) {
	function st_hooked() {
		return true;
	}
	add_filter( 'elementor/frontend/the_content', __NAMESPACE__ . '\\st_mount', 20 );
	add_action( 'wp_head', function () {
		if ( ! st_is_page() ) {
			return;
		}
		echo '<style id="ph-stats-css">' . st_css() . '</style>' . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- fixed CSS.
		if ( st_live_page() ) {
			echo '<script type="application/ld+json">' . st_faq_ld_json() . '</script>' . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- pre-encoded
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( ST_URL . '?format=md' ) . '">' . "\n";
		}
	}, 21 );
	add_filter( 'ph_llms_txt', function ( $text ) {
		return st_llms_filter( $text, st_live_page() );
	}, 29 );
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		$p = st_agent_page( st_live_page() );
		return $p ? array_merge( (array) $pages, array( $p ) ) : $pages;
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		return st_robots_allow( $paths, st_live_page() );
	} );
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) || ! st_live_page() || ! st_is_page() ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . ST_URL . '>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo st_twin(); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
}
