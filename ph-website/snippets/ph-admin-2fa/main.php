<?php
/**
 * PH Admin 2FA: every administrator on personalisationhub.com must use two-factor sign-in (an authenticator app).
 *
 * The second factor itself comes from the free WordPress.org "Two Factor" plugin (slug `two-factor`), installed by a
 * person in wp-admin: a snippet can't install a plugin and the site's WordPress MCP can't either. Once that plugin is
 * active, it asks every enrolled user for a code after the password and refuses a wrong one. This snippet makes
 * enrolment compulsory for anyone who can manage the site (`manage_options`, or a network super admin):
 *   - an administrator who has not set up two-factor sign-in is sent to their own profile (Two-Factor Options) on
 *     every wp-admin screen until they do; the profile screen says why;
 *   - AJAX, REST, cron, WP-CLI and XML-RPC are never redirected, so the ph-mcp agent user (an application password,
 *     which Two Factor accepts for API requests) and the profile's own setup calls keep working;
 *   - if the Two Factor plugin is missing or inactive nothing is enforced (no lock-out) and every administrator sees a
 *     red notice saying two-factor sign-in is not being enforced.
 * Admin-only REST (read-only): GET /wp-json/ph-site/v1/admin-2fa/status lists who must enrol and who has.
 * Break glass: deactivate this snippet (ph-mcp is not affected by two-factor sign-in).
 */

namespace AngieSnippets\PhAdmin2fa___ID__;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VER = '1.0.0';

/** Pages an administrator who hasn't enrolled may still open: their own profile, where Two Factor's setup lives. */
const ALLOWED_PAGES = [ 'profile.php' ];

/** The Two Factor plugin is active and exposes the check this snippet relies on. */
function plugin_ready() {
	return class_exists( '\Two_Factor_Core' ) && method_exists( '\Two_Factor_Core', 'is_user_using_two_factor' );
}

/** Whether this user must use two-factor sign-in: anyone who can manage the site. */
function must_enrol( $user ) {
	if ( ! $user || empty( $user->ID ) ) {
		return false;
	}
	if ( function_exists( 'is_multisite' ) && is_multisite() && is_super_admin( $user->ID ) ) {
		return true;
	}
	return user_can( $user, 'manage_options' );
}

/** Whether the user has a two-factor method set up, asked of the plugin itself (never its user meta). */
function is_enrolled( $user_id ) {
	return plugin_ready() && (bool) \Two_Factor_Core::is_user_using_two_factor( $user_id );
}

/**
 * Requests that are never redirected. $ctx: ajax, rest, cron, cli, xmlrpc (booleans), page (the wp-admin file name,
 * e.g. "profile.php"), editing_self (user-edit.php for one's own account).
 */
function is_exempt( array $ctx ) {
	foreach ( [ 'ajax', 'rest', 'cron', 'cli', 'xmlrpc' ] as $k ) {
		if ( ! empty( $ctx[ $k ] ) ) {
			return true;
		}
	}
	$page = isset( $ctx['page'] ) ? (string) $ctx['page'] : '';
	if ( in_array( $page, ALLOWED_PAGES, true ) ) {
		return true;
	}
	return 'user-edit.php' === $page && ! empty( $ctx['editing_self'] );
}

/**
 * What to do on a wp-admin request: "skip" (nothing), "warn" (plugin missing: notice, no enforcement) or "redirect"
 * (send the administrator to their profile to enrol). $s: must_enrol, plugin_ready, enrolled, exempt (booleans).
 */
function decide( array $s ) {
	if ( empty( $s['must_enrol'] ) ) {
		return 'skip';
	}
	if ( empty( $s['plugin_ready'] ) ) {
		return 'warn';
	}
	if ( ! empty( $s['enrolled'] ) || ! empty( $s['exempt'] ) ) {
		return 'skip';
	}
	return 'redirect';
}

/** Where an administrator who hasn't enrolled is sent: the Two-Factor Options section of their own profile. */
function setup_url() {
	return admin_url( 'profile.php' ) . '#two-factor-options';
}

