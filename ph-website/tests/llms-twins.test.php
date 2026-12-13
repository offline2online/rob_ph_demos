<?php
/**
 * llms.txt and the markdown twins match the live pages (12 Dec 2026, NKsbVxtSD10s3zFU3JFJ). Retail media pages first, then Fuel &
 * Convenience and Grocery: every twin carries the calculator, the tour and the FAQ from the same data the page renders from, and a
 * "Last updated" line from the page's modified date; llms.txt lists every calculator and tour, gives the five pages a one-line
 * description naming the category terms and who the page is for, and names each answer-first page's main question.
 * Own process (run from run.php); no WordPress. The Run Your Own RMN twin and its llms.txt lines are tested in operator.test.php.
 */
define( 'PH_TELCO_MODEL_TEST', true );
define( 'PH_IND_ANSWERS_TEST', true );
$GLOBALS['lt_n']     = 0;
$GLOBALS['lt_fails'] = 0;
function ok( $cond, $msg ) {
	$GLOBALS['lt_n']++;
	if ( ! $cond ) {
		$GLOBALS['lt_fails']++;
		fwrite( STDERR, "FAIL: $msg\n" );
	}
}
/* The few WordPress lookups the twins make: the industry pages (with a modified date) and their Elementor data. */
$GLOBALS['byPath'] = array();
$GLOBALS['meta']   = array();
class WP_Post { public $ID; public $post_status = 'publish'; public $post_modified_gmt = ''; function __construct( $id, $mod ) { $this->ID = $id; $this->post_modified_gmt = $mod; } }
function get_page_by_path( $p ) { return $GLOBALS['byPath'][ $p ] ?? null; }
function get_post_meta( $id, $k, $single = false ) { return $GLOBALS['meta'][ $id ][ $k ] ?? ''; }

$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
$ae  = dirname( __DIR__ ) . '/snippets/ph-agent-endpoint';
$tour_src = (string) file_get_contents( $dir . '/tour.php' );
ok( 1 === preg_match( '/^const TOUR_DEMOS_STD = .*?^\);$/ms', $tour_src, $t1 ) && 1 === preg_match( '/^const TOUR_DEMOS_RM = .*?^\);$/ms', $tour_src, $t2 ) && 1 === preg_match( '/^const TOUR_DEMOS_RMN = .*?^\);$/ms', $tour_src, $t4 ) && 1 === preg_match( '/^const TOUR_INDUSTRIES = .*?^\);$/ms', $tour_src, $t3 ), 'found TOUR_INDUSTRIES in tour.php' );
eval( 'namespace AngieSnippets\PhIndustryEnhancements_10063; function data( $f ) { return require ' . var_export( $dir . '/', true ) . ' . $f; } ' . $t1[0] . ' ' . $t2[0] . ' ' . $t4[0] . ' ' . $t3[0] );
require_once $dir . '/industry-answers.php';
require_once $dir . '/ai-surface.php';
require_once $ae . '/lib.php';
use function AngieSnippets\PhIndustryEnhancements_10063\{industry_twin,calculators,calc_llms_md,calc_llms_filter,ai_calc_section,ai_tours,ai_tours_llms_filter,ai_ld_faq_md,ai_twin_set_faq,ai_twin_with_updated,ai_post_modified_date,ai_answers_llms_filter,ind_answers,ind_answers_all,data};
use function AngieSnippets\PhAgentEndpoint___ID__\{markdown_twin,llms_sections,allow_list};

const LT_SITE = 'https://personalisationhub.com';
const LT_DATE = '11 December 2026';
$all  = ind_answers_all();
$ld   = data( 'ld.php' );
$cals = calculators();
$TOURS = ai_tours();

/* The industry pages exist, with a modified date (the post's own field when get_the_modified_date() is not there). */
foreach ( array( 'convenience', 'grocery', 'retail-media', 'telco', 'pharmacy', 'hospitality', 'fashion', 'qsr', 'banking' ) as $i => $k ) {
	$GLOBALS['byPath'][ 'industries/' . $k ] = new WP_Post( 800 + $i, '2026-12-11 09:30:00' );
}
$GLOBALS['byPath']['industries'] = new WP_Post( 799, '2026-12-11 09:30:00' );
ok( LT_DATE === ai_post_modified_date( $GLOBALS['byPath']['industries/convenience'] ) && '' === ai_post_modified_date( null ), 'the page\'s modified date, as the page prints it' );

