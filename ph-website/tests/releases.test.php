<?php
/**
 * php ph-website/tests/releases.test.php : the per-industry release switch (releases.php). What was added in Dec 2026 (a business
 * model download, a guided walkthrough) stays out of every public surface until its industry is published, and joins all of them
 * when it is: the calculators list (MCP tool, WebMCP, llms.txt, JSON-LD), the tours agents read, and the floating CTA.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
$fails = 0;
function ok( $c, $m ) { global $fails; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
$GLOBALS['opts'] = array(); $GLOBALS['acts'] = array(); $GLOBALS['routes'] = array(); $GLOBALS['inline'] = array(); $GLOBALS['fields'] = array(); $GLOBALS['settings'] = array(); $GLOBALS['key'] = ''; $GLOBALS['admin'] = true;
function add_action( $n, $cb, $p = 10 ) { $GLOBALS['acts'][ $n ][] = $cb; }
function add_filter() {} function apply_filters( $n, $v ) { return $v; }
function get_option( $k, $d = false ) { return $GLOBALS['opts'][ $k ] ?? $d; }
function wp_json_encode( $v ) { return json_encode( $v ); }
function wp_add_inline_script( $h, $js, $pos ) { $GLOBALS['inline'][] = array( $h, $js, $pos ); }
function register_rest_route( $ns, $r, $a ) { $GLOBALS['routes'][ $ns . $r ] = $a; }
function current_user_can() { return $GLOBALS['admin']; }
function register_setting( $g, $n, $a ) { $GLOBALS['settings'][ $n ] = array( $g, $a ); }
function add_settings_field( $id, $t, $cb, $page ) { $GLOBALS['fields'][ $id ] = array( $t, $cb, $page ); }
function esc_attr( $v ) { return htmlspecialchars( (string) $v, ENT_QUOTES ); } function esc_html( $v ) { return htmlspecialchars( (string) $v, ENT_QUOTES ); } function esc_url( $v ) { return $v; }
function checked( $a, $b, $echo ) { return $a === $b ? ' checked="checked"' : ''; }
function home_url( $p = '' ) { return 'https://personalisationhub.com' . $p; }
function add_query_arg( $k, $v, $u ) { return $u . '?' . $k . '=' . $v; }
class WP_REST_Response { public $data; public $status; public $headers = array(); function __construct( $d, $s ) { $this->data = $d; $this->status = $s; } function header( $k, $v ) { $this->headers[ $k ] = $v; } }
}
namespace AngieSnippets\PhIndustryEnhancements_10063 {
function page_key() { return $GLOBALS['key']; }
function operator_is_live() { return false; }
function wp_json_encode_stub() {}
$dir = $GLOBALS['dir'];
require $dir . '/calculators.php';
$src = (string) file_get_contents( $dir . '/tour.php' );
preg_match( '/^const TOUR_DEMOS_STD = .*?^\);$/ms', $src, $a ); preg_match( '/^const TOUR_DEMOS_RM = .*?^\);$/ms', $src, $b ); preg_match( '/^const TOUR_DEMOS_RMN = .*?^\);$/ms', $src, $c ); preg_match( '/^const TOUR_INDUSTRIES = .*?^\);$/ms', $src, $d );
eval( 'namespace AngieSnippets\PhIndustryEnhancements_10063; ' . $a[0] . ' ' . $b[0] . ' ' . $c[0] . ' ' . $d[0] );
function data( $f ) { return require $GLOBALS['dir'] . '/' . $f; }
require $dir . '/ai-surface.php';
$cta = (string) file_get_contents( $dir . '/cta.php' );
\ok( 1 === preg_match( '/^function cta_tour_keys\(\) \{.*?^\}$/ms', $cta, $ck ), 'found cta_tour_keys()' );
eval( 'namespace AngieSnippets\PhIndustryEnhancements_10063; ' . $ck[0] );

$PENDING = array( 'convenience' => array( 'model' ), 'retail-media' => array( 'model' ), 'hospitality' => array( 'tour' ), 'grocery' => array( 'model', 'tour' ), 'fashion' => array( 'model', 'tour' ), 'qsr' => array( 'model', 'tour' ), 'banking' => array( 'model', 'tour' ) );
\ok( $PENDING === RELEASE_PENDING, 'RELEASE_PENDING: six downloads and five walkthroughs across seven industries' );
$js = json_decode( (string) shell_exec( 'node -e ' . escapeshellarg( 'const m=require(' . json_encode( $dir . '/enhance.js' ) . ');console.log(JSON.stringify({p:m.PENDING,t:Object.keys(m.TOUR_COPY),g:Object.keys(m.CALC).filter(k=>m.CALC[k].simple)}))' ) ), true );
\ok( is_array( $js ) && $js['p'] === RELEASE_PENDING, 'enhance.js PENDING equals RELEASE_PENDING' );
foreach ( RELEASE_PENDING as $k => $fs ) {
	\ok( isset( RELEASE_NAMES[ $k ] ) && in_array( 'model', $fs, true ) === ( null !== simple_spec( $k ) ) && in_array( 'model', $fs, true ) === in_array( $k, $js['g'], true ), "$k: a pending download is a simple model with a gate on the page" );
	\ok( in_array( 'tour', $fs, true ) === ( isset( TOUR_INDUSTRIES[ $k ] ) && ! in_array( $k, array( 'convenience', 'retail-media' ), true ) ) && ( ! in_array( 'tour', $fs, true ) || in_array( $k, $js['t'], true ) ), "$k: a pending walkthrough is in TOUR_INDUSTRIES and TOUR_COPY" );
}
\ok( array_keys( RELEASE_PENDING ) === array_keys( RELEASE_NAMES ), 'a name for every pending industry' );

/* nothing published: nothing new is public, everything that was public still is */
\ok( array() === release_list(), 'nothing is published by default' );
foreach ( array( 'telco', 'pharmacy' ) as $k ) { \ok( release_live( $k, 'tour' ) && release_live( $k, 'model' ) && null === release_page_config( $k ), "$k was never pending" ); }
\ok( release_live( 'convenience', 'tour' ) && release_live( 'retail-media', 'tour' ) && release_live( 'hospitality', 'model' ), 'the walkthroughs and download that were already live stay live' );
foreach ( RELEASE_PENDING as $k => $fs ) { foreach ( $fs as $f ) { \ok( ! release_live( $k, $f ), "$k $f is held back" ); } }
\ok( array( 'telco', 'pharmacy', 'pubs' ) === array_keys( calculators() ), 'calculators(): telco, pharmacy and pubs only' );
\ok( array( 'telco', 'pharmacy', 'retail-media', 'convenience' ) === array_keys( ai_tours() ), 'ai_tours(): the four live walkthroughs only' );
$keys = cta_tour_keys(); sort( $keys );
\ok( array( 'convenience', 'pharmacy', 'retail-media', 'telco' ) === $keys, 'floating CTA: "Take the guided tour" on the four live walkthroughs only' );
\ok( false === strpos( calc_llms_md(), 'Banking' ) && false === strpos( ai_tours_llms_md(), 'banking' ) && '' === ai_tour_section( 'grocery' ) && '' === calc_jsonld( 'fashion' ) && null === calc_page_config( 'qsr' ), 'llms.txt, twins, JSON-LD and WebMCP carry nothing under review' );
\ok( array( 'pending' => array( 'model', 'tour' ), 'released' => false ) === release_page_config( 'banking' ) && array( 'pending' => array( 'tour' ), 'released' => false ) === release_page_config( 'hospitality' ), 'page config while under review' );

