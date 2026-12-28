<?php
/**
 * PH Quiet Versions: personalisationhub.com stops advertising what it runs (passive security review, 12 Dec 2026, fix 7 of 7).
 *
 *  - /readme.html and /license.txt (the stock WordPress files in the web root) are deleted, so both answer 404. They are
 *    static files the web server sends without running PHP, so no hook can refuse the request; deleting them works on
 *    any host (an .htaccess rule would do nothing on nginx). Core updates put them back, so the check runs again after
 *    every core update, at most hourly on any request, and daily from wp-cron.
 *  - The WordPress generator (<meta name="generator">, the <generator> element of every feed, the OPML comment) is removed.
 *  - Every <meta name="generator"> printed in <head> (Elementor's "Elementor x.y.z; features: …", Site Kit's, any other
 *    plugin's) is stripped by buffering wp_head, so it does not depend on which Elementor class prints the tag.
 *  - Asset URLs whose ?ver= is the WordPress, Elementor or Elementor Pro version carry a short site-salted hash of that
 *    version instead, and so does elementorFrontendConfig.version: caches still bust on every update, the number is gone.
 * Admin-only REST: GET /wp-json/ph-site/v1/quiet-versions (state), POST (delete the files now).
 */

namespace AngieSnippets\PhQuietVersions___ID__;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VER       = '1.0.0';
const FILES     = [ 'readme.html', 'license.txt' ];
const STATE_OPT = 'ph_quiet_versions_state';
const THROTTLE  = 'ph_quiet_versions_checked';
const CRON      = 'ph_quiet_versions_daily';

/* ---------- pure helpers (unit-tested) ---------- */

/** Removes every <meta name="generator" …> tag (either quote style, any attribute order) and the whitespace after it. */
function strip_generators( $html ) {
	return (string) preg_replace( '#<meta\b(?=[^>]*\bname\s*=\s*(["\']?)generator\1[\s/>])[^>]*>[ \t]*\r?\n?#i', '', (string) $html );
}

/** The version numbers to hide: WordPress, Elementor, Elementor Pro (whichever are defined). */
function hidden_versions() {
	$v = [ (string) get_bloginfo( 'version' ) ];
	foreach ( [ 'ELEMENTOR_VERSION', 'ELEMENTOR_PRO_VERSION' ] as $c ) {
		if ( defined( $c ) ) {
			$v[] = (string) constant( $c );
		}
	}
	return array_values( array_unique( array_filter( $v, 'strlen' ) ) );
}

/** A stable stand-in for a version: changes when the version changes (so caches still bust), reveals nothing. */
function mask( $ver ) {
	$salt = defined( 'NONCE_SALT' ) ? NONCE_SALT : ( defined( 'AUTH_KEY' ) ? AUTH_KEY : 'ph' );
	return substr( md5( 'ph-quiet|' . $salt . '|' . $ver ), 0, 10 );
}

/** Replaces ?ver=<a hidden version> in an asset URL with mask(); any other ver (a plugin's own, a file timestamp) is kept. */
function clean_src( $src, array $hidden ) {
	if ( ! is_string( $src ) || false === strpos( $src, 'ver=' ) ) {
		return $src;
	}
	return (string) preg_replace_callback(
		'~([?&](?:#038;)?ver=)([^&#"\']+)~',
		function ( $m ) use ( $hidden ) {
			return in_array( rawurldecode( $m[2] ), $hidden, true ) ? $m[1] . mask( rawurldecode( $m[2] ) ) : $m[0];
		},
		$src
	);
}

/** Deletes the stock files that exist under $root. Returns [file => 'absent'|'deleted'|'failed']. */
function remove_files( $root ) {
	$out = [];
	foreach ( FILES as $f ) {
		$p = rtrim( $root, '/\\' ) . '/' . $f;
		if ( ! file_exists( $p ) ) {
			$out[ $f ] = 'absent';
			continue;
		}
		wp_delete_file( $p );
		clearstatcache( true, $p );
		$out[ $f ] = file_exists( $p ) ? 'failed' : 'deleted';
	}
	return $out;
}

function run_check() {
	$r = remove_files( ABSPATH );
	update_option( STATE_OPT, [ 'at' => time(), 'files' => $r, 'ver' => VER ], false );
	set_transient( THROTTLE, 1, HOUR_IN_SECONDS );
	return $r;
}

/* ---------- WordPress generator: head, feeds, OPML ---------- */

remove_action( 'wp_head', 'wp_generator' );
foreach ( [ 'rss2_head', 'commentsrss2_head', 'rss_head', 'rdf_header', 'atom_head', 'comments_atom_head', 'opml_head', 'app_head' ] as $h ) {
	remove_action( $h, 'the_generator' );
}
add_filter( 'the_generator', '__return_empty_string', 99 );

/* ---------- every other <meta name="generator"> in <head> (Elementor, Site Kit, …) ---------- */

add_action( 'wp_head', function () {
	$GLOBALS['ph_quiet_versions_ob'] = ob_start();
}, PHP_INT_MIN );
add_action( 'wp_head', function () {
	if ( ! empty( $GLOBALS['ph_quiet_versions_ob'] ) ) {
		$GLOBALS['ph_quiet_versions_ob'] = false;
		echo strip_generators( ob_get_clean() ); // phpcs:ignore WordPress.Security.EscapeOutput -- the page's own head, unchanged except for removed tags
	}
}, PHP_INT_MAX );

/* ---------- version numbers in asset URLs and Elementor's front-end config ---------- */

foreach ( [ 'style_loader_src', 'script_loader_src' ] as $f ) {
	add_filter( $f, function ( $src ) {
		return clean_src( $src, hidden_versions() );
	}, 99 );
}
add_filter( 'elementor/frontend/localize_settings', function ( $s ) {
	if ( is_array( $s ) && isset( $s['version'] ) && in_array( (string) $s['version'], hidden_versions(), true ) ) {
		$s['version'] = mask( (string) $s['version'] );
	}
	return $s;
}, 99 );

/* ---------- readme.html and license.txt ---------- */

add_action( 'init', function () {
	if ( ! get_transient( THROTTLE ) ) {
		run_check();
	}
}, 20 );
add_action( '_core_updated_successfully', function () {
	run_check();
} );
add_action( 'upgrader_process_complete', function ( $upgrader, $extra = [] ) {
	if ( is_array( $extra ) && isset( $extra['type'] ) && 'core' === $extra['type'] ) {
		run_check();
	}
}, 99, 2 );
add_action( CRON, __NAMESPACE__ . '\\run_check' );
add_action( 'init', function () {
	if ( ! wp_next_scheduled( CRON ) ) {
		wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', CRON );
	}
}, 21 );

add_action( 'rest_api_init', function () {
	$admin = function () {
		return current_user_can( 'manage_options' );
	};
	register_rest_route( 'ph-site/v1', '/quiet-versions', [
		[
			'methods'             => 'GET',
			'permission_callback' => $admin,
			'callback'            => function () {
				$now = [];
				foreach ( FILES as $f ) {
					$now[ $f ] = file_exists( ABSPATH . $f ) ? 'present' : 'absent';
				}
				return rest_ensure_response( [ 'ver' => VER, 'files' => $now, 'last' => get_option( STATE_OPT, null ) ] );
			},
		],
		[
			'methods'             => 'POST',
			'permission_callback' => $admin,
			'callback'            => function () {
				return rest_ensure_response( [ 'ver' => VER, 'files' => run_check() ] );
			},
		],
	] );
} );
