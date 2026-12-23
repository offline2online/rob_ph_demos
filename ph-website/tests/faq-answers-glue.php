<?php
/**
 * php ph-website/tests/faq-answers-glue.php : faq-answers.php's WordPress side against small stand-ins for the WordPress calls it makes
 * (run by faq-answers.test.php, in its own process): the container is filled on the page's own document only, the loop's query leaves the
 * sections out on both of its routes, the entries' own query (the FAQPage and the twin) is untouched, and /llms.txt gets its lines.
 */
namespace {
define( 'ABSPATH', '/' );
define( 'PH_IND_ANSWERS_TEST', 1 );
$GLOBALS['hooks'] = array();
$GLOBALS['mounted'] = true;
function add_action( $h, $f, $p = 10, $n = 1 ) { $GLOBALS['hooks'][ $h ][ $p ][] = $f; }
function add_filter( $h, $f, $p = 10, $n = 1 ) { add_action( $h, $f, $p, $n ); }
function run_hook( $h, $v ) {
	$at = $GLOBALS['hooks'][ $h ] ?? array();
	ksort( $at );
	foreach ( $at as $fs ) { foreach ( $fs as $f ) { $r = $f( $v ); $v = null === $r ? $v : $r; } }
	return $v;
}
function get_post_meta( $id, $k, $one = false ) {
	if ( '_elementor_data' === $k ) { return 9971 === $id && $GLOBALS['mounted'] ? '[{"settings":{"_cssid":{"value":"ph-answers"}}}]' : '[]'; }
	return 'ph_order' === $k ? $id - 500 : '';
}
function wp_kses_post( $s ) { return $s; }
function get_queried_object_id() { return 9971; }
function is_admin() { return false; }
function is_singular( $t = '' ) { return true; }
function get_post_status( $id ) { return 9971 === $id ? 'publish' : 'draft'; }
function home_url( $p = '' ) { return 'https://personalisationhub.com' . $p; }
function post_type_exists( $t ) { return true; }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
/** The entries' own query, as faq_entries_for_page() makes it: it must never be narrowed. */
function faq_entries_for_page( $page_id ) {
	return 9971 === $page_id ? array(
		array( 'Plain?', '<p>Yes.</p>', 501 ),
		array( 'Steps?', "<p>Direct.</p>\n<p>1. One thing. A.</p>\n<p>2. Two things. B.</p>", 502 ),
	) : array();
}
class Q {
	public $v;
	public $main;
	public function __construct( $v, $main = false ) { $this->v = $v; $this->main = $main; }
	public function get( $k ) { return $this->v[ $k ] ?? ''; }
	public function set( $k, $x ) { $this->v[ $k ] = $x; }
	public function is_main_query() { return $this->main; }
}
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/industry-answers.php';
define( 'PH_FAQ_TEST', 0 );
/* Only faq-entries.php's pure functions (its glue is not under test): everything before its WordPress section. */
$fe = (string) file_get_contents( $dir . '/faq-entries.php' );
eval( substr( $fe, 5, strpos( $fe, '/* ------------------------------------------------------------------ WordPress glue */' ) - 5 ) ); // phpcs:ignore
$fa = (string) file_get_contents( $dir . '/faq-answers.php' );
eval( str_replace( "! defined( 'PH_FAQ_TEST' )", 'true', substr( $fa, 5 ) ) ); // phpcs:ignore

$bad = array();
$is  = function ( $c, $m ) use ( &$bad ) { if ( ! $c ) { $bad[] = $m; } };
$doc = function ( $type, $id ) { return '<div data-elementor-type="' . $type . '" data-elementor-id="' . $id . '"><div id="ph-answers"></div></div>'; };
$h   = \run_hook( 'elementor/frontend/the_content', $doc( 'wp-page', 9971 ) );
$is( false !== strpos( $h, 'id="faq-2"' ) && false !== strpos( $h, '>Steps?</h2>' ) && false === strpos( $h, 'Plain?' ), 'the page\'s own document is filled' );
$is( $doc( 'footer', 9971 ) === \run_hook( 'elementor/frontend/the_content', $doc( 'footer', 9971 ) ), 'a template is never filled' );
$is( $doc( 'wp-page', 77 ) === \run_hook( 'elementor/frontend/the_content', $doc( 'wp-page', 77 ) ), 'another page is never filled' );
$q = new Q( array( 'post_type' => FAQ_TYPE ) );
\run_hook( 'elementor/query/' . FAQ_QUERY_ID, $q );
$is( array( 502 ) === $q->get( 'post__not_in' ), 'the Query ID route leaves the section out' );
$q = new Q( array( 'post_type' => FAQ_TYPE ) );
\run_hook( 'pre_get_posts', $q );
$is( array( 502 ) === $q->get( 'post__not_in' ), 'the fallback route leaves the section out' );
$q = new Q( faq_entries_query_args( 9971 ) );
\run_hook( 'pre_get_posts', $q );
$is( '' === $q->get( 'post__not_in' ), 'the entries\' own query keeps every entry' );
$q = new Q( array( 'post_type' => 'post' ), true );
\run_hook( 'pre_get_posts', $q );
$is( '' === $q->get( 'post__not_in' ), 'any other query is untouched' );
ob_start();
\run_hook( 'wp_head', null );
$is( false !== strpos( (string) ob_get_clean(), '<style id="ph-answers-css">' ), 'the styles are in the head of a page with a section' );
$t = \run_hook( 'ph_llms_txt', "## Retail media\n\n- One.\n" );
$is( false !== strpos( $t, '- [Steps?](https://personalisationhub.com/industries/retail-media/#faq-2): Direct.' ), 'llms.txt gets the line' );
fwrite( STDOUT, $bad ? 'glue FAILED: ' . implode( '; ', $bad ) . "\n" : "glue: 9 checks passed\n" );
exit( $bad ? 1 : 0 );
}
