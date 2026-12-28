<?php
/** Offline tests for the PH Quiet Versions snippet: php ph-website/tests/quiet-versions.test.php */
error_reporting( E_ALL );
$root = sys_get_temp_dir() . '/ph-quiet-versions-root-' . getmypid() . '/';
@mkdir( $root );
define( 'ABSPATH', $root );
define( 'HOUR_IN_SECONDS', 3600 );
define( 'NONCE_SALT', 'test-salt' );
define( 'ELEMENTOR_VERSION', '3.25.4' );
$fails = 0; $n = 0;
function ok( $c, $m ) { global $fails, $n; $n++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }

/* WordPress stubs: record hooks so the test can drive them. */
$GLOBALS['hooks'] = array(); $GLOBALS['removed'] = array(); $GLOBALS['opt'] = array(); $GLOBALS['tr'] = array(); $GLOBALS['sched'] = 0;
function add_action( $h, $cb, $p = 10, $a = 1 ) { $GLOBALS['hooks'][ $h ][] = array( $cb, $p ); }
function add_filter( $h, $cb, $p = 10, $a = 1 ) { add_action( $h, $cb, $p, $a ); }
function remove_action( $h, $cb ) { $GLOBALS['removed'][] = array( $h, $cb ); }
function get_bloginfo( $k ) { return 'version' === $k ? '6.7.1' : ''; }
function wp_delete_file( $p ) { @unlink( $p ); }
function __return_empty_string() { return ''; }
function update_option( $k, $v ) { $GLOBALS['opt'][ $k ] = $v; return true; }
function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['opt'] ) ? $GLOBALS['opt'][ $k ] : $d; }
function set_transient( $k, $v ) { $GLOBALS['tr'][ $k ] = $v; }
function get_transient( $k ) { return isset( $GLOBALS['tr'][ $k ] ) ? $GLOBALS['tr'][ $k ] : false; }
function wp_next_scheduled() { return $GLOBALS['sched'] ? time() : false; }
function wp_schedule_event() { $GLOBALS['sched']++; }
function hooked( $h ) { $r = isset( $GLOBALS['hooks'][ $h ] ) ? $GLOBALS['hooks'][ $h ] : array(); usort( $r, function ( $a, $b ) { return $a[1] <=> $b[1]; } ); return $r; }
function run_hook( $h, ...$args ) { foreach ( hooked( $h ) as $x ) { call_user_func_array( $x[0], $args ); } }
function run_filter( $h, $v ) { foreach ( hooked( $h ) as $x ) { $v = call_user_func( $x[0], $v ); } return $v; }

$dir = dirname( __DIR__ ) . '/snippets/ph-quiet-versions';
$raw = file_get_contents( $dir . '/main.php' );
ok( substr_count( $raw, '__ID__' ) === 1, 'main.php carries __ID__ once (namespace), replaced by the snippet id on deploy' );
file_put_contents( sys_get_temp_dir() . '/ph-quiet-versions-main.php', str_replace( '__ID__', '1', $raw ) );
require sys_get_temp_dir() . '/ph-quiet-versions-main.php';
use function AngieSnippets\PhQuietVersions_1\{strip_generators,hidden_versions,mask,clean_src,remove_files};

/* 1. WordPress generator removed from the head and from every feed type. */
ok( in_array( array( 'wp_head', 'wp_generator' ), $GLOBALS['removed'], true ), 'wp_generator removed from wp_head' );
foreach ( array( 'rss2_head', 'commentsrss2_head', 'rss_head', 'rdf_header', 'atom_head', 'comments_atom_head', 'opml_head' ) as $h ) {
	ok( in_array( array( $h, 'the_generator' ), $GLOBALS['removed'], true ), "the_generator removed from $h" );
}
ok( run_filter( 'the_generator', '<generator>https://wordpress.org/?v=6.7.1</generator>' ) === '', 'the_generator filter empties the feed generator' );

/* 2. Every <meta name="generator"> stripped, nothing else touched. */
$head = "<meta charset=\"UTF-8\">\n<meta name=\"generator\" content=\"WordPress 6.7.1\" />\n"
	. "<meta name='generator' content='Elementor 3.25.4; features: e_font_icon_svg; settings: css_print_method-external'>\n"
	. "<meta content=\"Site Kit by Google 1.140.0\" name=\"generator\">\n<META NAME=\"Generator\" CONTENT=\"Other 1.0\">\n"
	. "<meta name=\"generator-x\" content=\"keep\">\n<meta name=\"description\" content=\"generator of growth\">\n<link rel=\"stylesheet\" href=\"/a.css\">\n";
$out = strip_generators( $head );
foreach ( array( 'WordPress 6.7.1', 'Elementor 3.25.4', 'Site Kit by Google', 'Other 1.0' ) as $gone ) {
	ok( strpos( $out, $gone ) === false, "generator stripped: $gone" );
}
foreach ( array( '<meta charset="UTF-8">', 'name="generator-x"', 'generator of growth', '<link rel="stylesheet" href="/a.css">' ) as $kept ) {
	ok( strpos( $out, $kept ) !== false, "kept: $kept" );
}
ok( strip_generators( '' ) === '', 'empty head' );

