<?php
/** Offline tests for the PH Login Guard snippet: php ph-website/tests/login-guard.test.php */
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
ini_set( 'error_log', '/dev/null' ); // the guard logs a siteverify miss; keep test output clean
$fails = 0; $n = 0;
function ok( $c, $m ) { global $fails, $n; $n++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }

/* WordPress stubs: just enough to load main.php and drive it. */
$GLOBALS['opt'] = array(); $GLOBALS['tr'] = array(); $GLOBALS['hooks'] = array(); $GLOBALS['logged'] = array();
class WP_Error { public $code; public $msg; function __construct( $c = '', $m = '' ) { $this->code = $c; $this->msg = $m; } function get_error_code() { return $this->code; } }
function is_wp_error( $x ) { return $x instanceof WP_Error; }
function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['opt'] ) ? $GLOBALS['opt'][ $k ] : $d; }
function get_transient( $k ) { return $GLOBALS['tr'][ $k ] ?? false; }
function set_transient( $k, $v, $t ) { $GLOBALS['tr'][ $k ] = $v; return true; }
function delete_transient( $k ) { unset( $GLOBALS['tr'][ $k ] ); return true; }
function add_action( $h, $f, $p = 10 ) { $GLOBALS['hooks'][ $h ] = array( $f, $p ); }
function add_filter( $h, $f, $p = 10 ) { $GLOBALS['hooks'][ $h ] = array( $f, $p ); }
function esc_attr( $s ) { return htmlspecialchars( (string) $s, ENT_QUOTES ); }
function sanitize_text_field( $s ) { return trim( strip_tags( (string) $s ) ); }

$dir = dirname( __DIR__ ) . '/snippets/ph-login-guard';
$src = str_replace( '__ID__', '1', file_get_contents( $dir . '/main.php' ) );
file_put_contents( sys_get_temp_dir() . '/ph-login-guard-main.php', $src );
require sys_get_temp_dir() . '/ph-login-guard-main.php';
use function AngieSnippets\PhLoginGuard_1\{is_login_form_post,client_ip,throttle_key,blocked_for,record_failure,clear_failures,verify_token,guard,turnstile_on,widget_html,key_sanitize_for};
use const AngieSnippets\PhLoginGuard_1\{MAX_FAILS,WINDOW,BLOCK,VERIFY_URL};

$POST_SRV = array( 'REQUEST_METHOD' => 'POST', 'REMOTE_ADDR' => '203.0.113.7' );
$FORM     = array( 'log' => 'admin', 'pwd' => 'x' );

/* 1. Only the wp-login.php sign-in POST is in scope. */
ok( is_login_form_post( true, $POST_SRV, array(), $FORM ), 'the wp-login.php sign-in POST is checked' );
ok( is_login_form_post( true, $POST_SRV, array( 'action' => 'login' ), $FORM ), 'action=login is checked' );
ok( ! is_login_form_post( false, $POST_SRV, array(), $FORM ), 'without login_init (REST, XML-RPC, application passwords) nothing is checked' );
ok( ! is_login_form_post( true, array( 'REQUEST_METHOD' => 'GET' ), array(), $FORM ), 'a GET of the form is not checked' );
foreach ( array( 'lostpassword', 'postpass', 'logout', 'rp', 'validate_2fa', 'itsec-2fa' ) as $a ) {
	ok( ! is_login_form_post( true, $POST_SRV, array( 'action' => $a ), $FORM ), "action=$a is not checked" );
}
ok( ! is_login_form_post( true, $POST_SRV, array(), array( 'log' => 'admin' ) ), 'a POST without a password (a two-factor step) is not checked' );
ok( ! is_login_form_post( true, $POST_SRV, array( 'action' => 'validate_2fa' ), array( 'wp-auth-id' => '1', 'authcode' => '123456' ) ), 'the Two Factor plugin\'s code step (PH Admin 2FA) is not checked: its token would already be spent' );

