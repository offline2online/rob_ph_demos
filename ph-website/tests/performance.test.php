<?php
/** Offline tests for the PH Performance snippet (lazy-loading offscreen images): php ph-website/tests/performance.test.php */
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
$fails = 0; $n = 0;
function ok( $c, $m ) { global $fails, $n; $n++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }

/* WordPress stubs: just enough to load main.php. */
$GLOBALS['actions'] = array();
function add_action( $hook, $cb, $prio = 10 ) { $GLOBALS['actions'][] = array( $hook, $cb, $prio ); }
function add_filter( $hook, $cb, $prio = 10 ) { $GLOBALS['actions'][] = array( $hook, $cb, $prio ); }

$dir = dirname( __DIR__ ) . '/snippets/ph-performance';
$raw = file_get_contents( $dir . '/main.php' );
ok( 1 === substr_count( $raw, '__ID__' ), 'main.php carries the __ID__ placeholder exactly once' );
file_put_contents( sys_get_temp_dir() . '/ph-performance-main.php', str_replace( '__ID__', '1', $raw ) );
require sys_get_temp_dir() . '/ph-performance-main.php';
use function AngieSnippets\PhPerformance_1\{should_buffer,is_html_response,attr,lazy_images,transform,find_hero,crop_box,crop_is_current,hero_head,limit_desktop_preload};
use const AngieSnippets\PhPerformance_1\{EAGER_COUNT,VER,HERO_CONTAINER,MOBILE_BREAKPOINT,MOBILE_CROP_WIDTH};

function imgs( $html ) { preg_match_all( '/<img\b[^>]*>/i', $html, $m ); return $m[0]; }
function lazy_count( $html ) { return count( array_filter( imgs( $html ), function ( $t ) { return null !== attr( $t, 'loading' ) && 'lazy' === attr( $t, 'loading' ); } ) ); }

/* 1. Which requests are buffered. */
ok( should_buffer( array( 'method' => 'GET' ) ), 'a front-end GET is buffered' );
ok( should_buffer( array( 'method' => 'head' ) ), 'HEAD too' );
ok( ! should_buffer( array( 'method' => 'POST' ) ), 'not POST' );
foreach ( array( 'admin', 'rest', 'ajax', 'cron', 'cli', 'feed', 'preview', 'logged_in', 'markdown' ) as $k ) {
	ok( ! should_buffer( array( 'method' => 'GET', $k => true ) ), "not when $k" );
}

/* 2. Which responses are touched. */
$page = '<!DOCTYPE html><html><body><p>x</p></body></html>';
ok( is_html_response( 200, array( 'Content-Type: text/html; charset=UTF-8' ), $page ), 'a 200 text/html page' );
ok( is_html_response( 200, array(), $page ), 'no content-type header but an <html> document' );
ok( ! is_html_response( 404, array( 'Content-Type: text/html' ), $page ), 'not a 404' );
ok( ! is_html_response( 301, array(), '' ), 'not a redirect' );
ok( ! is_html_response( 200, array( 'Content-Type: text/markdown; charset=utf-8' ), "# Title\n<img src=x width=1 height=1>" ), 'not a markdown twin' );
ok( ! is_html_response( 200, array( 'Content-Type: application/json' ), '{"a":"<img>"}' ), 'not JSON' );
ok( ! is_html_response( 200, array(), '<img src="a.png" width="1" height="1">' ), 'not a fragment without <html>' );
$md = "# Title\n<img src=\"a.png\" width=\"1\" height=\"1\">";
ok( $md === transform( $md, 200, array( 'Content-Type: text/markdown' ) ), 'transform leaves a non-HTML body byte for byte' );

/* 3. attr() reads quoted, unquoted and bare attributes, and does not confuse data-loading with loading. */
ok( 'lazy' === attr( '<img loading="lazy">', 'loading' ) && 'eager' === attr( "<img loading='eager'>", 'loading' ) && 'x' === attr( '<img loading=x>', 'loading' ), 'attr reads quoted and unquoted values' );
ok( '' === attr( '<img data-ph-eager src=a>', 'data-ph-eager' ), 'a bare attribute reads as empty string' );
ok( null === attr( '<img data-loading="lazy">', 'loading' ), 'data-loading is not loading' );

