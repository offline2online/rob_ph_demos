<?php
/**
 * php ph-website/tests/simple-model.test.php : the simple business models (simple-model.php) for the six industry pages whose
 * calculator had no download: the spec equals the page calculator (enhance.js CALC), the formula equals MODELS.conv / MODELS.rm,
 * the workbook's cached values survive a LibreOffice recalculation, and the lead gate / signed download (simple-lead.php).
 * The download handler exits, so the streamed-file case runs in a child process.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063 {
	function header( $h ) { $GLOBALS['hdr'][] = $h; }
}
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'HOUR_IN_SECONDS', 3600 );
define( 'DAY_IN_SECONDS', 86400 );
$fails = 0;
function ok( $c, $m ) { global $fails; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';

$GLOBALS['opts'] = array( 'admin_email' => 'a@x.test' ); $GLOBALS['tr'] = array(); $GLOBALS['posts'] = array(); $GLOBALS['meta'] = array(); $GLOBALS['fired'] = array(); $GLOBALS['mails'] = array(); $GLOBALS['routes'] = array(); $GLOBALS['hdr'] = array();
function add_action( $n, $cb ) { if ( 'rest_api_init' === $n ) { $GLOBALS['rest'][] = $cb; } }
function add_filter() {} function register_post_type() {} function current_user_can() { return false; }
function wp_unslash( $v ) { return $v; } function sanitize_text_field( $v ) { return trim( strip_tags( (string) $v ) ); }
function sanitize_email( $v ) { return trim( (string) $v ); } function is_email( $v ) { return (bool) filter_var( $v, FILTER_VALIDATE_EMAIL ); }
function get_transient( $k ) { return $GLOBALS['tr'][ $k ] ?? false; } function set_transient( $k, $v ) { $GLOBALS['tr'][ $k ] = $v; }
function wp_insert_post( $a ) { $GLOBALS['posts'][] = $a; return count( $GLOBALS['posts'] ); } function is_wp_error() { return false; }
function update_post_meta( $id, $k, $v ) { $GLOBALS['meta'][ $id ][ $k ] = $v; }
function get_post_meta( $id, $k, $single = false ) { return $GLOBALS['meta'][ $id ][ $k ] ?? ''; }
class WP_Query { public $posts = array(); function __construct( $a ) { $email = $a['meta_query'][0]['value']; $test = isset( $a['meta_query'][1]['value'] );
	foreach ( $GLOBALS['meta'] as $id => $m ) { if ( ( $m['ph_lead_email'] ?? '' ) === $email && ( '1' === ( $m['ph_lead_test'] ?? '' ) ) === $test ) { $this->posts[] = $id; break; } } } }
function do_action( $n, $p = null ) { $GLOBALS['fired'][] = array( $n, $p ); }
function wp_mail( $to, $s, $b ) { $GLOBALS['mails'][] = array( $to, $s, $b ); }
function get_option( $k, $d = false ) { return $GLOBALS['opts'][ $k ] ?? $d; }
function wp_json_encode( $v ) { return json_encode( $v ); }
function wp_salt() { return 'test-salt'; }
function rest_url( $p = '' ) { return 'https://personalisationhub.com/wp-json/' . $p; }
function add_query_arg( $a, $u ) { return $u . '?' . http_build_query( $a ); }
function nocache_headers() {}
function esc_url_raw( $u ) { return $u; }
function register_rest_route( $ns, $r, $a ) { $GLOBALS['routes'][ $ns . $r ] = $a; }
class WP_REST_Response { public $data; public $status; function __construct( $d, $s ) { $this->data = $d; $this->status = $s; } }
class WP_REST_Request { private $b; private $q; function __construct( $b, $q = array() ) { $this->b = $b; $this->q = $q; } function get_json_params() { return $this->b; } function get_query_params() { return $this->q; } function get_param( $k ) { return $this->q[ $k ] ?? null; } }

require $dir . '/leads.php';
require $dir . '/simple-lead.php';
use function AngieSnippets\PhIndustryEnhancements_10063\{simple_specs,simple_spec,simple_clean,simple_calc,simple_xlsx,simple_sign,simple_filename,lead_add_activity,lead_find_existing};

$KEYS = array( 'convenience', 'retail-media', 'grocery', 'fashion', 'qsr', 'banking' );

if ( isset( $argv[1] ) && 'download' === $argv[1] ) { // child: stream the file for a signed link and report.
	foreach ( $GLOBALS['rest'] as $cb ) { $cb(); }
	$v = simple_clean( 'banking', array( 'stores' => 77 ) ); $exp = time() + 600;
	ob_start();
	register_shutdown_function( function () { $o = ob_get_clean(); echo json_encode( array( 'len' => strlen( $o ), 'zip' => 'PK' === substr( $o, 0, 2 ), 'hdr' => $GLOBALS['hdr'] ) ); } );
	$GLOBALS['routes']['ph-site/v1/industry-model/download']['callback']( new WP_REST_Request( null, array_merge( $v, array( 'industry' => 'banking', 'exp' => $exp, 'sig' => simple_sign( 'banking', $v, $exp ) ) ) ) );
	exit;
}

/* 1. spec: the six industries, the same inputs, order and defaults as the page calculator */
ok( $KEYS === array_keys( simple_specs() ), 'the six industries, in page order' );
ok( null === simple_spec( 'telco' ) && null === simple_spec( 'pharmacy' ) && null === simple_spec( 'hospitality' ) && null === simple_spec( '' ) && null === simple_spec( array() ), 'industries with their own model are not here' );
$calc = json_decode( (string) shell_exec( 'node -e ' . escapeshellarg( 'const {CALC}=require(' . json_encode( $dir . '/enhance.js' ) . ');console.log(JSON.stringify(CALC))' ) ), true );
ok( is_array( $calc ), 'node read CALC' );
foreach ( $KEYS as $k ) {
	$sp = simple_spec( $k ); $pg = array_merge( $calc[ $k ]['inputs'], $calc[ $k ]['assumptions'] );
	ok( $sp['type'] === $calc[ $k ]['model'] && 365 === $calc[ $k ]['per'], "$k: model type and 365 days match the page" );
	ok( array_column( $sp['fields'], 'id' ) === array_column( $pg, 'id' ) && array_column( $sp['fields'], 'label' ) === array_column( $pg, 'label' ), "$k: same inputs, order and labels as the page" );
	ok( array_map( 'floatval', array_column( $sp['fields'], 'def' ) ) === array_map( 'floatval', array_column( $pg, 'def' ) ), "$k: same defaults as the page" );
	foreach ( $sp['fields'] as $i => $f ) { ok( $f['assumption'] === ( $i >= count( $calc[ $k ]['inputs'] ) ) && $f['min'] <= $f['def'] && $f['def'] <= $f['max'], "$k {$f['id']}: assumption flag and limits" ); }
	ok( true === $calc[ $k ]['gate'] && true === $calc[ $k ]['simple'], "$k: the page calculator has the gate" );
}
$x = simple_clean( 'banking', array( 'stores' => 999999, 'traffic' => -4, 'conv' => 'abc', 'walk' => 50, 'upl' => 80, 'evil' => 1 ) );
ok( 20000 == $x['stores'] && 0 == $x['traffic'] && 0.5 == $x['conv'] && 20 == $x['walk'] && 50 == $x['upl'] && ! isset( $x['evil'] ), 'clamping and unknown keys' );

