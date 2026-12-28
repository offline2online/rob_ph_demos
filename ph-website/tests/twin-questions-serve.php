<?php
/**
 * Asks the PH Agent Endpoint for one address in a process of its own (the routes exit). Used by twin-questions.test.php.
 *   php twin-questions-serve.php <md|full|tool> <loop: ok|empty> [queried page id, 0 for none]
 * The page builder is a stand-in whose FAQ loop asks which page is being viewed, as faq-entries.php's does. Prints JSON:
 * { headers, body, stored: transient keys, restored: the request's own query and post are back }.
 */
namespace AngieSnippets\PhAgentEndpoint___ID__ {
	function header( $h ) { $GLOBALS['sent'][] = $h; }
}
namespace AngieSnippets\PhIndustryEnhancements_10063 {
	const QA = array( 7020 => array( array( 'What is digital signage?', 'A1.' ), array( "What\u{2019}s \"live\" & on now?", 'A2.' ) ), 3266 => array( array( 'What is a white label platform?', 'A3.' ) ), 9001 => array( array( 'What is a new page?', 'A4.' ) ) );
	function faq_moved( $id ) { return isset( QA[ $id ] ); }
	function faq_entries_qa_md( $id ) { return QA[ $id ] ?? array(); }
}
namespace Elementor {
	class Plugin { public static $instance; public $frontend; }
	class Frontend {
		public function get_builder_content_for_display( $id ) {
			$loop = '';
			foreach ( 'ok' === $GLOBALS['loop'] ? ( \AngieSnippets\PhIndustryEnhancements_10063\QA[ get_queried_object_id() ] ?? array() ) : array() as $e ) {
				$loop .= '<details class="ph-faq-entry"><summary>' . htmlspecialchars( $e[0], ENT_QUOTES | ENT_HTML5 ) . '</summary><p>' . $e[1] . '</p></details>';
			}
			$GLOBALS['main'][] = is_main_query();
			return "<h1>Page $id</h1><p>Text.</p><h2>Page $id Questions</h2><div class=\"ph-faq-loop\">$loop</div>";
		}
	}
	Plugin::$instance = new Plugin();
	Plugin::$instance->frontend = new Frontend();
}
namespace {
	error_reporting( E_ALL );
	define( 'ABSPATH', '/' );
	class WP_Query { public $is_page = false; public $is_singular = false; public $queried_object; public $queried_object_id; public $post; public $posts; public $post_count = 0; public $found_posts = 0; }
	$GLOBALS['loop'] = $argv[2];
	$GLOBALS['sent'] = $GLOBALS['stored'] = $GLOBALS['hooks'] = $GLOBALS['main'] = array();
	$mk = function ( $id, $t ) { return (object) array( 'ID' => $id, 'post_type' => 'page', 'post_status' => 'publish', 'post_password' => '', 'post_title' => $t, 'post_excerpt' => '', 'post_modified_gmt' => 'x', 'post_content' => '' ); };
	$GLOBALS['posts'] = array( 7020 => $mk( 7020, 'Digital Signage' ), 3266 => $mk( 3266, 'White Label' ), 7062 => $mk( 7062, 'Privacy' ), 9001 => $mk( 9001, 'A new page' ) ); // 9001: on no allow-list, served by the 1.10.0 route.
	$own = (int) ( $argv[3] ?? 0 );
	$GLOBALS['wp_query'] = $GLOBALS['wp_the_query'] = new WP_Query();
	$GLOBALS['post'] = $GLOBALS['posts'][ $own ] ?? null;
	if ( $own ) { $GLOBALS['wp_query']->is_singular = true; $GLOBALS['wp_query']->queried_object = $GLOBALS['posts'][ $own ]; $GLOBALS['wp_query']->queried_object_id = $own; }
	function add_action( $h, $f, $p = 10 ) { $GLOBALS['hooks'][ $h ][] = $f; }
	function add_filter( $h, $f, $p = 10 ) {}
	function apply_filters( $h, $v ) { return $v; }
	function get_option( $k, $d = false ) { return $d; }
	function get_transient() { return false; }
	function set_transient( $k ) { $GLOBALS['stored'][] = $k; }
	function get_post( $id ) { return $GLOBALS['posts'][ (int) $id ] ?? null; }
	function get_post_meta() { return ''; }
	function get_page_by_path() { return null; }
	function get_the_title( $p ) { return $p->post_title; }
	function wp_strip_all_tags( $s ) { return strip_tags( (string) $s ); }
	function is_singular() { return $GLOBALS['wp_query']->is_singular; }
	function is_feed() { return false; }
	function is_404() { return false; }
	function get_permalink( $p ) { return 'https://personalisationhub.com/new-page/'; }
	function is_main_query() { return $GLOBALS['wp_query'] === $GLOBALS['wp_the_query']; }
	function get_queried_object_id() { return (int) $GLOBALS['wp_query']->queried_object_id; }
	function wp_unslash( $s ) { return $s; }
	function wp_parse_url( $u, $c = -1 ) { return parse_url( $u, $c ); }
	function home_url( $p = '' ) { return 'https://personalisationhub.com' . $p; }
	function status_header() {}
	function nocache_headers() { $GLOBALS['sent'][] = 'Cache-Control: no-cache, must-revalidate, max-age=0, no-store, private'; }
	$_SERVER['REQUEST_URI'] = 'full' === $argv[1] ? '/llms-full.txt' : ( 9001 === $own ? '/new-page/?format=md' : '/digital-signage/?format=md' );
	if ( 'md' === $argv[1] ) { $_GET['format'] = 'md'; }
	require dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/main.php';
	$q0 = $GLOBALS['wp_query'];
	$p0 = $GLOBALS['post'];
	ob_start();
	register_shutdown_function( function () use ( $q0, $p0 ) {
		$body = ob_get_clean();
		echo json_encode( array( 'headers' => $GLOBALS['sent'], 'body' => $body, 'stored' => $GLOBALS['stored'], 'restored' => $q0 === $GLOBALS['wp_query'] && $p0 === $GLOBALS['post'], 'main' => $GLOBALS['main'] ) );
	} );
	if ( 'tool' === $argv[1] ) {
		echo \AngieSnippets\PhAgentEndpoint___ID__\call_tool_cached( 'get_feature', array( 'slug' => 'digital-signage' ) )['content'][0]['text'];
		exit;
	}
	foreach ( $GLOBALS['hooks']['template_redirect'] as $f ) {
		$f();
	}
}