/* 4. The rules, on a synthetic page. */
$h = '<!DOCTYPE html><html><body>'
	. '<header class="elementor-location-header"><img src="logo.png" width="350" height="100"><header class="inner"><img src="logo2.png" width="350" height="100"></header><img src="logo3.png" width="10" height="10"></header>'
	. '<img src="c1.png" width="10" height="10"><img src="c2.png" width="10" height="10"><img src="c3.png" width="10" height="10">'
	. '<img src="c4.png" width="10" height="10">'
	. '<img src="nodims.png">'
	. '<img src="w-only.png" width="10">'
	. '<img src="already.png" width="10" height="10" loading="eager">'
	. '<img src="hero.png" width="10" height="10" fetchpriority="high">'
	. '<img class="swiper-slide-image" src="slide.png" width="10" height="10">'
	. '<img src="pinned.png" width="10" height="10" data-ph-eager>'
	. '<noscript><img src="ns.png" width="10" height="10"></noscript>'
	. '<IMG SRC="upper.png" WIDTH="10" HEIGHT="10" decoding="sync">'
	. '<img src="c5.png" width="10" height="10"/>'
	. '</body></html>';
$o = lazy_images( $h );
$t = array();
foreach ( imgs( $o ) as $tag ) { $t[ preg_replace( '/^.*?src="([^"]+)".*$/is', '$1', $tag ) ] = $tag; }
$t_upper = preg_grep( '/upper\.png/', imgs( $o ) );
$is_lazy = function ( $src ) use ( $t ) { return isset( $t[ $src ] ) && 'lazy' === attr( $t[ $src ], 'loading' ); };
ok( ! $is_lazy( 'logo.png' ) && ! $is_lazy( 'logo2.png' ) && ! $is_lazy( 'logo3.png' ), 'header images stay eager, nested <header> included' );
ok( ! $is_lazy( 'c1.png' ) && ! $is_lazy( 'c2.png' ) && ! $is_lazy( 'c3.png' ), 'the first ' . EAGER_COUNT . ' content images stay eager' );
ok( $is_lazy( 'c4.png' ) && $is_lazy( 'c5.png' ), 'later content images become lazy' );
ok( false !== strpos( $t['c4.png'], 'decoding="async"' ), 'decoding="async" is added where missing' );
ok( ! $is_lazy( 'nodims.png' ) && ! $is_lazy( 'w-only.png' ), 'an image without width and height is left alone (no layout shift)' );
ok( 'eager' === attr( $t['already.png'], 'loading' ) && 1 === substr_count( $t['already.png'], 'loading=' ), 'an existing loading attribute is kept, never doubled' );
ok( ! $is_lazy( 'hero.png' ), 'a fetchpriority image (LCP) stays eager' );
ok( ! $is_lazy( 'slide.png' ), 'a slider (swiper) image stays eager' );
ok( ! $is_lazy( 'pinned.png' ), 'data-ph-eager pins an image eager' );
ok( false === strpos( $o, '<noscript><img loading' ), 'a <noscript> image is left alone' );
$u = array_values( $t_upper )[0];
ok( 'lazy' === attr( $u, 'loading' ) && 1 === substr_count( strtolower( $u ), 'decoding=' ) && 'sync' === attr( $u, 'decoding' ), 'upper-case tags work and an existing decoding is kept' );
ok( strlen( $o ) > strlen( $h ) && str_replace( array( ' loading="lazy"', ' decoding="async"' ), '', $o ) === $h, 'nothing but the two attributes is added; everything else is byte for byte' );
ok( $o === lazy_images( $o ), 'running it twice changes nothing more' );
ok( $h === lazy_images( $h, 100 ), 'eager count above the image count leaves the page unchanged' );
ok( 'no images here' === lazy_images( 'no images here' ), 'a page without images is returned as is' );
ok( lazy_count( lazy_images( $h, 4 ) ) === lazy_count( $o ) - 1, 'raising the eager count by one keeps one more image eager' );
ok( $o === transform( $h, 200, array( 'Content-Type: text/html; charset=UTF-8' ) ), 'transform applies lazy_images to a 200 HTML page' );
ok( $h === transform( $h, 500, array( 'Content-Type: text/html' ) ), 'transform leaves an error page alone' );

