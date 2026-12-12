<?php
/**
 * Answer-first questions on the industry pages (12 Dec 2026; Fuel & Convenience and Grocery & Supermarkets first). One list per page,
 * industry-faq.php, is printed four ways so they cannot drift:
 * - the visible definition sentence with a "Last updated" date (the page's modified date) under the page's H1, server-side: into the
 *   empty Elementor mount container with CSS ID ph-ind-definition when the page has one, otherwise straight after the first </h1>
 *   of the page's own Elementor document (once; the H1 itself is never changed);
 * - the closing FAQ: one native <details> per question (keyboard, tap and no-JS all work), into the empty Elementor mount container
 *   with CSS ID ph-ind-faq (in place of the old Elementor FAQ widget). Without that container nothing is added, so the page never
 *   shows two FAQs;
 * - the FAQPage JSON-LD in the page's head graph: the same questions and answers, word for word, once the page has the ph-ind-faq
 *   container (until then the static FAQPage in ld.php, which matches the old Elementor FAQ, is printed unchanged);
 * - the "## FAQ" section of the markdown twin (?format=md, the get_industry tool and /llms-full.txt), on the same condition.
 * The fill runs on elementor/frontend/the_content for the queried industry page's own document only (data-elementor-id), so the
 * header and footer templates are never touched. Pure functions first (tested offline by tests/industry-answers.test.php), then the
 * WordPress glue. An industry without an entry in industry-faq.php is left exactly as it was.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

const IND_ANSWERS_SITE      = 'https://personalisationhub.com';
/** The Elementor mount containers' CSS IDs. */
const IND_ANSWERS_DEF_MOUNT = 'ph-ind-definition';
const IND_ANSWERS_FAQ_MOUNT = 'ph-ind-faq';
const IND_ANSWERS_FAQ_LABEL = 'Frequently asked questions';

/** All entries (key => [ definition, faq ]), from industry-faq.php unless a list is passed (tests). */
function ind_answers_all( ?array $all = null ) {
	static $file = null;
	if ( null !== $all ) {
		return $all;
	}
	if ( null === $file ) {
		$file = require __DIR__ . '/industry-faq.php';
	}
	return $file;
}

/** One industry's entry, or null. */
function ind_answers( $key, ?array $all = null ) {
	$all = ind_answers_all( $all );
	return isset( $all[ $key ]['definition'], $all[ $key ]['faq'] ) ? $all[ $key ] : null;
}

/** The page's public address. */
function ind_answers_url( $key ) {
	return IND_ANSWERS_SITE . '/industries/' . $key . '/';
}

/** An answer's link as an absolute URL, or ''. */
function ind_answer_link_url( array $qa ) {
	return empty( $qa[2][1] ) ? '' : IND_ANSWERS_SITE . $qa[2][1];
}

function ind_esc( $s ) {
	return htmlspecialchars( (string) $s, ENT_QUOTES, 'UTF-8' );
}

/** The definition sentence and, when a date is given, the "Last updated" line. */
function ind_def_html( $key, $iso = '', $date = '', ?array $all = null ) {
	$e = ind_answers( $key, $all );
	if ( ! $e ) {
		return '';
	}
	$h = '<div class="ph-ind-def" data-phind="definition"><p class="ph-ind-def-s">' . ind_esc( $e['definition'] ) . '</p>';
	if ( '' !== (string) $iso && '' !== (string) $date ) {
		$h .= '<p class="ph-ind-updated" data-phind="updated">Last updated <time datetime="' . ind_esc( $iso ) . '">' . ind_esc( $date ) . '</time></p>';
	}
	return $h . '</div>';
}