/* 2. formula: defaults by hand, and parity with enhance.js on random inputs */
$d = simple_calc( 'fashion', simple_clean( 'fashion', array() ) );
ok( abs( $d['total'] - 80 * 550 * 365 * 0.20 * 0.15 * 90 ) < 1e-6 && abs( $d['total3'] - 3 * $d['total'] ) < 1e-6 && abs( $d['years'][2]['cum'] - $d['total3'] ) < 1e-6, 'fashion defaults: 43,362,000 a year, three years of it' );
$g = simple_calc( 'grocery', simple_clean( 'grocery', array() ) );
ok( abs( $g['media'] - 150 * 6 * 300 * 12 * 0.5 * 1.3 ) < 1e-6 && abs( $g['total'] - ( $g['media'] + 150 * 1700 * 365 * 0.10 * 0.15 * 12 ) ) < 1e-6, 'grocery defaults: media plus offers' );
mt_srand( 7 );
foreach ( $KEYS as $k ) {
	$cases = array( simple_clean( $k, array() ) );
	for ( $i = 0; $i < 12; $i++ ) { $in = array(); foreach ( simple_spec( $k )['fields'] as $f ) { $in[ $f['id'] ] = $f['min'] + ( min( $f['max'], $f['def'] * 6 + 10 ) - $f['min'] ) * mt_rand( 0, 1000 ) / 1000; } $cases[] = simple_clean( $k, $in ); }
	$cf = tempnam( sys_get_temp_dir(), 'c' ); file_put_contents( $cf, json_encode( $cases ) );
	$jr = json_decode( (string) shell_exec( 'node -e ' . escapeshellarg( 'const {CALC,MODELS}=require(' . json_encode( $dir . '/enhance.js' ) . ');const k=' . json_encode( $k ) . ',c=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(JSON.stringify(c.map(v=>MODELS[CALC[k].model](v,CALC[k]).total)))' ) . ' < ' . escapeshellarg( $cf ) ), true );
	ok( is_array( $jr ) && count( $jr ) === count( $cases ), "$k: node ran the page model on every case" );
	foreach ( $cases as $i => $cv ) { $p = simple_calc( $k, $cv )['total']; ok( isset( $jr[ $i ] ) && abs( $p - $jr[ $i ] ) <= 1e-6 * max( 1, abs( $p ) ), "$k: PHP and the page agree on case $i" ); }
}

