<?php
/**
 * Asks the PH Agent Endpoint snippet's own route for one address, in a process of its own (the route exits). Used by runbook.test.php.
 *   php runbook-serve.php <request uri> [off] [user agent]     "off": the Support Centre snippet is not loaded
 * Prints JSON: { status, headers, body }; status 0 when the route left the address alone.
 */
namespace AngieSnippets\PhAgentEndpoint___ID__ {
	function header( $h ) { $GLOBALS['sent'][] = $h; }
}
namespace AngieSnippets\PhSupportCentre_10156 {
	if ( 'off' !== ( $argv[2] ?? '' ) ) {
		define( __NAMESPACE__ . '\\LIVE', true );
		function art_by_cid( $cid ) { $a = ( $GLOBALS['help'] )( $cid ); return $a ? $a + array( 'cid' => $cid ) : null; }
		function art_url( $a ) { return $a['url']; }
		function body_html( $a ) { return $a['html']; }
		require dirname( __DIR__ ) . '/tests/runbook-help.php';
		$GLOBALS['help'] = \runbook_help();
	}
}
namespace {
	error_reporting( E_ALL );
	define( 'ABSPATH', '/' );
	$GLOBALS['sent']   = array();
	$GLOBALS['status'] = 0;
	$GLOBALS['hooks']  = array();
	function add_action( $h, $f, $p = 10 ) { $GLOBALS['hooks'][ $h ][] = $f; }
	function add_filter( $h, $f, $p = 10 ) {}
	function is_feed() { return true; } // the trial pointer's hooks (trial-pointer.test.php covers them) stay out of the way
	function is_404() { return true; }
	function get_option( $k, $d = false ) { return $d; }
	function get_transient() { return false; }
	function set_transient() {}
	function wp_unslash( $s ) { return $s; }
	function wp_parse_url( $u, $c = -1 ) { return parse_url( $u, $c ); }
	function status_header( $c ) { $GLOBALS['status'] = $c; }
	function nocache_headers() { $GLOBALS['sent'][] = 'Cache-Control: no-cache, must-revalidate, max-age=0, no-store, private'; }
	$_SERVER['REQUEST_URI']     = $argv[1];
	$_SERVER['HTTP_USER_AGENT'] = $argv[3] ?? 'Mozilla/5.0';
	require dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/main.php';
	ob_start();
	register_shutdown_function( function () {
		$body = ob_get_clean();
		echo json_encode( array( 'status' => $GLOBALS['status'], 'headers' => $GLOBALS['sent'], 'body' => $body ) );
	} );
	foreach ( $GLOBALS['hooks']['template_redirect'] as $f ) {
		$f();
	}
}
