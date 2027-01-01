<?php
/**
 * Answer-first sections from the question bank (22 Dec 2026, ticket LfaRMA7R22tpixAwyTDK). See ph-website/README.md -> "Answer-first
 * sections from the question bank: retail media capability answers".
 *
 * A question bank answer may be written as a direct answer followed by steps or points: a first paragraph, then paragraphs that open
 * with "1. ", "2. " ... or with "- ". Such an entry (ph_faq, faq-entries.php) is shown on its owner page as a section of its own, the
 * question as an h2, the direct answer under it and the steps as a list, in the named, empty Elementor container with CSS ID ph-answers.
 * Nothing here holds any question or answer text: it all comes from the page's published entries, so a section appears only once its
 * exact text has passed the console's fact check and been published, and there is nothing to edit in WordPress or in this snippet.
 *
 * - Only the named container is filled ("Visible content lives in Elementor"). Without it, or before any entry has steps, nothing is
 *   printed and the FAQ shows every entry as before.
 * - An entry shown as a section is left out of the FAQ loop below it, so no question is printed twice. It keeps its #faq-<order>
 *   anchor and stays in the page's one FAQPage (faq-entries.php reads every published entry for that) and in the ?format=md twin.
 * - /llms.txt lists each section's question and direct answer under the page's heading there ("## Retail media", "## Industries" for
 *   the pharmacy, grocery and convenience pages, or "## Comparisons" for the pages that compare vendors), from the same entries.
 * Pure functions first (tested by tests/faq-answers.test.php), then the WordPress glue.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** The Elementor mount container's CSS ID. */
const FAQ_ANSWERS_MOUNT = 'ph-answers';
/** The pages with the container (path => WordPress page id), for /llms.txt; the page itself is recognised by its container. */
const FAQ_ANSWERS_PAGES = array( '/industries/retail-media/' => 9971, '/white-label-retail-media-platform/' => 3266, '/industries/pharmacy/' => 9893, '/best-retail-media-platforms/' => 11270, '/industries/grocery/' => 9986, '/industries/convenience/' => 9845, '/onq-digital-alternative/' => 11200, '/best-digital-signage-software-for-retail/' => 11929 );
/** The /llms.txt heading a page's lines go under when it is not "Retail media". */
const FAQ_ANSWERS_HEADINGS = array( '/industries/pharmacy/' => 'Industries', '/industries/grocery/' => 'Industries', '/industries/convenience/' => 'Industries', '/onq-digital-alternative/' => 'Comparisons', '/best-digital-signage-software-for-retail/' => 'Comparisons' );

/**
 * An entry's stored answer (<p> paragraphs, faq_answer_html()) as [ 'lead' => [html], 'blocks' => [[type, [html, ...]], ...] ]:
 * 'lead' the paragraphs before the first list, 'blocks' what follows, each 'ol' ("1. " items), 'ul' ("- " items) or 'p'.
 */
function faq_answer_parts( $html ) {
	$lead   = array();
	$blocks = array();
	preg_match_all( '#<p[^>]*>(.*?)</p>#is', (string) $html, $m );
	foreach ( $m[1] as $p ) {
		$p    = trim( $p );
		$type = 1 === preg_match( '/^\d{1,2}\.\s+(?=\S)/', $p ) ? 'ol' : ( 1 === preg_match( '/^-\s+(?=\S)/', $p ) ? 'ul' : 'p' );
		if ( 'p' === $type && ! $blocks ) {
			$lead[] = $p;
			continue;
		}
		$item = 'p' === $type ? $p : preg_replace( '/^(?:\d{1,2}\.|-)\s+/', '', $p );
		$last = count( $blocks ) - 1;
		if ( $last >= 0 && $blocks[ $last ][0] === $type ) {
			$blocks[ $last ][1][] = $item;
		} else {
			$blocks[] = array( $type, array( $item ) );
		}
	}
	return array( 'lead' => $lead, 'blocks' => $blocks );
}

/** True when the answer is written as a direct answer plus a list of two or more steps or points: then it is a section. */
function faq_is_section( $html ) {
	$x = faq_answer_parts( $html );
	if ( ! $x['lead'] ) {
		return false;
	}
	foreach ( $x['blocks'] as $b ) {
		if ( 'p' !== $b[0] && count( $b[1] ) > 1 ) {
			return true;
		}
	}
	return false;
}

/** A list item with its opening phrase (up to the first full stop or question mark, 60 characters at most) in bold. */
function faq_section_item( $item ) {
	return preg_replace( '/^([^<>.?]{2,60}[.?])(?=\s)/u', '<strong>$1</strong>', $item, 1 );
}

