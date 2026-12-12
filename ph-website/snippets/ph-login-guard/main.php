<?php
/**
 * PH Login Guard: keeps bots off the personalisationhub.com sign-in form (/wp-login.php).
 *
 *   - Cloudflare Turnstile on the login form, checked on the server before the password is accepted. A missing or
 *     invalid token is refused. With no keys set the widget is off and the form works as before, so a missing key can
 *     never lock an admin out. If Cloudflare's siteverify cannot be reached (network error, timeout, 5xx) the sign-in
 *     goes ahead and the miss is logged: the throttle below, Kadence Security and two-factor sign-in still stand.
 *   - A per-address throttle on the same form: MAX_FAILS failed sign-ins within WINDOW seconds block that address for
 *     BLOCK seconds. Per address only, never per username, so nobody can lock a real admin out by guessing at their name.
 *
 * Only the wp-login.php login POST (log + pwd, action login) is touched. Application passwords (the ph-mcp WordPress MCP,
 * REST and XML-RPC) never run wp-login.php, so they are not checked or counted. Lost password, post password, logout
 * and a two-factor second step post no log/pwd pair and are left alone (a Turnstile token is single-use).
 * Behind Cloudflare, REMOTE_ADDR is the real client address (SECURITY-GATE.md, R-2); no forwarded header is trusted.
 * The address is kept only as a hash in a short-lived transient.
 */

namespace AngieSnippets\PhLoginGuard___ID__;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VER        = '1.0.0';
const MAX_FAILS  = 5;
const WINDOW     = 900;  // 15 minutes
const BLOCK      = 900;  // 15 minutes
const TIMEOUT    = 4;    // seconds for siteverify
const API_JS     = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const SITE_OPT   = 'ph_login_guard_site_key';
const SECRET_OPT = 'ph_login_guard_secret';

/* ---------- pure helpers (unit-tested) ---------- */

/** The Turnstile site key: wp-config.php constant first, then the option. */
function site_key() {
	return defined( 'PH_TURNSTILE_SITE_KEY' ) ? trim( (string) PH_TURNSTILE_SITE_KEY ) : trim( (string) get_option( SITE_OPT, '' ) );
}

/** The Turnstile secret: wp-config.php constant first, then the option. */
function secret() {
	return defined( 'PH_TURNSTILE_SECRET' ) ? trim( (string) PH_TURNSTILE_SECRET ) : trim( (string) get_option( SECRET_OPT, '' ) );
}

/** Turnstile is on only when both keys are set. */
function turnstile_on() {
	return '' !== site_key() && '' !== secret();
}

/**
 * True only for the wp-login.php sign-in POST: login_init has run, the method is POST, the action is login (or none)
 * and both log and pwd were sent. Everything else (REST, XML-RPC, application passwords, lost password, logout, a
 * two-factor step) is false.
 */
function is_login_form_post( $login_init, array $server, array $get, array $post ) {
	if ( ! $login_init || 'POST' !== strtoupper( (string) ( $server['REQUEST_METHOD'] ?? '' ) ) ) {
		return false;
	}
	$action = (string) ( $get['action'] ?? $post['action'] ?? 'login' );
	if ( '' !== $action && 'login' !== $action ) {
		return false;
	}
	return isset( $post['log'], $post['pwd'] );
}

/** The client address, from REMOTE_ADDR only. */
function client_ip( array $server ) {
	$ip = (string) ( $server['REMOTE_ADDR'] ?? '' );
	return filter_var( $ip, FILTER_VALIDATE_IP ) ? $ip : '';
}

/** The transient key for an address: a hash, never the address itself. */
function throttle_key( $ip ) {
	return 'ph_lg_' . substr( hash( 'sha256', 'ph-login-guard|' . $ip ), 0, 32 );
}

