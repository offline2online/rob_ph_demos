<?php
/**
 * PH Performance: mobile page speed (Core Web Vitals) on personalisationhub.com without changing how a page looks
 * (14 Dec 2026, ticket 6ndI85v8VCwbIt1zgaDU).
 *
 * Lighthouse (mobile, 14 Dec 2026) found most images on the home, retail media, Fuel & Convenience and Grocery pages
 * downloading at once, before the visitor scrolls: Elementor's image, image box and icon box widgets print eager
 * <img> tags (home: 31 of 40 eager, 554 KiB offscreen; Grocery and the retail media page: 85 of 94 eager). They
 * compete with the hero and the render-blocking CSS for a phone's bandwidth.
 *
 * Part 1 lazy-loads offscreen images. One output buffer on front-end HTML pages adds loading="lazy" (and
 * decoding="async" where missing) to an <img> only when ALL of these hold: it carries width and height (its space is
 * reserved, so nothing shifts), it has no loading or fetchpriority attribute already (the blog hero keeps its
 * fetchpriority="high"), it is not in the site header, not in <noscript>, not a slider image (swiper), not marked
 * data-ph-eager, and it is not one of the first EAGER_COUNT content images (those may be above the fold). Anything
 * unexpected (not a 200, not HTML, a regex failure) returns the page unchanged. The pixels on screen are the same;
 * only when offscreen images are fetched changes.
 *
 * Part 2, the home hero on phones. The hero (Elementor container 155fba3, the home page's LCP) is a 2880 x 1760,
 * 184 KiB background drawn at its native size (background-size auto, centred), so a phone shows only the middle
 * strip of it at one CSS pixel per image pixel. A centred crop MOBILE_CROP_WIDTH wide and full height, used at
 * max-width MOBILE_BREAKPOINT, is therefore the same picture (checked 14 Dec 2026: at most 3/255 difference per
 * channel on Pixel 7, iPhone SE and 767 px) at 85 KiB. The crop is made once on the server by an admin call,
 * `POST ph-site/v1/performance/hero-crop` (manage_options; WordPress's own image editor, saved under
 * uploads/ph-performance/), and recorded in the option `ph_perf_hero_crop`. While that record matches the hero
 * image Elementor currently has, home pages get the crop as a phone-only preload and background, and the full-size
 * preload that PH Industry Enhancements prints is limited to wider screens. No record, or a hero that has since
 * changed, and nothing is printed: the page is exactly as before. `GET .../hero-crop` reports the state;
 * `DELETE .../hero-crop` removes the record (and the file), which undoes part 2 at once. The
 * `ph_performance_hero_crop` filter returning false also turns it off.
 *
 * Deliberately not here: deferring scripts (deferring jQuery breaks Elementor Pro's inline handlers: menus, popups,
 * forms, sliders); font preloads (Elementor's local font file names are hashed and change when it regenerates them,
 * and its font CSS already uses font-display: swap); a smaller (scaled-down) home hero on phones (the hero is drawn at
 * its native size, so a scaled copy would change the picture; part 2 crops instead). Elementor's own performance
 * settings and the cache rules are applied by the deploy session from the recipe in ph-website/README.md
 * ("Core Web Vitals: mobile speed"), with a snapshot first.
 *
 * Never runs in wp-admin, the Elementor editor or preview, REST, AJAX, cron, WP-CLI, feeds, the markdown twins
 * (?format=md), for signed-in users, or for anything but GET/HEAD. Filters: `ph_performance_lazy` (false turns it off
 * without a release) and `ph_performance_eager_count` (int).
 */

namespace AngieSnippets\PhPerformance___ID__;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VER = '1.0.0';

/** How many content images (outside the header) keep loading eagerly: the ones that may be above the fold. */
const EAGER_COUNT = 3;

/** Part 2: the home hero's phone crop. */
const HERO_CONTAINER    = '155fba3';
const MOBILE_BREAKPOINT = 767;  // Elementor's mobile breakpoint (max-width, px)
const MOBILE_CROP_WIDTH = 768;  // covers every viewport up to the breakpoint
const CROP_OPTION       = 'ph_perf_hero_crop';
const CROP_QUALITY      = 85;