/* publish banking and convenience: they join every surface; the rest stay held */
$GLOBALS['opts'][ RELEASE_OPTION ] = array( 'banking', 'convenience', 'telco', 'nope', 7 );
\ok( array( 'convenience', 'banking' ) === release_list(), 'release_list(): pending keys only, in page order' );
\ok( release_live( 'banking', 'tour' ) && release_live( 'banking', 'model' ) && release_live( 'convenience', 'model' ) && ! release_live( 'grocery', 'tour' ) && ! release_live( 'retail-media', 'model' ), 'published industries are live, the others are not' );
\ok( array( 'telco', 'pharmacy', 'pubs', 'convenience', 'banking' ) === array_keys( calculators() ), 'calculators() gains the published industries' );
$e = calculators()['banking']; $r = calc_run( 'banking', $e, array( 'stores' => 40 ) );
\ok( 'Banking business model calculator' === $e['title'] && '/industries/banking/' === $e['path'] && 'xlsx' === $r['downloadFormat'] && 40.0 === $r['inputsUsed']['stores'] && in_array( 'traffic', $r['usedDefaults'], true ) && round( simple_calc( 'banking', simple_clean( 'banking', array( 'stores' => 40 ) ) )['total'] ) == $r['estimate']['total'] && 'Estimated incremental revenue a year (USD)' === $r['estimate']['label'] && 3 === count( $r['estimate']['byYear'] ), 'the agent tool runs the banking model' );
\ok( false !== strpos( calc_llms_md(), '[Banking business model calculator](https://personalisationhub.com/industries/banking/)' ) && false !== strpos( calc_jsonld( 'banking' ), '"WebApplication"' ) && true === calc_page_config( 'convenience' )['gated'], 'llms.txt, JSON-LD and WebMCP gain the published industries' );
\ok( isset( ai_tours()['banking'] ) && ! isset( ai_tours()['grocery'] ) && false !== strpos( ai_tours_llms_md(), '[Banking](https://personalisationhub.com/industries/banking/?format=md)' ) && false !== strpos( ai_tour_section( 'banking' ), '## Interactive product tour' ), 'the banking walkthrough is listed for agents' );
\ok( in_array( 'banking', cta_tour_keys(), true ) && ! in_array( 'fashion', cta_tour_keys(), true ), 'floating CTA follows' );
\ok( array( 'pending' => array( 'model', 'tour' ), 'released' => true ) === release_page_config( 'banking' ), 'page config once published' );
foreach ( array( 'not-an-array', null, array( 'x' => array( 'banking' ) ) ) as $bad ) { $GLOBALS['opts'][ RELEASE_OPTION ] = $bad; \ok( array() === release_list() && ! release_live( 'banking', 'tour' ), 'a bad stored value publishes nothing' ); }
\ok( array( 'grocery', 'qsr' ) === release_clean( array( '', 'qsr', 'grocery', 'grocery', '<script>' ) ), 'release_clean(): the settings form value' );

