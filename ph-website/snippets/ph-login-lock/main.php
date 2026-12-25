<?php
/**
 * PH Login Lock: closes password sign-in on personalisationhub.com to the outside world.
 *
 * The only person who signs in does so with "Log in with Elementor" (the hosting platform's own route,
 * /.cloud/login_with_elementor, then Google), never with a WordPress username and password. Agents act through the
 * ph-mcp application password (REST and the WordPress MCP), which never runs wp-login.php. So:
 *
 *   - wp-login.php: a request that carries a username or a password, and the lost password, reset password and
 *     register screens, are answered 403 on `login_init`, before WordPress reads the credentials. Nothing is
 *     checked, so nothing fails, and the security plugin has nothing to count or to email about.
 *   - The plain sign-in page (and the /wp-admin/ redirect to it) shows a short 403 page with one button, "Sign in
 *     with Elementor", in place of the password form.
 *   - Anything this file does not recognise is let through untouched: the way back from the Elementor sign-in is the
 *     hosting platform's and is not documented, so an unknown request is never refused. Its shape (method, action and
 *     argument NAMES, never a value) is kept for the status route, which is how that hop is confirmed.
 *   - Second layer: `authenticate` refuses any sign-in that carries a password, wherever it comes from (a login
 *     widget, admin-ajax). Application passwords are validated on `determine_current_user`, not here.
 *   - XML-RPC is off: xmlrpc.php answers 403 before any method runs, and the pingback header and RSD link are gone.
 *
 * Left alone: logout, a password-protected post's form (postpass), the email confirmation links, REST, admin-ajax,
 * cron, and a signed-in session.
 *
 * Break glass: remove this snippet through the WordPress MCP as ph-mcp (or publish it with MODE 'observe') and the
 * standard sign-in page is back. MODE 'observe' refuses nothing and only records shapes.
 */

namespace AngieSnippets\PhLoginLock___ID__;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VER       = '1.0.0';
const MODE      = 'enforce'; // 'enforce' or 'observe'
const SSO_PATH  = '/.cloud/login_with_elementor';
const SEEN_OPT  = 'ph_login_lock_seen';
const SEEN_MAX  = 20;

/* ---------- pure helpers (unit-tested) ---------- */

/** Actions that are not an account sign-in and are never touched. */
function open_actions() {
	return array( 'logout', 'postpass', 'confirmaction', 'confirm_admin_email' );
}

/** Actions that only serve password accounts: always refused. */
function closed_actions() {
	return array( 'lostpassword', 'retrievepassword', 'rp', 'resetpass', 'register', 'checkemail' );
}

/** The query arguments WordPress itself puts on the plain sign-in page. */
function known_args() {
	return array( 'action', 'redirect_to', 'reauth', 'loggedout', 'interim-login', 'wp_lang', 'instance', 'customize-login' );
}

/**
 * What to do with one wp-login.php request.
 *   'allow'   leave it to WordPress (not a password sign-in);
 *   'refuse'  403, it carries credentials or is a password-account screen;
 *   'page'    403 with the "Sign in with Elementor" page, in place of the password form;
 *   'unknown' leave it to WordPress and record its shape (it may be the Elementor sign-in coming back).
 */
function decide( $method, $action, array $get, array $post ) {
	$method = strtoupper( (string) $method );
	$action = strtolower( (string) $action );
	if ( in_array( $action, open_actions(), true ) ) {
		return 'allow';
	}
	if ( isset( $post['log'] ) || isset( $post['pwd'] ) || isset( $get['log'] ) || isset( $get['pwd'] ) ) {
		return 'refuse';
	}
	if ( in_array( $action, closed_actions(), true ) ) {
		return 'refuse';
	}
	if ( '' !== $action && 'login' !== $action ) {
		return 'unknown';
	}
	if ( 'GET' !== $method && 'HEAD' !== $method ) {
		return 'unknown';
	}
	foreach ( array_keys( $get ) as $k ) {
		if ( ! in_array( (string) $k, known_args(), true ) ) {
			return 'unknown';
		}
	}
	return 'page';
}

/** A request's shape: method, action and sorted argument names. Never a value. */
function shape( $method, $action, array $get, array $post ) {
	$clean = function ( $k ) {
		return substr( preg_replace( '/[^a-z0-9_\-]/', '', strtolower( (string) $k ) ), 0, 40 );
	};
	$names = function ( array $a ) use ( $clean ) {
		$n = array_values( array_unique( array_filter( array_map( $clean, array_keys( $a ) ), 'strlen' ) ) );
		sort( $n );
		return array_slice( $n, 0, 12 );
	};
	return array(
		'method' => substr( preg_replace( '/[^A-Z]/', '', strtoupper( (string) $method ) ), 0, 8 ),
		'action' => $clean( $action ),
		'get'    => $names( $get ),
		'post'   => $names( $post ),
	);
}

/** Adds a shape to the list (newest last, no duplicates, at most SEEN_MAX). Returns the list, or null when unchanged. */
function remember( array $seen, array $shape, $now ) {
	$sig = md5( wp_json_encode( $shape ) );
	foreach ( $seen as $s ) {
		if ( ( $s['sig'] ?? '' ) === $sig ) {
			return null;
		}
	}
	$seen[] = array( 'sig' => $sig, 'at' => gmdate( 'c', (int) $now ), 'shape' => $shape );
	return array_slice( $seen, -SEEN_MAX );
}

