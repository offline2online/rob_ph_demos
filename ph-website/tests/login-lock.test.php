<?php
/** Offline tests for the PH Login Lock snippet: php ph-website/tests/login-lock.test.php */
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
$fails = 0; $n = 0;
function ok( $c, $m ) { global $fails, $n; $n++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }

/* WordPress stubs: just enough to load main.php and drive it. */
$GLOBALS['hooks'] = array(); $GLOBALS['removed'] = array();
class WP_Error { public $code; public $msg; function __construct( $c = '', $m = '' ) { $this->code = $c; $this->msg = $m; } function get_error_code() { return $this->code; } }
function is_wp_error( $x ) { return $x instanceof WP_Error; }
function add_action( $h, $f, $p = 10, $a = 1 ) { $GLOBALS['hooks'][ $h ][] = array( $f, $p ); }
function add_filter( $h, $f, $p = 10, $a = 1 ) { $GLOBALS['hooks'][ $h ][] = array( $f, $p ); }
function remove_action( $h, $f ) { $GLOBALS['removed'][] = "$h:$f"; }
function esc_html( $s ) { return htmlspecialchars( (string) $s, ENT_QUOTES ); }
function esc_url( $s ) { return htmlspecialchars( (string) $s, ENT_QUOTES ); }
function wp_json_encode( $v ) { return json_encode( $v ); }
function __return_false() { return false; }
function __return_empty_array() { return array(); }

$dir = dirname( __DIR__ ) . '/snippets/ph-login-lock';
$raw = file_get_contents( $dir . '/main.php' );
$tmp = tempnam( sys_get_temp_dir(), 'ph-login-lock-' );
file_put_contents( $tmp, str_replace( '__ID__', '1', $raw ) );
require $tmp;
unlink( $tmp );
use function AngieSnippets\PhLoginLock_1\{decide,shape,remember,enforcing,password_gate,page_html,open_actions,closed_actions,is_sign_in_page,signed_in_passes,signed_in_target};
use const AngieSnippets\PhLoginLock_1\{MODE,SSO_PATH,SEEN_MAX};

/* 1. A request that carries a username or a password is refused, whatever else it says. */
ok( 'refuse' === decide( 'POST', '', array(), array( 'log' => 'admin', 'pwd' => 'x' ) ), 'the sign-in POST is refused' );
ok( 'refuse' === decide( 'POST', 'login', array(), array( 'log' => 'admin', 'pwd' => 'x' ) ), 'action=login with credentials is refused' );
ok( 'refuse' === decide( 'POST', '', array(), array( 'pwd' => 'x' ) ), 'a password alone is refused' );
ok( 'refuse' === decide( 'POST', '', array(), array( 'log' => 'admin' ) ), 'a username alone is refused' );
ok( 'refuse' === decide( 'GET', '', array( 'log' => 'a', 'pwd' => 'b' ), array() ), 'credentials in the query string are refused' );
ok( 'refuse' === decide( 'POST', 'somethingelse', array( 'token' => '1' ), array( 'log' => 'a', 'pwd' => 'b' ) ), 'credentials are refused under an unknown action too' );
/* 1b. ... under every action, however it is spelled: WordPress runs `logout` but treats `Logout` as the sign-in page. */
foreach ( array_merge( open_actions(), array( 'Logout', 'POSTPASS', 'LOGOUT', 'Login' ) ) as $a ) {
	ok( 'refuse' === decide( 'POST', $a, array(), array( 'log' => 'a', 'pwd' => 'b' ) ), "action=$a with credentials in the body is refused" );
	ok( 'refuse' === decide( 'POST', $a, array( 'action' => $a, 'log' => 'a', 'pwd' => 'b' ), array() ), "action=$a with credentials in the query string is refused" );
}
ok( array( 'logout', 'postpass', 'confirmaction', 'confirm_admin_email' ) === open_actions(), 'the open actions are the four WordPress ones that are not a sign-in' );
ok( false !== strpos( $raw, "\$action = (string) \$action;" ) && false === strpos( $raw, 'strtolower( (string) $action )' ), 'decide() compares the action in exact case, as WordPress does' );
ok( strpos( $raw, "isset( \$post['log'] )" ) < strpos( $raw, 'in_array( $action, open_actions(), true ) ) {' . "\n\t\treturn 'allow'" ), 'the credentials check comes before the open actions' );