/* 3. workbook: structure, inputs carried over, the page figure, and a headless recalculation */
$so = trim( (string) shell_exec( 'command -v soffice libreoffice 2>/dev/null | head -1' ) );
if ( '' === $so ) { fwrite( STDOUT, "note: LibreOffice not installed, recalculation check skipped\n" ); }
$custom = array( 'convenience' => array( 'stores' => 120, 'traffic' => 480, 'conv' => 22.5, 'value' => 11.5, 'upl' => 12 ), 'banking' => array( 'stores' => 64, 'traffic' => 45, 'conv' => 0.8, 'value' => 12500, 'walk' => 7, 'upl' => 20 ), 'grocery' => array( 'stores' => 90, 'screens' => 10, 'rev' => 420, 'traffic' => 2100, 'conv' => 8.5, 'value' => 14, 'sell' => 65, 'prem' => 20, 'upl' => 18 ) );
foreach ( $KEYS as $k ) {
	$sp = simple_spec( $k ); $v = simple_clean( $k, $custom[ $k ] ?? array() ); $c = simple_calc( $k, $v );
	$t = tempnam( sys_get_temp_dir(), 'x' ); file_put_contents( $t, simple_xlsx( $k, $v ) );
	if ( getenv( 'SIMPLE_XLSX_OUT' ) ) { @mkdir( getenv( 'SIMPLE_XLSX_OUT' ), 0777, true ); file_put_contents( getenv( 'SIMPLE_XLSX_OUT' ) . '/' . simple_filename( $k ), simple_xlsx( $k, simple_clean( $k, array() ) ) ); }
	$z = new ZipArchive(); ok( true === $z->open( $t ), "$k: xlsx opens as zip" );
	$wb = $z->getFromName( 'xl/workbook.xml' );
	foreach ( array( 'Assumptions', 'Annual Model', '3-Year Summary', 'Sensitivity' ) as $sn ) { ok( false !== strpos( $wb, 'name="' . $sn . '"' ), "$k: sheet $sn" ); }
	ok( 4 === substr_count( $wb, '<sheet ' ) && false !== strpos( $wb, 'fullCalcOnLoad' ) && false !== strpos( $wb, 'definedName name="In_stores"' ) && false !== strpos( $wb, 'definedName name="AnnualIncrementalRevenue"' ), "$k: four sheets, recalculates on load, names exist" );
	$a = $z->getFromName( 'xl/worksheets/sheet1.xml' ); $all = '';
	for ( $i = 0; $i < $z->numFiles; $i++ ) { $all .= $z->getFromIndex( $i ); }
	foreach ( $sp['fields'] as $f ) {
		$want = sprintf( '%.12F', '%' === $f['kind'] ? $v[ $f['id'] ] / 100 : $v[ $f['id'] ] ); $style = array( 'n' => 2, '$' => 9, '%' => 8 )[ $f['kind'] ];
		ok( false !== strpos( $a, htmlspecialchars( $f['label'], ENT_XML1 ) ) && false !== strpos( $a, ' s="' . $style . '"><v>' . $want . '</v>' ), "$k: yellow input {$f['id']} carries the visitor's value" );
	}
	ok( 0 === substr_count( $a, '<f>' ), "$k: the Assumptions sheet holds inputs only" );
	$sum = $z->getFromName( 'xl/worksheets/sheet3.xml' );
	ok( false !== strpos( $sum, '<f>SUM(B5:B7)</f><v>' . sprintf( '%.12F', $c['total3'] ) ) && 5 === substr_count( $sum, '<v>' . sprintf( '%.12F', $c['total'] ) . '</v>' ), "$k: summary shows the page's annual figure for each year and three years of it" );
	ok( 9 === preg_match_all( '/<c r="[B-D][5-7]" s="3"><f>/', $z->getFromName( 'xl/worksheets/sheet4.xml' ) ), "$k: sensitivity is nine live formulas" );
	ok( false !== strpos( $all, $sp['name'] === 'Fuel & Convenience' ? 'Fuel &amp; Convenience business model' : htmlspecialchars( $sp['name'], ENT_XML1 ) . ' business model' ), "$k: titled for the industry" );
	ok( ! preg_match( '/\bDSP\b|programmatic|personaliz|undefined|NAN|INF\b/i', $all ), "$k: no DSP, programmatic, US spelling or broken value in the workbook" );
	ok( false !== strpos( $all, 'All figures are in USD' ) && false !== strpos( $all, 'not a guarantee' ) && false !== strpos( $all, 'No ramp-up, growth or churn is assumed' ), "$k: workbook notes present" );
	if ( '' !== $so ) {
		$w = sys_get_temp_dir() . '/simple-lo-' . getmypid() . '-' . $k; @mkdir( $w );
		copy( $t, $w . '/in.xlsx' );
		shell_exec( escapeshellarg( $so ) . ' --headless -env:UserInstallation=file://' . $w . '/profile --convert-to xlsx --outdir ' . escapeshellarg( $w . '/out' ) . ' ' . escapeshellarg( $w . '/in.xlsx' ) . ' >/dev/null 2>&1' );
		$z2 = new ZipArchive();
		if ( ! file_exists( $w . '/out/in.xlsx' ) || true !== $z2->open( $w . '/out/in.xlsx' ) ) {
			ok( false, "$k: LibreOffice recalculated the workbook" );
		} else {
			$checked = 0; $worst = 0.0;
			for ( $n = 2; $n <= 4; $n++ ) {
				$orig = array(); preg_match_all( '/<c r="([A-Z]+\d+)"[^>]*><f>[^<]*<\/f><v>([^<]*)<\/v>/', $z->getFromName( "xl/worksheets/sheet$n.xml" ), $mm, PREG_SET_ORDER );
				foreach ( $mm as $y ) { $orig[ $y[1] ] = (float) $y[2]; }
				$lo = array(); preg_match_all( '/<c r="([A-Z]+\d+)"[^>]*>(?:(?!<\/c>).)*?<f[^>]*>(?:[^<]*)<\/f><v>([^<]*)<\/v>/s', $z2->getFromName( "xl/worksheets/sheet$n.xml" ), $m2, PREG_SET_ORDER );
				foreach ( $m2 as $y ) { $lo[ $y[1] ] = (float) $y[2]; }
				foreach ( $orig as $ref => $cv ) {
					$checked++;
					$dd = isset( $lo[ $ref ] ) ? abs( $lo[ $ref ] - $cv ) : INF; $worst = max( $worst, $dd );
					if ( $dd > max( 1, 1e-9 * abs( $cv ) ) ) { ok( false, "$k sheet$n $ref cached $cv vs recalculated " . ( $lo[ $ref ] ?? 'missing' ) ); }
				}
			}
			ok( $checked >= 24, "$k: recalculation compared $checked formula cells (worst difference $worst)" );
		}
		shell_exec( 'rm -rf ' . escapeshellarg( $w ) );
	}
}