/**
 * Whether the output buffer applies to this request. Pure: $ctx holds booleans `admin`, `rest`, `ajax`, `cron`, `cli`,
 * `feed`, `preview`, `logged_in`, `markdown` and the string `method`.
 */
function should_buffer( array $ctx ) {
	foreach ( [ 'admin', 'rest', 'ajax', 'cron', 'cli', 'feed', 'preview', 'logged_in', 'markdown' ] as $k ) {
		if ( ! empty( $ctx[ $k ] ) ) {
			return false;
		}
	}
	$method = strtoupper( isset( $ctx['method'] ) ? (string) $ctx['method'] : 'GET' );
	return 'GET' === $method || 'HEAD' === $method;
}

/** Whether a finished response is an HTML page worth touching. Pure. */
function is_html_response( $status, array $headers, $body ) {
	if ( 200 !== (int) $status || ! is_string( $body ) || '' === $body ) {
		return false;
	}
	foreach ( $headers as $line ) {
		if ( 0 === stripos( (string) $line, 'content-type:' ) ) {
			return false !== stripos( $line, 'text/html' );
		}
	}
	return false !== stripos( substr( $body, 0, 2048 ), '<html' );
}

/** The value of one attribute in an <img ...> tag, or null when it is absent. Pure. */
function attr( $tag, $name ) {
	if ( preg_match( '/\s' . preg_quote( $name, '/' ) . '\s*=\s*("([^"]*)"|\'([^\']*)\'|([^\s>]+))/i', $tag, $m ) ) {
		return isset( $m[4] ) && '' !== $m[4] ? $m[4] : ( isset( $m[3] ) && '' !== $m[3] ? $m[3] : $m[2] );
	}
	return preg_match( '/\s' . preg_quote( $name, '/' ) . '(?=[\s\/>])/i', $tag ) ? '' : null;
}

/** Byte offsets where a tag pair opens (+1) and closes (-1), in document order. Pure. */
function tag_marks( $html, $name ) {
	$marks = [];
	if ( preg_match_all( '/<' . $name . '[\s>]/i', $html, $o, PREG_OFFSET_CAPTURE ) ) {
		foreach ( $o[0] as $hit ) {
			$marks[] = [ $hit[1], 1 ];
		}
	}
	if ( preg_match_all( '/<\/' . $name . '\s*>/i', $html, $c, PREG_OFFSET_CAPTURE ) ) {
		foreach ( $c[0] as $hit ) {
			$marks[] = [ $hit[1], -1 ];
		}
	}
	usort( $marks, function ( $a, $b ) {
		return $a[0] - $b[0];
	} );
	return $marks;
}

/** Nesting depth of a tag pair at a byte offset, given its marks (how many are open there). Pure. */
function depth_at( array $marks, $offset ) {
	$d = 0;
	foreach ( $marks as $m ) {
		if ( $m[0] >= $offset ) {
			break;
		}
		$d = max( 0, $d + $m[1] );
	}
	return $d;
}

/**
 * Part 1. Adds loading="lazy" (and decoding="async") to the offscreen images of a page. Pure: same HTML in, same out;
 * returns the input unchanged when it holds no images or the regex step fails.
 */
function lazy_images( $html, $eager = EAGER_COUNT ) {
	if ( ! is_string( $html ) || false === stripos( $html, '<img' ) ) {
		return $html;
	}
	if ( ! preg_match_all( '/<img\b[^>]*>/i', $html, $found, PREG_OFFSET_CAPTURE ) ) {
		return $html;
	}
	$headers   = tag_marks( $html, 'header' );
	$noscripts = tag_marks( $html, 'noscript' );
	$out       = '';
	$last      = 0;
	$content   = 0;
	foreach ( $found[0] as $hit ) {
		list( $tag, $pos ) = $hit;
		$new               = $tag;
		$in_header         = depth_at( $headers, $pos ) > 0;
		$in_noscript       = depth_at( $noscripts, $pos ) > 0;
		if ( ! $in_header && ! $in_noscript ) {
			$content++;
			$class    = (string) attr( $tag, 'class' );
			$eligible = $content > $eager
				&& null === attr( $tag, 'loading' )
				&& null === attr( $tag, 'fetchpriority' )
				&& null === attr( $tag, 'data-ph-eager' )
				&& '' !== (string) attr( $tag, 'width' )
				&& '' !== (string) attr( $tag, 'height' )
				&& false === stripos( $class, 'swiper' );
			if ( $eligible ) {
				$add = ' loading="lazy"';
				if ( null === attr( $tag, 'decoding' ) ) {
					$add .= ' decoding="async"';
				}
				$new = substr( $tag, 0, 4 ) . $add . substr( $tag, 4 );
			}
		}
		$out .= substr( $html, $last, $pos - $last ) . $new;
		$last = $pos + strlen( $tag );
	}
	return $out . substr( $html, $last );
}

