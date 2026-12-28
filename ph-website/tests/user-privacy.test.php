<?php
/** Offline tests for the PH User Privacy snippet: php ph-website/tests/user-privacy.test.php */
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
$fails = 0; $n = 0;
function ok( $c, $m ) { global $fails, $n; $n++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }

/* WordPress stubs: just enough to load main.php and drive its hooks. */
$GLOBALS['hooks'] = array(); $GLOBALS['logged_in'] = false; $GLOBALS['is_author'] = false; $GLOBALS['removed'] = array(); $GLOBALS['status'] = 200;
function add_filter( $h, $cb, $p = 10, $a = 1 ) { $GLOBALS['hooks'][ $h ][] = array( $cb, $p, $a ); }
function add_action( $h, $cb, $p = 10, $a = 1 ) { add_filter( $h, $cb, $p, $a ); }
function remove_action( $h, $cb ) { $GLOBALS['removed'][] = array( $h, $cb ); }
function is_user_logged_in() { return $GLOBALS['logged_in']; }
function is_author() { return $GLOBALS['is_author']; }
function is_wp_error( $x ) { return $x instanceof WP_Error; }
function home_url( $p = '' ) { return 'https://personalisationhub.com' . $p; }
function wp_parse_url( $u, $c = -1 ) { return parse_url( $u, $c ); }
function status_header( $s ) { $GLOBALS['status'] = $s; }
function nocache_headers() {}
function get_the_author_meta( $f ) { return 0; }
function get_userdata( $id ) {
	$u = array(
		1 => array( 'user_login' => 'robadmin', 'user_nicename' => 'robadmin', 'first_name' => 'Rob', 'last_name' => 'Geerdink' ),
		2 => array( 'user_login' => 'ph-mcp', 'user_nicename' => 'ph-mcp', 'first_name' => '', 'last_name' => '' ),
	);
	return isset( $u[ $id ] ) ? (object) $u[ $id ] : false;
}
class WP_Error { public $code; public $data; function __construct( $c, $m, $d ) { $this->code = $c; $this->data = $d; } }
class Req { private $r; function __construct( $r ) { $this->r = $r; } function get_route() { return $this->r; } }
$GLOBALS['wp_query'] = new class { public $is404 = false; function set_404() { $this->is404 = true; } };

$dir = dirname( __DIR__ ) . '/snippets/ph-user-privacy';
$src = str_replace( '__ID__', '1', file_get_contents( $dir . '/main.php' ) );
file_put_contents( sys_get_temp_dir() . '/ph-user-privacy-main.php', $src );
require sys_get_temp_dir() . '/ph-user-privacy-main.php';
use function AngieSnippets\PhUserPrivacy_1\{is_users_route,is_author_query,public_name,strip_author_classes,guard_users_route,block_author_archive,author_link,author_name,oembed_author,no_users_sitemap};

/* 1. The users routes, and only those. */
foreach ( array( '/wp/v2/users', '/wp/v2/users/', '/wp/v2/users/1', '/wp/v2/users/me', '/WP/V2/Users', '//wp/v2/users' ) as $r ) {
	ok( is_users_route( $r ), "$r is a users route" );
}
foreach ( array( '/ph-agent/v1/tools', '/ph-help/v1/index', '/ph-site/v1/consent', '/mcp/mcp-adapter-default-server', '/wp/v2/posts', '/wp/v2/usersx', '/wp/v2/pages', '/', '' ) as $r ) {
	ok( ! is_users_route( $r ), "$r is not a users route" );
}

/* 2. Signed out: 401 on the users routes; every other route and every signed-in request passes untouched. */
$e = guard_users_route( null, array(), new Req( '/wp/v2/users' ) );
ok( $e instanceof WP_Error && 401 === $e->data['status'], 'signed out, /wp/v2/users answers 401' );
$e = guard_users_route( null, array(), new Req( '/wp/v2/users/1' ) );
ok( $e instanceof WP_Error && 401 === $e->data['status'], 'signed out, /wp/v2/users/1 answers 401' );
foreach ( array( '/ph-agent/v1/tools', '/ph-help/v1/index', '/mcp/mcp-adapter-default-server', '/wp/v2/posts' ) as $r ) {
	ok( null === guard_users_route( null, array(), new Req( $r ) ), "signed out, $r is untouched" );
}
$GLOBALS['logged_in'] = true;
ok( null === guard_users_route( null, array(), new Req( '/wp/v2/users' ) ), 'signed in (ph-mcp, the block editor), /wp/v2/users is untouched' );
$GLOBALS['logged_in'] = false;
$prior = new WP_Error( 'x', 'y', array( 'status' => 400 ) );
ok( $prior === guard_users_route( $prior, array(), new Req( '/wp/v2/users' ) ), 'an earlier error is kept' );

