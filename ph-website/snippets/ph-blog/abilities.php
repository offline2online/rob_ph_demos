<?php
/**
 * PH Blog abilities (WordPress Abilities API, exposed through the MCP Adapter): upload an image, create a post, update a post.
 * Authenticated, admin-only writes. No public route. Validation lives in pure functions (no WordPress calls) so tests/ph-blog-abilities.test.php runs offline.
 */

namespace AngieSnippets\PhBlog_10116;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const UP_MAX_BYTES   = 15728640; // 15 MB
const UP_TIMEOUT     = 30;
const UP_MIME        = [ 'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp' ];
const POST_MAX_CHARS = 100000;
/**
 * Retired posts (1.2.1): old slug => the slug of the post that replaces it. The old URL answers 301 to the new post
 * only once the new post is published, and the old post is set to draft when the new one goes live (main.php).
 */
const POST_MOVES = [
	'own-or-outsource-in-store-media' => 'build-buy-or-join-retail-media-network',
];

/* ---------- pure validation ---------- */

/** Input schemas (JSON Schema subset: type, minLength, maxLength, enum, required, additionalProperties). */
function schema_for( $which ) {
	$post = [
		'title'             => [ 'type' => 'string', 'minLength' => 1, 'maxLength' => 200 ],
		'slug'              => [ 'type' => 'string', 'minLength' => 1, 'maxLength' => 200 ],
		'excerpt'           => [ 'type' => 'string', 'maxLength' => 400 ],
		'content'           => [ 'type' => 'string', 'minLength' => 1, 'maxLength' => POST_MAX_CHARS ],
		'category'          => [ 'type' => 'string', 'minLength' => 1, 'maxLength' => 200 ],
		'status'            => [ 'type' => 'string', 'enum' => [ 'publish', 'draft' ], 'default' => 'draft' ],
		'featured_media_id' => [ 'type' => 'integer', 'minimum' => 1 ],
		'date_gmt'          => [ 'type' => 'string', 'minLength' => 20, 'maxLength' => 20 ],
	];
	switch ( $which ) {
		case 'upload':
			return [
				'type'                 => 'object',
				'properties'           => [
					'url'      => [ 'type' => 'string', 'maxLength' => 2000 ],
					'alt'      => [ 'type' => 'string', 'minLength' => 1, 'maxLength' => 250 ],
					'filename' => [ 'type' => 'string', 'maxLength' => 120 ],
					'title'    => [ 'type' => 'string', 'maxLength' => 200 ],
				],
				'required'             => [ 'url', 'alt' ],
				'additionalProperties' => false,
			];
		case 'create':
			return [
				'type'                 => 'object',
				'properties'           => $post,
				'required'             => [ 'title', 'slug', 'content', 'category' ],
				'additionalProperties' => false,
			];
		case 'preview':
			return [
				'type'                 => 'object',
				'properties'           => [
					'post_id' => [ 'type' => 'integer', 'minimum' => 1 ],
					'hours'   => [ 'type' => 'integer', 'minimum' => 1 ],
				],
				'required'             => [ 'post_id' ],
				'additionalProperties' => false,
			];
		default: // update
			return [
				'type'                 => 'object',
				'properties'           => [ 'post_id' => [ 'type' => 'integer', 'minimum' => 1 ] ] + array_diff_key( $post, [ 'status' => 1 ] ) + [ 'status' => [ 'type' => 'string', 'enum' => [ 'publish', 'draft' ] ] ],
				'required'             => [ 'post_id' ],
				'additionalProperties' => false,
			];
	}
}

/** Returns an error message, or null when $in satisfies $schema. */
function validate_input( $in, $schema ) {
	if ( ! is_array( $in ) ) {
		return 'Input must be an object.';
	}
	foreach ( array_keys( $in ) as $k ) {
		if ( ! isset( $schema['properties'][ $k ] ) ) {
			return 'Unknown field: ' . preg_replace( '/[^\w .\/-]/', '', substr( (string) $k, 0, 40 ) ) . '.';
		}
	}
	foreach ( $schema['required'] as $k ) {
		if ( ! array_key_exists( $k, $in ) ) {
			return "Missing required field: $k.";
		}
	}
	foreach ( $in as $k => $v ) {
		$p = $schema['properties'][ $k ];
		if ( 'string' === $p['type'] ) {
			if ( ! is_string( $v ) ) {
				return "$k must be a string.";
			}
			$len = function_exists( 'mb_strlen' ) ? mb_strlen( $v ) : strlen( $v );
			if ( isset( $p['minLength'] ) && $len < $p['minLength'] ) {
				return "$k must be at least {$p['minLength']} characters.";
			}
			if ( isset( $p['maxLength'] ) && $len > $p['maxLength'] ) {
				return "$k must be {$p['maxLength']} characters or fewer.";
			}
			if ( isset( $p['enum'] ) && ! in_array( $v, $p['enum'], true ) ) {
				return "$k must be one of: " . implode( ', ', $p['enum'] ) . '.';
			}
		} elseif ( 'integer' === $p['type'] ) {
			if ( ! is_int( $v ) ) {
				return "$k must be an integer.";
			}
			if ( isset( $p['minimum'] ) && $v < $p['minimum'] ) {
				return "$k must be at least {$p['minimum']}.";
			}
		}
	}
	return null;
}