/** The hero container's background image settings in Elementor data: [url, id], or null. Pure. */
function find_hero( array $nodes, $id = HERO_CONTAINER ) {
	foreach ( $nodes as $node ) {
		if ( ! is_array( $node ) ) {
			continue;
		}
		if ( isset( $node['id'] ) && $id === $node['id'] ) {
			$bg = isset( $node['settings']['background_image'] ) && is_array( $node['settings']['background_image'] ) ? $node['settings']['background_image'] : [];
			return [ isset( $bg['url'] ) ? (string) $bg['url'] : '', isset( $bg['id'] ) ? (int) $bg['id'] : 0 ];
		}
		if ( ! empty( $node['elements'] ) && is_array( $node['elements'] ) ) {
			$hit = find_hero( $node['elements'], $id );
			if ( null !== $hit ) {
				return $hit;
			}
		}
	}
	return null;
}

/**
 * The crop rectangle for an image: centred, MOBILE_CROP_WIDTH wide, full height, as [x, y, w, h]; null when the image
 * is not wider than the crop (then there is nothing to save). Pure.
 */
function crop_box( $width, $height, $crop = MOBILE_CROP_WIDTH ) {
	$width  = (int) $width;
	$height = (int) $height;
	if ( $height < 1 || $width <= $crop ) {
		return null;
	}
	return [ (int) floor( ( $width - $crop ) / 2 ), 0, (int) $crop, $height ];
}

/** Whether a stored crop record still describes the hero Elementor has now. Pure. */
function crop_is_current( $record, $hero_url ) {
	return is_array( $record ) && ! empty( $record['url'] ) && ! empty( $record['source'] ) && '' !== (string) $hero_url
		&& (string) $record['source'] === (string) $hero_url && 0 === strpos( (string) $record['url'], 'https://' );
}

/** The head tags for the phone crop: a phone-only preload and the phone-only background. Pure. */
function hero_head( $crop_url, $container = HERO_CONTAINER, $bp = MOBILE_BREAKPOINT ) {
	if ( '' === (string) $crop_url || ! preg_match( '/^[a-z0-9]+$/', (string) $container ) ) {
		return '';
	}
	$href = htmlspecialchars( (string) $crop_url, ENT_QUOTES );
	$css  = str_replace( [ '"', '\\', '<', '>', '(', ')' ], '', (string) $crop_url );
	return '<link rel="preload" as="image" href="' . $href . '" media="(max-width: ' . (int) $bp . 'px)" fetchpriority="high">' . "\n"
		. '<style id="ph-perf-hero">@media (max-width: ' . (int) $bp . 'px){.elementor-element-' . $container
		. '{background-image:url("' . $css . '") !important}}</style>' . "\n";
}

/**
 * The full-size hero preload (printed by PH Industry Enhancements) limited to screens wider than the breakpoint, so a
 * phone downloads only its crop. Only a preload of exactly $hero_url with no media attribute changes. Pure.
 */
function limit_desktop_preload( $html, $hero_url, $bp = MOBILE_BREAKPOINT ) {
	if ( ! is_string( $html ) || '' === (string) $hero_url ) {
		return $html;
	}
	$re  = '/<link\b(?=[^>]*\brel=["\']preload["\'])(?=[^>]*\bhref=["\']' . preg_quote( htmlspecialchars( (string) $hero_url, ENT_QUOTES ), '/' ) . '["\'])(?![^>]*\bmedia=)[^>]*>/i';
	$out = preg_replace_callback( $re, function ( $m ) use ( $bp ) {
		return '<link media="(min-width: ' . ( (int) $bp + 1 ) . 'px)"' . substr( $m[0], 5 );
	}, $html, 1 );
	return is_string( $out ) ? $out : $html;
}