/* ---- the twins of the industry pages, retail media first ---- */
$faq_questions = function ( $md ) {
	$at = strpos( $md, "\n## FAQ\n" );
	if ( false === $at ) {
		return array();
	}
	$sec = substr( $md, $at + 8 );
	$end = preg_match( '/^(## |Try it:)/m', $sec, $m, PREG_OFFSET_CAPTURE ) ? $m[0][1] : strlen( $sec );
	preg_match_all( '/^\*\*(.+?)\*\*$/m', substr( $sec, 0, $end ), $q );
	return $q[1];
};
$ld_questions = function ( $key ) use ( $ld ) {
	$g = json_decode( $ld[ $key ], true );
	foreach ( $g['@graph'] as $n ) {
		if ( 'FAQPage' === $n['@type'] ) {
			return array_column( $n['mainEntity'], 'name' );
		}
	}
	return array();
};
/*
 * Once the page has the ph-ind-faq container: exactly the generated closing FAQ (industry-faq.php), which the FAQPage then prints too.
 * ind_faq_live() caches per request, so this state runs in its own process (LT_LIVE=1, started at the end of this file).
 */
if ( getenv( 'LT_LIVE' ) ) {
	foreach ( array( 'retail-media', 'convenience', 'grocery' ) as $k ) {
		$GLOBALS['meta'][ $GLOBALS['byPath'][ 'industries/' . $k ]->ID ]['_elementor_data'] = '[{"settings":{"_element_id":"ph-ind-faq"}}]';
		$live = industry_twin( $k, LT_DATE );
		ok( array_column( $all[ $k ]['faq'], 0 ) === $faq_questions( $live ), "$k twin (FAQ container live): every closing-FAQ question, in page order (" . count( $all[ $k ]['faq'] ) . ')' );
		ok( 1 === substr_count( $live, 'Last updated: ' ) && 1 === substr_count( $live, '## FAQ' ), "$k twin (FAQ container live): one date, one FAQ" );
		ok( false !== strpos( $live, "\n\nTry it: [Try Free with AWS](" ), "$k twin (FAQ container live): the Try Free with AWS line is kept" );
	}
	fwrite( STDOUT, $GLOBALS['lt_fails'] ? "llms-twins (live FAQ): {$GLOBALS['lt_fails']} of {$GLOBALS['lt_n']} checks FAILED\n" : "llms-twins (live FAQ): {$GLOBALS['lt_n']} checks passed\n" );
	exit( $GLOBALS['lt_fails'] ? 1 : 0 );
}
foreach ( array( 'retail-media', 'convenience', 'grocery' ) as $k ) {
	/* Before the page has the ph-ind-faq container: the FAQ the page's FAQPage JSON-LD prints (ld.php). */
	$twin = industry_twin( $k );
	ok( 1 === substr_count( $twin, "\nLast updated: " . LT_DATE . "\n" ), "$k twin: one Last updated line, the page's modified date" );
	ok( strpos( $twin, 'Last updated: ' ) < strpos( $twin, "\n## " ), "$k twin: Last updated comes before the first section" );
	$calc = ai_calc_section( $k );
	ok( '' !== $calc && false !== strpos( $twin, rtrim( $calc ) ) && 1 === substr_count( $twin, '## Benefits calculator' ), "$k twin: the calculator section from calculators()" );
	ok( false !== strpos( $calc, 'Inputs: ' ) && false !== strpos( $calc, 'Outcome: ' . $cals[ $k ]['outcome'] ) && false !== strpos( $calc, 'Workbook: ' ) && false !== strpos( $calc, '.xlsx' ), "$k twin: calculator inputs, outcome and the gated business model download" );
	ok( 1 === substr_count( $twin, '## Interactive product tour' ), "$k twin: the guided walkthrough (tour) section" );
	ok( $ld_questions( $k ) === $faq_questions( $twin ) && count( $faq_questions( $twin ) ) >= 3, "$k twin (no FAQ container yet): exactly the questions of the page's FAQPage JSON-LD" );
	ok( false !== strpos( $twin, "\n\nTry it: [Try Free with AWS](" ), "$k twin: the Try Free with AWS line is kept" );
}
$rm = industry_twin( 'retail-media', LT_DATE );
ok( strpos( $rm, $all['retail-media']['definition'] ) < strpos( $rm, 'Last updated: ' ) && strpos( $rm, 'Last updated: ' ) < strpos( $rm, '## ' . $all['retail-media']['howto']['q'] ), 'retail-media twin: definition and pointers, then Last updated, then the main question, as the page shows them' );
ok( false === strpos( industry_twin( 'convenience', '' ), 'Last updated' ), 'no date, no Last updated line' );
$GLOBALS['byPath'] = array();
ok( false === strpos( (string) industry_twin( 'grocery' ), 'Last updated' ), 'page not found: no Last updated line' );
foreach ( array( 'convenience', 'grocery', 'retail-media', 'telco', 'pharmacy', 'hospitality', 'fashion', 'qsr', 'banking', 'industries' ) as $k ) {
	ok( 1 === substr_count( industry_twin( $k, LT_DATE ), "\nLast updated: " . LT_DATE . "\n" ), "$k twin: Last updated (every industry page)" );
}