/** One entry [question, answer html, order] as a section: the question (h2), the direct answer, then the steps or points. */
function faq_section_html( $question, $html, $order ) {
	$x    = faq_answer_parts( $html );
	$id   = (int) $order;
	$more = '';
	foreach ( $x['blocks'] as $b ) {
		if ( 'p' === $b[0] ) {
			$more .= '<p>' . implode( '</p><p>', $b[1] ) . '</p>';
			continue;
		}
		$more .= '<' . $b[0] . '>';
		foreach ( $b[1] as $item ) {
			$more .= '<li>' . faq_section_item( $item ) . '</li>';
		}
		$more .= '</' . $b[0] . '>';
	}
	return '<section class="ph-answer" id="faq-' . $id . '" aria-labelledby="ph-answer-' . $id . '"><div class="ph-answer-top"><h2 id="ph-answer-' . $id . '">' . faq_esc( $question ) . '</h2><p>' . implode( '</p><p>', $x['lead'] ) . '</p></div><div class="ph-answer-more">' . $more . '</div></section>';
}

/** The container's content for a page's entries [[question, answer html, order, post id], ...]: only those written as a section; '' for none. */
function faq_sections_html( $entries ) {
	$out = '';
	foreach ( faq_section_entries( $entries ) as $e ) {
		$out .= faq_section_html( $e[0], $e[1], $e[2] );
	}
	return '' === $out ? '' : '<div class="ph-answers" data-phfaq="answers">' . $out . '</div>';
}

/** The entries written as a section, in order. */
function faq_section_entries( $entries ) {
	return array_values( array_filter( (array) $entries, function ( $e ) { return faq_is_section( $e[1] ); } ) );
}

/** The post ids of a page's entries [[question, answer html, post id], ...] whose question is one of $asked (a section of the page already). */
function faq_asked_ids( $entries, $asked ) {
	$key  = function ( $q ) { return strtolower( trim( html_entity_decode( (string) $q, ENT_QUOTES, 'UTF-8' ) ) ); };
	$have = array_map( $key, (array) $asked );
	$ids  = array();
	foreach ( (array) $entries as $e ) {
		if ( in_array( $key( $e[0] ), $have, true ) ) {
			$ids[] = $e[2];
		}
	}
	return $ids;
}

/** True when a page's Elementor data (the _elementor_data meta string) has the ph-answers container. */
function faq_answers_mounted_in( $elementor_data ) {
	return is_string( $elementor_data ) && 1 === preg_match( '/"' . FAQ_ANSWERS_MOUNT . '"/', $elementor_data );
}

/** Rendered page HTML with the sections put in the empty ph-answers container; unchanged without the container, without sections or twice. */
function faq_answers_fill( $content, $sections ) {
	$content = (string) $content;
	if ( '' === $sections || false !== strpos( $content, 'data-phfaq="answers"' )
		|| 1 !== preg_match( '/<[a-z][a-z0-9-]*\b[^<>]*?\sid=(["\'])' . FAQ_ANSWERS_MOUNT . '\1[^<>]*>/i', $content, $m, PREG_OFFSET_CAPTURE ) ) {
		return $content;
	}
	$at = $m[0][1] + strlen( $m[0][0] );
	return substr( $content, 0, $at ) . $sections . substr( $content, $at );
}

/**
 * /llms.txt with each section's question (linked to its anchor) and direct answer at the end of its page's part of the file.
 * $pages: [[page url, entries, heading ("Retail media" when left out)], ...]. Unchanged without sections or without that heading; a line
 * is never added twice.
 */
function faq_answers_llms( $text, $pages ) {
	$text  = (string) $text;
	$lines = array();
	foreach ( (array) $pages as $p ) {
		foreach ( faq_section_entries( $p[1] ) as $e ) {
			$x    = faq_answer_parts( $e[1] );
			$line = '- [' . $e[0] . '](' . $p[0] . '#faq-' . (int) $e[2] . '): ' . faq_answer_text( '<p>' . implode( '</p><p>', $x['lead'] ) . '</p>' );
			if ( false === strpos( $text, $line ) ) {
				$lines[ $p[2] ?? 'Retail media' ][] = $line;
			}
		}
	}
	foreach ( $lines as $heading => $add ) {
		if ( 1 === preg_match( '/^## ' . preg_quote( $heading, '/' ) . '[ \t]*\n.*?(?=^## |\z)/ms', $text, $m, PREG_OFFSET_CAPTURE ) ) {
			$part = rtrim( $m[0][0] ) . "\n" . implode( "\n", $add ) . "\n\n";
			$text = substr( $text, 0, $m[0][1] ) . $part . substr( $text, $m[0][1] + strlen( $m[0][0] ) );
		}
	}
	return $text;
}

