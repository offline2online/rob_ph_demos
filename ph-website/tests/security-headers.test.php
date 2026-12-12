<?php
/** Offline tests for the PH Security Headers snippet: php ph-website/tests/security-headers.test.php */
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
$fails = 0; $n = 0;
function ok( $c, $m ) { global $fails, $n; $n++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }

/* WordPress stubs: just enough to load main.php and drive it. */
$GLOBALS['actions'] = array(); $GLOBALS['admin'] = false; $GLOBALS['filter'] = null;
function add_action( $hook, $cb, $prio = 10 ) { $GLOBALS['actions'][] = array( $hook, $cb, $prio ); }
function is_admin() { return $GLOBALS['admin']; }
function apply_filters( $name, $v ) { return $GLOBALS['filter'] ? call_user_func( $GLOBALS['filter'], $v ) : $v; }

$dir = dirname( __DIR__ ) . '/snippets/ph-security-headers';
$raw = file_get_contents( $dir . '/main.php' );
ok( 1 === substr_count( $raw, '__ID__' ), 'main.php carries the __ID__ placeholder exactly once' );
$src = str_replace( '__ID__', '1', $raw );
file_put_contents( sys_get_temp_dir() . '/ph-security-headers-main.php', $src );
require sys_get_temp_dir() . '/ph-security-headers-main.php';
use function AngieSnippets\PhSecurityHeaders_1\{headers,sent_names,to_send,applies};
use const AngieSnippets\PhSecurityHeaders_1\{FRAME_ANCESTORS,HSTS_MAX_AGE,HSTS_SUBDOMAINS};

/* 1. Every header the ticket asks for, with its value. */
$h = headers();
ok( "frame-ancestors 'self' https://*.personalisationhub.com https://*.offline2online.com https://*.optus.com.au" === $h['Content-Security-Policy'], 'enforced CSP is frame-ancestors with the allow-list: ' . $h['Content-Security-Policy'] );
ok( false === strpos( $h['Content-Security-Policy'], 'default-src' ) && false === strpos( $h['Content-Security-Policy'], 'script-src' ), 'CSP holds frame-ancestors only (no script or style policy yet)' );
ok( 'nosniff' === $h['X-Content-Type-Options'], 'nosniff' );
ok( 'strict-origin-when-cross-origin' === $h['Referrer-Policy'], 'Referrer-Policy' );
foreach ( array( 'camera=()', 'microphone=()', 'geolocation=()' ) as $p ) {
	ok( false !== strpos( $h['Permissions-Policy'], $p ), "Permissions-Policy turns off $p" );
}
ok( false === strpos( $h['Permissions-Policy'], 'fullscreen' ) && false === strpos( $h['Permissions-Policy'], 'autoplay' ), 'fullscreen and autoplay keep their defaults (walkthroughs, videos)' );
ok( 'max-age=31536000' === $h['Strict-Transport-Security'] && 31536000 === HSTS_MAX_AGE, 'HSTS is one year' );
ok( false === HSTS_SUBDOMAINS && false === strpos( $h['Strict-Transport-Security'], 'includeSubDomains' ) && false === stripos( $h['Strict-Transport-Security'], 'preload' ), 'no includeSubDomains or preload until subdomains are confirmed on HTTPS' );
ok( ! isset( $h['X-Frame-Options'] ), 'no site-wide X-Frame-Options (it cannot express the allow-list)' );
ok( "'self'" === FRAME_ANCESTORS[0], "frame-ancestors starts with 'self'" );
foreach ( FRAME_ANCESTORS as $a ) {
	ok( "'self'" === $a || preg_match( '#^https://\*\.[a-z0-9.-]+$#', $a ), "frame-ancestors entry is https and a named domain: $a" );
	ok( '*' !== $a && 'https:' !== $a && 'https://*' !== $a, "frame-ancestors has no open wildcard: $a" );
}

/* 2. A header a route already set wins (walkthrough page, help API proxy, markdown twins). */
$names = sent_names( array( 'Content-Type: text/html', 'content-security-policy: frame-ancestors \'none\'', 'X-Powered-By' ) );
ok( isset( $names['content-type'], $names['content-security-policy'] ) && 2 === count( $names ), 'sent_names reads names case-insensitively and ignores malformed lines' );
$s = to_send( $h, array( "Content-Security-Policy: default-src 'none'; frame-ancestors 'none'", 'X-Content-Type-Options: nosniff' ) );
ok( ! isset( $s['Content-Security-Policy'] ) && ! isset( $s['X-Content-Type-Options'] ), 'a route\'s own CSP and nosniff are not replaced or doubled' );
ok( isset( $s['Referrer-Policy'], $s['Permissions-Policy'], $s['Strict-Transport-Security'] ), 'the rest are still added' );
ok( 5 === count( to_send( $h, array( 'Content-Type: text/html; charset=UTF-8', 'Content-Security-Policy-Report-Only: frame-ancestors \'self\'' ) ) ), 'the host\'s Report-Only CSP does not stop the enforced one' );
ok( ! isset( to_send( array_merge( $h, array( 'Permissions-Policy' => '' ) ), array() )['Permissions-Policy'] ), 'a filter can drop a header with an empty value' );

/* 3. Where it applies. */
ok( applies(), 'front-end page' );
$GLOBALS['admin'] = true; ok( ! applies(), 'not wp-admin' ); $GLOBALS['admin'] = false;

/* 4. Hooks: send_headers (front end) and login_init. */
$hooks = array_column( $GLOBALS['actions'], 0 );
ok( in_array( 'send_headers', $hooks, true ) && in_array( 'login_init', $hooks, true ), 'hooked on send_headers and login_init' );
ok( ! in_array( 'admin_init', $hooks, true ) && ! in_array( 'rest_api_init', $hooks, true ), 'not hooked on admin or REST' );

/* 5. MANIFEST.json matches the committed file. */
$man = json_decode( file_get_contents( dirname( __DIR__ ) . '/snippets/MANIFEST.json' ), true );
$ent = null;
foreach ( $man as $s0 ) { if ( 'ph-security-headers' === $s0['folder'] ) { $ent = $s0; } }
ok( $ent && 'PH Security Headers' === $ent['title'], 'MANIFEST.json lists PH Security Headers' );
if ( $ent ) {
	foreach ( $ent['files'] as $f ) {
		$b = file_get_contents( $dir . '/' . $f['name'] );
		ok( strlen( $b ) === $f['bytes'] && hash( 'sha256', $b ) === $f['sha256'], "MANIFEST.json matches {$f['name']}" );
	}
}

echo "security-headers.test.php: $n checks, $fails failed\n";
exit( $fails ? 1 : 0 );