/**
 * The output buffer's whole job: the page with its offscreen images lazy, or the page unchanged. Pure.
 */
function transform( $html, $status, array $headers, $eager = EAGER_COUNT, $hero_url = '', $lazy = true ) {
	if ( ! is_html_response( $status, $headers, $html ) ) {
		return $html;
	}
	$out = '' !== (string) $hero_url ? limit_desktop_preload( $html, $hero_url ) : $html;
	if ( $lazy ) {
		$out = lazy_images( $out, $eager );
	}
	return is_string( $out ) && '' !== $out ? $out : $html;
}

/* ---------------------------------------------------------------- WordPress side ------------------------------ */

/** This request, as should_buffer() reads it. */
function request_context() {
	$elementor_preview = isset( $_GET['elementor-preview'] ) || isset( $_GET['preview_id'] ) || isset( $_GET['elementor_library'] ) || isset( $_GET['preview'] ); // phpcs:ignore WordPress.Security.NonceVerification
	if ( ! $elementor_preview && class_exists( '\\Elementor\\Plugin' ) && isset( \Elementor\Plugin::$instance->preview ) && \Elementor\Plugin::$instance->preview->is_preview_mode() ) {
		$elementor_preview = true;
	}
	return [
		'admin'     => is_admin(),
		'rest'      => defined( 'REST_REQUEST' ) && REST_REQUEST,
		'ajax'      => defined( 'DOING_AJAX' ) && DOING_AJAX,
		'cron'      => defined( 'DOING_CRON' ) && DOING_CRON,
		'cli'       => defined( 'WP_CLI' ) && WP_CLI,
		'feed'      => is_feed(),
		'preview'   => $elementor_preview || is_preview() || is_customize_preview(),
		'logged_in' => is_user_logged_in(),
		'markdown'  => isset( $_GET['format'] ), // phpcs:ignore WordPress.Security.NonceVerification
		'method'    => isset( $_SERVER['REQUEST_METHOD'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REQUEST_METHOD'] ) ) : 'GET',
	];
}

/** The home hero as Elementor has it now: [url, id], or null. */
function current_hero() {
	$front = (int) get_option( 'page_on_front' );
	if ( ! $front ) {
		return null;
	}
	$data = get_post_meta( $front, '_elementor_data', true );
	$tree = is_string( $data ) ? json_decode( $data, true ) : $data;
	$hero = is_array( $tree ) ? find_hero( $tree ) : null;
	return is_array( $hero ) && '' !== $hero[0] ? $hero : null;
}

/** The crop record to use on this request (home page, part 2 on, record current), or null. */
function active_crop() {
	static $memo = false;
	if ( false !== $memo ) {
		return $memo;
	}
	$memo = null;
	if ( ! is_front_page() || ! apply_filters( 'ph_performance_hero_crop', true ) ) {
		return $memo;
	}
	$record = get_option( CROP_OPTION );
	$hero   = is_array( $record ) ? current_hero() : null;
	if ( $hero && crop_is_current( $record, $hero[0] ) ) {
		$memo = $record;
	}
	return $memo;
}

/** Makes (or re-makes) the phone crop of the current home hero. Admin only, through REST. */
function make_crop() {
	$hero = current_hero();
	if ( ! $hero ) {
		return new \WP_Error( 'ph_perf_no_hero', 'No background image on the home hero container ' . HERO_CONTAINER . '.', [ 'status' => 409 ] );
	}
	$id   = $hero[1] ? $hero[1] : attachment_url_to_postid( $hero[0] );
	$file = $id ? get_attached_file( $id ) : '';
	if ( ! $file || ! file_exists( $file ) ) {
		return new \WP_Error( 'ph_perf_no_file', 'The hero image file is not in the Media Library.', [ 'status' => 409 ] );
	}
	$editor = wp_get_image_editor( $file );
	if ( is_wp_error( $editor ) ) {
		return $editor;
	}
	$size = $editor->get_size();
	$box  = crop_box( $size['width'], $size['height'] );
	if ( ! $box ) {
		return new \WP_Error( 'ph_perf_small', 'The hero is not wider than ' . MOBILE_CROP_WIDTH . ' px; nothing to crop.', [ 'status' => 409 ] );
	}
	$editor->set_quality( CROP_QUALITY );
	$cropped = $editor->crop( $box[0], $box[1], $box[2], $box[3] );
	if ( is_wp_error( $cropped ) ) {
		return $cropped;
	}
	$uploads = wp_get_upload_dir();
	$dir     = trailingslashit( $uploads['basedir'] ) . 'ph-performance';
	wp_mkdir_p( $dir );
	$name  = sanitize_file_name( pathinfo( $file, PATHINFO_FILENAME ) . '-m' . MOBILE_CROP_WIDTH . '-' . substr( md5( $hero[0] . filemtime( $file ) ), 0, 8 ) . '.webp' );
	$saved = $editor->save( $dir . '/' . $name, 'image/webp' );
	if ( is_wp_error( $saved ) ) {
		return $saved;
	}
	$old = get_option( CROP_OPTION );
	if ( is_array( $old ) && ! empty( $old['path'] ) && $old['path'] !== $saved['path'] && 0 === strpos( $old['path'], $dir ) && file_exists( $old['path'] ) ) {
		wp_delete_file( $old['path'] );
	}
	$record = [
		'source' => $hero[0],
		'url'    => set_url_scheme( trailingslashit( $uploads['baseurl'] ) . 'ph-performance/' . $saved['file'], 'https' ),
		'path'   => $saved['path'],
		'width'  => (int) $saved['width'],
		'height' => (int) $saved['height'],
		'bytes'  => (int) filesize( $saved['path'] ),
		'box'    => $box,
		'made'   => gmdate( 'c' ),
		'ver'    => VER,
	];
	update_option( CROP_OPTION, $record, false );
	return $record;
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'ph-site/v1', '/performance/hero-crop', [
		[
			'methods'             => 'GET',
			'permission_callback' => function () {
				return current_user_can( 'manage_options' );
			},
			'callback'            => function () {
				$record = get_option( CROP_OPTION );
				$hero   = current_hero();
				return [ 'version' => VER, 'hero' => $hero ? $hero[0] : null, 'record' => is_array( $record ) ? $record : null, 'active' => $hero && crop_is_current( $record, $hero[0] ) ];
			},
		],
		[
			'methods'             => 'POST',
			'permission_callback' => function () {
				return current_user_can( 'manage_options' );
			},
			'callback'            => function () {
				return make_crop();
			},
		],
		[
			'methods'             => 'DELETE',
			'permission_callback' => function () {
				return current_user_can( 'manage_options' );
			},
			'callback'            => function () {
				$old = get_option( CROP_OPTION );
				if ( is_array( $old ) && ! empty( $old['path'] ) && false !== strpos( $old['path'], '/ph-performance/' ) && file_exists( $old['path'] ) ) {
					wp_delete_file( $old['path'] );
				}
				delete_option( CROP_OPTION );
				return [ 'deleted' => true ];
			},
		],
	] );
} );

add_action( 'wp_head', function () {
	if ( ! should_buffer( request_context() ) ) {
		return;
	}
	$crop = active_crop();
	if ( $crop ) {
		echo hero_head( $crop['url'] ); // phpcs:ignore WordPress.Security.EscapeOutput -- escaped in hero_head().
	}
}, 2 );

add_action( 'template_redirect', function () {
	if ( ! should_buffer( request_context() ) ) {
		return;
	}
	$lazy  = (bool) apply_filters( 'ph_performance_lazy', true );
	$crop  = active_crop();
	$hero  = $crop ? $crop['source'] : '';
	if ( ! $lazy && '' === $hero ) {
		return;
	}
	$eager = max( 0, (int) apply_filters( 'ph_performance_eager_count', EAGER_COUNT ) );
	ob_start( function ( $html ) use ( $eager, $hero, $lazy ) {
		return transform( $html, http_response_code(), headers_list(), $eager, $hero, $lazy );
	} );
}, 1 );