/* 3. Author archives: a 404 for visitors, never a redirect naming the user. */
ok( is_author_query( array( 'author' => '1' ), '/', false ), '?author=1 is an author query' );
ok( is_author_query( array( 'author' => '999' ), '/', false ), '?author=999 (no such user) is an author query too' );
ok( is_author_query( array( 'author_name' => 'x' ), '/', false ), '?author_name= is an author query' );
ok( is_author_query( array(), '/author/robadmin/', false ) && is_author_query( array(), '/author/', false ), '/author/<slug>/ is an author query' );
ok( is_author_query( array(), '/anything/', true ), 'is_author() counts' );
ok( ! is_author_query( array(), '/blog/', false ) && ! is_author_query( array( 'p' => '1' ), '/', false ) && ! is_author_query( array(), '/authority/', false ), 'pages, posts and /authority/ are not' );
$_GET = array( 'author' => '1' ); $_SERVER['REQUEST_URI'] = '/?author=1';
block_author_archive();
ok( $GLOBALS['wp_query']->is404 && 404 === $GLOBALS['status'], 'signed out, /?author=1 is a 404' );
ok( in_array( array( 'template_redirect', 'redirect_canonical' ), $GLOBALS['removed'], true ), 'and redirect_canonical is removed, so there is no redirect to /author/<nicename>/' );
$GLOBALS['wp_query']->is404 = false; $GLOBALS['status'] = 200; $GLOBALS['removed'] = array(); $GLOBALS['logged_in'] = true;
block_author_archive();
ok( ! $GLOBALS['wp_query']->is404 && ! $GLOBALS['removed'], 'signed in, author archives are unchanged' );
$GLOBALS['logged_in'] = false; $_GET = array(); $_SERVER['REQUEST_URI'] = '/blog/some-post/';
block_author_archive();
ok( ! $GLOBALS['wp_query']->is404 && 200 === $GLOBALS['status'], 'a blog post is untouched' );
$hook = $GLOBALS['hooks']['template_redirect'][0];
ok( 0 === $hook[1], 'the author check runs at template_redirect priority 0, before redirect_canonical (10)' );

/* 4. Names: never a login or nicename. */
ok( 'Rob Geerdink' === public_name( 'Rob Geerdink', 'robadmin', 'robadmin', 'Rob', 'Geerdink' ), 'a real display name is kept' );
ok( 'Rob Geerdink' === public_name( 'robadmin', 'robadmin', 'robadmin', 'Rob', 'Geerdink' ), 'a display name equal to the login becomes first + last name' );
ok( 'Rob Geerdink' === public_name( 'RobAdmin', 'robadmin', 'robadmin', 'Rob', 'Geerdink' ), 'case-insensitively' );
ok( 'Personalisation Hub' === public_name( 'ph-mcp', 'ph-mcp', 'ph-mcp', '', '' ), 'no first/last name: Personalisation Hub' );
ok( 'Personalisation Hub' === public_name( '', 'x', 'x', '', '' ), 'an empty name: Personalisation Hub' );
ok( 'Personalisation Hub' === public_name( 'jo-smith', 'jo.smith', 'jo-smith', '', '' ), 'equal to the nicename: Personalisation Hub' );
ok( 'Rob Geerdink' === author_name( 'robadmin', 1 ) && 'Personalisation Hub' === author_name( 'ph-mcp', 2 ), 'the display-name filter uses the user record' );
ok( 'Anyone' === author_name( 'Anyone', 99 ), 'an unknown user is left alone' );

/* 5. Links, oEmbed, sitemap and comment classes. */
ok( 'https://personalisationhub.com/blog/' === author_link(), 'author links point at /blog/' );
$o = oembed_author( array( 'author_name' => 'robadmin', 'author_url' => 'https://personalisationhub.com/author/robadmin/', 'title' => 'T' ), (object) array( 'post_author' => 1 ) );
ok( 'Rob Geerdink' === $o['author_name'] && 'https://personalisationhub.com/blog/' === $o['author_url'] && 'T' === $o['title'], 'oEmbed names the author and links to /blog/' );
ok( false === no_users_sitemap( 'P', 'users' ) && 'P' === no_users_sitemap( 'P', 'posts' ), 'only the users sitemap is dropped' );
ok( array( 'comment', 'even' ) === strip_author_classes( array( 'comment', 'comment-author-robadmin', 'even' ) ), 'comment-author-<nicename> is removed' );

/* 6. Every hook is registered. */
foreach ( array( 'rest_request_before_callbacks', 'template_redirect', 'author_link', 'the_author', 'get_the_author_display_name', 'oembed_response_data', 'wp_sitemaps_add_provider', 'comment_class' ) as $h ) {
	ok( ! empty( $GLOBALS['hooks'][ $h ] ), "hooks $h" );
}
ok( 3 === $GLOBALS['hooks']['rest_request_before_callbacks'][0][2], 'the REST guard takes (response, handler, request)' );

/* 7. MANIFEST.json lists this snippet's file as committed. */
$man = array_values( array_filter( json_decode( file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ), function ( $e ) { return isset( $e['folder'] ) && 'ph-user-privacy' === $e['folder']; } ) );
ok( 1 === count( $man ) && 1 === count( $man[0]['files'] ), 'MANIFEST.json has one PH User Privacy entry with its file' );
foreach ( $man ? $man[0]['files'] : array() as $f ) {
	$b = file_get_contents( $dir . '/' . $f['name'] );
	ok( strlen( $b ) === $f['bytes'] && hash( 'sha256', $b ) === $f['sha256'], 'MANIFEST.json bytes and sha256 match ' . $f['name'] );
}

echo "user-privacy: $n checks, $fails failed\n";
exit( $fails ? 1 : 0 );
