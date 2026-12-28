<?php
/**
 * php ph-website/tests/twin-questions.test.php : a markdown twin has its page's questions whichever address builds it, and one that lacks
 * a published question is never cached (25 Dec 2026, ticket VRtE4SUG5a6tJcRk39rL, PH Agent Endpoint 1.10.1). The FAQ loop asks which page
 * is being viewed; /llms-full.txt and the get_feature tool view none, so they built every twin with an empty loop and left it in the
 * 5 minute transient the page's own ?format=md is served from, which the edge then kept for a week. No WordPress.
 */
namespace {
error_reporting( E_ALL );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}
namespace AngieSnippets\PhAgentEndpoint___ID__ {
define( 'PH_AE_TESTS', 1 );
require dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/lib.php';
$ask = function ( $what, $loop, $id = 0 ) {
	$out = (string) shell_exec( 'php ' . escapeshellarg( __DIR__ . '/twin-questions-serve.php' ) . " $what $loop $id" );
	$r   = json_decode( $out, true );
	\ok( is_array( $r ), "$what/$loop answers: " . substr( $out, 0, 300 ) );
	return is_array( $r ) ? $r + array( 'h' => implode( "\n", $r['headers'] ) ) : array( 'h' => '', 'body' => '', 'stored' => array(), 'restored' => false, 'main' => array() );
};
$has = function ( $r ) { return false !== strpos( $r['body'], "### What is digital signage?\n\nA1." ) && false !== strpos( $r['body'], "### What\u{2019}s \"live\" & on now?\n\nA2." ); };

/* questions_missing() */
$q = array( 'What is it?', "What\u{2019}s \"live\" & on now?" );
\ok( array() === questions_missing( "# T\n\n## What is it?\n\nx\n\n### What's 'live' & on now?\n\ny\n", $q ), 'questions: found as ## or ###, whatever the quote marks' );
\ok( $q === questions_missing( "# T\n\n## White Label Questions\n\nWhat is it? is only mentioned.\n", $q ), 'questions: a heading with nothing under it, and a mention in the text, are not the questions' );
\ok( array() === questions_missing( '', array() ), 'questions: a page with none lacks none' );

/* the page's own twin */
$r = $ask( 'md', 'ok', 7020 );
\ok( $has( $r ) && false !== strpos( $r['h'], 'Cache-Control: public, max-age=300' ) && 1 === count( $r['stored'] ) && array( true ) === $r['main'], 'own twin: questions, public, stored, rendered in the page\'s own query' );
$own = $r['stored'];

/* the root cause: built where no page is being viewed */
$r = $ask( 'full', 'ok' );
\ok( $has( $r ) && false !== strpos( $r['body'], "### What is a white label platform?\n\nA3." ), '/llms-full.txt: every page has its own questions, though no page is being viewed' );
\ok( 1 === substr_count( $r['body'], '### What is digital signage?' ), '/llms-full.txt: a page\'s questions are on that page only' );
\ok( $r['restored'] && array( false, false, false ) === $r['main'], '/llms-full.txt: the request\'s own query and post are put back, and the stand-in is never the main query' );
\ok( false !== strpos( $r['h'], 'public, max-age=300' ) && 4 === count( $r['stored'] ) && in_array( $own[0], $r['stored'], true ), '/llms-full.txt: complete, so cached, in the transients the twins are served from' );
$r = $ask( 'tool', 'ok' );
\ok( $has( $r ) && $r['restored'] && 2 === count( $r['stored'] ), 'get_feature: the page\'s questions, and cached' );

/* the guard: whatever empties the loop, the result is not kept */
$r = $ask( 'md', 'empty', 7020 );
\ok( false !== strpos( $r['body'], 'Page 7020 Questions' ) && array() === $r['stored'], 'empty loop: the twin is still served, but no transient is written' );
\ok( false !== strpos( $r['h'], 'no-store' ) && false !== strpos( $r['h'], 'CDN-Cache-Control: no-store' ) && false === strpos( $r['h'], 'public' ), 'empty loop: no-store for the browser and the edge' );
$r = $ask( 'full', 'empty' );
\ok( 1 === count( $r['stored'] ) && false !== strpos( $r['h'], 'no-store' ) && false === strpos( $r['h'], 'public' ), 'empty loop: /llms-full.txt is not kept either; only the page with no questions is stored' );
$r = $ask( 'tool', 'empty' );
\ok( array() === $r['stored'], 'empty loop: the get_feature result is not kept' );
$r = $ask( 'md', 'empty', 7062 );
\ok( 1 === count( $r['stored'] ) && false !== strpos( $r['h'], 'public, max-age=300' ), 'a page without questions is cached as before' );

/* the twin 1.10.0 serves for a public page no snippet knows */
$r = $ask( 'md', 'ok', 9001 );
\ok( false !== strpos( $r['body'], "### What is a new page?\n\nA4." ) && 1 === count( $r['stored'] ) && false !== strpos( $r['h'], 'public, max-age=300' ), 'a page off the allow-list: its questions, public, stored' );
$r = $ask( 'md', 'empty', 9001 );
\ok( false !== strpos( $r['body'], 'Page 9001 Questions' ) && array() === $r['stored'] && false !== strpos( $r['h'], 'CDN-Cache-Control: no-store' ) && false === strpos( $r['h'], 'public' ), 'a page off the allow-list, empty loop: served, not stored, no-store' );

/* the tools route */
$main = (string) file_get_contents( dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/main.php' );
\ok( false !== strpos( $main, "empty( \$res['isError'] ) && ! twin_gaps() ? 'public, max-age=300' : 'no-store'" ), 'tools route: a result with an incomplete twin is no-store' );
\ok( 1 === substr_count( $main, "'ph_ae_md_'" ) && 2 <= substr_count( $main, 'twin_key( $post )' ), 'one key for a twin, so saving a page drops the copy that is served' );
echo "twin questions: " . ( $GLOBALS['count'] - $GLOBALS['fails'] ) . "/{$GLOBALS['count']} passed\n";
exit( $GLOBALS['fails'] ? 1 : 0 );
}