/* the page, the REST answer and the settings box */
$GLOBALS['opts'][ RELEASE_OPTION ] = array( 'fashion' );
foreach ( $GLOBALS['acts']['wp_enqueue_scripts'] as $cb ) { $GLOBALS['key'] = 'fashion'; $cb(); $GLOBALS['key'] = 'grocery'; $cb(); $GLOBALS['key'] = 'telco'; $cb(); $GLOBALS['key'] = ''; $cb(); }
\ok( array( array( 'ph-ind-enhance-10063', 'window.PH_IND_RELEASE = {"pending":["model","tour"],"released":true};', 'before' ), array( 'ph-ind-enhance-10063', 'window.PH_IND_RELEASE = {"pending":["model","tour"],"released":false};', 'before' ) ) === $GLOBALS['inline'], 'PH_IND_RELEASE printed on pending pages only' );
foreach ( $GLOBALS['acts']['rest_api_init'] as $cb ) { $cb(); }
$rt = $GLOBALS['routes']['ph-site/v1/industry-releases'] ?? null; $res = $rt ? $rt['callback']() : null;
\ok( $rt && 'GET' === $rt['methods'] && 200 === $res->status && array( 'released' => array( 'fashion' ) ) === $res->data && 'no-store, max-age=0' === $res->headers['Cache-Control'], 'GET industry-releases: the published list, never cached' );
$GLOBALS['admin'] = false; foreach ( $GLOBALS['acts']['admin_init'] as $cb ) { $cb(); }
\ok( ! isset( $GLOBALS['fields'][ RELEASE_OPTION ] ), 'the settings box is for administrators only' );
$GLOBALS['admin'] = true; foreach ( $GLOBALS['acts']['admin_init'] as $cb ) { $cb(); }
$f = $GLOBALS['fields'][ RELEASE_OPTION ] ?? null; ob_start(); if ( $f ) { $f[1](); } $html = ob_get_clean();
\ok( $f && 'PH industry releases' === $f[0] && 'general' === $f[2] && 'general' === $GLOBALS['settings'][ RELEASE_OPTION ][0] && __NAMESPACE__ . '\\release_clean' === $GLOBALS['settings'][ RELEASE_OPTION ][1]['sanitize_callback'] && false === $GLOBALS['settings'][ RELEASE_OPTION ][1]['show_in_rest'], 'Settings > General > PH industry releases' );
\ok( 7 === substr_count( $html, 'type="checkbox"' ) && 1 === substr_count( $html, 'checked="checked"' ) && 1 === preg_match( '/value="fashion" checked="checked"/', $html ) && false !== strpos( $html, 'https://personalisationhub.com/industries/banking/?ph_review=1' ) && false !== strpos( $html, 'Fuel &amp; Convenience</strong>: business model download' ) && false !== strpos( $html, 'Banking</strong>: business model download and guided walkthrough' ) && false !== strpos( $html, 'type="hidden" name="ph_ind_released[]" value=""' ), 'one tick box per industry, with what it publishes and its review link' );

echo $GLOBALS['fails'] ? $GLOBALS['fails'] . " failed\n" : "releases: all passed\n"; exit( $GLOBALS['fails'] ? 1 : 0 );
}