/** True when the lock refuses; false when it only observes. */
function enforcing() {
	return 'observe' !== MODE;
}

/** Second layer: a sign-in that carries a password is refused. An empty one is left to whoever asked. */
function password_gate( $user, $password ) {
	if ( ! enforcing() || ! is_string( $password ) || '' === $password ) {
		return $user;
	}
	return new \WP_Error( 'ph_login_locked', '<strong>Error:</strong> Password sign-in is switched off on this site.' );
}

/** The 403 page shown in place of the password form. $interim: inside the session-expired window. */
function page_html( $sso_url, $home_url, $interim ) {
	$lead = $interim
		? 'Your session has ended. Sign in again in a new tab, then come back to this one.'
		: 'This site does not accept a WordPress username and password.';
	return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
		. '<meta name="robots" content="noindex,nofollow"><title>Sign in</title><style>'
		. 'body{margin:0;background:#fff;color:#333;font-family:Roboto,"Helvetica Neue",Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5}'
		. 'main{max-width:360px;margin:12vh auto 0;padding:24px;border:1px solid #d9d9d9;border-radius:8px}'
		. 'h1{margin:0 0 8px;font-size:20px;font-weight:700}p{margin:0 0 16px}'
		. '.b{display:inline-block;height:32px;line-height:32px;padding:0 15px;border-radius:6px;background:#169bc2;color:#fff;text-decoration:none}'
		. '.b:hover,.b:focus{background:#38b0cf}.s{margin:16px 0 0;font-size:13px}.s a{color:#169bc2}'
		. '</style></head><body><main><h1>Sign in</h1><p>' . esc_html( $lead ) . '</p>'
		. '<a class="b" href="' . esc_url( $sso_url ) . '"' . ( $interim ? ' target="_blank" rel="noopener"' : '' ) . '>Sign in with Elementor</a>'
		. ( $interim ? '' : '<p class="s"><a href="' . esc_url( $home_url ) . '">Back to the site</a></p>' )
		. '</main></body></html>';
}

/* ---------- WordPress wiring ---------- */

/** Sends a 403 and stops. */
function stop( $body ) {
	if ( ! headers_sent() ) {
		status_header( 403 );
		nocache_headers();
		header( 'Content-Type: text/html; charset=utf-8' );
		header( 'X-Robots-Tag: noindex, nofollow' );
	}
	echo $body; // phpcs:ignore WordPress.Security.EscapeOutput -- built and escaped in page_html()
	exit;
}

/* XML-RPC: refused before any method runs. xmlrpc.php defines XMLRPC_REQUEST before WordPress loads. */
if ( enforcing() ) {
	if ( defined( 'XMLRPC_REQUEST' ) && XMLRPC_REQUEST ) {
		stop( 'XML-RPC is switched off on this site.' );
	}
	add_filter( 'xmlrpc_enabled', '__return_false' );
	add_filter( 'xmlrpc_methods', '__return_empty_array' );
	add_filter( 'wp_headers', function ( $h ) {
		if ( is_array( $h ) ) {
			unset( $h['X-Pingback'] );
		}
		return $h;
	} );
	remove_action( 'wp_head', 'rsd_link' );
}

add_action( 'login_init', function () {
	$method = (string) ( $_SERVER['REQUEST_METHOD'] ?? 'GET' );
	$action = (string) ( $_REQUEST['action'] ?? '' ); // phpcs:ignore WordPress.Security.NonceVerification
	$get    = is_array( $_GET ) ? $_GET : array();    // phpcs:ignore WordPress.Security.NonceVerification
	$post   = is_array( $_POST ) ? $_POST : array();  // phpcs:ignore WordPress.Security.NonceVerification
	$d      = decide( $method, $action, $get, $post );
	if ( 'allow' === $d ) {
		return;
	}
	if ( 'unknown' === $d || ! enforcing() ) {
		if ( 'page' !== $d ) {
			$seen = get_option( SEEN_OPT, array() );
			$next = remember( is_array( $seen ) ? $seen : array(), shape( $method, $action, $get, $post ) + array( 'decision' => $d ), time() );
			if ( null !== $next ) {
				update_option( SEEN_OPT, $next, false );
			}
		}
		return;
	}
	if ( 'refuse' === $d ) {
		stop( 'Password sign-in is switched off on this site.' );
	}
	stop( page_html( home_url( SSO_PATH ), home_url( '/' ), isset( $get['interim-login'] ) ) );
}, 99 ); // late: a handler of the hosting platform's own, if it has one on this hook, runs first

add_filter( 'authenticate', function ( $user, $username = '', $password = '' ) {
	return password_gate( $user, $password );
}, 100, 3 );

/* Admin-only status: the mode, and the shapes of requests that were let through unrecognised. */
add_action( 'rest_api_init', function () {
	register_rest_route( 'ph-site/v1', '/login-lock/status', array(
		'methods'             => 'GET',
		'permission_callback' => function () {
			return current_user_can( 'manage_options' );
		},
		'callback'            => function () {
			$seen = get_option( SEEN_OPT, array() );
			return array(
				'version'      => VER,
				'mode'         => MODE,
				'xmlrpcClosed' => enforcing(),
				'seen'         => array_map( function ( $s ) {
					return array( 'at' => $s['at'] ?? '', 'shape' => $s['shape'] ?? array() );
				}, is_array( $seen ) ? $seen : array() ),
			);
		},
	) );
} );