/** Seconds left on this address's block, 0 when it is not blocked. */
function blocked_for( $ip, $now ) {
	if ( '' === $ip ) {
		return 0;
	}
	$s = get_transient( throttle_key( $ip ) );
	$until = is_array( $s ) ? (int) ( $s['until'] ?? 0 ) : 0;
	return $until > $now ? $until - $now : 0;
}

/** Counts one failed sign-in; the MAX_FAILS-th within WINDOW starts a BLOCK. Failures while blocked do not extend it. Returns the state. */
function record_failure( $ip, $now ) {
	if ( '' === $ip ) {
		return null;
	}
	$k = throttle_key( $ip );
	$s = get_transient( $k );
	$s = is_array( $s ) ? $s : array( 'fails' => array(), 'until' => 0 );
	if ( (int) $s['until'] > $now ) {
		return $s;
	}
	$fails   = array_values( array_filter( (array) $s['fails'], function ( $t ) use ( $now ) { return (int) $t > $now - WINDOW; } ) );
	$fails[] = $now;
	$s       = array( 'fails' => $fails, 'until' => 0 );
	if ( count( $fails ) >= MAX_FAILS ) {
		$s = array( 'fails' => array(), 'until' => $now + BLOCK );
	}
	set_transient( $k, $s, max( WINDOW, BLOCK ) );
	return $s;
}

/** A successful sign-in clears the address's count. */
function clear_failures( $ip ) {
	if ( '' !== $ip ) {
		delete_transient( throttle_key( $ip ) );
	}
}

/**
 * Checks a Turnstile token with Cloudflare. Returns 'ok', 'fail' (missing, invalid, expired or reused token) or
 * 'unreachable' (network error, timeout or 5xx). $post is wp_remote_post or a stand-in.
 */
function verify_token( $token, $secret, $ip, callable $post ) {
	$token = is_string( $token ) ? trim( $token ) : '';
	if ( '' === $token || strlen( $token ) > 2048 ) {
		return 'fail';
	}
	$body = array( 'secret' => $secret, 'response' => $token );
	if ( '' !== $ip ) {
		$body['remoteip'] = $ip;
	}
	$res = $post( VERIFY_URL, array( 'timeout' => TIMEOUT, 'redirection' => 0, 'body' => $body ) );
	if ( is_wp_error( $res ) || ! is_array( $res ) ) {
		return 'unreachable';
	}
	$code = (int) ( $res['response']['code'] ?? 0 );
	if ( $code >= 500 || 0 === $code ) {
		return 'unreachable';
	}
	$j = json_decode( (string) ( $res['body'] ?? '' ), true );
	return ( 200 === $code && is_array( $j ) && true === ( $j['success'] ?? null ) ) ? 'ok' : 'fail';
}

/**
 * The guard, run on `authenticate` after WordPress has checked the password (priority 99, so its answer is final).
 * Returns $user unchanged, or a WP_Error. $ctx: login_init, server, get, post, now, http (callable).
 */
function guard( $user, array $ctx ) {
	if ( ! is_login_form_post( ! empty( $ctx['login_init'] ), $ctx['server'], $ctx['get'], $ctx['post'] ) ) {
		return $user;
	}
	$ip   = client_ip( $ctx['server'] );
	$left = blocked_for( $ip, (int) $ctx['now'] );
	if ( $left > 0 ) {
		return new \WP_Error( 'ph_login_blocked', sprintf( '<strong>Error:</strong> Too many failed sign-in attempts. Try again in %d minutes.', (int) ceil( $left / 60 ) ) );
	}
	if ( ! turnstile_on() ) {
		return $user;
	}
	$r = verify_token( $ctx['post']['cf-turnstile-response'] ?? '', secret(), $ip, $ctx['http'] );
	if ( 'fail' === $r ) {
		return new \WP_Error( 'ph_login_challenge', '<strong>Error:</strong> Please complete the security check and try again.' );
	}
	if ( 'unreachable' === $r ) {
		error_log( 'PH Login Guard: Turnstile siteverify unreachable; sign-in allowed without the check.' );
	}
	return $user;
}

