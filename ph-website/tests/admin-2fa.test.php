<?php
/** Offline tests for the PH Admin 2FA snippet: php ph-website/tests/admin-2fa.test.php */
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
$fails = 0; $n = 0;
function ok( $c, $m ) { global $fails, $n; $n++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }

/* WordPress stubs: hooks are captured so they can be driven. */
$GLOBALS['hooks'] = array(); $GLOBALS['routes'] = array(); $GLOBALS['caps'] = array(); $GLOBALS['enrolled'] = array();
$GLOBALS['me'] = null; $GLOBALS['redirected'] = null; $GLOBALS['ajax'] = false; $GLOBALS['ms'] = false; $GLOBALS['supers'] = array();
class WP_User { public $ID; public $user_login; function __construct( $id, $login ) { $this->ID = $id; $this->user_login = $login; } }
function add_action( $h, $f ) { $GLOBALS['hooks'][ $h ] = $f; }
function add_filter( $h, $f ) { $GLOBALS['hooks'][ $h ] = $f; }
function user_can( $u, $cap ) { return in_array( $cap, $GLOBALS['caps'][ $u->ID ] ?? array(), true ); }
function current_user_can( $cap ) { return $GLOBALS['me'] && user_can( $GLOBALS['me'], $cap ); }
function is_multisite() { return $GLOBALS['ms']; }
function is_super_admin( $id ) { return in_array( $id, $GLOBALS['supers'], true ); }
function wp_get_current_user() { return $GLOBALS['me'] ?: new WP_User( 0, '' ); }
function get_current_user_id() { return $GLOBALS['me'] ? $GLOBALS['me']->ID : 0; }
function wp_doing_ajax() { return $GLOBALS['ajax']; }
function wp_doing_cron() { return false; }
function admin_url( $p ) { return 'https://example.test/wp-admin/' . $p; }
class RedirectExit extends Exception {}
function wp_safe_redirect( $to ) { $GLOBALS['redirected'] = $to; throw new RedirectExit(); }
function get_users() { return $GLOBALS['users']; }
function register_rest_route( $ns, $route, $args ) { $GLOBALS['routes'][ $ns . $route ] = $args; }
function rest_ensure_response( $v ) { return $v; }

$dir = dirname( __DIR__ ) . '/snippets/ph-admin-2fa';
$raw = file_get_contents( $dir . '/main.php' );
ok( substr_count( $raw, '__ID__' ) === 1, 'one __ID__ placeholder (the namespace)' );
// `exit;` after the redirect is swapped for nothing: the stub throws instead, so the test keeps running.
$src = str_replace( array( '__ID__', "exit;\n\t}\n} );" ), array( '1', "}\n} );" ), $raw );
file_put_contents( sys_get_temp_dir() . '/ph-admin-2fa-main.php', $src );
require sys_get_temp_dir() . '/ph-admin-2fa-main.php';
use function AngieSnippets\PhAdmin2fa_1\{plugin_ready,must_enrol,is_exempt,decide,setup_url,notice_html,status_report};

$admin  = new WP_User( 1, 'alice' ); $GLOBALS['caps'][1] = array( 'manage_options', 'list_users' );
$editor = new WP_User( 2, 'bob' );   $GLOBALS['caps'][2] = array( 'edit_posts' );
$admin2 = new WP_User( 3, 'carol' ); $GLOBALS['caps'][3] = array( 'manage_options', 'list_users' );
$GLOBALS['users'] = array( $admin, $editor, $admin2 );

/* 1. Who must enrol. */
ok( must_enrol( $admin ), 'an administrator must enrol' );
ok( ! must_enrol( $editor ), 'an editor need not' );
ok( ! must_enrol( new WP_User( 0, '' ) ), 'nobody signed in: nothing to enforce' );
$GLOBALS['ms'] = true; $GLOBALS['supers'] = array( 2 );
ok( must_enrol( $editor ), 'a network super admin must enrol' );
$GLOBALS['ms'] = false; $GLOBALS['supers'] = array();

/* 2. The decision table. */
ok( decide( array( 'must_enrol' => false, 'plugin_ready' => true, 'enrolled' => false, 'exempt' => false ) ) === 'skip', 'non-admin: skip' );
ok( decide( array( 'must_enrol' => true, 'plugin_ready' => false, 'enrolled' => false, 'exempt' => false ) ) === 'warn', 'plugin missing: warn, never redirect (no lock-out)' );
ok( decide( array( 'must_enrol' => true, 'plugin_ready' => true, 'enrolled' => true, 'exempt' => false ) ) === 'skip', 'enrolled admin: skip' );
ok( decide( array( 'must_enrol' => true, 'plugin_ready' => true, 'enrolled' => false, 'exempt' => true ) ) === 'skip', 'exempt request: skip' );
ok( decide( array( 'must_enrol' => true, 'plugin_ready' => true, 'enrolled' => false, 'exempt' => false ) ) === 'redirect', 'un-enrolled admin: redirect' );