/** The sections' styles (printed only on a page that shows one): the site's font and the FAQ loop's line colour, two columns from 1024px. */
const FAQ_ANSWERS_CSS = '.ph-answers{max-width:1140px;margin:0 auto;padding:48px 24px;box-sizing:border-box;font-family:"Kantumruy Pro",system-ui,sans-serif;text-align:left;color:inherit}.ph-answers .ph-answer{border-top:1px solid #D0D5DD;padding:40px 0;scroll-margin-top:100px}.ph-answers .ph-answer h2{margin:0 0 16px;font-family:inherit;font-size:28px;font-weight:700;line-height:1.25;letter-spacing:normal;text-transform:none;text-align:left;color:inherit}.ph-answers p{margin:0 0 12px;font-family:inherit;font-size:18px;line-height:1.55;color:inherit}.ph-answers ol,.ph-answers ul{margin:0 0 12px;padding:0 0 0 1.4em}.ph-answers ol{list-style:decimal}.ph-answers ul{list-style:disc}.ph-answers li{margin:0 0 12px;padding-left:4px;font-family:inherit;font-size:17px;line-height:1.55;color:inherit}.ph-answers li::marker{color:var(--ph-ind-a,#179BC2);font-weight:700}.ph-answers a{color:inherit;text-decoration:underline;text-underline-offset:3px;text-transform:none!important}.ph-answers a:focus-visible{outline:3px solid var(--ph-ind-a,#179BC2);outline-offset:2px}@media (min-width:1024px){.ph-answers .ph-answer{display:grid;grid-template-columns:5fr 6fr;gap:56px}}@media (max-width:767px){.ph-answers{padding:24px 16px}.ph-answers .ph-answer{padding:28px 0}.ph-answers .ph-answer h2{font-size:24px}.ph-answers p,.ph-answers li{font-size:16px}}';

/* ------------------------------------------------------------------ WordPress glue */

if ( function_exists( 'add_action' ) && ! defined( 'PH_FAQ_TEST' ) && ! function_exists( __NAMESPACE__ . '\\faq_answers_hooked' ) ) {
	function faq_answers_hooked() {
		return true;
	}

	/** A page's published entries as [[question, answer html, order, post id], ...] when it has the container; [] otherwise. */
	function faq_answers_entries( $page_id ) {
		static $cache = array();
		$page_id = (int) $page_id;
		if ( $page_id < 1 ) {
			return array();
		}
		if ( ! isset( $cache[ $page_id ] ) ) {
			$cache[ $page_id ] = array();
			if ( faq_answers_mounted_in( get_post_meta( $page_id, '_elementor_data', true ) ) ) {
				foreach ( faq_entries_for_page( $page_id ) as $e ) {
					$cache[ $page_id ][] = array( $e[0], wp_kses_post( $e[1] ), (int) get_post_meta( $e[2], 'ph_order', true ), $e[2] );
				}
			}
		}
		return $cache[ $page_id ];
	}

	/** The page's own document only (never the header, footer or a template), wherever it is rendered: the page, its twin, /llms-full.txt. */
	add_filter( 'elementor/frontend/the_content', function ( $content ) {
		if ( ! is_string( $content ) || false === strpos( $content, FAQ_ANSWERS_MOUNT ) ) {
			return $content;
		}
		$id = ind_answers_doc_id( $content );
		return $id ? faq_answers_fill( $content, faq_sections_html( faq_answers_entries( $id ) ) ) : $content;
	}, 21 );

	/* The FAQ loop leaves out the entries shown as sections, here or written into the page by signage-answers.php (sa_asked()). Its query is the one Elementor builds: the Query ID hook, or the pre_get_posts
	   fallback for a loop that hook did not reach (faq_needs_page_args()). faq_entries_for_page()'s own query, which feeds the FAQPage and
	   the twin, is never touched. */
	$faq_answers_skip = function ( $query ) {
		$page  = (int) get_queried_object_id();
		$asked = function_exists( __NAMESPACE__ . '\\sa_asked' ) ? sa_asked( $page ) : array();
		$asked = array_merge( $asked, function_exists( __NAMESPACE__ . '\\qp_asked' ) ? qp_asked( $page ) : array() ); // queue-pages.php
		$ids   = array_merge( array_map( function ( $e ) { return $e[3]; }, faq_section_entries( faq_answers_entries( $page ) ) ), $asked ? faq_asked_ids( faq_entries_for_page( $page ), $asked ) : array() );
		if ( $ids ) {
			$query->set( 'post__not_in', $ids );
		}
	};
	add_action( 'elementor/query/' . FAQ_QUERY_ID, $faq_answers_skip, 20 );
	add_action( 'pre_get_posts', function ( $query ) use ( $faq_answers_skip ) {
		if ( faq_needs_page_args( $query->get( 'post_type' ), $query->get( 'tax_query' ), (bool) $query->get( 'suppress_filters' ), is_admin(), $query->is_main_query(), defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
			$faq_answers_skip( $query ); // before faq-entries.php sets the page's args (priority 99)
		}
	}, 98 );

	add_action( 'wp_head', function () {
		if ( is_singular( 'page' ) && faq_section_entries( faq_answers_entries( (int) get_queried_object_id() ) ) ) {
			echo '<style id="ph-answers-css">' . FAQ_ANSWERS_CSS . '</style>' . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- a constant.
		}
	}, 22 );

	add_filter( 'ph_llms_txt', function ( $text ) {
		$pages = array();
		foreach ( FAQ_ANSWERS_PAGES as $path => $id ) {
			if ( 'publish' === get_post_status( $id ) ) {
				$pages[] = array( home_url( $path ), faq_answers_entries( $id ), FAQ_ANSWERS_HEADINGS[ $path ] ?? 'Retail media' );
			}
		}
		return faq_answers_llms( $text, $pages );
	}, 30 );
}
