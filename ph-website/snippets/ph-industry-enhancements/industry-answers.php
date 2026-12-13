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
 *
 * Retail media pages (12 Dec 2026): an entry may also carry
 * - 'pointers': [ [ lead, link text, path ], ... ], the one-line "If you are a ..." links to the sibling pages, printed with the
 *   definition under the H1 (and in the twin);
 * - 'howto': [ 'q' => the page's main question, 'steps' => [ [ title, text ], ... ] ], printed as a question H2 with a numbered list
 *   into the empty Elementor container with CSS ID ph-ind-howto, or, without that container, straight after the definition block,
 *   so the main question is always near the top and printed once (and in the twin, before its first "## " section);
 * - 'path': the page's own path when it is not /industries/<key>/ (Run Your Own RMN and the White Label page, whose FAQs are printed
 *   by operator-content.php and the PH Agent Endpoint snippet: those entries have no 'faq' and add no FAQ or FAQPage);
 * - 'one_h1' => true: the page's own document keeps its first <h1> and any later <h1> is printed as an <h2> (attributes kept);
 * 'definition' is optional for such a page (the White Label page's opening paragraph is its definition).
 * A page outside /industries/ is matched from the Elementor document's own id (data-elementor-type="wp-page"), so the fill works on
 * the page, its ?format=md twin and /llms-full.txt alike.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

const IND_ANSWERS_SITE      = 'https://personalisationhub.com';
/** The Elementor mount containers' CSS IDs. */
const IND_ANSWERS_DEF_MOUNT = 'ph-ind-definition';
const IND_ANSWERS_FAQ_MOUNT = 'ph-ind-faq';
const IND_ANSWERS_HOWTO_MOUNT = 'ph-ind-howto';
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

/** One page's entry (an industry key, or a page slug for an entry with its own 'path'), or null. */
function ind_answers( $key, ?array $all = null ) {
	$all = ind_answers_all( $all );
	if ( ! is_string( $key ) || ! isset( $all[ $key ] ) || ! is_array( $all[ $key ] ) ) {
		return null;
	}
	$e = $all[ $key ];
	return ( isset( $e['definition'] ) || isset( $e['faq'] ) || isset( $e['howto'] ) || isset( $e['pointers'] ) ) ? $e : null;
}

/** The page's path: its entry's 'path', else /industries/<key>/. */
function ind_answers_path( $key, ?array $all = null ) {
	$e = ind_answers( $key, $all );
	return ( $e && ! empty( $e['path'] ) ) ? $e['path'] : '/industries/' . $key . '/';
}

/** The key of the entry whose own 'path' is $path (pages outside /industries/), or ''. */
function ind_answers_key_for_path( $path, ?array $all = null ) {
	$path = '/' . trim( (string) $path, '/' ) . '/';
	foreach ( ind_answers_all( $all ) as $k => $e ) {
		if ( is_array( $e ) && ! empty( $e['path'] ) && $e['path'] === $path ) {
			return (string) $k;
		}
	}
	return '';
}

/** The page's public address. */
function ind_answers_url( $key, ?array $all = null ) {
	return IND_ANSWERS_SITE . ind_answers_path( $key, $all );
}

/** An answer's link as an absolute URL, or ''. */
function ind_answer_link_url( array $qa ) {
	return empty( $qa[2][1] ) ? '' : IND_ANSWERS_SITE . $qa[2][1];
}

function ind_esc( $s ) {
	return htmlspecialchars( (string) $s, ENT_QUOTES, 'UTF-8' );
}

/** The "If you are a ..." pointers as HTML paragraphs, or ''. */
function ind_pointers_html( $key, ?array $all = null ) {
	$e = ind_answers( $key, $all );
	$h = '';
	foreach ( ( $e['pointers'] ?? [] ) as $p ) {
		$h .= '<p class="ph-ind-for">' . ind_esc( $p[0] ) . ' <a href="' . ind_esc( $p[2] ) . '">' . ind_esc( $p[1] ) . '</a>.</p>';
	}
	return $h;
}

/** The definition sentence, the "If you are a ..." pointers and, when a date is given, the "Last updated" line. */
function ind_def_html( $key, $iso = '', $date = '', ?array $all = null ) {
	$e = ind_answers( $key, $all );
	if ( ! $e ) {
		return '';
	}
	$h = '<div class="ph-ind-def" data-phind="definition">' . ( isset( $e['definition'] ) ? '<p class="ph-ind-def-s">' . ind_esc( $e['definition'] ) . '</p>' : '' ) . ind_pointers_html( $key, $all );
	if ( '' !== (string) $iso && '' !== (string) $date ) {
		$h .= '<p class="ph-ind-updated" data-phind="updated">Last updated <time datetime="' . ind_esc( $iso ) . '">' . ind_esc( $date ) . '</time></p>';
	}
	return $h . '</div>';
}

/** The closing FAQ: one <details> per question, the answer's first sentence first. */
function ind_faq_html( $key, ?array $all = null ) {
	$e = ind_answers( $key, $all );
	if ( ! $e || empty( $e['faq'] ) ) {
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

/** The page's main question as an H2 with its numbered steps, or '' when the entry has none. */
function ind_howto_html( $key, ?array $all = null ) {
	$e = ind_answers( $key, $all );
	if ( ! $e || empty( $e['howto']['q'] ) || empty( $e['howto']['steps'] ) ) {
		return '';
	}
	$h = '<section class="ph-ind-howto" data-phind="howto" aria-labelledby="ph-ind-howto-h"><h2 class="ph-ind-howto-h" id="ph-ind-howto-h">' . ind_esc( $e['howto']['q'] ) . '</h2><ol class="ph-ind-steps">';
	foreach ( $e['howto']['steps'] as $st ) {
		$h .= '<li><strong>' . ind_esc( $st[0] ) . '.</strong> ' . ind_esc( $st[1] ) . '</li>';
	}
	return $h . '</ol></section>';
}

/** The FAQPage node for the page's graph: exactly the visible questions and answers (plain text). */
function ind_faq_ld_node( $key, ?array $all = null ) {
	$e = ind_answers( $key, $all );
	if ( ! $e || empty( $e['faq'] ) ) {
		return null;
	}
	$items = [];
	foreach ( $e['faq'] as $qa ) {
		$items[] = [ '@type' => 'Question', 'name' => $qa[0], 'acceptedAnswer' => [ '@type' => 'Answer', 'text' => $qa[1] ] ];
	}
	return [ '@type' => 'FAQPage', '@id' => ind_answers_url( $key, $all ) . '#faq', 'mainEntity' => $items ];
}

/* ---------- Shared Organization and the retail media pages' SoftwareApplication (13 Dec 2026, retail media plan week 1) ---------- */

/** The shared Organization node (#organization), as ld.php declares it on every industry page; the one copy operator.php prints too. */
function ind_org_node() {
	static $node = null;
	if ( null === $node ) {
		$ld   = require __DIR__ . '/ld.php';
		$g    = json_decode( (string) ( $ld['industries'] ?? '' ), true );
		$node = is_array( $g ) && isset( $g['@graph'][0] ) ? $g['@graph'][0] : array();
	}
	return $node;
}

/**
 * The retail media pages in this snippet that carry their own SoftwareApplication: key => whether the page itself shows the 30-day
 * free trial on AWS Marketplace (only then does the node carry the trial offer). The White Label page (3266) is PH Agent Endpoint's.
 */
const IND_RETAIL_SOFTWARE = [
	'retail-media'     => true,  // its FAQ: "Start a 30-day free trial on AWS Marketplace".
	'run-your-own-rmn' => false, // the page does not show the trial.
];
const IND_RETAIL_OS = 'Self-hosted in your AWS account';

/**
 * The page's SoftwareApplication (@id #software, the same entity as everywhere else): its description is the page's own answer-first
 * definition (industry-faq.php), operatingSystem is IND_RETAIL_OS, and $offer (the shared node's AWS Marketplace trial) is added only
 * when the page shows the trial. No aggregateRating or review: there are no public reviews yet. Null for any other page.
 */
function ind_retail_software_node( $key, ?array $offer = null, ?array $all = null ) {
	$e = ind_answers( $key, $all );
	if ( ! isset( IND_RETAIL_SOFTWARE[ $key ] ) || ! $e || empty( $e['definition'] ) ) {
		return null;
	}
	$node = [
		'@type'               => 'SoftwareApplication',
		'@id'                 => 'https://personalisationhub.com/#software',
		'name'                => 'Personalisation Hub',
		'url'                 => 'https://personalisationhub.com/',
		'description'         => $e['definition'],
		'applicationCategory' => 'BusinessApplication',
		'operatingSystem'     => IND_RETAIL_OS,
		'publisher'           => [ '@id' => 'https://personalisationhub.com/#organization' ],
	];
	if ( IND_RETAIL_SOFTWARE[ $key ] && $offer ) {
		$node['offers'] = $offer;
	}
	return $node;
}

/** ld.php's graph for $key with its shared #software node replaced by ind_retail_software_node() (its offer kept); unchanged otherwise. */
function ind_retail_software_json( $json, $key, ?array $all = null ) {
	if ( ! isset( IND_RETAIL_SOFTWARE[ $key ] ) ) {
		return $json;
	}
	$g = json_decode( (string) $json, true );
	if ( ! is_array( $g ) || ! isset( $g['@graph'] ) || ! is_array( $g['@graph'] ) ) {
		return $json;
	}
	foreach ( $g['@graph'] as $i => $n ) {
		if ( isset( $n['@type'], $n['@id'] ) && 'SoftwareApplication' === $n['@type'] && 'https://personalisationhub.com/#software' === $n['@id'] ) {
			$node = ind_retail_software_node( $key, isset( $n['offers'] ) && is_array( $n['offers'] ) ? $n['offers'] : null, $all );
			if ( ! $node ) {
				return $json;
			}
			$g['@graph'][ $i ] = $node;
			return json_encode( $g, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
		}
	}
	return $json;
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
 * The page's own document with every <h1> after the first printed as an <h2> (its attributes and text kept). Unchanged when the
 * document has one <h1> or none.
 */
function ind_one_h1( $content ) {
	$n = 0;
	return (string) preg_replace_callback( '#<h1\b([^>]*)>(.*?)</h1\s*>#is', function ( $m ) use ( &$n ) {
		$n++;
		return 1 === $n ? $m[0] : '<h2' . $m[1] . '>' . $m[2] . '</h2>';
	}, (string) $content );
}

/**
 * The page document's rendered HTML with the definition (+ pointers, Last updated), the main question with its steps, and the FAQ
 * filled in. Pure (HTML in, HTML out). Each block goes in at most once (checked on the HTML, so a second render is filled the same
 * way); a missing FAQ container adds no FAQ; the steps go into their container, or straight after the definition block.
 */
function ind_answers_fill( $content, $key, $iso = '', $date = '', ?array $all = null ) {
	$content = (string) $content;
	$e       = ind_answers( $key, $all );
	if ( ! $e ) {
		return $content;
	}
	$def = ind_def_html( $key, $iso, $date, $all );
	if ( false === strpos( $content, 'data-phind="definition"' ) ) {
		$filled = ind_fill_mount( $content, IND_ANSWERS_DEF_MOUNT, $def );
		if ( null === $filled ) {
			$at     = stripos( $content, '</h1>' );
			$filled = false === $at ? $content : substr( $content, 0, $at + 5 ) . $def . substr( $content, $at + 5 );
		}
		$content = $filled;
	}
	$howto = ind_howto_html( $key, $all );
	if ( '' !== $howto && false === strpos( $content, 'data-phind="howto"' ) ) {
		$filled = ind_fill_mount( $content, IND_ANSWERS_HOWTO_MOUNT, $howto );
		if ( null === $filled ) {
			$at     = strpos( $content, $def );
			$filled = false === $at ? $content : substr( $content, 0, $at + strlen( $def ) ) . $howto . substr( $content, $at + strlen( $def ) );
		}
		$content = $filled;
	}
	if ( ! empty( $e['one_h1'] ) ) {
		$content = ind_one_h1( $content );
	}
	if ( ! empty( $e['faq'] ) && false === strpos( $content, 'data-phind="faq"' ) ) {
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
	if ( ! $e || empty( $e['faq'] ) ) {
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

/**
 * The twin's opening answers for an entry with a main question or pointers: the definition, the "If you are a ..." pointers (absolute
 * links) and the main question as a "## " section with its numbered steps. '' for an entry without either (so the Fuel & Convenience
 * and Grocery twins are unchanged).
 */
function ind_twin_answers_md( $key, ?array $all = null ) {
	$e = ind_answers( $key, $all );
	if ( ! $e || ( empty( $e['howto'] ) && empty( $e['pointers'] ) ) ) {
		return '';
	}
	$md = isset( $e['definition'] ) ? $e['definition'] . "\n\n" : '';
	foreach ( ( $e['pointers'] ?? [] ) as $p ) {
		$md .= $p[0] . ' [' . $p[1] . '](' . IND_ANSWERS_SITE . $p[2] . ").\n\n";
	}
	if ( ! empty( $e['howto']['q'] ) ) {
		$md .= '## ' . $e['howto']['q'] . "\n\n";
		foreach ( $e['howto']['steps'] as $i => $st ) {
			$md .= ( $i + 1 ) . '. **' . $st[0] . ':** ' . $st[1] . "\n";
		}
		$md .= "\n";
	}
	return $md;
}

/** A twin with ind_twin_answers_md() inserted before its first "## " section (once; unchanged when there is nothing to add). */
function ind_twin_with_answers( $md, $key, ?array $all = null ) {
	$md  = (string) $md;
	$add = ind_twin_answers_md( $key, $all );
	if ( '' === $add || false !== strpos( $md, $add ) ) {
		return $md;
	}
	$at = strpos( $md, "\n## " );
	return false === $at ? rtrim( $md ) . "\n\n" . $add : substr( $md, 0, $at + 1 ) . $add . substr( $md, $at + 1 );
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

/** The id of the page document (data-elementor-type="wp-page") a piece of Elementor HTML renders, or 0. Pure. */
function ind_answers_doc_id( $content ) {
	return 1 === preg_match( '/<[a-z]+\b[^<>]*?data-elementor-type="wp-page"[^<>]*?data-elementor-id="(\d+)"|<[a-z]+\b[^<>]*?data-elementor-id="(\d+)"[^<>]*?data-elementor-type="wp-page"/i', (string) $content, $m )
		? (int) ( '' !== ( $m[1] ?? '' ) ? $m[1] : $m[2] ) : 0;
}

/** The entry key for a page outside /industries/ (an entry with its own 'path'), or ''. */
function ind_answers_page_key( $post ) {
	if ( ! ( $post instanceof \WP_Post ) || 'page' !== $post->post_type || ! function_exists( 'get_page_uri' ) ) {
		return '';
	}
	return ind_answers_key_for_path( (string) get_page_uri( $post ) );
}

/** The entry key of the page being viewed (an industry with an entry, or a page with its own 'path'), or ''. */
function ind_answers_current_key() {
	if ( ! function_exists( 'is_page' ) || ! is_page() ) {
		return '';
	}
	$key = function_exists( __NAMESPACE__ . '\\page_key' ) ? page_key() : '';
	if ( '' !== $key ) {
		return ind_answers( $key ) ? $key : '';
	}
	return ind_answers_page_key( get_queried_object() );
}

/**
 * elementor/frontend/the_content: on an industry page with an entry, fill its own document (never the header or footer); on a page with
 * its own entry path (Run Your Own RMN, the White Label page), fill that page's own document wherever it is rendered (the page, its
 * twin, /llms-full.txt).
 */
function ind_answers_mount( $content ) {
	if ( ! is_string( $content ) || ! function_exists( __NAMESPACE__ . '\\page_key' ) ) {
		return $content;
	}
	$key = page_key();
	if ( '' !== $key ) {
		if ( ! ind_answers( $key ) ) {
			return $content;
		}
		$post = get_queried_object();
		if ( ! ( $post instanceof \WP_Post ) || false === strpos( $content, 'data-elementor-id="' . (int) $post->ID . '"' ) ) {
			return $content;
		}
	} else {
		$id   = ind_answers_doc_id( $content );
		$post = $id && function_exists( 'get_post' ) ? get_post( $id ) : null;
		$key  = ind_answers_page_key( $post );
		if ( '' === $key ) {
			return $content;
		}
	}
	return ind_answers_fill( $content, $key, (string) get_post_modified_time( 'c', true, $post ), (string) get_the_modified_date( 'j F Y', $post ) );
}

if ( function_exists( 'add_filter' ) && ! defined( 'PH_IND_ANSWERS_TEST' ) && ! function_exists( __NAMESPACE__ . '\\ind_answers_hooked' ) ) {
	function ind_answers_hooked() {
		return true;
	}
	add_filter( 'elementor/frontend/the_content', __NAMESPACE__ . '\\ind_answers_mount', 20 );
}