/** The widget's markup for the login form. */
function widget_html( $key ) {
	return '<div class="cf-turnstile ph-login-guard" data-sitekey="' . esc_attr( $key ) . '" data-theme="light" data-size="flexible" data-action="wp-login"></div>';
}

/* ---------- WordPress wiring ---------- */

add_action( 'login_enqueue_scripts', function () {
	if ( turnstile_on() ) {
		wp_enqueue_script( 'ph-login-guard-turnstile', API_JS, array(), null, array( 'strategy' => 'defer' ) );
		wp_add_inline_style( 'login', '.login form .ph-login-guard{margin:0 0 16px;min-height:65px}' );
	}
} );

add_action( 'login_form', function () {
	if ( turnstile_on() ) {
		echo widget_html( site_key() ); // phpcs:ignore WordPress.Security.EscapeOutput -- escaped in widget_html()
	}
} );

add_filter( 'authenticate', function ( $user ) {
	return guard( $user, array(
		'login_init' => did_action( 'login_init' ) > 0,
		'server'     => $_SERVER,
		'get'        => $_GET,  // phpcs:ignore WordPress.Security.NonceVerification
		'post'       => $_POST, // phpcs:ignore WordPress.Security.NonceVerification
		'now'        => time(),
		'http'       => 'wp_remote_post',
	) );
}, 99 );

add_action( 'wp_login_failed', function () {
	if ( is_login_form_post( did_action( 'login_init' ) > 0, $_SERVER, $_GET, $_POST ) ) { // phpcs:ignore WordPress.Security.NonceVerification
		record_failure( client_ip( $_SERVER ), time() );
	}
} );

add_action( 'wp_login', function () {
	if ( did_action( 'login_init' ) ) {
		clear_failures( client_ip( $_SERVER ) );
	}
} );

/* Settings -> General: the two Turnstile keys (manage_options only). The secret is never echoed back. */

/** Blank input keeps the stored value; a value replaces it. */
function key_sanitize_for( $opt ) {
	return function ( $v ) use ( $opt ) {
		$v = is_string( $v ) ? trim( sanitize_text_field( $v ) ) : '';
		return '' === $v ? (string) get_option( $opt, '' ) : substr( $v, 0, 200 );
	};
}

function secret_state() {
	if ( defined( 'PH_TURNSTILE_SECRET' ) && '' !== PH_TURNSTILE_SECRET ) {
		return 'set (wp-config.php)';
	}
	return '' !== (string) get_option( SECRET_OPT, '' ) ? 'set' : 'not set';
}

add_action( 'admin_init', function () {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	register_setting( 'general', SITE_OPT, array( 'type' => 'string', 'sanitize_callback' => key_sanitize_for( SITE_OPT ), 'default' => '', 'show_in_rest' => false ) );
	register_setting( 'general', SECRET_OPT, array( 'type' => 'string', 'sanitize_callback' => key_sanitize_for( SECRET_OPT ), 'default' => '', 'show_in_rest' => false ) );
	add_settings_field( SITE_OPT, 'Sign-in Turnstile site key', function () {
		echo '<input type="text" name="' . esc_attr( SITE_OPT ) . '" id="' . esc_attr( SITE_OPT ) . '" value="' . esc_attr( (string) get_option( SITE_OPT, '' ) ) . '" class="regular-text" autocomplete="off" />';
	}, 'general' );
	add_settings_field( SECRET_OPT, 'Sign-in Turnstile secret key', function () {
		echo '<input type="password" name="' . esc_attr( SECRET_OPT ) . '" id="' . esc_attr( SECRET_OPT ) . '" value="" class="regular-text" autocomplete="new-password" />';
		echo '<p class="description">Currently: <strong>' . esc_html( secret_state() ) . '</strong>. The security check shows on the sign-in page once both keys are set. Leave blank to keep the current secret.</p>';
	}, 'general' );
} );