/* 2. The password-account screens are refused. */
ok( array( 'lostpassword', 'retrievepassword', 'rp', 'resetpass', 'register' ) === closed_actions(), 'the closed actions are the password-account screens' );
foreach ( closed_actions() as $a ) {
	ok( 'refuse' === decide( 'GET', $a, array( 'action' => $a ), array() ), "action=$a is refused (GET)" );
	ok( 'refuse' === decide( 'POST', $a, array(), array( 'user_login' => 'x' ) ), "action=$a is refused (POST)" );
}

/* 3. The plain sign-in page shows the Elementor page in place of the form. */
ok( 'page' === decide( 'GET', '', array(), array() ), '/wp-login.php shows the page' );
ok( 'page' === decide( 'HEAD', '', array(), array() ), 'a HEAD is treated as a GET' );
ok( 'page' === decide( 'GET', 'login', array( 'action' => 'login' ), array() ), 'action=login shows the page' );
ok( 'page' === decide( 'GET', '', array( 'redirect_to' => 'https://x/wp-admin/', 'reauth' => '1' ), array() ), 'the /wp-admin/ redirect shows the page' );
ok( 'page' === decide( 'GET', '', array( 'loggedout' => 'true', 'wp_lang' => 'en_AU' ), array() ), 'the signed-out page shows the page' );
ok( 'page' === decide( 'GET', '', array( 'interim-login' => '1' ), array() ), 'the session-expired window shows the page' );
/* 3b. A WordPress action in the wrong case is the sign-in page to WordPress, so it gets the page, never a pass. */
foreach ( array( 'Logout', 'POSTPASS', 'LostPassword', 'Register', 'ConfirmAction', 'LOGIN' ) as $a ) {
	ok( is_sign_in_page( $a ) && 'page' === decide( 'GET', $a, array( 'action' => $a ), array() ), "action=$a (wrong case) shows the page (GET)" );
	ok( 'allow' !== decide( 'POST', $a, array(), array( 'post_password' => 'x' ) ), "action=$a (wrong case) is not an open action (POST)" );
}
ok( 'unknown' === decide( 'POST', 'Logout', array(), array() ), 'a wrong-case action posted with no username or password is let through and recorded' );
ok( is_sign_in_page( '' ) && is_sign_in_page( 'login' ) && ! is_sign_in_page( 'logout' ) && ! is_sign_in_page( 'lostpassword' ) && ! is_sign_in_page( 'elementor_sso' ) && ! is_sign_in_page( 'checkemail' ), 'only no action, login and a wrong-case WordPress action are the sign-in page' );
ok( 'page' === decide( 'GET', '', array( 'action' => array( 'logout' ) ), array() ), 'action[]=logout (an array) is the sign-in page, as in WordPress' );

/* 3c. Already signed in: sent on, except when WordPress asks for the password again or in the session-expired window. */
ok( true === signed_in_passes( 'page', true, array() ) && true === signed_in_passes( 'page', true, array( 'redirect_to' => 'https://x/wp-admin/' ) ), 'page + signed in + no reauth: sent on' );
ok( true === signed_in_passes( 'page', true, array( 'reauth' => '0' ) ), 'reauth=0 is no reauth, as in WordPress' );
ok( false === signed_in_passes( 'page', true, array( 'reauth' => '1' ) ), 'page + signed in + reauth: the page' );
ok( false === signed_in_passes( 'page', true, array( 'interim-login' => '1' ) ), 'page + signed in + session-expired window: the page' );
ok( false === signed_in_passes( 'page', false, array() ) && false === signed_in_passes( 'page', false, array( 'redirect_to' => '/wp-admin/' ) ), 'page + signed out: the page' );
ok( false === signed_in_passes( 'refuse', true, array() ) && false === signed_in_passes( 'unknown', true, array() ), 'a refusal is a refusal for a signed-in visitor too' );
ok( 'https://x/wp-admin/post.php' === signed_in_target( array( 'redirect_to' => ' https://x/wp-admin/post.php ' ) ) && '' === signed_in_target( array() ) && '' === signed_in_target( array( 'redirect_to' => array( 'a' ) ) ), 'the target is the address asked for, else wp-admin' );
ok( false !== strpos( $raw, 'wp_safe_redirect(' ) && false === strpos( $raw, 'wp_redirect(' ) && strpos( $raw, "refuse_with( 'Password sign-in is switched off on this site.' );" ) < strpos( $raw, 'signed_in_passes( $decision, is_user_logged_in(), $get )' ), 'the redirect stays on this site (wp_safe_redirect) and comes after the refusals' );

