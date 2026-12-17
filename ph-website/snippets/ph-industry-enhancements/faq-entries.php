<?php
/**
 * FAQ entries: every question on personalisationhub.com as one WordPress entry (16 Dec 2026, ticket jBmGSHtgmj2i3j9IpTKR, agreed on
 * Rob's voice call the same day). See ph-website/README.md -> "FAQ entries: the ph_faq post type, the loop grid and its schema".
 *
 * - Post type ph_faq: title = the question, content = the answer (HTML made from the console's plain text), meta ph_bank_id (the PH
 *   Agent Console question bank id, unique), ph_owner_page_id, ph_order, ph_parent_bank_id (a variant's parent) and ph_question_key
 *   (the normalised question, for the duplicate guard). Tagged with its owner page in the private taxonomy ph_faq_page (term
 *   "page-<id>"), which is what the loop filters on. No public URL, no archive, not in search, not in any sitemap.
 * - Written only by the console's sync, as the ph-mcp user: the post type's edit, publish and delete rights all map to the dedicated
 *   capability ph_faq_sync, which this file grants to ph-mcp once. Other admins see the entries read-only (a View screen with "Edit this
 *   question in the PH Agent Console"); any save by anyone else is refused (wp_insert_post_empty_content). Comments and pings off.
 * - The sync: REST (ph-faq/v1) and WordPress Abilities (ph-faq/*, for MCP), both over the same functions: upsert by ph_bank_id,
 *   unpublish by ph_bank_id, list, and the duplicate check. A published entry whose normalised question equals another published
 *   entry's is refused (case, punctuation, s/z spelling, stop words, plurals: the question bank's own rule, ported from
 *   backlog-tracker/public/js/site-questions-core.js questionKey()).
 * - The page: an Elementor Pro Loop Grid with Query ID "ph_faq_page" (the reusable "PH FAQ section" template) shows the current page's
 *   published entries ordered by ph_order, all of them, server-rendered (no AJAX, no load-more, no pagination). Its Loop Item is one
 *   Shortcode widget, [ph_faq_entry]: the question in a <details> summary and the answer below, the comparison pages' accordion look. A page whose Elementor
 *   data holds that loop has "moved": its one FAQPage JSON-LD is printed here from the same query (faq_entries_query_args()), and the
 *   snippet's own FAQPage for that page (comparison.php) steps aside. Its twin and /llms-full.txt read the same entries.
 * Pure functions first (tests/faq-entries.test.php drives them with no WordPress), WordPress glue at the end.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const FAQ_TYPE     = 'ph_faq';
const FAQ_TAX      = 'ph_faq_page';
const FAQ_CAP      = 'ph_faq_sync';
const FAQ_VIEW_CAP = 'edit_pages';
const FAQ_QUERY_ID = 'ph_faq_page';
const FAQ_ELEMENT_CACHE_KEY = '_elementor_element_cache';
const FAQ_SYNC_USER = 'ph-mcp';
const FAQ_CONSOLE_NOTE = 'Edit this question in the PH Agent Console. FAQ entries are written only by the console\'s sync; changes made here are refused.';
const FAQ_LIMITS   = array( 'question' => 300, 'answer' => 4000, 'order' => 999, 'bank_id' => 64 );
/* The post type's primitive capabilities: every one is held only with ph_faq_sync, except edit_ph_faqs (the list screen), which
   page editors hold too so they can see the entries read-only. */
const FAQ_PRIMITIVE_CAPS = array( 'edit_ph_faqs', 'edit_others_ph_faqs', 'publish_ph_faqs', 'read_private_ph_faqs', 'delete_ph_faqs', 'delete_private_ph_faqs', 'delete_published_ph_faqs', 'delete_others_ph_faqs', 'edit_private_ph_faqs', 'edit_published_ph_faqs' );

/* ------------------------------------------------------------------ pure functions */

/** Words that carry no meaning for "is this the same question" (the question bank's STOP_WORDS). */
function faq_stop_words() {
	static $w = null;
	if ( null === $w ) {
		$w = array_fill_keys( explode( ' ', 'a an and are as at be been but by can could did do does doing for from had has have how i if in into is it its me my of on or our should so than that the their them then there these they this those to was we were what when where which who whom why will with would you your yours us' ), true );
	}
	return $w;
}

/** s/z: the American -ize/-yze/-ization spellings read as the British -ise/-yse/-isation. */
function faq_s_to_z( $w ) {
	$w = preg_replace( '/iz(e|es|ed|ing|ation|ations|er|ers)$/', 'is$1', $w );
	return preg_replace( '/yz(e|es|ed|ing)$/', 'ys$1', $w );
}

/** Light plural stemming: screens -> screen, queries -> query; not "ss" (access) or short words. */
function faq_stem( $w ) {
	$n = strlen( $w );
	if ( $n > 4 && 'ies' === substr( $w, -3 ) ) {
		return substr( $w, 0, -3 ) . 'y';
	}
	if ( $n > 3 && 's' === substr( $w, -1 ) && ! in_array( substr( $w, -2 ), array( 'ss', 'us', 'is' ), true ) ) {
		return substr( $w, 0, -1 );
	}
	return $w;
}

/** One word, normalised as the console does (normWord()): s/z, then its plural; '' when it is a stop word before or after. */
function faq_norm_word( $w ) {
	$stop = faq_stop_words();
	$z    = faq_s_to_z( $w );
	if ( '' === $z || isset( $stop[ $z ] ) ) {
		return '';
	}
	$s = faq_stem( $z );
	return isset( $stop[ $s ] ) ? '' : $s;
}

/**
 * The normalised question: two questions are the same when their keys are equal (questionKey() in site-questions-core.js, which
 * this follows step for step). Contractions are spelt out before the stop words go (what's -> what is, don't -> do not; a possessive
 * drops to its noun), a hyphenated word is one word made of its meaningful parts (omni-channel -> omnichannel), and the words are
 * joined with no break, so "omni channel" and "omnichannel" are one question. Kept equal to the console's by
 * tests/faq-migration.test.mjs on every question of the bank's import (16 Dec 2026, ticket he4yefXIPcFldnVaUng7: the console had
 * learnt contractions and hyphens since this was written, and "What's in it for the venues?" keyed differently on the two sides).
 */
