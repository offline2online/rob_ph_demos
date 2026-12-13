<?php
/**
 * Child process for tour.test.php: runs the retail media asset route for one request (the handler exits) and prints what it sent.
 * usage: ASSET_MODE=<mode> [HTTP_RANGE=<header>] php tour-asset-serve.php <uri> [METHOD]
 * The allow-list entry img/01-advertiser.jpg is swapped for a 1000-byte fixture so the test needs no network and no binary files.
 * ASSET_SET=golf2 runs the v2 set the same way (/run-your-own-rmn/tour/assets/v2/, the first TOUR_ASSETS_RMN_V2 entry swapped; 15 Nov 2026).
 * ASSET_SET=golf3 runs the v3 set the same way (/run-your-own-rmn/tour/assets/v3/, the first TOUR_ASSETS_RMN_V3 entry swapped; 15 Nov 2026).
 * ASSET_SET=golf4 runs the v4 set the same way (/run-your-own-rmn/tour/assets/v4/, the first TOUR_ASSETS_RMN_V4 entry swapped; 15 Nov 2026).
 * ASSET_SET=std runs the standard walkthroughs' telco voiceover set (/industries/telco/tour/assets/<v>/, the first TOUR_ASSETS_STD telco clip swapped; 2 Dec 2026), base64 like golf.
 *   STD_KEY (printed in the result as `key`) is that clip's allow-list key, so the caller can build the URI.
 * ASSET_SET=golf runs the Run Your Own RMN set instead (/run-your-own-rmn/tour/assets/v1/, the first TOUR_ASSETS_RMN entry swapped): its sources answer the fixture as base64 text
 * (76-character lines), ASSET_MODE=badb64 answers text that is not base64.
 * ASSET_MODE: mirror (tag answers 404, the jsDelivr mirror has the fixture) | both404 (tag and mirror answer 404) | badboth (both answer other bytes) | miss (empty cache, tag answers with the fixture) | cached (intact file already in uploads) | stale (cached file has the wrong bytes) | bad (tag answers with other bytes) | 404 (tag answers 404) | backoff (back-off transient set, empty cache)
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
$GLOBALS['removed'] = array(); $GLOBALS['hdr'] = array(); $GLOBALS['status'] = 0; $GLOBALS['cbs'] = array(); $GLOBALS['logs'] = array(); $GLOBALS['http'] = 0; $GLOBALS['tr'] = array(); $GLOBALS['trttl'] = array();
function add_action( $n, $cb, $p = 10 ) { $GLOBALS['cbs'][ $n ][] = array( $p, $cb ); }
function wp_unslash( $v ) { return $v; } function sanitize_text_field( $v ) { return $v; }
function wp_parse_url( $u, $c = -1 ) { return parse_url( $u, $c ); }
function is_wp_error( $r ) { return false; }
function get_transient( $k ) { return $GLOBALS['tr'][ $k ] ?? false; } function set_transient( $k, $v, $t = 0 ) { $GLOBALS['tr'][ $k ] = $v; $GLOBALS['trttl'][ $k ] = $t; }
function wp_mkdir_p( $d ) { return is_dir( $d ) || mkdir( $d, 0777, true ); }
$mode = getenv( 'ASSET_MODE' ) ?: 'miss';
$golf4 = 'golf4' === getenv( 'ASSET_SET' );
$golf3 = 'golf3' === getenv( 'ASSET_SET' );
$golf2 = 'golf2' === getenv( 'ASSET_SET' );
$gv    = $golf4 ? 'v4' : ( $golf3 ? 'v3' : ( $golf2 ? 'v2' : '' ) );
$std  = 'std' === getenv( 'ASSET_SET' );
$golf = $golf2 || $golf3 || $golf4 || $std || 'golf' === getenv( 'ASSET_SET' ); // $golf: the sources hold base64 text
$tmp  = sys_get_temp_dir() . '/tour-asset-' . getmypid();
mkdir( $tmp, 0777, true );
function wp_upload_dir() { global $tmp; return array( 'basedir' => $tmp . '/uploads' ); }
$fixture = ''; for ( $i = 0; $i < 1000; $i++ ) { $fixture .= chr( $i % 251 ); }
function wp_remote_get( $u, $a = array() ) {
	global $mode, $fixture, $golf; $GLOBALS['http']++; $GLOBALS['url'] = $u;
	$mirror = false !== strpos( $u, 'cdn.jsdelivr.net' );
	if ( 'both404' === $mode || ( 'mirror' === $mode && ! $mirror ) ) { return array( 'code' => 404, 'body' => '' ); }
	$good = $golf ? implode( "\n", str_split( base64_encode( $fixture ), 76 ) ) . "\n" : $fixture;
	return array( 'code' => '404' === $mode ? 404 : 200, 'body' => 'bad' === $mode ? ( $golf ? base64_encode( 'wrong bytes' ) : 'wrong bytes' ) : ( 'badb64' === $mode ? '<html>not base64</html>' : $good ) );
}
function wp_remote_retrieve_response_code( $r ) { return $r['code']; }
function wp_remote_retrieve_body( $r ) { return $r['body']; }
$sdir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
foreach ( array( 'tour.php', 'tour-assets-rmn.php', 'tour-assets-std.php' ) as $f ) { copy( $sdir . '/' . $f, $tmp . '/' . $f ); }
$sfile = $std ? 'tour-assets-std.php' : ( $golf ? 'tour-assets-rmn.php' : 'tour.php' ); // the file holding the allow-list to swap (the generated ones were split out of tour.php)
$src = (string) file_get_contents( $sdir . '/' . $sfile );
$at  = $std ? strpos( $src, 'const TOUR_ASSETS_STD = array(' ) : ( $golf ? strpos( $src, $gv ? 'const TOUR_ASSETS_RMN_' . strtoupper( $gv ) . ' = array(' : 'const TOUR_ASSETS_RMN = array(' ) : 0 );
$akey = 'img/01-advertiser.jpg';
$sver = '';
if ( $std ) { // the first telco clip, and the telco version
	preg_match( "/'telco' => array\(\s*'v'\s*=> '(v\d+)',\s*'assets' => array\(\s*'(vo\/[A-Za-z0-9._-]+)'/", substr( $src, (int) $at ), $sm, PREG_OFFSET_CAPTURE );
	$sver = $sm[1][0] ?? 'v1'; $akey = $sm[2][0] ?? 'vo/none.mp3';
	$at   = (int) $at + (int) ( $sm[0][1] ?? 0 ); // swap inside the telco block: another industry's list (convenience sorts first) can hold a clip with the same file name
}
$new = substr( $src, 0, (int) $at ) . preg_replace( '/' . preg_quote( "'" . $akey . "'", '/' ) . " => array\( '[0-9a-f]{64}', \d+ \)/", "'" . $akey . "' => array( '" . hash( 'sha256', $fixture ) . "', 1000 )", substr( $src, (int) $at ), 1, $n );
if ( 1 !== $n ) { fwrite( STDERR, "fixture swap failed\n" ); exit( 2 ); }
file_put_contents( $tmp . '/' . $sfile, $new );
$cache = $std ? $tmp . '/uploads/ph-tour/std-tour/telco/' . $sver . '/' . $akey : $tmp . '/uploads/ph-tour/' . ( $golf ? 'rmn-golf' : 'retail-media' ) . ( $gv ? '/' . $gv : '/v1' ) . '/img/01-advertiser.jpg';
$bkey  = 'ph_tour_asset_backoff_' . md5( $std ? 'std-telco/' . $akey : ( ( $gv ? 'rmn-golf-' . $gv . '/' : ( $golf ? 'rmn-golf/' : '' ) ) . 'img/01-advertiser.jpg' ) );
if ( 'cached' === $mode || 'stale' === $mode ) { mkdir( dirname( $cache ), 0777, true ); file_put_contents( $cache, 'cached' === $mode ? $fixture : 'old bytes' ); }
if ( 'backoff' === $mode ) { $GLOBALS['tr'][ $bkey ] = 1; }
require $tmp . '/tour.php';
$_SERVER['REQUEST_METHOD'] = $argv[2] ?? 'GET'; $_SERVER['REQUEST_URI'] = $argv[1];
if ( getenv( 'HTTP_RANGE' ) ) { $_SERVER['HTTP_RANGE'] = getenv( 'HTTP_RANGE' ); }
ob_start();
register_shutdown_function( function () use ( $tmp, $cache, $fixture, $bkey, $akey, $sver ) {
	$body = ob_get_clean();
	$on_disk = is_file( $cache ) ? file_get_contents( $cache ) : null;
	echo json_encode( array( 'key' => $akey, 'ver' => $sver, 'status' => $GLOBALS['status'], 'hdr' => $GLOBALS['hdr'], 'removed' => $GLOBALS['removed'], 'len' => strlen( $body ), 'body_ok' => $body === $fixture, 'body_sha' => hash( 'sha256', $body ), 'http' => $GLOBALS['http'], 'url' => $GLOBALS['url'] ?? null, 'logs' => $GLOBALS['logs'], 'backoff_ttl' => $GLOBALS['trttl'][ $bkey ] ?? null, 'cached_ok' => $on_disk === $fixture, 'cached_sha' => null === $on_disk ? null : hash( 'sha256', $on_disk ), 'cached' => null !== $on_disk ) );
	@unlink( $cache ); exec( 'rm -rf ' . escapeshellarg( $tmp ) );
} );
list( $prio, $cb ) = $GLOBALS['cbs']['template_redirect'][0];
$cb();
}