/* 4. Left alone: not an account sign-in. */
foreach ( open_actions() as $a ) {
	ok( 'allow' === decide( 'GET', $a, array( 'action' => $a, '_wpnonce' => 'n' ), array() ), "action=$a is left alone (GET)" );
	ok( 'allow' === decide( 'POST', $a, array(), array( 'post_password' => 'x' ) ), "action=$a is left alone (POST)" );
}
ok( in_array( 'logout', open_actions(), true ) && in_array( 'postpass', open_actions(), true ), 'logout and a protected post\'s form stay open' );
ok( array() === array_intersect( open_actions(), closed_actions() ), 'no action is both open and closed' );

/* 5. Fails open: what the lock does not recognise is let through (the Elementor sign-in's way back is not documented). */
ok( 'unknown' === decide( 'GET', '', array( 'token' => 'abc' ), array() ), 'a GET with an unrecognised argument is let through' );
ok( 'unknown' === decide( 'GET', '', array( 'redirect_to' => '/', 'code' => 'abc', 'state' => 's' ), array() ), 'an OAuth-style return is let through' );
ok( 'unknown' === decide( 'GET', 'elementor_sso', array( 'action' => 'elementor_sso' ), array() ), 'an unrecognised action is let through' );
ok( 'unknown' === decide( 'POST', '', array(), array( 'jwt' => 'x' ) ), 'a POST with no username or password is let through' );
ok( 'unknown' === decide( 'POST', 'validate_2fa', array(), array( 'authcode' => '1' ) ), 'another plugin\'s step is let through' );
ok( 'unknown' === decide( 'GET', '', array( 'checkemail' => 'confirm' ), array() ) && 'unknown' === decide( 'GET', 'checkemail', array( 'action' => 'checkemail' ), array() ), 'the "check your email" notice (no password field) is let through' );
ok( 'unknown' === decide( 'GET', '', array( 'key' => 'k', 'login' => 'u' ), array() ), 'an argument named key with no action is let through (the Elementor sign-in may come back with one)' );
ok( 'unknown' === decide( 'GET', 'entered_recovery_mode', array( 'action' => 'entered_recovery_mode' ), array() ), 'WordPress recovery mode is let through' );

/* 6. A recorded shape holds names only, never a value. */
$sh = shape( 'get', 'Some Action!', array( 'Token' => 'SECRET-VALUE', 'b' => '2', 'a<x>' => '1' ), array( 'jwt' => 'SECRET-JWT' ) );
ok( 'GET' === $sh['method'] && 'someaction' === $sh['action'], 'method and action are cleaned' );
ok( array( 'ax', 'b', 'token' ) === $sh['get'] && array( 'jwt' ) === $sh['post'], 'argument names are cleaned and sorted' );
ok( false === strpos( json_encode( $sh ), 'SECRET' ), 'no value is kept' );
$many = array(); for ( $i = 0; $i < 30; $i++ ) { $many[ "k$i" ] = 1; }
ok( 12 === count( shape( 'GET', '', $many, array() )['get'] ), 'at most 12 names per request' );
ok( 40 === strlen( shape( 'GET', str_repeat( 'a', 90 ), array(), array() )['action'] ), 'a name is cut at 40 characters' );

/* 7. The list of shapes: no duplicates, newest last, capped. */
$seen = remember( array(), $sh, 1000 );
ok( 1 === count( $seen ) && $sh === $seen[0]['shape'] && '1970-01-01T00:16:40+00:00' === $seen[0]['at'], 'a new shape is kept with its time' );
ok( null === remember( $seen, $sh, 2000 ), 'the same shape again changes nothing (no write)' );
for ( $i = 0; $i < SEEN_MAX + 5; $i++ ) { $nx = remember( $seen, shape( 'GET', "a$i", array(), array() ), 3000 + $i ); $seen = $nx ?: $seen; }
ok( SEEN_MAX === count( $seen ) && 'a' . ( SEEN_MAX + 4 ) === $seen[ SEEN_MAX - 1 ]['shape']['action'], 'the list keeps the newest ' . SEEN_MAX );

/* 8. Second layer: a sign-in with a password is refused; one without is left to whoever asked. */
ok( 'enforce' === MODE && enforcing(), 'the committed file enforces' );
$u = new stdClass();
ok( is_wp_error( password_gate( $u, 'right-password' ) ) && 'ph_login_locked' === password_gate( $u, 'x' )->get_error_code(), 'a password sign-in is refused even when the password was right' );
ok( is_wp_error( password_gate( null, 'x' ) ), 'and when it was wrong' );
ok( $u === password_gate( $u, '' ) && null === password_gate( null, '' ) && $u === password_gate( $u, null ), 'no password: the result is passed on unchanged (a cookie, or a sign-in the platform makes itself)' );