/* 5. The live pages (structural extracts of 14 Dec 2026: every img, header, noscript and preload tag, in order). */
$expect = array(
	// fixture => [images, lazy before, lazy after]
	'perf-home.html'         => array( 40, 9, 25 ),
	'perf-retail-media.html' => array( 94, 9, 89 ),
	'perf-grocery.html'      => array( 94, 9, 89 ),
);
foreach ( $expect as $file => $want ) {
	$src = file_get_contents( __DIR__ . '/fixtures/' . $file );
	$out = transform( $src, 200, array( 'Content-Type: text/html; charset=UTF-8' ) );
	ok( count( imgs( $src ) ) === $want[0] && lazy_count( $src ) === $want[1], "$file: fixture has {$want[0]} images, {$want[1]} lazy" );
	ok( lazy_count( $out ) === $want[2], "$file: {$want[2]} images lazy after (got " . lazy_count( $out ) . ')' );
	$before = imgs( $src );
	$after  = imgs( $out );
	$header_ok = true; $first_ok = true; $dims_ok = true; $content = 0;
	foreach ( $after as $i => $tag ) {
		$changed = $tag !== $before[ $i ];
		if ( $changed && ( null === attr( $before[ $i ], 'width' ) || null === attr( $before[ $i ], 'height' ) ) ) { $dims_ok = false; }
		if ( $i < 2 && $changed ) { $header_ok = false; } // the first two images are the header logo (desktop and phone header)
		if ( false !== stripos( $before[ $i ], 'fetchpriority' ) && $changed ) { $first_ok = false; }
	}
	ok( $header_ok, "$file: the header logo stays eager" );
	ok( $dims_ok, "$file: only images with width and height change" );
	ok( $first_ok, "$file: an image with fetchpriority never changes" );
	if ( 'perf-home.html' === $file ) {
		ok( 1 === preg_match( '/<link rel="preload" as="image" href="[^"]*home-hero-bg\.webp" fetchpriority="high">/', $out ), 'home: the hero background preload is untouched' );
	}
}