/* ---- the twin follows the data ---- */
$changed = $ld;
$g       = json_decode( $changed['convenience'], true );
foreach ( $g['@graph'] as $i => $n ) {
	if ( 'FAQPage' === $n['@type'] ) {
		$g['@graph'][ $i ]['mainEntity'][] = array( '@type' => 'Question', 'name' => 'A test question?', 'acceptedAnswer' => array( '@type' => 'Answer', 'text' => 'A test answer.' ) );
	}
}
$changed['convenience'] = json_encode( $g );
$faq2 = ai_ld_faq_md( 'convenience', $changed );
ok( false !== strpos( $faq2, "**A test question?**\nA test answer." ) && false === strpos( (string) ai_ld_faq_md( 'convenience' ), 'A test question?' ), 'changing the FAQPage data changes the twin\'s FAQ' );
ok( null === ai_ld_faq_md( 'industries' ), 'a page whose JSON-LD has no FAQPage gets no generated FAQ' );
$set = ai_twin_set_faq( "# T\n\n## FAQ\n**Old?**\nOld.\n\n\nTry it: x\n", $faq2 );
ok( false === strpos( $set, 'Old?' ) && false !== strpos( $set, 'A test question?' ) && false !== strpos( $set, "\n\n\nTry it: x" ), 'ai_twin_set_faq replaces the FAQ and keeps the closing line' );
$withq = $all;
$withq['grocery']['faq'][] = array( 'Is this a changed FAQ entry?', 'Yes. This answer exists only in the test.' );
ok( false !== strpos( \AngieSnippets\PhIndustryEnhancements_10063\ind_twin_with_faq( "# G\n\n## FAQ\n**x**\ny\n", 'grocery', $withq ), '**Is this a changed FAQ entry?**' ), 'changing an industry-faq.php entry changes the twin\'s FAQ' );
ok( "# T\n\nLast updated: 1 May 2026\n\n## A\n" === ai_twin_with_updated( "# T\n\n## A\n", '1 May 2026' ) && "# T\n\nLast updated: 1 May 2026\n\n## A\n" === ai_twin_with_updated( "# T\n\nLast updated: 1 May 2026\n\n## A\n", '2 May 2026' ), 'Last updated goes before the first section, once' );

/* ---- the White Label twin (PH Agent Endpoint) ---- */
$wl = markdown_twin( 'White Label Retail Media Platform', 'Summary.', LT_SITE . '/white-label-retail-media-platform/', '<h1>White Label</h1><p>Body.</p>', LT_DATE );
ok( false !== strpos( $wl, 'Source: ' . LT_SITE . "/white-label-retail-media-platform/\n\nLast updated: " . LT_DATE . "\n\n" ), 'White Label twin: Last updated under the source line' );
ok( false === strpos( markdown_twin( 'X', '', LT_SITE . '/x/', '<p>x</p>' ), 'Last updated' ), 'no date, no line (any other twin is unchanged)' );
$wl2 = markdown_twin( 'White Label Retail Media Platform', 'Summary.', LT_SITE . '/white-label-retail-media-platform/', '<h1>White Label</h1><p class="ph-ind-def">Def.</p><p class="ph-ind-updated" data-phind="updated">Last updated <time datetime="2026-12-13">13 December 2026</time></p><p>Body.</p>', LT_DATE );
ok( 1 === substr_count( $wl2, 'Last updated' ) && false !== strpos( $wl2, 'Def.' ) && false !== strpos( $wl2, 'Body.' ), 'a page that prints its own Last updated line still gets one in the twin (13 Dec 2026: White Label had two)' );
$main = (string) file_get_contents( $ae . '/main.php' );
ok( false !== strpos( $main, "faq_html( \$post->ID ), function_exists( 'get_the_modified_date' ) ? (string) get_the_modified_date( 'j F Y', \$post ) : '' );" ), 'PH Agent Endpoint: the twin of an allow-listed page (the White Label page) gets the page\'s modified date' );