function faq_question_key( $text ) {
	$t = strtolower( (string) $text );
	$t = str_replace( array( "\u{2019}", "\u{2018}", '`' ), "'", $t );
	$t = preg_replace( array( "/\\bwon't\\b/", "/\\bcan't\\b/", "/\\bshan't\\b/", "/n't\\b/", "/'re\\b/", "/'ve\\b/", "/'ll\\b/", "/'d\\b/", "/'m\\b/", "/'s\\b/", "/'/" ),
		array( 'will not', 'can not', 'shall not', ' not', ' are', ' have', ' will', ' would', ' am', '', '' ), $t );
	$t     = preg_replace( '/([a-z0-9])-+(?=[a-z0-9])/', "$1\x01", $t );
	$t     = preg_replace( '/[^a-z0-9\x01]+/', ' ', $t );
	$words = array();
	foreach ( explode( ' ', $t ) as $w ) {
		$parts = array_map( __NAMESPACE__ . '\\faq_norm_word', explode( "\x01", $w ) );
		$one   = implode( '', $parts );
		if ( '' !== $one ) {
			$words[] = $one;
		}
	}
	return implode( '', $words );
}

/** HTML-escape (the WordPress functions are not loaded in tests). */
function faq_esc( $s ) {
	return htmlspecialchars( (string) $s, ENT_QUOTES | ENT_HTML5, 'UTF-8' );
}

/** True for a link the answer may carry: https on any host, or a site path. */
function faq_link_ok( $href ) {
	return (bool) preg_match( '#^(https://[^\s"<>]+|/[^\s"<>]*)$#', (string) $href );
}

/**
 * The console's plain-text answer as the entry's content: paragraphs on blank lines, [text](url) links as <a>, everything else escaped.
 * A link to anything but https or a site path stays as its text.
 */
function faq_answer_html( $text ) {
	$text  = str_replace( array( "\r\n", "\r" ), "\n", trim( (string) $text ) );
	$paras = preg_split( '/\n\s*\n/', $text );
	$out   = array();
	foreach ( $paras as $p ) {
		$p = trim( preg_replace( '/\s*\n\s*/', ' ', $p ) );
		if ( '' === $p ) {
			continue;
		}
		$html = '';
		$at   = 0;
		if ( preg_match_all( '/\[([^\[\]]+)\]\(([^()\s]+)\)/', $p, $m, PREG_SET_ORDER | PREG_OFFSET_CAPTURE ) ) {
			foreach ( $m as $one ) {
				$html .= faq_esc( substr( $p, $at, $one[0][1] - $at ) );
				$html .= faq_link_ok( $one[2][0] ) ? '<a href="' . faq_esc( $one[2][0] ) . '">' . faq_esc( $one[1][0] ) . '</a>' : faq_esc( $one[1][0] );
				$at    = $one[0][1] + strlen( $one[0][0] );
			}
		}
		$out[] = '<p>' . $html . faq_esc( substr( $p, $at ) ) . '</p>';
	}
	return implode( "\n", $out );
}