/* 2. The address comes from REMOTE_ADDR only and is stored hashed. */
ok( '203.0.113.7' === client_ip( $POST_SRV ), 'REMOTE_ADDR is the client address' );
ok( '' === client_ip( array( 'HTTP_X_FORWARDED_FOR' => '1.2.3.4' ) ), 'a forwarded header is not trusted' );
ok( false === strpos( throttle_key( '203.0.113.7' ), '203' ) && strlen( throttle_key( '203.0.113.7' ) ) <= 172, 'the transient key holds a hash, not the address' );

/* 3. Throttle: MAX_FAILS failures within WINDOW block for BLOCK; per address; success clears. */
$ip = '203.0.113.7'; $t = 1000000;
ok( 5 === MAX_FAILS && 900 === WINDOW && 900 === BLOCK, '5 failures in 15 minutes block for 15 minutes' );
for ( $i = 0; $i < MAX_FAILS - 1; $i++ ) { record_failure( $ip, $t + $i ); }
ok( 0 === blocked_for( $ip, $t + 10 ), 'four failures do not block' );
record_failure( $ip, $t + 10 );
ok( BLOCK === blocked_for( $ip, $t + 10 ), 'the fifth failure blocks for 15 minutes' );
ok( 0 === blocked_for( '198.51.100.9', $t + 10 ), 'another address is not blocked' );
record_failure( $ip, $t + 500 );
ok( BLOCK - 490 === blocked_for( $ip, $t + 500 ), 'failures while blocked do not extend the block' );
ok( 0 === blocked_for( $ip, $t + 10 + BLOCK ), 'the block ends after 15 minutes' );
$GLOBALS['tr'] = array();
for ( $i = 0; $i < MAX_FAILS - 1; $i++ ) { record_failure( $ip, $t + $i ); }
record_failure( $ip, $t + WINDOW + 5 );
ok( 0 === blocked_for( $ip, $t + WINDOW + 5 ), 'failures older than 15 minutes are not counted' );
clear_failures( $ip );
ok( array() === $GLOBALS['tr'], 'a successful sign-in clears the count' );
ok( null === record_failure( '', $t ) && 0 === blocked_for( '', $t ), 'no address, nothing counted' );

/* 4. siteverify: ok, fail, unreachable. */
$sent = null;
$http = function ( $body, $code ) use ( &$sent ) { return function ( $url, $args ) use ( $body, $code, &$sent ) { $sent = array( $url, $args ); return array( 'response' => array( 'code' => $code ), 'body' => $body ); }; };
ok( 'ok' === verify_token( 'tok', 'sec', $ip, $http( '{"success":true}', 200 ) ), 'a valid token passes' );
ok( VERIFY_URL === $sent[0] && 'sec' === $sent[1]['body']['secret'] && 'tok' === $sent[1]['body']['response'] && $ip === $sent[1]['body']['remoteip'] && $sent[1]['timeout'] <= 5, 'siteverify gets the secret, token and address, with a short timeout' );
ok( 'fail' === verify_token( 'tok', 'sec', $ip, $http( '{"success":false,"error-codes":["invalid-input-response"]}', 200 ) ), 'an invalid token fails' );
ok( 'fail' === verify_token( '', 'sec', $ip, $http( '{"success":true}', 200 ) ), 'a missing token fails without calling Cloudflare' );
ok( 'fail' === verify_token( 'tok', 'sec', $ip, $http( 'not json', 200 ) ), 'a garbled answer fails' );
ok( 'unreachable' === verify_token( 'tok', 'sec', $ip, $http( '', 503 ) ), 'a 5xx is unreachable' );
ok( 'unreachable' === verify_token( 'tok', 'sec', $ip, function () { return new WP_Error( 'http_request_failed', 'timeout' ); } ), 'a network error is unreachable' );