/* ---- llms.txt ---- */
$pages = array();
foreach ( allow_list() as $id => $row ) {
	$pages[ $id ] = array( 'Page ' . $id, 'Summary ' . $id );
}
$llms = ai_answers_llms_filter( llms_sections( calc_llms_filter( ai_tours_llms_filter( data( 'llms.php' ) ) ), $pages ) );
preg_match( '/## Business model calculator\n\n(.*?)\n\n## /s', $llms, $cm );
foreach ( $cals as $slug => $e ) {
	ok( isset( $cm[1] ) && false !== strpos( $cm[1], '- [' . $e['title'] . '](' . LT_SITE . $e['path'] . '): ' ), "llms.txt calculators: $slug" );
}
foreach ( array( 'Fuel & Convenience', 'Grocery & Supermarkets', 'Retail Media' ) as $name ) {
	ok( isset( $cm[1] ) && false !== strpos( $cm[1], '[' . $name . ' business model calculator]' ), "llms.txt lists the $name calculator and its download" );
}
$c2 = $cals;
$c2['grocery']['summary'] = 'A changed grocery summary for the test.';
ok( false !== strpos( calc_llms_md( $c2 ), 'A changed grocery summary for the test.' ) && false === strpos( calc_llms_md(), 'A changed grocery summary' ), 'changing a calculators() entry changes llms.txt' );
preg_match( '/## Interactive product tours\n\n(.*?)\n\n## /s', $llms, $tm );
foreach ( $TOURS as $k => $t ) {
	ok( isset( $tm[1] ) && false !== strpos( $tm[1], '[' . $t['name'] . '](' . LT_SITE . $t['page'] . '?format=md)' ), "llms.txt tours: $k" );
}
ok( isset( $TOURS['grocery'] ), 'the Grocery & Supermarkets walkthrough is a TOUR_INDUSTRIES key' );
$line = function ( $path ) use ( $llms ) {
	return preg_match( '/^- \[[^\]]+\]\(' . preg_quote( LT_SITE . $path, '/' ) . '(?:\?format=md)?\): (.*)$/m', $llms, $m ) ? $m[1] : '';
};
$want = array(
	'/industries/convenience/' => array( 'fuel and convenience retailers', 'in-store personalisation', 'personalised forecourt and store screens', 'in-store retail media', 'loyalty data', 'self-hosted in your own AWS account' ),
	'/industries/grocery/' => array( 'grocery and supermarket retailers', 'in-store personalisation', 'personalised store screens', 'in-store retail media', 'loyalty data', 'self-hosted in your own AWS account' ),
	'/industries/retail-media/' => array( 'retailers with their own stores', 'in-store retail media platform', 'advertiser self-service', 'closed-loop measurement' ),
	'/white-label-retail-media-platform/' => array( 'buyers comparing retail media platforms', 'white-label retail media platform', 'self-hosted in your AWS VPC' ),
);
foreach ( $want as $path => $terms ) {
	$l = $line( $path );
	foreach ( $terms as $term ) {
		ok( false !== stripos( $l, $term ), "llms.txt $path says: $term" );
	}
}
foreach ( array( 'retail-media' => '/industries/retail-media/', 'white-label-retail-media-platform' => '/white-label-retail-media-platform/' ) as $k => $path ) {
	ok( false !== strpos( $line( $path ), ' Main question answered: ' . $all[ $k ]['howto']['q'] ), "llms.txt $path names its main question" );
}
ok( $llms === ai_answers_llms_filter( $llms ) && 1 === substr_count( $llms, 'Main question answered: ' . $all['retail-media']['howto']['q'] ), 'llms.txt: the main question is added once, to the page\'s own line only (not the tours or calculator lines)' );
ok( false === strpos( $line( '/industries/convenience/' ), 'Main question answered' ), 'a page without a main question gets none' );
ok( ! preg_match( '/personali[z]/i', $llms ), 'llms.txt: personalisation spelt with an s' );
ok( ! preg_match( '#backlog-tracker|\.web\.app|firebaseapp\.com|cloudfunctions\.net#i', $llms ), 'llms.txt never names the console host' );
ok( ! preg_match( '/\b(lindt|coca-cola|mipharmacy|australian-pork|webdemo|lego)\b/i', $llms ), 'llms.txt: no client or demo names' );

exec( 'LT_LIVE=1 ' . escapeshellarg( PHP_BINARY ) . ' ' . escapeshellarg( __FILE__ ) . ' 2>&1', $live_out, $live_rc );
ok( 0 === $live_rc, 'llms-twins.test.php (live FAQ): ' . implode( ' ', $live_out ) );

fwrite( STDOUT, $GLOBALS['lt_fails'] ? "llms-twins: {$GLOBALS['lt_fails']} of {$GLOBALS['lt_n']} checks FAILED\n" : "llms-twins: {$GLOBALS['lt_n']} checks passed\n" );
exit( $GLOBALS['lt_fails'] ? 1 : 0 );
