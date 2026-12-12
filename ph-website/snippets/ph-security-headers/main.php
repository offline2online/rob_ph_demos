<?php
/**
 * PH Security Headers: the site-wide security response headers for personalisationhub.com (12 Dec 2026, passive
 * security review fix 6 of 7).
 *
 * On every front-end page and the login page it adds:
 *   Content-Security-Policy    frame-ancestors only (enforced): who may frame the site. A full enforced CSP comes later;
 *                              the host's existing Content-Security-Policy-Report-Only header is left as it is.
 *   X-Content-Type-Options     nosniff
 *   Referrer-Policy            strict-origin-when-cross-origin
 *   Permissions-Policy         camera, microphone, geolocation, payment and USB off (nothing on the site uses them;
 *                              fullscreen and autoplay keep their defaults so the walkthroughs and videos still work)
 *   Strict-Transport-Security  max-age one year. No includeSubDomains or preload until every subdomain is confirmed
 *                              on HTTPS (set HSTS_SUBDOMAINS then).
 * A header a route already set is never replaced: the walkthrough page (its own CSP and X-Frame-Options), the help API
 * proxy (frame-ancestors 'none') and the markdown twins keep theirs. X-Frame-Options is not sent site-wide, because it
 * cannot express the frame-ancestors allow-list. wp-admin, REST, AJAX, cron and WP-CLI are untouched.
 * Filter `ph_security_headers` (array name => value; a value of '' drops that header) to adjust without a release.
 */

namespace AngieSnippets\PhSecurityHeaders___ID__;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VER = '1.0.0';

/**
 * Who may frame personalisationhub.com. The same list as the host's Report-Only policy on 12 Dec 2026, now enforced.
 * The Offline2Online and Optus entries are kept until the site owner confirms they are no longer needed; removing one
 * is a one-line change here (and in the Cloudflare fallback rule in ph-website/README.md, if that is in use).
 */
const FRAME_ANCESTORS = [ "'self'", 'https://*.personalisationhub.com', 'https://*.offline2online.com', 'https://*.optus.com.au' ];

const HSTS_MAX_AGE    = 31536000; // one year
const HSTS_SUBDOMAINS = false;    // true only once every personalisationhub.com subdomain is confirmed on HTTPS

/** The headers this snippet sends, name => value. Pure. */
function headers() {
	return [
		'Content-Security-Policy'   => 'frame-ancestors ' . implode( ' ', FRAME_ANCESTORS ),
		'X-Content-Type-Options'    => 'nosniff',
		'Referrer-Policy'           => 'strict-origin-when-cross-origin',
		'Permissions-Policy'        => 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
		'Strict-Transport-Security' => 'max-age=' . HSTS_MAX_AGE . ( HSTS_SUBDOMAINS ? '; includeSubDomains' : '' ),
	];
}

/** Lower-case names of the headers already queued for this response. Pure. */
function sent_names( array $list ) {
	$names = [];
	foreach ( $list as $line ) {
		$p = strpos( (string) $line, ':' );
		if ( false !== $p ) {
			$names[ strtolower( trim( substr( $line, 0, $p ) ) ) ] = true;
		}
	}
	return $names;
}

/** The headers to add given those already queued: a header a route set wins. Pure. */
function to_send( array $want, array $already ) {
	$have = sent_names( $already );
	$out  = [];
	foreach ( $want as $name => $value ) {
		if ( '' === (string) $value || isset( $have[ strtolower( $name ) ] ) ) {
			continue;
		}
		$out[ $name ] = (string) $value;
	}
	return $out;
}

/** Whether this request is one the headers apply to: front-end pages and the login page, never admin, REST, AJAX, cron or CLI. */
function applies() {
	if ( ( defined( 'WP_CLI' ) && WP_CLI ) || ( defined( 'DOING_CRON' ) && DOING_CRON ) || ( defined( 'DOING_AJAX' ) && DOING_AJAX ) ) {
		return false;
	}
	if ( defined( 'REST_REQUEST' ) && REST_REQUEST ) {
		return false;
	}
	return ! is_admin();
}

function send() {
	if ( headers_sent() || ! applies() ) {
		return;
	}
	$want = apply_filters( 'ph_security_headers', headers() );
	foreach ( to_send( is_array( $want ) ? $want : headers(), headers_list() ) as $name => $value ) {
		header( $name . ': ' . $value );
	}
}

// send_headers runs for every front-end page before template_redirect, so a route that sets its own header later
// (the walkthrough page at template_redirect) replaces ours, and one that set it earlier is skipped by to_send().
add_action( 'send_headers', __NAMESPACE__ . '\\send', 99 );
add_action( 'login_init', __NAMESPACE__ . '\\send', 1 );