/* 5. The guard on authenticate. */
$user = (object) array( 'ID' => 1 );
$ctx  = function ( $post, $h = null, $now = 2000000 ) use ( $POST_SRV ) { return array( 'login_init' => true, 'server' => $POST_SRV, 'get' => array(), 'post' => $post, 'now' => $now, 'http' => $h ?: function () { throw new Exception( 'no call expected' ); } ); };
$GLOBALS['tr'] = array();
ok( ! turnstile_on() && $user === guard( $user, $ctx( $FORM ) ), 'with no keys set, sign-in works as before' );
$GLOBALS['opt'] = array( 'ph_login_guard_site_key' => 'site', 'ph_login_guard_secret' => 'sec' );
ok( turnstile_on(), 'both keys set turns the check on' );
$r = guard( $user, $ctx( $FORM ) );
ok( is_wp_error( $r ) && 'ph_login_challenge' === $r->get_error_code(), 'no token: refused' );
ok( $user === guard( $user, $ctx( $FORM + array( 'cf-turnstile-response' => 't' ), $http( '{"success":true}', 200 ) ) ), 'a valid token: the password result stands' );
$err = new WP_Error( 'incorrect_password', 'x' );
ok( $err === guard( $err, $ctx( $FORM + array( 'cf-turnstile-response' => 't' ), $http( '{"success":true}', 200 ) ) ), 'a wrong password stays wrong' );
ok( $user === guard( $user, $ctx( $FORM + array( 'cf-turnstile-response' => 't' ), $http( '', 502 ) ) ), 'Cloudflare unreachable: sign-in allowed (fail open, logged)' );
$app = $ctx( $FORM ); $app['login_init'] = false;
ok( $user === guard( $user, $app ), 'an application-password sign-in (no wp-login.php) is never challenged' );
for ( $i = 0; $i < MAX_FAILS; $i++ ) { record_failure( '203.0.113.7', 2000000 ); }
$r = guard( $user, $ctx( $FORM + array( 'cf-turnstile-response' => 't' ), $http( '{"success":true}', 200 ), 2000060 ) );
ok( is_wp_error( $r ) && 'ph_login_blocked' === $r->get_error_code() && false !== strpos( $r->msg, '14 minutes' ), 'a blocked address is refused even with the right password and token' );
ok( $user === guard( $user, $app ), 'a blocked address can still use application passwords (the MCP)' );

/* 6. Wiring and markup. */
ok( 99 === $GLOBALS['hooks']['authenticate'][1], 'the guard runs after the password check (priority 99)' );
foreach ( array( 'login_enqueue_scripts', 'login_form', 'wp_login_failed', 'wp_login', 'admin_init' ) as $h ) {
	ok( isset( $GLOBALS['hooks'][ $h ] ), "hooked: $h" );
}
$w = widget_html( 'k"x' );
ok( false !== strpos( $w, 'class="cf-turnstile ph-login-guard"' ) && false !== strpos( $w, 'data-sitekey="k&quot;x"' ) && false !== strpos( $w, 'data-size="flexible"' ), 'the widget is escaped and fits the form width' );
$GLOBALS['opt']['ph_login_guard_secret'] = 'old';
$san = key_sanitize_for( 'ph_login_guard_secret' );
ok( 'old' === $san( '' ) && 'new' === $san( ' new ' ), 'a blank secret keeps the stored one; a value replaces it' );
$code = file_get_contents( $dir . '/main.php' );
ok( false === strpos( $code, 'HTTP_X_FORWARDED_FOR' ) && false === strpos( $code, 'HTTP_CF_CONNECTING_IP' ), 'no spoofable forwarded header is read' );
ok( false === strpos( $code, 'rest_authentication_errors' ) && false === strpos( $code, 'application_password' . '_is_api_request' ), 'REST and application-password auth are not touched' );

/* MANIFEST.json lists this snippet's file as committed. */
$man = array_values( array_filter( json_decode( file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ), function ( $e ) { return isset( $e['folder'] ) && 'ph-login-guard' === $e['folder']; } ) );
ok( 1 === count( $man ) && 1 === count( $man[0]['files'] ), 'MANIFEST.json has one PH Login Guard entry with its file' );
foreach ( $man ? $man[0]['files'] : array() as $f ) {
	$b = file_get_contents( $dir . '/' . $f['name'] );
	ok( strlen( $b ) === $f['bytes'] && hash( 'sha256', $b ) === $f['sha256'], 'MANIFEST.json bytes and sha256 match ' . $f['name'] );
}

echo "ph-website login-guard: $n checks, $fails failed\n";
exit( $fails ? 1 : 0 );