/* 3. The wp_head buffer wraps every other wp_head callback and strips what they print. */
$h = hooked( 'wp_head' );
ok( count( $h ) === 2 && $h[0][1] === PHP_INT_MIN && $h[1][1] === PHP_INT_MAX, 'buffer opens first and closes last on wp_head' );
ob_start();
$h[0][0]();
echo "<meta name=\"generator\" content=\"Elementor 3.25.4\">\n<title>Home</title>\n";
$h[1][0]();
$printed = ob_get_clean();
ok( $printed === "<title>Home</title>\n", 'wp_head output keeps the page and loses the generator' );
ob_start();
$h[1][0](); // closing without an open buffer must not swallow the caller's buffer
echo 'x';
ok( ob_get_clean() === 'x', 'close without open is a no-op' );

/* 4. Version numbers in asset URLs become a stable hash; other ver values stay. */
ok( hidden_versions() === array( '6.7.1', '3.25.4' ), 'hides the WordPress and Elementor versions' );
ok( mask( '6.7.1' ) === mask( '6.7.1' ) && mask( '6.7.1' ) !== mask( '6.7.2' ) && strlen( mask( '6.7.1' ) ) === 10, 'mask is stable, changes with the version' );
ok( strpos( mask( '6.7.1' ), '6.7' ) === false, 'mask does not contain the version' );
$wp = run_filter( 'script_loader_src', 'https://personalisationhub.com/wp-includes/js/jquery/jquery.min.js?ver=6.7.1' );
ok( strpos( $wp, '6.7.1' ) === false && strpos( $wp, '?ver=' . mask( '6.7.1' ) ) !== false, 'WordPress ver masked on scripts' );
$el = run_filter( 'style_loader_src', 'https://personalisationhub.com/wp-content/plugins/elementor/assets/css/frontend.min.css?a=1&ver=3.25.4' );
ok( strpos( $el, '3.25.4' ) === false && strpos( $el, '?a=1&ver=' . mask( '3.25.4' ) ) !== false, 'Elementor ver masked on styles, other args kept' );
$own = 'https://personalisationhub.com/wp-content/uploads/elementor/css/post-7020.css?ver=1733900000';
ok( run_filter( 'style_loader_src', $own ) === $own, 'a timestamp ver is untouched' );
ok( clean_src( false, array( '1' ) ) === false && clean_src( '/x.js', array( '1' ) ) === '/x.js', 'no src or no ver: unchanged' );
$cfg = run_filter( 'elementor/frontend/localize_settings', array( 'version' => '3.25.4', 'is_static' => false ) );
ok( $cfg['version'] === mask( '3.25.4' ) && $cfg['is_static'] === false, 'elementorFrontendConfig.version masked' );

/* 5. readme.html and license.txt deleted, and again after a core update. */
file_put_contents( $root . 'readme.html', '<h1>WordPress</h1> Version 6.7.1' );
file_put_contents( $root . 'license.txt', 'GPL' );
file_put_contents( $root . 'index.php', '<?php' );
run_hook( 'init' );
ok( ! file_exists( $root . 'readme.html' ) && ! file_exists( $root . 'license.txt' ), 'init deletes readme.html and license.txt' );
ok( file_exists( $root . 'index.php' ), 'nothing else is deleted' );
ok( $GLOBALS['opt']['ph_quiet_versions_state']['files'] === array( 'readme.html' => 'deleted', 'license.txt' => 'deleted' ), 'state recorded' );
ok( $GLOBALS['sched'] === 1, 'daily check scheduled' );
file_put_contents( $root . 'readme.html', 'restored by a core update' );
run_hook( 'init' );
ok( file_exists( $root . 'readme.html' ), 'init is throttled to hourly' );
run_hook( 'upgrader_process_complete', null, array( 'type' => 'plugin' ) );
ok( file_exists( $root . 'readme.html' ), 'a plugin update does not trigger it' );
run_hook( 'upgrader_process_complete', null, array( 'type' => 'core' ) );
ok( ! file_exists( $root . 'readme.html' ), 'a core update deletes it again' );
file_put_contents( $root . 'license.txt', 'GPL' );
run_hook( '_core_updated_successfully', '6.7.2' );
ok( ! file_exists( $root . 'license.txt' ), '_core_updated_successfully deletes it again' );
file_put_contents( $root . 'readme.html', 'x' );
run_hook( 'ph_quiet_versions_daily' );
ok( ! file_exists( $root . 'readme.html' ), 'the daily cron deletes it' );
ok( remove_files( $root ) === array( 'readme.html' => 'absent', 'license.txt' => 'absent' ), 'absent files reported absent' );
ok( isset( $GLOBALS['hooks']['rest_api_init'] ), 'status route registered' );

/* 6. MANIFEST.json matches the committed files. */
$man = json_decode( file_get_contents( dirname( __DIR__ ) . '/snippets/MANIFEST.json' ), true );
$entry = null;
foreach ( $man as $s ) { if ( isset( $s['folder'] ) && 'ph-quiet-versions' === $s['folder'] ) { $entry = $s; } }
ok( is_array( $entry ), 'MANIFEST.json lists ph-quiet-versions' );
if ( $entry ) {
	foreach ( $entry['files'] as $f ) {
		$b = file_get_contents( $dir . '/' . $f['name'] );
		ok( strlen( $b ) === $f['bytes'] && hash( 'sha256', $b ) === $f['sha256'], 'manifest matches ' . $f['name'] );
	}
}

@unlink( $root . 'index.php' ); @rmdir( $root );
echo "quiet-versions: $n checks, $fails failed\n";
exit( $fails ? 1 : 0 );