/* 9. The page: one button to the Elementor sign-in, nothing to type into. */
$p = page_html( 'https://example.test' . SSO_PATH, 'https://example.test/', false );
ok( '/.cloud/login_with_elementor' === SSO_PATH && false !== strpos( $p, 'href="https://example.test/.cloud/login_with_elementor"' ), 'the button goes to the Elementor sign-in' );
ok( 1 === substr_count( $p, 'Sign in with Elementor' ) && false === stripos( $p, '<form' ) && false === stripos( $p, '<input' ), 'one button, no form and no field' );
ok( false !== strpos( $p, 'noindex' ) && false === strpos( $p, 'target="_blank"' ) && false !== strpos( $p, 'Back to the site' ), 'not indexed; opens in the same tab; links home' );
$pi = page_html( 'https://example.test' . SSO_PATH, 'https://example.test/', true );
ok( false !== strpos( $pi, 'target="_blank" rel="noopener"' ) && false !== strpos( $pi, 'session has ended' ) && false === strpos( $pi, 'Back to the site' ), 'in the session-expired window the button opens a new tab' );
ok( false === strpos( page_html( 'https://x/"><script>', 'https://x/', false ), '"><script>' ), 'the addresses are escaped' );
ok( false !== strpos( $p, '#169bc2' ) && false !== strpos( $p, 'Roboto' ) && false !== strpos( $p, 'border-radius:6px' ), 'the page uses the design system\'s primary colour, font and control radius' );

/* 10. Wiring. */
$h = $GLOBALS['hooks'];
ok( false === strpos( $raw, 'function stop(' ) && false === strpos( $raw, '$d ' ) && false !== strpos( $raw, 'function record_shape(' ) && false !== strpos( $raw, "is_string( \$_REQUEST['action'] )" ), 'refuse_with(), $decision, record_shape() and the is_string guard are in place' );
ok( isset( $h['login_init'] ) && 99 === $h['login_init'][0][1], 'the lock runs on login_init, late, before WordPress reads the form' );
ok( isset( $h['authenticate'] ) && 100 === $h['authenticate'][0][1], 'the password gate is the last word on authenticate (priority 100)' );
ok( isset( $h['xmlrpc_enabled'], $h['xmlrpc_methods'], $h['wp_headers'] ) && in_array( 'wp_head:rsd_link', $GLOBALS['removed'], true ), 'XML-RPC is off: no authenticated methods, no methods, no pingback header, no RSD link' );
$hd = $h['wp_headers'][0][0];
ok( array( 'A' => '1' ) === $hd( array( 'A' => '1', 'X-Pingback' => 'https://x/xmlrpc.php' ) ), 'the X-Pingback header is removed, others kept' );
ok( false !== strpos( $raw, "defined( 'XMLRPC_REQUEST' ) && XMLRPC_REQUEST" ) && strpos( $raw, "defined( 'XMLRPC_REQUEST' )" ) < strpos( $raw, "add_action( 'login_init'" ), 'xmlrpc.php is answered 403 as the snippet loads' );
ok( 2 <= substr_count( $raw, 'status_header( 403 )' ) + substr_count( $raw, 'refuse_with( ' ) && false !== strpos( $raw, 'nocache_headers()' ), 'refusals are 403 and never cached' );
ok( false === strpos( $raw, 'rest_authentication_errors' ) && false === strpos( $raw, "'determine_current_user'" ) && false === strpos( $raw, 'application_password' . '_is_api_request' ), 'REST and application-password sign-in (ph-mcp) are not touched' );
ok( false === strpos( $raw, 'REMOTE_ADDR' ) && false === strpos( $raw, 'HTTP_X_FORWARDED_FOR' ), 'no address is read or stored' );
ok( isset( $h['rest_api_init'] ) && false !== strpos( $raw, "current_user_can( 'manage_options' )" ), 'the status route is for administrators only' );

/* MANIFEST.json lists this snippet's file as committed. */
$man = array_values( array_filter( json_decode( file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ), function ( $e ) { return isset( $e['folder'] ) && 'ph-login-lock' === $e['folder']; } ) );
ok( 1 === count( $man ) && 1 === count( $man[0]['files'] ), 'MANIFEST.json has one PH Login Lock entry with its file' );
foreach ( $man ? $man[0]['files'] : array() as $f ) {
	$b = file_get_contents( $dir . '/' . $f['name'] );
	ok( strlen( $b ) === $f['bytes'] && hash( 'sha256', $b ) === $f['sha256'], 'MANIFEST.json bytes and sha256 match ' . $f['name'] );
}

echo "ph-website login-lock: $n checks, $fails failed\n";
exit( $fails ? 1 : 0 );
