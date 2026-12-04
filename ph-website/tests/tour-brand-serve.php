<?php
/**
 * Child process for tour.test.php and leak.php: runs the visitor logo route (GET /industries/tour/brand/<id>/<slot>.<ext>, the handler exits)
 * for one request, or the daily clean-up, and prints what it did as JSON. No network: wp_safe_remote_get is stubbed.
 * usage: BRAND_MODE=<mode> [BRAND_SRC=<source address>] php tour-brand-serve.php <uri, "{id}" is replaced by the seeded id> [METHOD]
 * The map is seeded with one issued id for BRAND_SRC (default: an SVG in the console's storage), as tour-brand would have left it.
 * BRAND_MODE (what the source answers, and the state before the request):
 *   svg | png | webp (200 with that type) | svgscript (200, an SVG holding a script) | redirect (302 to another host) | big (a 600 KB PNG)
 *   | headerlie (says image/png, is HTML) | wrongtype (says text/html, is a PNG) | html (text/html, HTML) | 404 | error (WP_Error)
 *   | cached (a fresh cached copy, the source would answer 404) | oldcache (a cached copy 31 days old; the source answers a PNG)
 *   | backoff (back-off set, nothing cached) | unknown (nothing seeded) | expired (the mapping is 31 days old) | cleanup (runs the cron event)
 *   | answer (no route: runs POST ph-site/v1/tour-brand's handler for BRAND_COMPANY / BRAND_EMAIL, already granted, with the console answering
 *     BRAND_CONSOLE (JSON), and prints {answer, map}; nothing is seeded)
 */