/* 4. REST */
foreach ( $GLOBALS['rest'] as $cb ) { $cb(); }
$route = $GLOBALS['routes']['ph-site/v1/industry-model'] ?? null; $dl = $GLOBALS['routes']['ph-site/v1/industry-model/download'] ?? null;
ok( $route && 'POST' === $route['methods'] && $dl && 'GET' === $dl['methods'], 'both routes registered' );
$n_ip = 0;
$call = function ( array $b, $ip = null ) use ( $route, &$n_ip ) { $_SERVER['REMOTE_ADDR'] = $ip ?? '10.0.0.' . ( ++$n_ip ); return $route['callback']( new WP_REST_Request( $b ) ); };
$v = simple_clean( 'banking', $custom['banking'] );
$good = array( 'industry' => 'banking', 'name' => 'Ada Lovelace', 'company' => 'Orbit Bank', 'email' => 'ada@orbit.example', 'consent' => true, 'inputs' => $v, 'page' => 'https://personalisationhub.com/industries/banking/' );
$r = $call( array_merge( $good, array( 'website' => 'spam' ) ) ); ok( 200 === $r->status && ! $GLOBALS['posts'] && empty( $r->data['download'] ), 'honeypot pretends success, stores nothing' );
foreach ( array( 'telco', 'nope', '', array( 'x' ) ) as $bad ) { $r = $call( array_merge( $good, array( 'industry' => $bad ) ) ); ok( 400 === $r->status && 'industry' === $r->data['field'] && ! $GLOBALS['posts'], 'unknown industry is 400' ); }
foreach ( array( 'name', 'company' ) as $k ) { $r = $call( array_merge( $good, array( $k => '' ) ) ); ok( 400 === $r->status && $k === $r->data['field'], "$k required" ); }
$r = $call( array_merge( $good, array( 'email' => 'nope' ) ) ); ok( 400 === $r->status && 'email' === $r->data['field'], 'email validated' );
$r = $call( array_merge( $good, array( 'consent' => false ) ) ); ok( 400 === $r->status && 'consent' === $r->data['field'], 'consent required' );
$r = $call( $good );
ok( 200 === $r->status && ! empty( $r->data['download'] ) && false !== strpos( $r->data['download'], 'industry-model/download' ) && false !== strpos( $r->data['download'], 'sig=' ) && false !== strpos( $r->data['download'], 'industry=banking' ), 'valid post returns a signed link' );
$c = simple_calc( 'banking', $v );
ok( 1 === count( $GLOBALS['posts'] ) && 'banking-business-model' === $GLOBALS['meta'][1]['ph_lead_source'] && 'Banking business model download' === $GLOBALS['meta'][1]['ph_lead_source_label'] && 'banking' === $GLOBALS['meta'][1]['ph_lead_industry'] && round( $c['total3'] ) == $GLOBALS['meta'][1]['ph_lead_estimate'] && 1 === $GLOBALS['meta'][1]['ph_lead_consent'], 'lead stored with source, label, industry, estimate and consent' );
$ev = end( $GLOBALS['fired'] );
ok( 'ph_lead_captured' === $ev[0] && 'banking' === $ev[1]['industry'] && 'banking-business-model' === $ev[1]['source'] && 'Banking business model download' === $ev[1]['source_label'] && false === $ev[1]['test'] && round( $c['total3'] ) == $ev[1]['estimate_3yr'] && $v == $ev[1]['inputs'] && 'https://personalisationhub.com/industries/banking/' === $ev[1]['page'], 'ph_lead_captured carries the lead' );
ok( 1 === count( $GLOBALS['mails'] ) && 'New Banking business model lead: Orbit Bank' === $GLOBALS['mails'][0][1], 'admin email sent' );
/* signed link */
parse_str( parse_url( $r->data['download'], PHP_URL_QUERY ), $q );
$g = function ( $q ) use ( $dl ) { return $dl['callback']( new WP_REST_Request( null, $q ) ); };
$bad = $q; $bad['stores'] = 4000; ok( 403 === $g( $bad )->status, 'tampered link is 403' );
$oth = $q; $oth['industry'] = 'fashion'; ok( 403 === $g( $oth )->status, 'a banking link never opens another industry\'s file' );
$unk = $q; $unk['industry'] = 'telco'; ok( 403 === $g( $unk )->status, 'unknown industry is 403' );
$exp = $q; $exp['exp'] = time() - 5; $exp['sig'] = simple_sign( 'banking', simple_clean( 'banking', $q ), $exp['exp'] ); ok( 403 === $g( $exp )->status, 'expired link is 403' );
$nos = $q; unset( $nos['sig'] ); ok( 403 === $g( $nos )->status, 'unsigned link is 403' );
ok( $q['exp'] - time() > 86000 && $q['exp'] - time() <= 86400, 'link lasts 24 hours' );
$ch = json_decode( (string) shell_exec( 'php ' . escapeshellarg( __FILE__ ) . ' download' ), true );
ok( $ch && $ch['zip'] && $ch['len'] > 1000 && in_array( 'Content-Disposition: attachment; filename="Personalisation-Hub-Banking-Business-Model.xlsx"', $ch['hdr'], true ), 'valid link streams the workbook with its file name' );
/* every industry posts and gets its own label */
foreach ( $KEYS as $k ) { $r = $call( array_merge( $good, array( 'industry' => $k, 'email' => "$k@x.example", 'inputs' => array() ) ) ); $ev = end( $GLOBALS['fired'] );
	ok( 200 === $r->status && $k === $ev[1]['industry'] && simple_spec( $k )['name'] . ' business model download' === $ev[1]['source_label'], "$k: lead captured with its own label" ); }