/** https only, with a host; no credentials in the URL. */
function check_url( $url ) {
	if ( ! is_string( $url ) || '' === $url ) {
		return 'url is required.';
	}
	$p = parse_url( $url );
	if ( ! is_array( $p ) || ! isset( $p['scheme'], $p['host'] ) || 'https' !== strtolower( $p['scheme'] ) || '' === $p['host'] ) {
		return 'url must be an absolute https:// URL.';
	}
	if ( isset( $p['user'] ) || isset( $p['pass'] ) ) {
		return 'url must not contain credentials.';
	}
	return null;
}

/** The slug must already be in its sanitised form. $sanitised is sanitize_title( $slug ). */
function check_slug( $slug, $sanitised, $taken ) {
	if ( ! is_string( $slug ) || '' === $slug || $slug !== $sanitised ) {
		return 'slug must already be sanitised (lowercase letters, numbers and hyphens): use "' . $sanitised . '".';
	}
	if ( $taken ) {
		return "slug \"$slug\" is already used by another post, page or attachment. Choose a different slug.";
	}
	return null;
}

function check_mime( $mime ) {
	return isset( UP_MIME[ $mime ] ) ? null : 'Only JPEG, PNG and WebP images are accepted.';
}

function check_category( $slug, $exists ) {
	return $exists ? null : "category \"$slug\" does not exist. Categories are never created automatically.";
}

/**
 * date_gmt is a UTC time written exactly as YYYY-MM-DDTHH:MM:SSZ (e.g. 2026-12-14T20:00:00Z, 7:00am 15 Dec in Sydney).
 * Returns the MySQL form ('2026-12-14 20:00:00') or null when it is not a real UTC time in that form.
 */
function gmt_to_mysql( $v ) {
	if ( ! is_string( $v ) || ! preg_match( '/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/', $v, $m ) ) {
		return null;
	}
	if ( ! checkdate( (int) $m[2], (int) $m[3], (int) $m[1] ) || (int) $m[4] > 23 || (int) $m[5] > 59 || (int) $m[6] > 59 || (int) $m[1] < 2000 ) {
		return null;
	}
	return "{$m[1]}-{$m[2]}-{$m[3]} {$m[4]}:{$m[5]}:{$m[6]}";
}

function check_date_gmt( $v ) {
	return null === gmt_to_mysql( $v ) ? 'date_gmt must be a UTC time written as YYYY-MM-DDTHH:MM:SSZ, e.g. 2026-12-14T20:00:00Z.' : null;
}

/**
 * The status WordPress stores for a requested status and publish time ($now_gmt and $date_gmt in MySQL form).
 * wp_insert_post turns publish with a time a minute or more ahead into future (scheduled); a draft stays a draft.
 */
function scheduled_status( $status, $date_gmt, $now_gmt ) {
	if ( 'publish' === $status && null !== $date_gmt && strtotime( $date_gmt . ' UTC' ) - strtotime( $now_gmt . ' UTC' ) >= 60 ) {
		return 'future';
	}
	return $status;
}