/** The closing FAQ: one <details> per question, the answer's first sentence first. */
function ind_faq_html( $key, ?array $all = null ) {
	$e = ind_answers( $key, $all );
	if ( ! $e ) {
		return '';
	}
	$h = '<section class="ph-ind-faq" data-phind="faq" aria-label="' . ind_esc( IND_ANSWERS_FAQ_LABEL ) . '">';
	foreach ( $e['faq'] as $i => $qa ) {
		$h .= '<details class="ph-ind-faq-i" id="faq-' . ( $i + 1 ) . '"><summary class="ph-ind-faq-q"><span>' . ind_esc( $qa[0] ) . '</span><span class="ph-ind-faq-x" aria-hidden="true"></span></summary>'
			. '<div class="ph-ind-faq-a"><p>' . ind_esc( $qa[1] ) . '</p>'
			. ( empty( $qa[2] ) ? '' : '<p class="ph-ind-faq-link"><a href="' . ind_esc( $qa[2][1] ) . '">' . ind_esc( $qa[2][0] ) . '</a></p>' )
			. '</div></details>';
	}
	return $h . '</section>';
}

/** The FAQPage node for the page's graph: exactly the visible questions and answers (plain text). */
function ind_faq_ld_node( $key, ?array $all = null ) {
	$e = ind_answers( $key, $all );
	if ( ! $e ) {
		return null;
	}
	$items = [];
	foreach ( $e['faq'] as $qa ) {
		$items[] = [ '@type' => 'Question', 'name' => $qa[0], 'acceptedAnswer' => [ '@type' => 'Answer', 'text' => $qa[1] ] ];
	}
	return [ '@type' => 'FAQPage', '@id' => ind_answers_url( $key ) . '#faq', 'mainEntity' => $items ];
}

/**
 * The page's head JSON-LD (ld.php's string). When the page shows the generated FAQ ($mounted), its FAQPage node is replaced by
 * ind_faq_ld_node() (added if there was none); otherwise, or for an industry without an entry, the string is returned unchanged.
 */