/* throttle */
$GLOBALS['tr'] = array(); for ( $i = 0; $i < 6; $i++ ) { $call( array_merge( $good, array( 'email' => "t$i@x.example" ) ), '9.9.9.9' ); }
ok( 429 === $call( $good, '9.9.9.9' )->status, 'seventh request in an hour is throttled' );
/* test flag */
$m0 = count( $GLOBALS['mails'] ); $r = $call( array_merge( $good, array( 'email' => 'test@x.example', 'test' => true ) ) );
$tid = count( $GLOBALS['posts'] );
ok( 200 === $r->status && '1' === $GLOBALS['meta'][ $tid ]['ph_lead_test'] && count( $GLOBALS['mails'] ) === $m0 && true === end( $GLOBALS['fired'] )[1]['test'], 'test flag stores ph_lead_test and sends no mail' );
/* one lead per person, either order */
$TOUR = 'Interactive product tour – Banking'; $DL = 'Banking business model download';
$GLOBALS['tr'] = array(); $GLOBALS['posts'] = array(); $GLOBALS['meta'] = array();
$GLOBALS['posts'][] = array(); $GLOBALS['meta'][1] = array( 'ph_lead_email' => 'order1@x.example', 'ph_lead_source' => 'interactive-product-tour' );
lead_add_activity( 1, $TOUR );
$call( array_merge( $good, array( 'email' => 'order1@x.example' ) ) );
ok( 1 === count( $GLOBALS['posts'] ) && 'interactive-product-tour' === $GLOBALS['meta'][1]['ph_lead_source'] && array( $TOUR, $DL ) === array_column( $GLOBALS['meta'][1]['ph_lead_activity'], 'label' ), 'tour then download: one lead, two activity rows' );
$call( array_merge( $good, array( 'email' => 'order2@x.example' ) ) ); $call( array_merge( $good, array( 'email' => 'order2@x.example' ) ) );
$id2 = lead_find_existing( 'order2@x.example', false );
ok( 2 === $id2 && 2 === count( $GLOBALS['posts'] ), 'a second download by the same person is not a second lead' );

echo $fails ? "$fails failed\n" : "simple-model.php: all passed\n"; exit( $fails ? 1 : 0 );
}