/* 3. Exempt requests: API traffic (ph-mcp's application password) and the profile's own setup. */
foreach ( array( 'ajax', 'rest', 'cron', 'cli', 'xmlrpc' ) as $k ) {
	ok( is_exempt( array( $k => true, 'page' => 'index.php' ) ), "$k is never redirected" );
}
ok( is_exempt( array( 'page' => 'profile.php' ) ), 'own profile is open' );
ok( is_exempt( array( 'page' => 'user-edit.php', 'editing_self' => true ) ), 'user-edit.php for oneself is open' );
ok( ! is_exempt( array( 'page' => 'user-edit.php', 'editing_self' => false ) ), 'editing another user is not' );
foreach ( array( 'index.php', 'plugins.php', 'users.php', 'options-general.php', 'admin-post.php', '' ) as $p ) {
	ok( ! is_exempt( array( 'page' => $p ) ), "$p is gated" );
}
ok( setup_url() === 'https://example.test/wp-admin/profile.php#two-factor-options', 'sent to the Two-Factor Options section' );

/* 4. Driving the hooks without the plugin: warn, no redirect, nothing enforced. */
ok( ! plugin_ready(), 'plugin absent in this run' );
$GLOBALS['me'] = $admin; $GLOBALS['pagenow'] = 'index.php';
try { $GLOBALS['hooks']['admin_init'](); } catch ( RedirectExit $e ) {}
ok( null === $GLOBALS['redirected'], 'no redirect while the plugin is missing' );
ob_start(); $GLOBALS['hooks']['admin_notices'](); $out = ob_get_clean();
ok( false !== strpos( $out, 'not being enforced' ) && false !== strpos( $out, 'notice-error' ), 'admins see the red not-enforced notice' );
$GLOBALS['me'] = $editor;
ob_start(); $GLOBALS['hooks']['admin_notices'](); $out = ob_get_clean();
ok( '' === $out, 'non-admins see no notice' );

/* 5. With the plugin active. */
// Declared here at run time (a top-level class would be hoisted and exist from the start).
eval( 'class Two_Factor_Core { static function is_user_using_two_factor( $id ) { return in_array( $id, $GLOBALS["enrolled"], true ); } }' );
ok( plugin_ready(), 'plugin detected through its own class' );
$GLOBALS['me'] = $admin; $GLOBALS['enrolled'] = array();
$GLOBALS['pagenow'] = 'index.php';
try { $GLOBALS['hooks']['admin_init'](); } catch ( RedirectExit $e ) {}
ok( setup_url() === $GLOBALS['redirected'], 'un-enrolled admin on the dashboard is sent to their profile' );
$GLOBALS['redirected'] = null; $GLOBALS['pagenow'] = 'profile.php';
try { $GLOBALS['hooks']['admin_init'](); } catch ( RedirectExit $e ) {}
ok( null === $GLOBALS['redirected'], 'no redirect loop on the profile itself' );
ob_start(); $GLOBALS['hooks']['admin_notices'](); $out = ob_get_clean();
ok( false !== strpos( $out, 'Set up two-factor sign-in to continue' ), 'profile says why' );
$GLOBALS['pagenow'] = 'plugins.php'; $GLOBALS['ajax'] = true;
try { $GLOBALS['hooks']['admin_init'](); } catch ( RedirectExit $e ) {}
ok( null === $GLOBALS['redirected'], 'AJAX is not redirected' );
$GLOBALS['ajax'] = false;
$to = $GLOBALS['hooks']['login_redirect']( 'https://example.test/wp-admin/', '', $admin );
ok( setup_url() === $to, 'after sign-in an un-enrolled admin lands on the profile' );
ok( 'https://example.test/wp-admin/' === $GLOBALS['hooks']['login_redirect']( 'https://example.test/wp-admin/', '', $editor ), 'other users keep their redirect' );

$GLOBALS['enrolled'] = array( 1 );
try { $GLOBALS['hooks']['admin_init'](); } catch ( RedirectExit $e ) {}
ok( null === $GLOBALS['redirected'], 'enrolled admin reaches every screen' );
ob_start(); $GLOBALS['hooks']['admin_notices'](); $out = ob_get_clean();
ok( '' === $out, 'enrolled admin sees no notice' );
ok( 'https://example.test/wp-admin/' === $GLOBALS['hooks']['login_redirect']( 'https://example.test/wp-admin/', '', $admin ), 'enrolled admin keeps their redirect' );

/* 6. The status route: admin-only, lists who still has to enrol, no email addresses. */
$GLOBALS['hooks']['rest_api_init']();
$r = $GLOBALS['routes']['ph-site/v1/admin-2fa/status'] ?? null;
ok( $r && 'GET' === $r['methods'], 'status route registered, read-only' );
$GLOBALS['me'] = $editor; ok( ! $r['permission_callback'](), 'editors cannot read the status' );
$GLOBALS['me'] = $admin;  ok( $r['permission_callback'](), 'admins can' );
$st = status_report();
ok( true === $st['enforced'] && 2 === count( $st['admins'] ) && 1 === $st['notEnrolled'], 'two admins, one not enrolled' );
ok( false === strpos( json_encode( $st ), '@' ), 'no email addresses in the status' );

/* 7. Copy: plain, no internal or vendor names beyond the plugin a person installs. */
foreach ( array( 'warn', 'enrol' ) as $k ) {
	ok( ! preg_match( '/kadence|ph-mcp|ticket|claude/i', notice_html( $k ) ), "$k notice names nothing internal" );
}

echo "admin-2fa.test.php: $n checks, $fails failed\n";
exit( $fails ? 1 : 0 );
