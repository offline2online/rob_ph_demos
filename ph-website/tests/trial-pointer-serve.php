<?php
/**
 * One request to the site as PH Agent Endpoint's main.php handles it, in a process of its own (twins exit). Used by trial-pointer.test.php.
 *   php trial-pointer-serve.php '<json>'
 * { uri, format?, ua?, type: page|post|ph_help_article|404|tax, post: {post_status?, post_password?, noindex?}, html: the page as the
 *   theme and the other snippets print it, twin?: the twin another snippet serves (from template_redirect, priority 0), xrobots?: true }
 * Prints JSON: { status, headers, body }. WordPress is stubbed: hooks run in priority order, headers are collected.
 */
namespace AngieSnippets\PhAgentEndpoint___ID__ {
	function header( $h, $replace = true ) { \send( $h, $replace ); }
	function headers_list() { return $GLOBALS['sent']; }
	function headers_sent() { return false; }
	function http_response_code() { return $GLOBALS['status']; }
}
namespace {
	error_reporting( E_ALL );
	define( 'ABSPATH', '/' );
	$GLOBALS['req']    = json_decode( $argv[1], true );
	$GLOBALS['status'] = 200;
	$GLOBALS['hooks']  = array();
	$GLOBALS['sent']   = array( 'Content-Type: text/html; charset=UTF-8', 'Link: <https://personalisationhub.com/wp-json/>; rel="https://api.w.org/"' );
	function send( $h, $replace = true ) {
		$name = strtolower( strtok( $h, ':' ) );
		if ( $replace ) {
			$GLOBALS['sent'] = array_values( array_filter( $GLOBALS['sent'], function ( $l ) use ( $name ) { return strtolower( strtok( $l, ':' ) ) !== $name; } ) );
		}
		$GLOBALS['sent'][] = $h;
	}
	function add_action( $h, $f, $p = 10 ) { $GLOBALS['hooks'][ $h ][ $p ][] = $f; }
	function add_filter( $h, $f, $p = 10 ) { add_action( $h, $f, $p ); }
	function apply_filters( $h, $v ) { return $v; }
	function do_action() {}
	function did_action() { return 0; }
	function get_option( $k, $d = false ) { return $d; }
	function get_transient() { return false; }
	function set_transient() {}
	function wp_unslash( $s ) { return $s; }
	function wp_parse_url( $u, $c = -1 ) { return parse_url( $u, $c ); }
	function wp_strip_all_tags( $s ) { return strip_tags( (string) $s ); }
	function esc_url( $u ) { return $u; }
	function status_header( $c ) { $GLOBALS['status'] = $c; }
	function nocache_headers() {}
	function is_feed() { return false; }
	function is_admin() { return false; }
	function is_404() { return '404' === $GLOBALS['req']['type']; }
	function is_tax() { return 'tax' === $GLOBALS['req']['type']; }
	function is_singular( $t ) { return in_array( $GLOBALS['req']['type'], (array) $t, true ); }
	function get_queried_object_id() { return $GLOBALS['req']['post']['ID'] ?? 900; }
	function get_queried_object() { return get_post( 900 ); }
	function get_post( $id ) {
		return (object) array_merge( array( 'ID' => 900, 'post_type' => $GLOBALS['req']['type'], 'post_status' => 'publish', 'post_password' => '', 'post_title' => 'A new page', 'post_excerpt' => 'A summary.', 'post_modified_gmt' => 'x', 'post_content' => $GLOBALS['req']['html'] ), $GLOBALS['req']['post'] ?? array() );
	}
	function get_post_meta( $id, $k ) { return '_seopress_robots_index' === $k && ! empty( $GLOBALS['req']['post']['noindex'] ) ? 'yes' : ''; }
	function get_the_title( $p ) { return $p->post_title; }
	function get_permalink( $p = null ) { return 'https://personalisationhub.com' . ( $GLOBALS['req']['permalink'] ?? strtok( $GLOBALS['req']['uri'], '?' ) ); }
	function get_term_link( $t ) { return get_permalink(); }

	$_SERVER['REQUEST_URI']     = $GLOBALS['req']['uri'];
	$_SERVER['HTTP_USER_AGENT'] = $GLOBALS['req']['ua'] ?? 'Mozilla/5.0';
	if ( isset( $GLOBALS['req']['format'] ) ) {
		$_GET['format'] = $GLOBALS['req']['format'];
	}
	require dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/main.php';
	if ( isset( $GLOBALS['req']['twin'], $_GET['format'] ) ) {
		add_action( 'template_redirect', function () {
			send( 'Content-Type: text/markdown; charset=utf-8' );
			echo $GLOBALS['req']['twin'];
			exit;
		}, 0 );
	}
	if ( ! empty( $GLOBALS['req']['xrobots'] ) ) {
		add_action( 'template_redirect', function () { send( 'X-Robots-Tag: noindex, follow' ); }, 5 );
	}
	if ( 404 === (int) $GLOBALS['req']['type'] ) {
		$GLOBALS['status'] = 404;
	}
	ob_start();
	$GLOBALS['level'] = ob_get_level();
	register_shutdown_function( function () {
		while ( ob_get_level() > $GLOBALS['level'] ) {
			ob_end_flush(); // As WordPress does at shutdown: the snippet's own buffer finishes the response.
		}
		echo json_encode( array( 'status' => $GLOBALS['status'], 'headers' => $GLOBALS['sent'], 'body' => ob_get_clean() ) );
	} );
	ksort( $GLOBALS['hooks']['template_redirect'] );
	foreach ( $GLOBALS['hooks']['template_redirect'] as $list ) {
		foreach ( $list as $f ) {
			$f();
		}
	}
	echo $GLOBALS['req']['html'];
}