namespace AngieSnippets\PhIndustryEnhancements_10063 {
	function header( $h ) { $GLOBALS['hdr'][] = $h; }
	function header_remove( $h ) { $GLOBALS['removed'][] = $h; }
	function status_header( $c ) { $GLOBALS['status'] = $c; }
	function error_log( $m ) { $GLOBALS['logs'][] = $m; }
	function data( $f ) { return ''; }
}
namespace {
define( 'ABSPATH', '/' );
define( 'HOUR_IN_SECONDS', 3600 );
define( 'MINUTE_IN_SECONDS', 60 );
$GLOBALS['removed'] = array(); $GLOBALS['hdr'] = array(); $GLOBALS['status'] = 0; $GLOBALS['cbs'] = array(); $GLOBALS['logs'] = array(); $GLOBALS['http'] = array(); $GLOBALS['tr'] = array(); $GLOBALS['trttl'] = array(); $GLOBALS['opts'] = array();
class WP_Error {}
function add_action( $n, $cb, $p = 10 ) { $GLOBALS['cbs'][ $n ][] = array( $p, $cb ); }
function wp_unslash( $v ) { return $v; } function sanitize_text_field( $v ) { return $v; }
function wp_parse_url( $u, $c = -1 ) { return parse_url( $u, $c ); }
function is_wp_error( $r ) { return $r instanceof WP_Error; }
function wp_salt( $s = '' ) { return 'test-salt-' . $s; }
function get_option( $k, $d = false ) { return $GLOBALS['opts'][ $k ] ?? $d; }
function update_option( $k, $v, $a = null ) { $GLOBALS['opts'][ $k ] = $v; $GLOBALS['autoload'] = $a; }
function get_transient( $k ) { return $GLOBALS['tr'][ $k ] ?? false; } function set_transient( $k, $v, $t = 0 ) { $GLOBALS['tr'][ $k ] = $v; $GLOBALS['trttl'][ $k ] = $t; }
function wp_mkdir_p( $d ) { return is_dir( $d ) || mkdir( $d, 0777, true ); }
$mode = getenv( 'BRAND_MODE' ) ?: 'svg';
$src  = getenv( 'BRAND_SRC' ) ?: 'https://firebasestorage.googleapis.com/v0/b/backlog-tracker-e4ed2.firebasestorage.app/o/brand%2Facme-test-mobile%2Flight.svg?alt=media&token=abc';
$tmp  = sys_get_temp_dir() . '/tour-brand-' . getmypid();
mkdir( $tmp, 0777, true );
function wp_upload_dir() { global $tmp; return array( 'basedir' => $tmp . '/uploads' ); }
$PNG  = "\x89PNG\r\n\x1a\n" . str_repeat( "\0", 60 );
$WEBP = 'RIFF' . pack( 'V', 30 ) . 'WEBPVP8 ' . str_repeat( "\0", 22 );
$SVG  = '<?xml version="1.0"?>' . "\n" . '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#123"/></svg>';
function wp_safe_remote_get( $u, $a = array() ) {
	global $mode, $PNG, $WEBP, $SVG;
	$GLOBALS['http'][] = array( 'url' => $u, 'timeout' => $a['timeout'] ?? null, 'redirection' => $a['redirection'] ?? null, 'limit' => $a['limit_response_size'] ?? null );
	$r = function ( $code, $type, $body, $extra = array() ) { return array( 'code' => $code, 'headers' => array_merge( array( 'content-type' => $type ), $extra ), 'body' => $body ); };
	switch ( $mode ) {
		case 'svg': return $r( 200, 'image/svg+xml', $SVG );
		case 'svgscript': return $r( 200, 'image/svg+xml; charset=utf-8', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.cookie)</script></svg>' );
		case 'png': case 'oldcache': return $r( 200, 'image/png', $PNG );
		case 'webp': return $r( 200, 'image/webp', $WEBP );
		case 'redirect': return $r( 302, 'text/html', '', array( 'location' => 'https://evil.example/x.svg' ) );
		case 'big': return $r( 200, 'image/png', $PNG . str_repeat( 'x', 600 * 1024 ) );
		case 'headerlie': return $r( 200, 'image/png', '<html><script>alert(1)</script></html>' );
		case 'wrongtype': return $r( 200, 'text/html', $PNG );
		case 'html': return $r( 200, 'text/html', '<html></html>' );
		case 'error': return new WP_Error();
		default: return $r( 404, 'text/html', 'Not found' );
	}
}
function wp_remote_retrieve_response_code( $r ) { return $r['code']; }
function wp_remote_retrieve_body( $r ) { return $r['body']; }
function wp_remote_retrieve_header( $r, $h ) { return $r['headers'][ strtolower( $h ) ] ?? ''; }
function sanitize_email( $v ) { return trim( (string) $v ); } function is_email( $v ) { return (bool) filter_var( $v, FILTER_VALIDATE_EMAIL ); }
function wp_json_encode( $v ) { return json_encode( $v ); }
function wp_remote_post( $u, $a = array() ) { $GLOBALS['console_calls'][] = $u; return array( 'code' => 200, 'headers' => array(), 'body' => (string) getenv( 'BRAND_CONSOLE' ) ); }
require dirname( __DIR__ ) . '/snippets/ph-industry-enhancements/tour.php';
$ns   = '\\AngieSnippets\\PhIndustryEnhancements_10063\\';
$id   = call_user_func( $ns . 'tour_brand_id', $src );
$ext  = call_user_func( $ns . 'tour_brand_ext', $src );
$file = call_user_func( $ns . 'tour_brand_file', $id );
if ( 'answer' === $mode ) {
	$company = (string) getenv( 'BRAND_COMPANY' ); $email = (string) getenv( 'BRAND_EMAIL' );
	$GLOBALS['opts']['ph_lead_ingest_key'] = 'secret-lead-key'; $_SERVER['REMOTE_ADDR'] = '30.0.0.1';
	$GLOBALS['tr'][ call_user_func( $ns . 'tour_brand_grant_key', $email, $company ) ] = 1;
	list( $st, $out ) = call_user_func( $ns . 'tour_brand_handle', array( 'company' => $company, 'email' => $email ) );
	echo json_encode( array( 'status' => $st, 'answer' => $out, 'map' => $GLOBALS['opts']['ph_tour_brand_map'] ?? null, 'console_calls' => count( $GLOBALS['console_calls'] ?? array() ) ) );
	exec( 'rm -rf ' . escapeshellarg( $tmp ) );
	exit;
}
if ( 'unknown' !== $mode ) {
	$GLOBALS['opts']['ph_tour_brand_map'] = array( $id => array( 'src' => $src, 'ext' => $ext, 'type' => '', 'at' => time() - ( 'expired' === $mode ? 31 * 86400 : 60 ) ) );
}
if ( in_array( $mode, array( 'cached', 'oldcache', 'cleanup' ), true ) ) {
	mkdir( dirname( $file ), 0777, true );
	file_put_contents( $file, base64_encode( 'cached' === $mode ? $SVG : $PNG ) );
	if ( 'oldcache' === $mode ) { touch( $file, time() - 31 * 86400 ); }
}
if ( 'backoff' === $mode ) { $GLOBALS['tr'][ 'ph_tour_brand_backoff_' . $id ] = 1; }
$report = function ( $body ) use ( $tmp, $file, $id, $ext ) {
	$disk = is_file( $file ) ? (string) file_get_contents( $file ) : null;
	$all  = array();
	foreach ( new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $tmp, FilesystemIterator::SKIP_DOTS ) ) as $f ) { $all[] = substr( (string) $f, strlen( $tmp ) ); }
	echo json_encode( array( 'id' => $id, 'ext' => $ext, 'status' => $GLOBALS['status'], 'hdr' => $GLOBALS['hdr'], 'removed' => $GLOBALS['removed'], 'len' => strlen( $body ), 'body' => base64_encode( $body ), 'http' => $GLOBALS['http'], 'logs' => $GLOBALS['logs'], 'backoff_ttl' => $GLOBALS['trttl'][ 'ph_tour_brand_backoff_' . $id ] ?? null, 'cached' => null !== $disk, 'cached_is_b64' => null !== $disk && false !== base64_decode( $disk, true ), 'cached_bytes' => null === $disk ? null : base64_encode( (string) base64_decode( $disk, true ) ), 'files' => $all, 'map' => $GLOBALS['opts']['ph_tour_brand_map'] ?? null, 'autoload' => $GLOBALS['autoload'] ?? 'unset', 'fellThrough' => ! empty( $GLOBALS['fell'] ) ) );
	exec( 'rm -rf ' . escapeshellarg( $tmp ) );
};
if ( 'cleanup' === $mode ) { // one current mapping with its copy, one stale mapping, one copy 31 days old and one copy nobody maps
	$old_src = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Old.svg';
	$old_id  = call_user_func( $ns . 'tour_brand_id', $old_src );
	$GLOBALS['opts']['ph_tour_brand_map'][ $old_id ] = array( 'src' => $old_src, 'ext' => 'svg', 'type' => 'image/svg+xml', 'at' => time() - 31 * 86400 );
	file_put_contents( call_user_func( $ns . 'tour_brand_file', $old_id ), base64_encode( $PNG ) );
	file_put_contents( dirname( $file ) . '/' . str_repeat( 'a', 64 ) . '.b64', base64_encode( $PNG ) );
	ob_start();
	foreach ( $GLOBALS['cbs']['ph_tour_brand_cleanup'] ?? array() as $c ) { call_user_func( $c[1] ); }
	$report( (string) ob_get_clean() );
	exit;
}
$_SERVER['REQUEST_METHOD'] = $argv[2] ?? 'GET'; $_SERVER['REQUEST_URI'] = str_replace( array( '{id}', '{ext}' ), array( $id, $ext ), $argv[1] );
ob_start();
register_shutdown_function( function () use ( $report ) { $report( (string) ob_get_clean() ); } );
list( $prio, $cb ) = $GLOBALS['cbs']['template_redirect'][0];
$cb();
$GLOBALS['fell'] = true; // the handler did not exit: left to WordPress
}