/** Plain text of an HTML fragment: tags out, entities decoded, whitespace collapsed. */
function plain_text( $html ) {
	$t = preg_replace( '#<br\s*/?>|</(p|li|div|h[1-6]|ul|ol|blockquote)>#i', ' ', (string) $html ); // block ends become spaces
	$t = html_entity_decode( strip_tags( $t ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );
	return trim( preg_replace( '/\s+/u', ' ', $t ) );
}

/**
 * The FAQ of a post (1.2.1): the h3 question and answer pairs inside its <section class="ph-blog-faq"> block, as
 * [['q' => ..., 'a' => ...], ...]. The answer is everything after a question up to the next question. Pairs with an
 * empty question or answer are dropped. No section, no pairs.
 */
function faq_from_html( $html ) {
	if ( ! preg_match( '#<section\b[^>]*class="[^"]*\bph-blog-faq\b[^"]*"[^>]*>(.*?)</section>#is', (string) $html, $m ) ) {
		return [];
	}
	$parts = preg_split( '#<h3\b[^>]*>#i', $m[1] );
	array_shift( $parts );
	$out = [];
	foreach ( $parts as $part ) {
		$qa = preg_split( '#</h3>#i', $part, 2 );
		$q  = plain_text( $qa[0] );
		$a  = plain_text( $qa[1] ?? '' );
		if ( '' !== $q && '' !== $a ) {
			$out[] = [ 'q' => $q, 'a' => $a ];
		}
	}
	return $out;
}

/** FAQPage JSON-LD node for the pairs, or null when there are none. $url is the post's permalink. */
function faq_ld( $pairs, $url ) {
	if ( ! $pairs ) {
		return null;
	}
	return [
		'@type'      => 'FAQPage',
		'@id'        => $url . '#faq',
		'url'        => $url,
		'mainEntity' => array_map( function ( $p ) {
			return [ '@type' => 'Question', 'name' => $p['q'], 'acceptedAnswer' => [ '@type' => 'Answer', 'text' => $p['a'] ] ];
		}, array_values( $pairs ) ),
	];
}

/**
 * Retired post redirect: for a request URI and method, [new slug, query] when the path is exactly a POST_MOVES old
 * slug (case-insensitive, with or without the trailing slash; GET and HEAD only), else null. The caller only
 * redirects when the new post is published.
 */
function post_move_target( $request_uri, $method = 'GET', $moves = POST_MOVES ) {
	if ( ! in_array( strtoupper( (string) $method ), [ 'GET', 'HEAD' ], true ) ) {
		return null;
	}
	$parts = explode( '?', (string) $request_uri, 2 );
	$path  = strtolower( trim( (string) parse_url( $parts[0], PHP_URL_PATH ), '/' ) );
	if ( '' === $path || ! isset( $moves[ $path ] ) ) {
		return null;
	}
	return [ $moves[ $path ], isset( $parts[1] ) ? $parts[1] : '' ];
}

/**
 * The "One thing to do" box's check icon (1.2.1). wp_kses_post drops <svg> from posts written through create-post, which
 * leaves .ph-blog-act's two-column grid with its text in the icon column. Such posts carry an empty
 * <span class="ph-blog-ic"></span> in its place (kses keeps it, so the grid holds), which becomes the icon when the page renders.
 */
const ACT_ICON = '<svg class="ph-blog-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>';

function act_with_icon( $html ) {
	// an empty <span class="ph-blog-ic"></span> placeholder (kept by kses, so the grid holds before this runs) becomes the icon
	return (string) preg_replace( '#(<aside\b[^>]*\bclass="[^"]*\bph-blog-act\b[^"]*"[^>]*>)\s*(?:<span\b[^>]*\bclass="ph-blog-ic"[^>]*>\s*</span>)?(?!\s*<svg\b)#i', '$1' . ACT_ICON, (string) $html );
}

/** Old slugs to retire (set to draft) when the post $slug moves from $old_status to $new_status: only on going live. */
function retire_on_publish( $new_status, $old_status, $slug, $moves = POST_MOVES ) {
	if ( 'publish' !== $new_status || 'publish' === $old_status ) {
		return [];
	}
	return array_keys( array_filter( $moves, function ( $to ) use ( $slug ) {
		return $to === $slug;
	} ) );
}

/* ---------- WordPress side ---------- */

function slug_taken( $slug, $exclude_id = 0 ) {
	$found = get_posts( [
		'name'           => $slug,
		'post_type'      => [ 'post', 'page', 'attachment' ],
		'post_status'    => [ 'publish', 'future', 'draft', 'pending', 'private', 'inherit', 'trash' ],
		'posts_per_page' => 1,
		'post__not_in'   => $exclude_id ? [ $exclude_id ] : [],
		'fields'         => 'ids',
		'no_found_rows'  => true,
	] );
	return ! empty( $found );
}

function err( $code, $msg ) {
	return new \WP_Error( 'ph_blog_' . $code, $msg, [ 'status' => 400 ] );
}

function upload_image( $in ) {
	$e = validate_input( $in, schema_for( 'upload' ) ) ?? check_url( $in['url'] ?? '' );
	if ( $e ) {
		return err( 'invalid', $e );
	}
	require_once ABSPATH . 'wp-admin/includes/file.php';
	require_once ABSPATH . 'wp-admin/includes/media.php';
	require_once ABSPATH . 'wp-admin/includes/image.php';

	$cap = function ( $args ) {
		$args['limit_response_size'] = UP_MAX_BYTES;
		return $args;
	};
	add_filter( 'http_request_args', $cap );
	$tmp = download_url( $in['url'], UP_TIMEOUT ); // wp_safe_remote_get: private and loopback hosts are refused
	remove_filter( 'http_request_args', $cap );
	if ( is_wp_error( $tmp ) ) {
		return err( 'download', 'Download failed: ' . $tmp->get_error_message() );
	}
	try {
		$size = @filesize( $tmp );
		if ( false === $size || $size < 1 || $size > UP_MAX_BYTES ) {
			return err( 'size', 'The image is empty or larger than 15 MB.' );
		}
		$info = wp_getimagesize( $tmp );
		$mime = is_array( $info ) && ! empty( $info['mime'] ) ? $info['mime'] : '';
		if ( $e = check_mime( $mime ) ) {
			return err( 'type', $e );
		}
		$base = sanitize_file_name( pathinfo( $in['filename'] ?? '', PATHINFO_FILENAME ) );
		if ( '' === $base || '.' === $base ) {
			$base = 'ph-blog-' . gmdate( 'Ymd-His' );
		}
		$name  = $base . '.' . UP_MIME[ $mime ]; // the extension comes from the detected type, so extension-less signed URLs work
		$check = wp_check_filetype_and_ext( $tmp, $name );
		if ( empty( $check['type'] ) || $check['type'] !== $mime ) {
			return err( 'type', 'The file content does not match an allowed image type.' );
		}
		$title = isset( $in['title'] ) ? sanitize_text_field( $in['title'] ) : '';
		$id    = media_handle_sideload( [ 'name' => $name, 'tmp_name' => $tmp ], 0, '' === $title ? null : $title );
		if ( is_wp_error( $id ) ) {
			return err( 'sideload', 'Could not save the image: ' . $id->get_error_message() );
		}
		update_post_meta( $id, '_wp_attachment_image_alt', sanitize_text_field( $in['alt'] ) );
		$meta = wp_get_attachment_metadata( $id );
		return [
			'id'     => (int) $id,
			'url'    => wp_get_attachment_url( $id ),
			'width'  => (int) ( $meta['width'] ?? $info[0] ?? 0 ),
			'height' => (int) ( $meta['height'] ?? $info[1] ?? 0 ),
			'mime'   => $mime,
		];
	} finally {
		if ( is_string( $tmp ) && file_exists( $tmp ) ) {
			@unlink( $tmp ); // phpcs:ignore WordPress.WP.AlternativeFunctions
		}
	}
}

/** Shared by create and update. Returns the cleaned fields or a WP_Error. $self is the post being updated (0 for create). */
function prepare_post_fields( $in, $self = 0 ) {
	$out = [];
	if ( isset( $in['title'] ) ) {
		$out['post_title'] = sanitize_text_field( $in['title'] );
	}
	if ( isset( $in['slug'] ) ) {
		$e = check_slug( $in['slug'], sanitize_title( $in['slug'] ), slug_taken( $in['slug'], $self ) );
		if ( $e ) {
			return err( 'slug', $e );
		}
		$out['post_name'] = $in['slug'];
	}
	if ( isset( $in['excerpt'] ) ) {
		$out['post_excerpt'] = sanitize_textarea_field( $in['excerpt'] );
	}
	if ( isset( $in['content'] ) ) {
		$out['post_content'] = wp_kses_post( $in['content'] ); // block comments, target and rel survive; script does not
	}
	if ( isset( $in['category'] ) ) {
		$term = get_category_by_slug( $in['category'] );
		if ( $e = check_category( $in['category'], (bool) $term ) ) {
			return err( 'category', $e );
		}
		$out['post_category'] = [ (int) $term->term_id ];
	}
	if ( isset( $in['status'] ) ) {
		$out['post_status'] = $in['status'];
	}
	if ( isset( $in['date_gmt'] ) ) {
		if ( $e = check_date_gmt( $in['date_gmt'] ) ) {
			return err( 'date', $e );
		}
		$gmt                  = gmt_to_mysql( $in['date_gmt'] );
		$out['post_date_gmt'] = $gmt;
		$out['post_date']     = get_date_from_gmt( $gmt ); // local time in the site's timezone (Settings > General)
		$out['edit_date']     = true; // without it wp_update_post drops the date of a draft
	}
	if ( isset( $in['featured_media_id'] ) ) {
		$att = get_post( $in['featured_media_id'] );
		if ( ! $att || 'attachment' !== $att->post_type || ! wp_attachment_is_image( $att->ID ) ) {
			return err( 'media', 'featured_media_id must be an image in the Media Library.' );
		}
	}
	return $out;
}

/**
 * Read next for a standalone post: the next older post in the Articles list ($posts is newest first, each
 * ['id'=>int,'series'=>string,'part'=>int]). A series post resolves to that series' part 1; the oldest wraps
 * to the newest; never the post itself. Returns an id, or null when there is no other post.
 */
function readnext_pick( $post_id, $posts ) {
	$n   = count( $posts );
	$idx = null;
	foreach ( array_values( $posts ) as $i => $p ) {
		if ( (int) $p['id'] === (int) $post_id ) {
			$idx = $i;
			break;
		}
	}
	if ( null === $idx || $n < 2 ) {
		return null;
	}
	$posts = array_values( $posts );
	$pick  = $posts[ ( $idx + 1 ) % $n ];
	if ( '' !== (string) ( $pick['series'] ?? '' ) ) {
		$first = null;
		foreach ( $posts as $p ) {
			if ( ( $p['series'] ?? '' ) === $pick['series'] && ( null === $first || (int) $p['part'] < (int) $first['part'] ) ) {
				$first = $p;
			}
		}
		$pick = $first;
	}
	return (int) $pick['id'] === (int) $post_id ? null : (int) $pick['id'];
}

/* purge the host's cached /blog/ copy: fires save_post on the listing page */
function refresh_blog( $status ) {
	if ( 'publish' !== $status ) {
		return false;
	}
	$r = wp_update_post( [ 'ID' => BLOG_ID ], true );
	return ! is_wp_error( $r ) && (int) $r > 0;
}

function post_result( $id ) {
	$p    = get_post( $id );
	$cats = wp_get_post_categories( $id, [ 'fields' => 'slugs' ] );
	return [
		'id'                => (int) $id,
		'link'              => get_permalink( $id ),
		'slug'              => $p->post_name,
		'status'            => $p->post_status,
		'date_gmt'          => '0000-00-00 00:00:00' === $p->post_date_gmt ? '' : str_replace( ' ', 'T', $p->post_date_gmt ) . 'Z',
		'category'          => $cats ? $cats[0] : '',
		'featured_media_id' => (int) get_post_thumbnail_id( $id ),
		'blog_refreshed'    => refresh_blog( $p->post_status ),
	];
}

function attach_featured( $post_id, $media_id ) {
	if ( ! current_user_can( 'edit_post', $media_id ) ) {
		return err( 'media', 'You may not use that image.' );
	}
	set_post_thumbnail( $post_id, $media_id );
	$att = get_post( $media_id );
	if ( $att && 0 === (int) $att->post_parent ) {
		wp_update_post( [ 'ID' => $media_id, 'post_parent' => $post_id ] );
	}
	return true;
}

function create_post( $in ) {
	if ( $e = validate_input( $in, schema_for( 'create' ) ) ) {
		return err( 'invalid', $e );
	}
	$f = prepare_post_fields( $in );
	if ( is_wp_error( $f ) ) {
		return $f;
	}
	$f += [
		'post_type'      => 'post',
		'post_status'    => 'draft',
		'post_author'    => get_current_user_id(),
		'comment_status' => 'closed',
		'ping_status'    => 'closed',
	];
	$id = wp_insert_post( wp_slash( $f ), true );
	if ( is_wp_error( $id ) ) {
		return err( 'insert', 'Could not create the post: ' . $id->get_error_message() );
	}
	if ( isset( $in['featured_media_id'] ) ) {
		$r = attach_featured( $id, $in['featured_media_id'] );
		if ( is_wp_error( $r ) ) {
			return $r;
		}
	}
	return post_result( $id );
}

function update_post( $in ) {
	if ( $e = validate_input( $in, schema_for( 'update' ) ) ) {
		return err( 'invalid', $e );
	}
	$id = (int) $in['post_id'];
	$p  = get_post( $id );
	if ( ! $p || 'post' !== $p->post_type ) {
		return err( 'notfound', 'post_id is not a standard post.' );
	}
	if ( count( $in ) < 2 ) {
		return err( 'invalid', 'Nothing to update: send at least one field besides post_id.' );
	}
	$f = prepare_post_fields( $in, $id );
	if ( is_wp_error( $f ) ) {
		return $f;
	}
	if ( $f ) {
		$r = wp_update_post( wp_slash( [ 'ID' => $id ] + $f ), true );
		if ( is_wp_error( $r ) ) {
			return err( 'update', 'Could not update the post: ' . $r->get_error_message() );
		}
	}
	if ( isset( $in['featured_media_id'] ) ) {
		$r = attach_featured( $id, $in['featured_media_id'] );
		if ( is_wp_error( $r ) ) {
			return $r;
		}
	}
	return post_result( $id );
}

/* a scheduled post going live purges the cached /blog/ too, as create-post and update-post do for a publish */
add_action( 'transition_post_status', function ( $new_status, $old_status, $post ) {
	if ( 'publish' === $new_status && 'future' === $old_status && $post && 'post' === $post->post_type ) {
		refresh_blog( 'publish' );
	}
}, 10, 3 );

/*
 * Missed schedule: this host does not spawn WP-Cron from front-end traffic (see the PH Support Centre 1.4.1 note in
 * ph-website/README.md), so a scheduled post could stay "future" past its time. At most once a minute, any request
 * publishes up to five scheduled posts whose time has passed; check_and_publish_future_post() re-checks the time itself.
 */
add_action( 'init', function () {
	if ( ( function_exists( 'wp_doing_cron' ) && wp_doing_cron() ) || ( defined( 'WP_CLI' ) && WP_CLI ) || get_transient( 'ph_blog_missed_check' ) ) {
		return;
	}
	set_transient( 'ph_blog_missed_check', 1, 60 );
	$due = get_posts( [
		'post_type'        => 'post',
		'post_status'      => 'future',
		'date_query'       => [ [ 'column' => 'post_date_gmt', 'before' => gmdate( 'Y-m-d H:i:s' ), 'inclusive' => true ] ],
		'posts_per_page'   => 5,
		'fields'           => 'ids',
		'no_found_rows'    => true,
		'suppress_filters' => true,
	] );
	foreach ( $due as $id ) {
		check_and_publish_future_post( $id );
	}
}, 30 );

/*
 * ---------- public preview links (1.3.0, ticket uTHt578cqPVqGVHvaLL0) ----------
 * Rob, 21 Dec 2026: an approval ticket's preview must open without signing in to WordPress. ph-blog/create-preview-link
 * gives an unpublished post (draft, pending or scheduled) a shareable, expiring link, /?p=<id>&ph_preview=<token>.
 * Only the sha256 of the token is stored (post meta PREVIEW_META, with its expiry), so the link cannot be read back
 * from the database; a new link replaces the old one; publishing the post deletes it. The page it opens is the post in
 * the live template, sent with X-Robots-Tag noindex, one robots noindex meta tag and no-store headers that the edge
 * cache obeys (1.3.1). The post itself stays unpublished: nothing is listed, linked or indexed, and an expired or wrong
 * token, or a post published since, gets WordPress's 404.
 */
const PREVIEW_META          = '_ph_blog_preview';
const PREVIEW_PARAM         = 'ph_preview';
const PREVIEW_HOURS_DEFAULT = 72;
const PREVIEW_HOURS_MAX     = 168; // 7 days
const PREVIEW_STATUSES      = [ 'draft', 'pending', 'future' ];

/** Hours a link lasts: the default when not given, never more than 7 days. Returns an error message for a bad value. */
function preview_hours( $in ) {
	if ( ! isset( $in['hours'] ) ) {
		return PREVIEW_HOURS_DEFAULT;
	}
	$h = $in['hours'];
	if ( ! is_int( $h ) || $h < 1 || $h > PREVIEW_HOURS_MAX ) {
		return 'hours must be a whole number from 1 to ' . PREVIEW_HOURS_MAX . '.';
	}
	return $h;
}

/** True when $token matches the stored record and has not expired. $record is [ 'hash' => sha256 hex, 'exp' => unix ]. */
function preview_token_ok( $token, $record, $now ) {
	if ( ! is_string( $token ) || ! preg_match( '/^[a-f0-9]{32}$/', $token ) ) {
		return false;
	}
	if ( ! is_array( $record ) || empty( $record['hash'] ) || ! is_string( $record['hash'] ) || empty( $record['exp'] ) ) {
		return false;
	}
	return (int) $record['exp'] > (int) $now && hash_equals( $record['hash'], hash( 'sha256', $token ) );
}

/** Whether a post in this status may be shown through a preview link: unpublished posts only. */
function preview_status_ok( $status ) {
	return in_array( $status, PREVIEW_STATUSES, true );
}

function create_preview_link( $in ) {
	if ( $e = validate_input( $in, schema_for( 'preview' ) ) ) {
		return err( 'invalid', $e );
	}
	$hours = preview_hours( $in );
	if ( is_string( $hours ) ) {
		return err( 'invalid', $hours );
	}
	$id = (int) $in['post_id'];
	$p  = get_post( $id );
	if ( ! $p || 'post' !== $p->post_type ) {
		return err( 'notfound', 'post_id is not a standard post.' );
	}
	if ( ! preview_status_ok( $p->post_status ) ) {
		return err( 'status', 'Only an unpublished post (draft, pending or scheduled) gets a preview link; this one is ' . $p->post_status . '.' );
	}
	$token = bin2hex( random_bytes( 16 ) );
	$exp   = time() + $hours * HOUR_IN_SECONDS;
	update_post_meta( $id, PREVIEW_META, [ 'hash' => hash( 'sha256', $token ), 'exp' => $exp ] );
	return [
		'post_id'    => $id,
		'url'        => add_query_arg( [ 'p' => $id, PREVIEW_PARAM => $token ], home_url( '/' ) ),
		'expires_at' => gmdate( 'Y-m-d\TH:i:s\Z', $exp ),
		'status'     => $p->post_status,
	];
}

function preview_request_token() {
	return isset( $_GET[ PREVIEW_PARAM ] ) ? sanitize_text_field( wp_unslash( $_GET[ PREVIEW_PARAM ] ) ) : '';
}

/* Shows the one unpublished post a valid link names, to anyone, without changing it (the change is to this request's copy). */
add_filter( 'posts_results', function ( $posts, $query ) {
	if ( is_admin() || ! $query->is_main_query() || '' === preview_request_token() || 1 !== count( (array) $posts ) ) {
		return $posts;
	}
	$p = $posts[0];
	if ( 'post' !== $p->post_type || (int) $p->ID !== (int) $query->get( 'p' ) || ! preview_status_ok( $p->post_status ) ) {
		return $posts;
	}
	if ( ! preview_token_ok( preview_request_token(), get_post_meta( $p->ID, PREVIEW_META, true ), time() ) ) {
		return $posts;
	}
	$GLOBALS['ph_blog_public_preview'] = (int) $p->ID;
	$p->post_status    = 'publish';
	$p->comment_status = 'closed';
	$p->ping_status    = 'closed';
	return [ $p ];
}, 10, 2 );

function in_public_preview() {
	return ! empty( $GLOBALS['ph_blog_public_preview'] );
}

/*
 * Never indexed, never cached, never canonical: the preview is a private look at an unpublished post.
 * 1.3.1 (ticket TDD5QwjmGC2oCUF09Gc2): on 21 Dec 2026 a valid link answered `cache-control: public, max-age=300,
 * s-maxage=604800` and the second fetch was a Cloudflare HIT, because the host sets its own public Cache-Control on a
 * signed-out 200 page after template_redirect priority 0, where 1.3.0 sent no-cache. A 404 and an early-exit route
 * (/llms.txt) keep our no-store and are not cached (cf DYNAMIC), so the fix is to have the last word: the same headers
 * are sent again at template_redirect PHP_INT_MAX and from template_include at PHP_INT_MAX (the last moment before the
 * template prints), with DONOTCACHEPAGE for any page cache that reads it.
 */

/** The headers a preview response carries (pure, for the tests): private, never stored by a browser, proxy or CDN. */
function preview_cache_headers() {
	return [
		'Cache-Control'                => 'private, no-store, no-cache, must-revalidate, max-age=0',
		'CDN-Cache-Control'            => 'no-store',
		'Cloudflare-CDN-Cache-Control' => 'no-store',
		'Pragma'                       => 'no-cache',
		'Expires'                      => 'Wed, 11 Jan 1984 05:00:00 GMT',
		'X-Robots-Tag'                 => 'noindex, nofollow, noarchive',
	];
}

/**
 * Whether a request that carries a preview token answers 404 (pure): the token is there, the request names a post
 * (?p=), and it is not a valid public preview. That is a wrong or expired token, and a post that has been published
 * since (publishing deletes the link), which would otherwise be redirected to the live post.
 */
function preview_link_ended( $token, $in_preview, $post_id ) {
	return '' !== (string) $token && ! $in_preview && (int) $post_id > 0;
}

function send_preview_nocache() {
	if ( headers_sent() ) {
		return;
	}
	if ( ! defined( 'DONOTCACHEPAGE' ) ) {
		define( 'DONOTCACHEPAGE', true );
	}
	nocache_headers();
	foreach ( preview_cache_headers() as $name => $value ) {
		header( $name . ': ' . $value, true );
	}
}

add_action( 'send_headers', function () {
	if ( '' !== preview_request_token() ) {
		send_preview_nocache();
	}
} );
add_action( 'template_redirect', function () {
	global $wp_query;
	if ( '' === preview_request_token() ) {
		return;
	}
	if ( preview_link_ended( preview_request_token(), in_public_preview(), get_query_var( 'p' ) ) && $wp_query && ! $wp_query->is_404() ) {
		$wp_query->set_404();
		status_header( 404 );
	}
	send_preview_nocache();
}, 0 );
add_action( 'template_redirect', function () {
	if ( '' !== preview_request_token() ) {
		send_preview_nocache();
	}
}, PHP_INT_MAX );
add_filter( 'template_include', function ( $template ) {
	if ( '' !== preview_request_token() ) {
		send_preview_nocache();
	}
	return $template;
}, PHP_INT_MAX );
add_filter( 'wp_robots', function ( $robots ) {
	if ( in_public_preview() ) {
		$robots = [ 'noindex' => true, 'nofollow' => true, 'noarchive' => true ];
	}
	return $robots;
}, 99 );
/* one robots meta: WordPress's noindex above. SEOPress would print its own "index, follow" tag beside it. */
add_filter( 'seopress_titles_robots', function ( $html ) {
	return in_public_preview() ? '' : $html;
}, 999 );
add_action( 'template_redirect', function () {
	if ( in_public_preview() ) {
		remove_action( 'wp_head', 'seopress_titles_advanced_robots_hook', 1 );
	}
}, 1 );
/* a preview request is never redirected: not to the draft's permalink, and not to the live post once it is published */
add_filter( 'redirect_canonical', function ( $redirect ) {
	return '' !== preview_request_token() ? false : $redirect;
} );

/* publishing (or trashing) a post ends its preview link */
add_action( 'transition_post_status', function ( $new_status, $old_status, $post ) {
	if ( $post && 'post' === $post->post_type && ! preview_status_ok( $new_status ) ) {
		delete_post_meta( $post->ID, PREVIEW_META );
	}
}, 10, 3 );

/* ---------- registration ---------- */

add_action( 'wp_abilities_api_categories_init', function () {
	if ( function_exists( 'wp_register_ability_category' ) ) {
		wp_register_ability_category( 'ph-blog', [
			'label'       => 'PH Blog',
			'description' => 'Publish blog posts and their images on personalisationhub.com.',
		] );
	}
} );

add_action( 'wp_abilities_api_init', function () {
	if ( ! function_exists( 'wp_register_ability' ) ) {
		return;
	}
	$result = [
		'type'       => 'object',
		'properties' => [
			'id'                => [ 'type' => 'integer' ],
			'link'              => [ 'type' => 'string' ],
			'slug'              => [ 'type' => 'string' ],
			'status'            => [ 'type' => 'string' ],
			'date_gmt'          => [ 'type' => 'string' ],
			'category'          => [ 'type' => 'string' ],
			'featured_media_id' => [ 'type' => 'integer' ],
		],
	];
	$meta = function ( $idempotent ) {
		return [
			'show_in_rest' => true,
			'mcp'          => [ 'public' => true ],
			'annotations'  => [ 'readonly' => false, 'destructive' => false, 'idempotent' => $idempotent ],
		];
	};
	wp_register_ability( 'ph-blog/upload-image', [
		'label'               => 'Upload blog image',
		'description'         => 'Sideload one JPEG, PNG or WebP image (max 15 MB) from an https URL into the Media Library. Requires alt text. Returns {id, url, width, height, mime}.',
		'category'            => 'ph-blog',
		'input_schema'        => schema_for( 'upload' ),
		'output_schema'       => [ 'type' => 'object', 'properties' => [ 'id' => [ 'type' => 'integer' ], 'url' => [ 'type' => 'string' ], 'width' => [ 'type' => 'integer' ], 'height' => [ 'type' => 'integer' ], 'mime' => [ 'type' => 'string' ] ] ],
		'execute_callback'    => __NAMESPACE__ . '\\upload_image',
		'permission_callback' => function () {
			return current_user_can( 'upload_files' );
		},
		'meta'                => $meta( false ),
	] );
	wp_register_ability( 'ph-blog/create-post', [
		'label'               => 'Create blog post',
		'description'         => 'Create a standard post from Gutenberg block markup. The slug must be unused and already sanitised; the category must exist. Default status is draft. Optional date_gmt (UTC, YYYY-MM-DDTHH:MM:SSZ) sets the publish time: with status publish a future time schedules the post (status future), a past time publishes it now. Returns {id, link, slug, status, date_gmt, category, featured_media_id}.',
		'category'            => 'ph-blog',
		'input_schema'        => schema_for( 'create' ),
		'output_schema'       => $result,
		'execute_callback'    => __NAMESPACE__ . '\\create_post',
		'permission_callback' => function () {
			return current_user_can( 'publish_posts' );
		},
		'meta'                => $meta( false ),
	] );
	wp_register_ability( 'ph-blog/update-post', [
		'label'               => 'Update blog post',
		'description'         => 'Update fields of an existing standard post by post_id. Same validation as create-post; a slug used by another object is refused. date_gmt with status publish schedules a draft (future time) or publishes it (past time). Returns the same shape as create-post.',
		'category'            => 'ph-blog',
		'input_schema'        => schema_for( 'update' ),
		'output_schema'       => $result,
		'execute_callback'    => __NAMESPACE__ . '\\update_post',
		'permission_callback' => function ( $input = null ) {
			$id = is_array( $input ) && isset( $input['post_id'] ) && is_int( $input['post_id'] ) ? $input['post_id'] : 0;
			return $id > 0 && current_user_can( 'edit_post', $id );
		},
		'meta'                => $meta( true ),
	] );
	wp_register_ability( 'ph-blog/create-preview-link', [
		'label'               => 'Create public preview link',
		'description'         => 'Give an unpublished standard post (draft, pending or scheduled) a shareable preview link that opens without signing in to WordPress, for an approval ticket. Optional hours (1 to 168, default 72) sets when it expires. A new link replaces the post\'s previous one; publishing the post ends it. The page is sent noindex and is never cached (not by the browser or the edge), and the post stays unpublished. Returns {post_id, url, expires_at, status}.',
		'category'            => 'ph-blog',
		'input_schema'        => schema_for( 'preview' ),
		'output_schema'       => [ 'type' => 'object', 'properties' => [ 'post_id' => [ 'type' => 'integer' ], 'url' => [ 'type' => 'string' ], 'expires_at' => [ 'type' => 'string' ], 'status' => [ 'type' => 'string' ] ] ],
		'execute_callback'    => __NAMESPACE__ . '\\create_preview_link',
		'permission_callback' => function ( $input = null ) {
			$id = is_array( $input ) && isset( $input['post_id'] ) && is_int( $input['post_id'] ) ? $input['post_id'] : 0;
			return $id > 0 && current_user_can( 'edit_post', $id );
		},
		'meta'                => $meta( false ),
	] );
} );
