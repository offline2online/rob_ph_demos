<?php
/**
 * PH User Privacy: personalisationhub.com does not hand its usernames to anonymous visitors
 * (passive security review of 12 Dec 2026, fix 2 of 7).
 *
 * For a signed-out request only (signed-in users, including ph-mcp over its application password and the block
 * editor, see WordPress unchanged):
 *   - REST: /wp/v2/users and /wp/v2/users/<id> answer 401, including through ?rest_route=, _embed and batch requests
 *     (rest_request_before_callbacks, which every dispatch path runs, after authentication). Every other
 *     route (ph-agent/v1, ph-help/v1, ph-site/v1, the WordPress MCP adapter) is untouched. A snippet rather than Kadence
 *     Security's REST "restricted access" setting: versioned and tested here, and that setting's reach over the public
 *     routes is unverified, so it was avoided.
 *   - Author archives: ?author=N, ?author_name=x and /author/<slug>/ are a plain 404, never a redirect to
 *     /author/<nicename>/ (redirect_canonical is removed for that request).
 * For everyone:
 *   - author links (bylines, oEmbed author_url, feeds) point at /blog/, so no href carries a nicename (the same HTML
 *     for every visitor, so a page cache can't serve one audience's markup to another);
 *   - the users sitemap (wp-sitemap-users-1.xml) is not published;
 *   - an author name that is really a login or nicename is shown as the first and last name, else "Personalisation Hub"
 *     (feeds, bylines and the oEmbed author_name). A backstop: each account should also get a real display name;
 *   - comment-author-<nicename> classes are removed.
 */

namespace AngieSnippets\PhUserPrivacy___ID__;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VER      = '1.0.0';
const FALLBACK = 'Personalisation Hub';
const BLOG     = '/blog/';

/* ---------- pure rules (unit-tested) ---------- */

/** True for the core users routes: /wp/v2/users, /wp/v2/users/<anything>. WordPress matches routes case-insensitively, so this does too. */
function is_users_route( $route ) {
	return (bool) preg_match( '#^/+wp/v2/users(?:/|$)#i', (string) $route );
}

/** True when the query asks for an author archive: ?author=, ?author_name= or /author/<slug>/. */
function is_author_query( array $get, $path, $is_author ) {
	if ( $is_author || isset( $get['author'] ) || isset( $get['author_name'] ) ) {
		return true;
	}
	return (bool) preg_match( '#^/author(?:/|$)#i', (string) $path );
}

/** The name to show for an author: the display name unless it is really the login or nicename. */
function public_name( $display, $login, $nicename, $first, $last ) {
	$display = trim( (string) $display );
	$same    = function ( $a, $b ) {
		$b = trim( (string) $b );
		return '' !== $b && 0 === strcasecmp( $a, $b );
	};
	if ( '' !== $display && ! $same( $display, $login ) && ! $same( $display, $nicename ) ) {
		return $display;
	}
	$full = trim( trim( (string) $first ) . ' ' . trim( (string) $last ) );
	if ( '' !== $full && ! $same( $full, $login ) && ! $same( $full, $nicename ) ) {
		return $full;
	}
	return FALLBACK;
}

/** Removes comment-author-<nicename> classes. */
function strip_author_classes( array $classes ) {
	return array_values( array_filter( $classes, function ( $c ) {
		return 0 !== strpos( (string) $c, 'comment-author-' );
	} ) );
}

/* ---------- hooks ---------- */

/** rest_request_before_callbacks: runs after authentication for every dispatch (direct, _embed and batch). */
function guard_users_route( $result, $handler, $request ) {
	if ( is_wp_error( $result ) || is_user_logged_in() || ! is_object( $request ) || ! is_users_route( $request->get_route() ) ) {
		return $result;
	}
	return new \WP_Error( 'rest_user_cannot_view', 'Sorry, you are not allowed to list users.', [ 'status' => 401 ] );
}

/** template_redirect priority 0: an author archive is a 404 for visitors, before redirect_canonical can name the user. */
function block_author_archive() {
	if ( is_user_logged_in() || ! is_author_query( $_GET, (string) wp_parse_url( isset( $_SERVER['REQUEST_URI'] ) ? (string) $_SERVER['REQUEST_URI'] : '', PHP_URL_PATH ), is_author() ) ) { // phpcs:ignore WordPress.Security.NonceVerification
		return;
	}
	remove_action( 'template_redirect', 'redirect_canonical' );
	global $wp_query;
	$wp_query->set_404();
	status_header( 404 );
	nocache_headers();
}

function author_link() {
	return home_url( BLOG );
}

/** the_author and get_the_author_display_name: never a login. */
function author_name( $name, $user_id = null ) {
	$u = $user_id ? get_userdata( (int) $user_id ) : get_userdata( (int) get_the_author_meta( 'ID' ) );
	if ( ! $u ) {
		return $name;
	}
	return public_name( $name, $u->user_login, $u->user_nicename, $u->first_name, $u->last_name );
}

/** oembed_response_data: the embed names the author the same way as the byline and links to /blog/. */
function oembed_author( $data, $post ) {
	if ( ! is_array( $data ) || ! isset( $data['author_name'] ) || ! is_object( $post ) ) {
		return $data;
	}
	$data['author_name'] = author_name( $data['author_name'], $post->post_author );
	$data['author_url']  = home_url( BLOG );
	return $data;
}

function no_users_sitemap( $provider, $name ) {
	return 'users' === $name ? false : $provider;
}

add_filter( 'rest_request_before_callbacks', __NAMESPACE__ . '\guard_users_route', 10, 3 );
add_action( 'template_redirect', __NAMESPACE__ . '\block_author_archive', 0 );
add_filter( 'author_link', __NAMESPACE__ . '\author_link', 99 );
add_filter( 'the_author', __NAMESPACE__ . '\author_name', 99 );
add_filter( 'get_the_author_display_name', __NAMESPACE__ . '\author_name', 99, 2 );
add_filter( 'oembed_response_data', __NAMESPACE__ . '\oembed_author', 99, 2 );
add_filter( 'wp_sitemaps_add_provider', __NAMESPACE__ . '\no_users_sitemap', 10, 2 );
add_filter( 'comment_class', __NAMESPACE__ . '\strip_author_classes', 99 );