/** The answer as plain text (FAQPage JSON-LD): tags removed, entities decoded, paragraphs joined by one space. */
function faq_answer_text( $html ) {
	$t = preg_replace( '#</p>\s*<p[^>]*>#i', ' ', (string) $html );
	$t = html_entity_decode( strip_tags( $t ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );
	return trim( preg_replace( '/\s+/u', ' ', $t ) );
}

/** The answer as markdown (the ?format=md twin, /llms-full.txt): links as [text](url), paragraphs on blank lines. */
function faq_answer_md( $html ) {
	$t = preg_replace_callback(
		'#<a\s[^>]*href="([^"]*)"[^>]*>(.*?)</a>#is',
		function ( $m ) {
			return '[' . html_entity_decode( strip_tags( $m[2] ), ENT_QUOTES | ENT_HTML5, 'UTF-8' ) . '](' . html_entity_decode( $m[1], ENT_QUOTES | ENT_HTML5, 'UTF-8' ) . ')';
		},
		(string) $html
	);
	$t     = preg_replace( '#</p>\s*<p[^>]*>#i', "\n\n", $t );
	$t     = html_entity_decode( strip_tags( $t ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );
	$paras = array_filter( array_map( 'trim', preg_split( '/\n\s*\n/', $t ) ), 'strlen' );
	return implode( "\n\n", array_map( function ( $p ) { return preg_replace( '/[ \t]+/', ' ', $p ); }, $paras ) );
}

/**
 * Checks one upsert from the sync and returns [clean input, errors]. Input: bank_id, question, answer (plain text, [text](url) links),
 * owner_page_id, order, parent_bank_id (optional), status ("publish" default, or "draft").
 */
function faq_validate( $in ) {
	$in  = is_array( $in ) ? $in : array();
	$err = array();
	$get = function ( $k ) use ( $in ) {
		return isset( $in[ $k ] ) && is_scalar( $in[ $k ] ) ? trim( (string) $in[ $k ] ) : '';
	};
	$c = array(
		'bank_id'        => $get( 'bank_id' ),
		'question'       => preg_replace( '/\s+/u', ' ', $get( 'question' ) ),
		'answer'         => $get( 'answer' ),
		'owner_page_id'  => (int) $get( 'owner_page_id' ),
		'order'          => (int) $get( 'order' ),
		'parent_bank_id' => $get( 'parent_bank_id' ),
		'status'         => '' === $get( 'status' ) ? 'publish' : $get( 'status' ),
	);
	if ( ! preg_match( '/^[A-Za-z0-9_-]{1,64}$/', $c['bank_id'] ) ) {
		$err[] = 'bank_id: 1 to 64 letters, digits, - or _';
	}
	if ( '' !== $c['parent_bank_id'] && ( ! preg_match( '/^[A-Za-z0-9_-]{1,64}$/', $c['parent_bank_id'] ) || $c['parent_bank_id'] === $c['bank_id'] ) ) {
		$err[] = 'parent_bank_id: another entry\'s bank id, or empty';
	}
	if ( '' === $c['question'] || mb_strlen( $c['question'] ) > FAQ_LIMITS['question'] ) {
		$err[] = 'question: 1 to ' . FAQ_LIMITS['question'] . ' characters';
	} elseif ( '' === faq_question_key( $c['question'] ) ) {
		$err[] = 'question: has no meaningful words';
	}
	if ( '' === $c['answer'] || mb_strlen( $c['answer'] ) > FAQ_LIMITS['answer'] ) {
		$err[] = 'answer: 1 to ' . FAQ_LIMITS['answer'] . ' characters';
	}
	if ( $c['owner_page_id'] < 1 || (string) $c['owner_page_id'] !== $get( 'owner_page_id' ) ) {
		$err[] = 'owner_page_id: the owner page\'s WordPress id';
	}
	if ( $c['order'] < 1 || $c['order'] > FAQ_LIMITS['order'] || (string) $c['order'] !== $get( 'order' ) ) {
		$err[] = 'order: 1 to ' . FAQ_LIMITS['order'];
	}
	if ( ! in_array( $c['status'], array( 'publish', 'draft' ), true ) ) {
		$err[] = 'status: publish or draft';
	}
	return array( $c, $err );
}

/**
 * The site-wide duplicate report over entries [{bank_id, question, status, owner_page_id, order}]: published entries sharing a
 * normalised question, and pages where two published entries share an order. Empty lists when the site is clean.
 */
function faq_duplicate_report( $entries ) {
	$byKey   = array();
	$byOrder = array();
	foreach ( (array) $entries as $e ) {
		if ( 'publish' !== ( $e['status'] ?? '' ) ) {
			continue;
		}
		$byKey[ faq_question_key( $e['question'] ?? '' ) ][] = $e['bank_id'] ?? '';
		$byOrder[ (int) ( $e['owner_page_id'] ?? 0 ) . ':' . (int) ( $e['order'] ?? 0 ) ][] = $e['bank_id'] ?? '';
	}
	$dupQ = array();
	foreach ( $byKey as $key => $ids ) {
		if ( count( $ids ) > 1 ) {
			$dupQ[] = array( 'key' => $key, 'bank_ids' => $ids );
		}
	}
	$dupO = array();
	foreach ( $byOrder as $k => $ids ) {
		if ( count( $ids ) > 1 ) {
			list( $page, $order ) = explode( ':', $k );
			$dupO[] = array( 'owner_page_id' => (int) $page, 'order' => (int) $order, 'bank_ids' => $ids );
		}
	}
	return array( 'ok' => ! $dupQ && ! $dupO, 'duplicate_questions' => $dupQ, 'duplicate_orders' => $dupO );
}

/** The bank id of another published entry with the same normalised question, or ''. $others: [{bank_id, question, status}]. */
function faq_duplicate_of( $c, $others ) {
	if ( 'publish' !== $c['status'] ) {
		return '';
	}
	$key = faq_question_key( $c['question'] );
	foreach ( (array) $others as $o ) {
		if ( ( $o['bank_id'] ?? '' ) !== $c['bank_id'] && 'publish' === ( $o['status'] ?? '' ) && faq_question_key( $o['question'] ?? '' ) === $key ) {
			return (string) $o['bank_id'];
		}
	}
	return '';
}

/** The FAQPage node for a page: [[question, answer plain text], ...] in order. Same shape as cmp_faq_ld(). */
function faq_ld_node( $url, $qa ) {
	$items = array();
	foreach ( $qa as $one ) {
		$items[] = array( '@type' => 'Question', 'name' => $one[0], 'acceptedAnswer' => array( '@type' => 'Answer', 'text' => $one[1] ) );
	}
	return array( '@context' => 'https://schema.org', '@type' => 'FAQPage', '@id' => $url . '#faq', 'url' => $url, 'inLanguage' => 'en-GB', 'isPartOf' => array( '@id' => $url . '#webpage' ), 'mainEntity' => $items );
}

/**
 * FAQ migration (16 Dec 2026, ticket he4yefXIPcFldnVaUng7): every other FAQ printer on the site (industry-answers.php and ld.php,
 * operator.php, connected.php, comparison.php, the PH Agent Endpoint) asks this before printing a page's FAQ, its FAQPage or its twin's
 * questions, so exactly one source prints at every moment: its own until the page moves, the ph_faq entries after. False where the
 * WordPress glue below is not loaded (the tests, or before this snippet deploys).
 */
function faq_moved( $page_id ) {
	return function_exists( __NAMESPACE__ . '\\faq_entries_page_moved' ) && faq_entries_page_moved( (int) $page_id );
}

/** A JSON-LD string without its FAQPage nodes (a top-level node, or one in an @graph); unchanged when it has none or is not JSON. */
function faq_ld_without_faqpage( $json ) {
	$g = json_decode( (string) $json, true );
	if ( ! is_array( $g ) ) {
		return $json;
	}
	$is = function ( $n ) {
		$t = is_array( $n ) ? ( $n['@type'] ?? '' ) : '';
		return 'FAQPage' === $t || ( is_array( $t ) && in_array( 'FAQPage', $t, true ) );
	};
	if ( $is( $g ) ) {
		return '';
	}
	if ( ! isset( $g['@graph'] ) || ! is_array( $g['@graph'] ) ) {
		return $json;
	}
	$kept = array_values( array_filter( $g['@graph'], function ( $n ) use ( $is ) { return ! $is( $n ); } ) );
	if ( count( $kept ) === count( $g['@graph'] ) ) {
		return $json;
	}
	$g['@graph'] = $kept;
	return (string) json_encode( $g, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
}

/** A twin's FAQ section from [[question, answer markdown], ...]: "## <heading>", then "### <question>" and the answer for each. */
function faq_twin_md( $heading, $qa ) {
	$md = '## ' . $heading . "\n\n";
	foreach ( (array) $qa as $e ) {
		$md .= '### ' . $e[0] . "\n\n" . $e[1] . "\n\n";
	}
	return $md;
}

/** The FAQPage as one JSON string, safe inside a <script> tag. */
function faq_ld_json( $url, $qa ) {
	return (string) json_encode( faq_ld_node( $url, $qa ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
}

/** How many FAQPage nodes a page's HTML prints in its JSON-LD (a node, or a node in an @graph). The deploy check counts this too. */
function faq_count_faqpage( $html ) {
	$n = 0;
	if ( ! preg_match_all( '#<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>#is', (string) $html, $m ) ) {
		return 0;
	}
	foreach ( $m[1] as $json ) {
		$d    = json_decode( trim( $json ), true );
		$walk = function ( $node ) use ( &$walk, &$n ) {
			if ( ! is_array( $node ) ) {
				return;
			}
			$t = $node['@type'] ?? null;
			if ( 'FAQPage' === $t || ( is_array( $t ) && in_array( 'FAQPage', $t, true ) ) ) {
				$n++;
			}
			foreach ( $node as $k => $v ) {
				if ( is_array( $v ) && 'mainEntity' !== $k ) {
					$walk( $v );
				}
			}
		};
		$walk( $d );
	}
	return $n;
}

/** True when Elementor data holds the FAQ loop itself (a Loop Grid with Query ID ph_faq_page). */
function faq_elementor_has_loop( $elementor_data ) {
	return false !== strpos( (string) $elementor_data, '"' . FAQ_QUERY_ID . '"' );
}

/** The saved templates Elementor data embeds (Template widgets' template_id), so the "PH FAQ section" template is followed. */
function faq_elementor_template_ids( $elementor_data ) {
	$ids = array();
	$walk = function ( $els ) use ( &$walk, &$ids ) {
		foreach ( (array) $els as $e ) {
			if ( ! is_array( $e ) ) {
				continue;
			}
			if ( 'widget' === ( $e['elType'] ?? '' ) && 'template' === ( $e['widgetType'] ?? '' ) && ! empty( $e['settings']['template_id'] ) ) {
				$ids[] = (int) $e['settings']['template_id'];
			}
			$walk( $e['elements'] ?? array() );
		}
	};
	$walk( json_decode( (string) $elementor_data, true ) );
	return array_values( array_unique( array_filter( $ids ) ) );
}

/**
 * True when Elementor must neither read nor store its element cache (post meta FAQ_ELEMENT_CACHE_KEY) for this document: a document
 * whose own Elementor data holds the FAQ loop (the section and list templates) or [ph_faq_entry] (the Loop Item), or one that embeds
 * such a template. 17 Dec 2026, the
 * 00:36 deploy: Elementor's element cache stores a document's rendered output in that document's own meta, so the shared list
 * template's cache was filled by whichever page rendered first after a cache clear (the home page) and every other page printed the
 * home page's five questions, though the Loop Grid itself is marked _element_cache "no". $data_of returns a post's _elementor_data.
 */
function faq_element_cache_blocked( $meta_key, $post_id, $data_of ) {
	if ( FAQ_ELEMENT_CACHE_KEY !== $meta_key || (int) $post_id < 1 ) {
		return false;
	}
	$data = (string) $data_of( (int) $post_id );
	if ( '' === $data ) {
		return false;
	}
	// The Loop Item template too (it holds [ph_faq_entry]): 17 Dec 2026 01:17, from the second render every item printed the loop's
	// last entry, so the item's cached output was printed with the shortcode run after the loop. The first, uncached render is right.
	if ( faq_elementor_has_loop( $data ) || false !== strpos( $data, 'ph_faq_entry' ) ) {
		return true;
	}
	foreach ( faq_elementor_template_ids( $data ) as $tid ) {
		if ( faq_elementor_has_loop( (string) $data_of( $tid ) ) ) {
			return true;
		}
	}
	return false;
}

/**
 * One entry as the loop prints it (the Loop Item's [ph_faq_entry] shortcode): the same <details> accordion the comparison pages
 * already use, question in <summary>, answer below, id "faq-<order>" so the pages' existing #faq-N anchors keep working. Every
 * question and answer is in the HTML; the browser only opens and closes it.
 */
function faq_entry_html( $question, $answer_html, $order ) {
	return '<details class="ph-faq-entry" id="faq-' . (int) $order . '"><summary>' . faq_esc( $question ) . '</summary>' . $answer_html . '</details>';
}

/** The loop's styles, printed in the head of every moved page (so every page that embeds the section looks the same): the comparison pages' FAQ look. */
const FAQ_SECTION_CSS = '.ph-faq-loop details{border-bottom:1px solid #D0D5DD;padding:14px 0}.ph-faq-loop summary{cursor:pointer;font-weight:600;font-size:18px;list-style:none;display:flex;justify-content:space-between;gap:12px}.ph-faq-loop summary::-webkit-details-marker{display:none}.ph-faq-loop summary:after{content:"+";font-weight:400}.ph-faq-loop details[open] summary:after{content:"\\2212"}.ph-faq-loop details p{margin:10px 0 0}';

/**
 * The query args the loop and the schema share: the page's published entries, all of them, by ph_order.
 * no_found_rows stays false: Elementor Pro's loop skin renders "nothing found" whenever $query->found_posts is 0
 * (Skin_Base::render()), and with no_found_rows true WordPress never counts found_posts, so the Loop Grid printed no questions
 * while this same query, read by ->posts, gave the FAQPage six (the 16 Dec 2026 04:36 deploy, rolled back). With nopaging,
 * WordPress sets found_posts to the number of posts with no extra SQL.
 */
function faq_entries_query_args( $page_id ) {
	return array(
		'post_type'              => FAQ_TYPE,
		'post_status'            => 'publish',
		'posts_per_page'         => -1,
		'nopaging'               => true,
		'no_found_rows'          => false,
		'ignore_sticky_posts'    => true,
		'suppress_filters'       => false,
		'tax_query'              => array( array( 'taxonomy' => FAQ_TAX, 'field' => 'slug', 'terms' => array( 'page-' . (int) $page_id ) ) ), // phpcs:ignore WordPress.DB.SlowDBQuery
		'meta_key'               => 'ph_order', // phpcs:ignore WordPress.DB.SlowDBQuery
		'orderby'                => array( 'meta_value_num' => 'ASC', 'ID' => 'ASC' ),
		'update_post_term_cache' => false,
	);
}

/**
 * Whether a front-end query for ph_faq still needs the page's args (the 16 Dec 2026 20:08 deploy, rolled back: the Loop Grid listed
 * every entry by post date, so the elementor/query/ph_faq_page hook had not reached its query). A ph_faq query that is not the main
 * query, not in the admin or REST, not the sync's own (suppress_filters) and not already filtered to a page's tag gets
 * faq_entries_query_args() for the page being viewed, whichever widget built it.
 */
function faq_needs_page_args( $post_type, $tax_query, $suppress_filters, $is_admin, $is_main_query, $is_rest ) {
	if ( $is_admin || $is_main_query || $is_rest || $suppress_filters ) {
		return false;
	}
	if ( FAQ_TYPE !== $post_type && array( FAQ_TYPE ) !== (array) $post_type ) {
		return false;
	}
	foreach ( (array) $tax_query as $t ) {
		if ( is_array( $t ) && isset( $t['taxonomy'] ) && FAQ_TAX === $t['taxonomy'] ) {
			return false;
		}
	}
	return true;
}

/**
 * The entry [ph_faq_entry] prints: the global post when it is a ph_faq entry, otherwise the entry the loop last set up (the_post).
 * While Elementor Pro renders a loop item it switches the global post to the Loop Item template, so get_post() alone gave the
 * template and the shortcode printed nothing in each of the six items (the same 20:08 deploy). null when neither is an entry.
 */
function faq_loop_entry( $global_post, $loop_post ) {
	foreach ( array( $global_post, $loop_post ) as $p ) {
		if ( is_object( $p ) && isset( $p->post_type ) && FAQ_TYPE === $p->post_type ) {
			return $p;
		}
	}
	return null;
}

/* ------------------------------------------------------------------ WordPress glue */

if ( function_exists( 'add_action' ) && ! defined( 'PH_FAQ_TEST' ) && ! function_exists( __NAMESPACE__ . '\\faq_entries_hooked' ) ) {
	function faq_entries_hooked() {
		return true;
	}

	/** The page's published entries as [[question, answer HTML, post id], ...] (the same query as the loop). */
	function faq_entries_for_page( $page_id ) {
		static $cache = array();
		$page_id = (int) $page_id;
		if ( ! isset( $cache[ $page_id ] ) ) {
			$cache[ $page_id ] = array();
			if ( $page_id > 0 && post_type_exists( FAQ_TYPE ) ) {
				$q = new \WP_Query( faq_entries_query_args( $page_id ) );
				foreach ( $q->posts as $p ) {
					$cache[ $page_id ][] = array( (string) $p->post_title, (string) $p->post_content, (int) $p->ID );
				}
			}
		}
		return $cache[ $page_id ];
	}

	/** True when the page shows the FAQ loop (in its own Elementor data, or in a template it embeds) and has published entries. */
	function faq_entries_page_moved( $page_id ) {
		static $moved = array();
		$page_id = (int) $page_id;
		if ( $page_id < 1 ) {
			return false;
		}
		if ( ! isset( $moved[ $page_id ] ) ) {
			$data = (string) get_post_meta( $page_id, '_elementor_data', true );
			$has  = faq_elementor_has_loop( $data );
			foreach ( $has ? array() : faq_elementor_template_ids( $data ) as $tid ) {
				if ( faq_elementor_has_loop( get_post_meta( $tid, '_elementor_data', true ) ) ) {
					$has = true;
					break;
				}
			}
			$moved[ $page_id ] = $has && count( faq_entries_for_page( $page_id ) ) > 0;
		}
		return $moved[ $page_id ];
	}

	/** A moved page's questions and plain-text answers, [[question, answer], ...] (FAQPage); [] when the page has not moved. */
	function faq_entries_qa( $page_id ) {
		if ( ! faq_entries_page_moved( $page_id ) ) {
			return array();
		}
		return array_map( function ( $e ) { return array( $e[0], faq_answer_text( $e[1] ) ); }, faq_entries_for_page( $page_id ) );
	}

	/** A moved page's questions and markdown answers, [[question, answer], ...] (the twin, /llms-full.txt); [] when not moved. */
	function faq_entries_qa_md( $page_id ) {
		if ( ! faq_entries_page_moved( $page_id ) ) {
			return array();
		}
		return array_map( function ( $e ) { return array( $e[0], faq_answer_md( $e[1] ) ); }, faq_entries_for_page( $page_id ) );
	}

	/* Post type, meta and the owner-page taxonomy. */
	add_action( 'init', function () {
		register_post_type( FAQ_TYPE, array(
			'labels'              => array( 'name' => 'FAQ entries', 'singular_name' => 'FAQ entry', 'menu_name' => 'FAQ entries', 'all_items' => 'All FAQ entries' ),
			'description'         => 'Every question on the site, one entry each. Written only by the PH Agent Console\'s sync.',
			'public'              => false,
			'publicly_queryable'  => false,
			'exclude_from_search' => true,
			'has_archive'         => false,
			'rewrite'             => false,
			'query_var'           => false,
			'show_ui'             => true,
			'show_in_menu'        => true,
			'show_in_nav_menus'   => false,
			'show_in_admin_bar'   => false,
			'show_in_rest'        => true,
			'rest_base'           => 'ph-faq',
			'menu_icon'           => 'dashicons-editor-help',
			'supports'            => array( 'title', 'editor', 'custom-fields' ),
			'capability_type'     => array( 'ph_faq', 'ph_faqs' ),
			'map_meta_cap'        => true,
			'capabilities'        => array( 'create_posts' => FAQ_CAP ),
			'can_export'          => true,
			'delete_with_user'    => false,
		) );
		register_taxonomy( FAQ_TAX, array( FAQ_TYPE ), array(
			'labels'            => array( 'name' => 'Owner pages', 'singular_name' => 'Owner page' ),
			'public'            => false,
			'publicly_queryable' => false,
			'rewrite'           => false,
			'query_var'         => false,
			'show_ui'           => false,
			'show_admin_column' => true,
			'show_in_rest'      => true,
			'hierarchical'      => false,
			'capabilities'      => array( 'manage_terms' => FAQ_CAP, 'edit_terms' => FAQ_CAP, 'delete_terms' => FAQ_CAP, 'assign_terms' => FAQ_CAP ),
		) );
		$auth = function () {
			return current_user_can( FAQ_CAP );
		};
		foreach ( array( 'ph_bank_id' => 'string', 'ph_owner_page_id' => 'integer', 'ph_order' => 'integer', 'ph_parent_bank_id' => 'string', 'ph_question_key' => 'string' ) as $k => $t ) {
			register_post_meta( FAQ_TYPE, $k, array( 'type' => $t, 'single' => true, 'show_in_rest' => true, 'auth_callback' => $auth ) );
		}
		/* ph-mcp holds the sync right (once; the option records it). */
		if ( ! get_option( 'ph_faq_sync_granted' ) ) {
			$u = get_user_by( 'login', FAQ_SYNC_USER );
			if ( $u instanceof \WP_User ) {
				$u->add_cap( FAQ_CAP );
				update_option( 'ph_faq_sync_granted', gmdate( 'c' ), false );
			}
		}
	} );

	/* Read-only for everyone but ph_faq_sync: page editors may open the list; every other right needs the sync capability. */
	add_filter( 'user_has_cap', function ( $allcaps ) {
		$sync = ! empty( $allcaps[ FAQ_CAP ] );
		foreach ( FAQ_PRIMITIVE_CAPS as $cap ) {
			$allcaps[ $cap ] = $sync;
		}
		if ( ! $sync && ! empty( $allcaps[ FAQ_VIEW_CAP ] ) ) {
			$allcaps['edit_ph_faqs'] = true; // the list screen only: editing an entry also needs edit_others/edit_published, held only with the sync right.
		}
		return $allcaps;
	}, 20 );

	/* Belt and braces: any insert or update of an entry by anyone without the sync right is refused, whatever route it comes by. */
	add_filter( 'wp_insert_post_empty_content', function ( $empty, $postarr ) {
		$type = isset( $postarr['post_type'] ) ? $postarr['post_type'] : ( ! empty( $postarr['ID'] ) ? get_post_type( (int) $postarr['ID'] ) : '' );
		if ( FAQ_TYPE === $type && ! current_user_can( FAQ_CAP ) ) {
			return true;
		}
		return $empty;
	}, 99, 2 );

	/* Comments and pings off, always. */
	add_filter( 'wp_insert_post_data', function ( $data ) {
		if ( isset( $data['post_type'] ) && FAQ_TYPE === $data['post_type'] ) {
			$data['comment_status'] = 'closed';
			$data['ping_status']    = 'closed';
		}
		return $data;
	} );
	foreach ( array( 'comments_open', 'pings_open' ) as $hook ) {
		add_filter( $hook, function ( $open, $post_id ) {
			return FAQ_TYPE === get_post_type( $post_id ) ? false : $open;
		}, 10, 2 );
	}
	add_filter( 'use_block_editor_for_post_type', function ( $use, $type ) {
		return FAQ_TYPE === $type ? false : $use;
	}, 10, 2 );

	/* Never in a sitemap (WordPress core, SEOPress). */
	add_filter( 'wp_sitemaps_post_types', function ( $types ) {
		unset( $types[ FAQ_TYPE ] );
		return $types;
	} );
	add_filter( 'wp_sitemaps_taxonomies', function ( $tax ) {
		unset( $tax[ FAQ_TAX ] );
		return $tax;
	} );
	add_filter( 'seopress_sitemaps_single_query', function ( $args ) {
		if ( isset( $args['post_type'] ) && FAQ_TYPE === $args['post_type'] ) {
			$args['post__in'] = array( 0 );
		}
		return $args;
	} );

	/* ---- the sync: one implementation, wrapped as REST (ph-faq/v1) and as Abilities (ph-faq/*) ---- */

	/** The entry with this bank id (any status, trash included, so a re-sent bank id reuses a trashed entry rather than making a second), or null. */
	function faq_find( $bank_id ) {
		$q = get_posts( array( 'post_type' => FAQ_TYPE, 'post_status' => array( 'publish', 'draft', 'pending', 'private', 'trash' ), 'posts_per_page' => 1, 'meta_key' => 'ph_bank_id', 'meta_value' => (string) $bank_id, 'no_found_rows' => true, 'suppress_filters' => true ) ); // phpcs:ignore WordPress.DB.SlowDBQuery
		return $q ? $q[0] : null;
	}

	/** One entry as the sync sees it. */
	function faq_view( $p ) {
		$id = (int) $p->ID;
		return array(
			'id'             => $id,
			'bank_id'        => (string) get_post_meta( $id, 'ph_bank_id', true ),
			'question'       => (string) $p->post_title,
			'answer_html'    => (string) $p->post_content,
			'answer_md'      => faq_answer_md( (string) $p->post_content ),
			'owner_page_id'  => (int) get_post_meta( $id, 'ph_owner_page_id', true ),
			'order'          => (int) get_post_meta( $id, 'ph_order', true ),
			'parent_bank_id' => (string) get_post_meta( $id, 'ph_parent_bank_id', true ),
			'status'         => (string) $p->post_status,
			'modified_gmt'   => (string) $p->post_modified_gmt,
		);
	}

	/** Every entry (not trashed), as views; $owner limits it to one owner page. */
	function faq_list( $owner = 0 ) {
		$args = array( 'post_type' => FAQ_TYPE, 'post_status' => array( 'publish', 'draft', 'pending', 'private' ), 'posts_per_page' => -1, 'no_found_rows' => true, 'suppress_filters' => true, 'orderby' => 'ID', 'order' => 'ASC' );
		if ( $owner > 0 ) {
			$args['tax_query'] = array( array( 'taxonomy' => FAQ_TAX, 'field' => 'slug', 'terms' => array( 'page-' . (int) $owner ) ) ); // phpcs:ignore WordPress.DB.SlowDBQuery
		}
		return array_map( __NAMESPACE__ . '\\faq_view', get_posts( $args ) );
	}

	/** Create or update the entry with this bank id. Returns the entry's view or a WP_Error (400 invalid, 409 duplicate question). */
	function faq_upsert( $in ) {
		list( $c, $err ) = faq_validate( $in );
		if ( $err ) {
			return new \WP_Error( 'ph_faq_invalid', implode( '; ', $err ), array( 'status' => 400 ) );
		}
		$owner = get_post( $c['owner_page_id'] );
		if ( ! $owner || ! in_array( $owner->post_type, array( 'page', 'post' ), true ) ) {
			return new \WP_Error( 'ph_faq_invalid', 'owner_page_id: no page or post with that id', array( 'status' => 400 ) );
		}
		$dup = faq_duplicate_of( $c, array_map( function ( $v ) { return array( 'bank_id' => $v['bank_id'], 'question' => $v['question'], 'status' => $v['status'] ); }, faq_list() ) );
		if ( '' !== $dup ) {
			return new \WP_Error( 'ph_faq_duplicate', 'A published entry already asks this question (normalised): ' . $dup, array( 'status' => 409, 'duplicate_of' => $dup ) );
		}
		$found = faq_find( $c['bank_id'] );
		$post  = array(
			'post_type'      => FAQ_TYPE,
			'post_title'     => $c['question'],
			'post_content'   => faq_answer_html( $c['answer'] ),
			'post_status'    => $c['status'],
			'menu_order'     => $c['order'],
			'comment_status' => 'closed',
			'ping_status'    => 'closed',
		);
		if ( $found ) {
			$post['ID'] = (int) $found->ID;
		}
		$id = wp_insert_post( wp_slash( $post ), true );
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		update_post_meta( $id, 'ph_bank_id', $c['bank_id'] );
		update_post_meta( $id, 'ph_owner_page_id', $c['owner_page_id'] );
		update_post_meta( $id, 'ph_order', $c['order'] );
		update_post_meta( $id, 'ph_parent_bank_id', $c['parent_bank_id'] );
		update_post_meta( $id, 'ph_question_key', faq_question_key( $c['question'] ) );
		$slug = 'page-' . $c['owner_page_id'];
		if ( ! term_exists( $slug, FAQ_TAX ) ) {
			wp_insert_term( $slug, FAQ_TAX, array( 'slug' => $slug, 'description' => (string) $owner->post_title ) );
		}
		wp_set_object_terms( $id, array( $slug ), FAQ_TAX, false );
		clean_post_cache( $id );
		return faq_view( get_post( $id ) );
	}

	/** Unpublish the entry with this bank id (it becomes a draft: off the page, its schema and twin). */
	function faq_unpublish( $bank_id ) {
		$p = faq_find( $bank_id );
		if ( ! $p ) {
			return new \WP_Error( 'ph_faq_not_found', 'No entry with bank_id ' . $bank_id, array( 'status' => 404 ) );
		}
		if ( 'draft' !== $p->post_status ) {
			$id = wp_update_post( array( 'ID' => (int) $p->ID, 'post_status' => 'draft' ), true );
			if ( is_wp_error( $id ) ) {
				return $id;
			}
		}
		return faq_view( get_post( (int) $p->ID ) );
	}

	/** The site-wide duplicate check (the deploy runs it). */
	function faq_check() {
		return faq_duplicate_report( faq_list() );
	}

	add_action( 'rest_api_init', function () {
		$sync = function () {
			return current_user_can( FAQ_CAP );
		};
		$view = function () {
			return current_user_can( FAQ_CAP ) || current_user_can( FAQ_VIEW_CAP );
		};
		register_rest_route( 'ph-faq/v1', '/entries', array(
			array( 'methods' => 'GET', 'permission_callback' => $view, 'callback' => function ( $r ) { return rest_ensure_response( faq_list( (int) $r->get_param( 'owner_page_id' ) ) ); } ),
			array( 'methods' => 'POST', 'permission_callback' => $sync, 'callback' => function ( $r ) { return rest_ensure_response( faq_upsert( (array) $r->get_json_params() ) ); } ),
		) );
		register_rest_route( 'ph-faq/v1', '/entries/(?P<bank_id>[A-Za-z0-9_-]{1,64})/unpublish', array(
			'methods'             => 'POST',
			'permission_callback' => $sync,
			'callback'            => function ( $r ) { return rest_ensure_response( faq_unpublish( (string) $r['bank_id'] ) ); },
		) );
		register_rest_route( 'ph-faq/v1', '/check', array(
			'methods'             => 'GET',
			'permission_callback' => $view,
			'callback'            => function () { return rest_ensure_response( faq_check() ); },
		) );
	} );

	add_action( 'wp_abilities_api_categories_init', function () {
		if ( function_exists( 'wp_register_ability_category' ) ) {
			wp_register_ability_category( 'ph-faq', array( 'label' => 'PH FAQ entries', 'description' => 'The site\'s questions, written by the PH Agent Console\'s sync.' ) );
		}
	} );
	add_action( 'wp_abilities_api_init', function () {
		if ( ! function_exists( 'wp_register_ability' ) ) {
			return;
		}
		$meta = function ( $readonly, $idempotent ) {
			return array( 'show_in_rest' => true, 'mcp' => array( 'public' => true ), 'annotations' => array( 'readonly' => $readonly, 'destructive' => false, 'idempotent' => $idempotent ) );
		};
		$sync = function () {
			return current_user_can( FAQ_CAP );
		};
		$view = function () {
			return current_user_can( FAQ_CAP ) || current_user_can( FAQ_VIEW_CAP );
		};
		$entry = array( 'type' => 'object' );
		wp_register_ability( 'ph-faq/upsert', array(
			'label'               => 'Create or update an FAQ entry',
			'description'         => 'Create or update the ph_faq entry with this bank_id (the console question bank id): question, answer (plain text, [text](url) links), owner_page_id, order (1-999), optional parent_bank_id, status publish (default) or draft. Refused (409) when another published entry asks the same normalised question.',
			'category'            => 'ph-faq',
			'input_schema'        => array(
				'type'       => 'object',
				'required'   => array( 'bank_id', 'question', 'answer', 'owner_page_id', 'order' ),
				'properties' => array(
					'bank_id'        => array( 'type' => 'string' ),
					'question'       => array( 'type' => 'string' ),
					'answer'         => array( 'type' => 'string' ),
					'owner_page_id'  => array( 'type' => 'integer' ),
					'order'          => array( 'type' => 'integer' ),
					'parent_bank_id' => array( 'type' => 'string' ),
					'status'         => array( 'type' => 'string', 'enum' => array( 'publish', 'draft' ) ),
				),
			),
			'output_schema'       => $entry,
			'execute_callback'    => __NAMESPACE__ . '\\faq_upsert',
			'permission_callback' => $sync,
			'meta'                => $meta( false, true ),
		) );
		wp_register_ability( 'ph-faq/unpublish', array(
			'label'               => 'Unpublish an FAQ entry',
			'description'         => 'Set the ph_faq entry with this bank_id to draft: it leaves its page, the FAQPage JSON-LD and the twin.',
			'category'            => 'ph-faq',
			'input_schema'        => array( 'type' => 'object', 'required' => array( 'bank_id' ), 'properties' => array( 'bank_id' => array( 'type' => 'string' ) ) ),
			'output_schema'       => $entry,
			'execute_callback'    => function ( $in ) { return faq_unpublish( is_array( $in ) && isset( $in['bank_id'] ) ? (string) $in['bank_id'] : '' ); },
			'permission_callback' => $sync,
			'meta'                => $meta( false, true ),
		) );
		wp_register_ability( 'ph-faq/list', array(
			'label'               => 'List FAQ entries',
			'description'         => 'Every ph_faq entry (any status but trash), optionally for one owner_page_id.',
			'category'            => 'ph-faq',
			'input_schema'        => array( 'type' => 'object', 'properties' => array( 'owner_page_id' => array( 'type' => 'integer' ) ) ),
			'output_schema'       => array( 'type' => 'array' ),
			'execute_callback'    => function ( $in ) { return faq_list( is_array( $in ) && isset( $in['owner_page_id'] ) ? (int) $in['owner_page_id'] : 0 ); },
			'permission_callback' => $view,
			'meta'                => $meta( true, true ),
		) );
		wp_register_ability( 'ph-faq/check', array(
			'label'               => 'Check FAQ entries for duplicates',
			'description'         => 'The site-wide duplicate check: published entries sharing a normalised question, and pages where two entries share an order. ok is true when clean.',
			'category'            => 'ph-faq',
			'input_schema'        => array( 'type' => 'object', 'properties' => new \stdClass() ),
			'output_schema'       => array( 'type' => 'object' ),
			'execute_callback'    => __NAMESPACE__ . '\\faq_check',
			'permission_callback' => $view,
			'meta'                => $meta( true, true ),
		) );
	} );

	/* ---- wp-admin: read-only, with the console note ---- */

	add_action( 'admin_notices', function () {
		$s = function_exists( 'get_current_screen' ) ? get_current_screen() : null;
		if ( $s && FAQ_TYPE === $s->post_type ) {
			echo '<div class="notice notice-info"><p><strong>' . esc_html( FAQ_CONSOLE_NOTE ) . '</strong></p></div>';
		}
	} );
	add_action( 'admin_menu', function () {
		add_submenu_page( 'edit.php?post_type=' . FAQ_TYPE, 'View FAQ entry', 'View entry', FAQ_VIEW_CAP, 'ph-faq-view', function () {
			$id = isset( $_GET['entry'] ) ? absint( $_GET['entry'] ) : 0; // phpcs:ignore WordPress.Security.NonceVerification
			$p  = $id ? get_post( $id ) : null;
			echo '<div class="wrap"><h1>FAQ entry (read-only)</h1>';
			echo '<div class="notice notice-info inline"><p><strong>' . esc_html( FAQ_CONSOLE_NOTE ) . '</strong></p></div>';
			if ( ! $p || FAQ_TYPE !== $p->post_type ) {
				echo '<p>No such entry.</p></div>';
				return;
			}
			$v = faq_view( $p );
			$owner = $v['owner_page_id'] ? get_post( $v['owner_page_id'] ) : null;
			echo '<table class="form-table" role="presentation"><tbody>';
			echo '<tr><th>Question</th><td>' . esc_html( $v['question'] ) . '</td></tr>';
			echo '<tr><th>Answer</th><td>' . wp_kses_post( $v['answer_html'] ) . '</td></tr>';
			echo '<tr><th>Owner page</th><td>' . ( $owner ? esc_html( $owner->post_title ) . ' (' . (int) $owner->ID . ')' : '-' ) . '</td></tr>';
			echo '<tr><th>Order</th><td>' . (int) $v['order'] . '</td></tr>';
			echo '<tr><th>Bank id</th><td><code>' . esc_html( $v['bank_id'] ) . '</code></td></tr>';
			echo '<tr><th>Variant of</th><td>' . ( '' !== $v['parent_bank_id'] ? '<code>' . esc_html( $v['parent_bank_id'] ) . '</code>' : '-' ) . '</td></tr>';
			echo '<tr><th>Status</th><td>' . esc_html( $v['status'] ) . '</td></tr>';
			echo '</tbody></table></div>';
		} );
		remove_submenu_page( 'edit.php?post_type=' . FAQ_TYPE, 'ph-faq-view' );
	} );
	add_filter( 'post_row_actions', function ( $actions, $post ) {
		if ( FAQ_TYPE === $post->post_type ) {
			$actions = array( 'view' => '<a href="' . esc_url( admin_url( 'edit.php?post_type=' . FAQ_TYPE . '&page=ph-faq-view&entry=' . (int) $post->ID ) ) . '">View (read-only)</a>' );
		}
		return $actions;
	}, 10, 2 );
	/* A direct visit to the editor by anyone without the sync right lands on the read-only view. */
	add_action( 'load-post.php', function () {
		$id = isset( $_GET['post'] ) ? absint( $_GET['post'] ) : 0; // phpcs:ignore WordPress.Security.NonceVerification
		if ( $id && FAQ_TYPE === get_post_type( $id ) && ! current_user_can( FAQ_CAP ) ) {
			wp_safe_redirect( admin_url( 'edit.php?post_type=' . FAQ_TYPE . '&page=ph-faq-view&entry=' . $id ) );
			exit;
		}
	} );

	/* The Loop Item's one widget: [ph_faq_entry] prints the current loop entry (server-side, no script). */
	/* The entry the loop set up last: Elementor's loop calls the_post() on its query before it renders each item. */
	add_action( 'the_post', function ( $post ) {
		if ( is_object( $post ) && isset( $post->post_type ) && FAQ_TYPE === $post->post_type ) {
			$GLOBALS['ph_faq_loop_entry'] = $post;
		}
	} );
	add_shortcode( 'ph_faq_entry', function () {
		$p = faq_loop_entry( get_post(), isset( $GLOBALS['ph_faq_loop_entry'] ) ? $GLOBALS['ph_faq_loop_entry'] : null );
		if ( ! $p ) {
			return '';
		}
		return faq_entry_html( (string) $p->post_title, wp_kses_post( (string) $p->post_content ), (int) get_post_meta( (int) $p->ID, 'ph_order', true ) );
	} );

	/* ---- Elementor: the Loop Grid's source and query ---- */

	add_filter( 'elementor/utils/get_public_post_types', function ( $types ) {
		$types[ FAQ_TYPE ] = 'FAQ entries';
		return $types;
	} );
	/* Query ID "ph_faq_page": the current page's published entries, all of them, by ph_order (the same args as the schema). */
	add_action( 'elementor/query/' . FAQ_QUERY_ID, function ( $query ) {
		$page = (int) get_queried_object_id();
		foreach ( faq_entries_query_args( $page ) as $k => $v ) {
			$query->set( $k, $v );
		}
	} );
	/* The same args for any other front-end ph_faq query (faq_needs_page_args()), in case the Query ID hook does not reach the loop. */
	add_action( 'pre_get_posts', function ( $query ) {
		if ( ! faq_needs_page_args( $query->get( 'post_type' ), $query->get( 'tax_query' ), (bool) $query->get( 'suppress_filters' ), is_admin(), $query->is_main_query(), defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
			return;
		}
		$page = (int) get_queried_object_id();
		if ( ! $page ) {
			return;
		}
		foreach ( faq_entries_query_args( $page ) as $k => $v ) {
			$query->set( $k, $v );
		}
	}, 99 );

	/* ---- no Elementor element cache on the FAQ templates or the pages that embed them (faq_element_cache_blocked()) ---- */
	$faq_cache_blocked = function ( $meta_key, $post_id ) {
		static $memo = array();
		if ( FAQ_ELEMENT_CACHE_KEY !== $meta_key ) {
			return false;
		}
		$post_id = (int) $post_id;
		if ( ! isset( $memo[ $post_id ] ) ) {
			$memo[ $post_id ] = faq_element_cache_blocked( $meta_key, $post_id, function ( $id ) { return get_post_meta( (int) $id, '_elementor_data', true ); } );
		}
		return $memo[ $post_id ];
	};
	add_filter( 'get_post_metadata', function ( $value, $post_id, $meta_key, $single ) use ( $faq_cache_blocked ) {
		return $faq_cache_blocked( $meta_key, $post_id ) ? ( $single ? '' : array() ) : $value;
	}, 10, 4 );
	foreach ( array( 'add_post_metadata', 'update_post_metadata' ) as $faq_hook ) {
		add_filter( $faq_hook, function ( $check, $post_id, $meta_key ) use ( $faq_cache_blocked ) {
			return $faq_cache_blocked( $meta_key, $post_id ) ? true : $check;
		}, 10, 3 );
	}

	/* ---- the one FAQPage on a moved page ---- */

	add_action( 'wp_head', function () {
		if ( ! is_singular( array( 'page', 'post' ) ) ) {
			return;
		}
		$id = (int) get_queried_object_id();
		$qa = faq_entries_qa( $id );
		if ( $qa ) {
			echo '<script type="application/ld+json">' . faq_ld_json( (string) get_permalink( $id ), $qa ) . '</script>' . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- pre-encoded JSON with < escaped.
			echo '<style id="ph-faq-loop-css">' . FAQ_SECTION_CSS . '</style>' . "\n"; // phpcs:ignore WordPress.Security.EscapeOutput -- a constant.
		}
	}, 21 );
}