/* 6. Part 2: the home hero's phone crop. */
$hero_url = 'https://personalisationhub.com/wp-content/uploads/2026/11/home-hero-bg.webp';
$crop_url = 'https://personalisationhub.com/wp-content/uploads/ph-performance/home-hero-bg-m768-0123abcd.webp';
$tree = array( array( 'id' => 'aaa', 'elements' => array( array( 'id' => '155fba3', 'settings' => array( 'background_image' => array( 'url' => $hero_url, 'id' => 10500 ) ), 'elements' => array() ) ) ) );
ok( array( $hero_url, 10500 ) === find_hero( $tree ), 'find_hero reads the hero container\'s background image from nested Elementor data' );
ok( null === find_hero( array( array( 'id' => 'x', 'elements' => array() ) ) ), 'find_hero: no container, null' );
ok( '155fba3' === HERO_CONTAINER && 767 === MOBILE_BREAKPOINT && 768 === MOBILE_CROP_WIDTH, 'the crop covers every viewport up to Elementor\'s mobile breakpoint' );
ok( array( 1056, 0, 768, 1760 ) === crop_box( 2880, 1760 ), 'the live hero (2880 x 1760) crops to its centred 768 px strip, full height' );
ok( array( 116, 0, 768, 500 ) === crop_box( 1001, 500 ), 'odd widths round the offset down' );
ok( null === crop_box( 768, 1760 ) && null === crop_box( 500, 500 ) && null === crop_box( 2880, 0 ), 'nothing to crop when the image is not wider than the strip' );
$rec = array( 'source' => $hero_url, 'url' => $crop_url );
ok( crop_is_current( $rec, $hero_url ), 'a record for the current hero is used' );
ok( ! crop_is_current( $rec, 'https://personalisationhub.com/wp-content/uploads/2027/01/new-hero.webp' ), 'a record for an older hero is ignored (the page stays as Elementor draws it)' );
ok( ! crop_is_current( false, $hero_url ) && ! crop_is_current( array( 'source' => $hero_url ), $hero_url ) && ! crop_is_current( $rec, '' ), 'no record, no crop url or no hero: not used' );
ok( ! crop_is_current( array( 'source' => $hero_url, 'url' => 'http://x/a.webp' ), $hero_url ), 'only an https crop url is used' );
$head = hero_head( $crop_url );
ok( 1 === substr_count( $head, '<link rel="preload" as="image" href="' . $crop_url . '" media="(max-width: 767px)" fetchpriority="high">' ), 'phones preload the crop, with fetchpriority' );
ok( false !== strpos( $head, '@media (max-width: 767px){.elementor-element-155fba3{background-image:url("' . $crop_url . '") !important}}' ), 'phones draw the crop as the hero background (same size and position rules as before)' );
ok( false === strpos( $head, 'background-size' ) && false === strpos( $head, 'background-position' ), 'only the image changes, never its size or position' );
ok( '' === hero_head( '' ) && '' === hero_head( $crop_url, 'bad id"' ), 'no url or a bad container id: nothing printed' );
ok( false === strpos( hero_head( 'https://x/a").b{c:d}<script>.webp' ), '<script' ), 'a hostile url cannot break out of the style or attribute' );
$pre = '<head><link rel="preload" as="image" href="' . $hero_url . '" fetchpriority="high">' . "\n" . '<link rel="preload" as="image" href="https://x/other.webp"></head>';
$lim = limit_desktop_preload( $pre, $hero_url );
ok( false !== strpos( $lim, '<link media="(min-width: 768px)" rel="preload" as="image" href="' . $hero_url . '" fetchpriority="high">' ), 'the full-size hero preload is limited to screens wider than 767 px' );
ok( false !== strpos( $lim, '<link rel="preload" as="image" href="https://x/other.webp">' ), 'other preloads are untouched' );
ok( $lim === limit_desktop_preload( $lim, $hero_url ), 'a preload that already has media is not changed again' );
ok( $pre === limit_desktop_preload( $pre, '' ), 'no hero: unchanged' );
$home = file_get_contents( __DIR__ . '/fixtures/perf-home.html' );
$h2   = transform( $home, 200, array( 'Content-Type: text/html' ), EAGER_COUNT, $hero_url );
ok( 1 === preg_match( '/<link media="\(min-width: 768px\)" rel="preload" as="image" href="[^"]*home-hero-bg\.webp" fetchpriority="high">/', $h2 ), 'home fixture: with a current crop, the live hero preload becomes desktop-only' );
ok( lazy_count( $h2 ) === 25, 'home fixture: and the images are still lazy-loaded' );
ok( transform( $home, 200, array( 'Content-Type: text/html' ), EAGER_COUNT, '', false ) === $home, 'part 1 off and no crop: the page is byte for byte the same' );

/* 7. Hooks: the buffer, the head tags and the admin endpoint; no script or style loader filters. */
$hooks = array_column( $GLOBALS['actions'], 0 );
sort( $hooks );
ok( array( 'rest_api_init', 'template_redirect', 'wp_head' ) === $hooks, 'hooked on rest_api_init, template_redirect and wp_head only: ' . implode( ',', $hooks ) );
ok( false !== strpos( $raw, "'/performance/hero-crop'" ) && 3 === substr_count( $raw, "return current_user_can( 'manage_options' );" ), 'the hero-crop endpoint is admin only (GET, POST, DELETE)' );
ok( false === stripos( $raw, 'script_loader_tag' ) && false === stripos( $raw, "'defer'" ), 'no script is deferred (Elementor Pro inline handlers need jQuery)' );

/* 8. MANIFEST.json matches the committed file. */
$man = json_decode( file_get_contents( dirname( __DIR__ ) . '/snippets/MANIFEST.json' ), true );
$ent = null;
foreach ( $man as $s0 ) { if ( 'ph-performance' === $s0['folder'] ) { $ent = $s0; } }
ok( $ent && 'PH Performance' === $ent['title'] && VER === $ent['version'], 'MANIFEST.json lists PH Performance ' . VER );
if ( $ent ) {
	foreach ( $ent['files'] as $f ) {
		$b = file_get_contents( $dir . '/' . $f['name'] );
		ok( strlen( $b ) === $f['bytes'] && hash( 'sha256', $b ) === $f['sha256'], "MANIFEST.json matches {$f['name']}" );
	}
}

echo "performance.test.php: $n checks, $fails failed\n";
exit( $fails ? 1 : 0 );