function ind_ld_json( $json, $key, $mounted, ?array $all = null ) {
	$node = $mounted ? ind_faq_ld_node( $key, $all ) : null;
	if ( ! $node ) {
		return $json;
	}
	$g = json_decode( (string) $json, true );
	if ( ! is_array( $g ) || ! isset( $g['@graph'] ) || ! is_array( $g['@graph'] ) ) {
		return $json;
	}
	$done = false;
	foreach ( $g['@graph'] as $i => $n ) {
		if ( isset( $n['@type'] ) && 'FAQPage' === $n['@type'] ) {
			$g['@graph'][ $i ] = $node;
			$done              = true;
		}
	}
	if ( ! $done ) {
		$g['@graph'][] = $node;
	}
	return json_encode( $g, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
}

/** Inserts $html straight after the opening tag of the first element whose id is $css_id; null when there is no such element. */
function ind_fill_mount( $content, $css_id, $html ) {
	if ( false === strpos( $content, $css_id ) || 1 !== preg_match( '/<[a-z][a-z0-9-]*\b[^<>]*?\sid=(["\'])' . preg_quote( $css_id, '/' ) . '\1[^<>]*>/i', $content, $m, PREG_OFFSET_CAPTURE ) ) {
		return null;
	}
	$at = $m[0][1] + strlen( $m[0][0] );
	return substr( $content, 0, $at ) . $html . substr( $content, $at );
}

/**
 * The page document's rendered HTML with the definition (+ Last updated) and the FAQ filled in. Pure (HTML in, HTML out). Each
 * block goes in at most once (checked on the HTML, so a second render is filled the same way); a missing FAQ container adds no FAQ.
 */
function ind_answers_fill( $content, $key, $iso = '', $date = '', ?array $all = null ) {
	$content = (string) $content;
	if ( ! ind_answers( $key, $all ) ) {
		return $content;
	}
	if ( false === strpos( $content, 'data-phind="definition"' ) ) {
		$def    = ind_def_html( $key, $iso, $date, $all );
		$filled = ind_fill_mount( $content, IND_ANSWERS_DEF_MOUNT, $def );
		if ( null === $filled ) {
			$at     = stripos( $content, '</h1>' );
			$filled = false === $at ? $content : substr( $content, 0, $at + 5 ) . $def . substr( $content, $at + 5 );
		}
		$content = $filled;
	}
	if ( false === strpos( $content, 'data-phind="faq"' ) ) {
		$filled  = ind_fill_mount( $content, IND_ANSWERS_FAQ_MOUNT, ind_faq_html( $key, $all ) );
		$content = null === $filled ? $content : $filled;
	}
	return $content;
}

/** True when a page's Elementor data (the _elementor_data meta string) has the FAQ mount container. */
function ind_faq_mounted_in( $elementor_data ) {
	return is_string( $elementor_data ) && 1 === preg_match( '/(["\'])' . preg_quote( IND_ANSWERS_FAQ_MOUNT, '/' ) . '\1/', $elementor_data );
}

/** The twin's "## FAQ" section generated from the list (the format md.php uses), or null for an industry without an entry. */
function ind_twin_faq_md( $key, ?array $all = null ) {
	$e = ind_answers( $key, $all );
	if ( ! $e ) {
		return null;
	}
	$md = "## FAQ\n";
	foreach ( $e['faq'] as $qa ) {
		$md .= '**' . $qa[0] . "**\n" . $qa[1] . ( empty( $qa[2] ) ? '' : ' [' . $qa[2][0] . '](' . ind_answer_link_url( $qa ) . ')' ) . "\n\n";
	}
	return $md;
}

/** A twin with its "## FAQ" section (up to the next "## " heading or the closing "Try it:" line) replaced by ind_twin_faq_md(). */
function ind_twin_with_faq( $md, $key, ?array $all = null ) {
	$faq = ind_twin_faq_md( $key, $all );
	$md  = (string) $md;
	if ( null === $faq ) {
		return $md;
	}
	$re = '/^## FAQ[ \t]*\n.*?(?=^## |^Try it:|\z)/ms';
	if ( 1 === preg_match( $re, $md ) ) {
		return preg_replace_callback( $re, function () use ( $faq ) {
			return rtrim( $faq ) . "\n\n\n";
		}, $md, 1 );
	}
	return rtrim( $md ) . "\n\n" . $faq;
}

/* ------------------------------------------------------------------ WordPress glue */

/** The published industry page for $key, or null. */
function ind_answers_post( $key ) {
	if ( ! function_exists( 'get_page_by_path' ) ) {
		return null;
	}
	$p = get_page_by_path( 'industries/' . $key );
	return ( $p instanceof \WP_Post ) ? $p : null;
}

/** True when the industry page has an entry and its Elementor layout has the ph-ind-faq container (cached per request). */
function ind_faq_live( $key ) {
	static $cache = [];
	if ( isset( $cache[ $key ] ) ) {
		return $cache[ $key ];
	}
	$live = false;
	if ( ind_answers( $key ) && function_exists( 'get_post_meta' ) ) {
		$p    = ind_answers_post( $key );
		$live = $p ? ind_faq_mounted_in( get_post_meta( $p->ID, '_elementor_data', true ) ) : false;
	}
	$cache[ $key ] = $live;
	return $live;
}

/** elementor/frontend/the_content: on an industry page with an entry, fill its own document (never the header or footer). */
function ind_answers_mount( $content ) {
	if ( ! is_string( $content ) || ! function_exists( __NAMESPACE__ . '\\page_key' ) ) {
		return $content;
	}
	$key = page_key();
	if ( '' === $key || ! ind_answers( $key ) ) {
		return $content;
	}
	$post = get_queried_object();
	if ( ! ( $post instanceof \WP_Post ) || false === strpos( $content, 'data-elementor-id="' . (int) $post->ID . '"' ) ) {
		return $content;
	}
	return ind_answers_fill( $content, $key, (string) get_post_modified_time( 'c', true, $post ), (string) get_the_modified_date( 'j F Y', $post ) );
}

if ( function_exists( 'add_filter' ) && ! defined( 'PH_IND_ANSWERS_TEST' ) && ! function_exists( __NAMESPACE__ . '\\ind_answers_hooked' ) ) {
	function ind_answers_hooked() {
		return true;
	}
	add_filter( 'elementor/frontend/the_content', __NAMESPACE__ . '\\ind_answers_mount', 20 );
}