function request_context() {
	global $pagenow;
	$page = isset( $pagenow ) ? (string) $pagenow : '';
	$uid  = isset( $_GET['user_id'] ) ? (int) $_GET['user_id'] : 0; // phpcs:ignore WordPress.Security.NonceVerification
	return [
		'ajax'         => function_exists( 'wp_doing_ajax' ) && wp_doing_ajax(),
		'rest'         => defined( 'REST_REQUEST' ) && REST_REQUEST,
		'cron'         => function_exists( 'wp_doing_cron' ) && wp_doing_cron(),
		'cli'          => defined( 'WP_CLI' ) && WP_CLI,
		'xmlrpc'       => defined( 'XMLRPC_REQUEST' ) && XMLRPC_REQUEST,
		'page'         => $page,
		'editing_self' => 'user-edit.php' === $page && $uid === (int) get_current_user_id(),
	];
}

function state_for( $user, array $ctx ) {
	$ready = plugin_ready();
	return [
		'must_enrol'   => must_enrol( $user ),
		'plugin_ready' => $ready,
		'enrolled'     => $ready && $user && ! empty( $user->ID ) ? is_enrolled( $user->ID ) : false,
		'exempt'       => is_exempt( $ctx ),
	];
}

/** Notice copy, by situation. Plain wp-admin notices, in WordPress's own markup. */
function notice_html( $kind ) {
	if ( 'warn' === $kind ) {
		return '<div class="notice notice-error"><p><strong>Two-factor sign-in is not being enforced.</strong> '
			. 'Install and activate the Two Factor plugin (Plugins &rarr; Add New, search &ldquo;Two Factor&rdquo;) so every administrator must enter an authenticator code when signing in.</p></div>';
	}
	if ( 'enrol' === $kind ) {
		return '<div class="notice notice-warning"><p><strong>Set up two-factor sign-in to continue.</strong> '
			. 'Every administrator must use an authenticator app. Under Two-Factor Options below, turn on Authenticator App, scan the code, enter the 6-digit code to confirm, then save your backup codes somewhere safe. The rest of wp-admin opens once this is done.</p></div>';
	}
	return '';
}

/* Enforce on every wp-admin screen. */
add_action( 'admin_init', function () {
	$user = wp_get_current_user();
	$ctx  = request_context();
	if ( 'redirect' === decide( state_for( $user, $ctx ) ) ) {
		wp_safe_redirect( setup_url() );
		exit;
	}
} );

/* After sign-in, an administrator who hasn't enrolled lands on their profile rather than the dashboard. */
add_filter( 'login_redirect', function ( $to, $requested, $user ) {
	if ( $user instanceof \WP_User && 'redirect' === decide( state_for( $user, [ 'page' => '' ] ) ) ) {
		return setup_url();
	}
	return $to;
}, 99, 3 );

add_action( 'admin_notices', function () {
	$user = wp_get_current_user();
	$s    = state_for( $user, [ 'page' => '' ] );
	$d    = decide( $s );
	if ( 'warn' === $d ) {
		echo notice_html( 'warn' ); // phpcs:ignore WordPress.Security.EscapeOutput -- fixed copy
		return;
	}
	global $pagenow;
	if ( 'redirect' === $d && in_array( (string) $pagenow, [ 'profile.php', 'user-edit.php' ], true ) ) {
		echo notice_html( 'enrol' ); // phpcs:ignore WordPress.Security.EscapeOutput -- fixed copy
	}
} );

/** Who must enrol and who has, for the deploy check. No email addresses. */
function status_report() {
	$ready = plugin_ready();
	$rows  = [];
	foreach ( get_users( [ 'fields' => 'all' ] ) as $u ) {
		if ( ! must_enrol( $u ) ) {
			continue;
		}
		$rows[] = [
			'id'       => (int) $u->ID,
			'login'    => (string) $u->user_login,
			'enrolled' => $ready ? is_enrolled( $u->ID ) : false,
		];
	}
	$missing = count( array_filter( $rows, function ( $r ) {
		return ! $r['enrolled'];
	} ) );
	return [
		'version'      => VER,
		'pluginActive' => $ready,
		'enforced'     => $ready,
		'admins'       => $rows,
		'notEnrolled'  => $missing,
	];
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'ph-site/v1', '/admin-2fa/status', [
		'methods'             => 'GET',
		'permission_callback' => function () {
			return current_user_can( 'list_users' );
		},
		'callback'            => function () {
			return rest_ensure_response( status_report() );
		},
	] );
} );
