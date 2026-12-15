<?php
/**
 * Search & AI: industry pages, signage and connected wording (15 Dec 2026, ticket HUjKekXDdgYX69DEh6wy).
 * - The six other industry pages (pharmacy, telco, pubs and hospitality, fashion, QSR, banking): 8 to 12 answer-first buyer questions
 *   each in industry-faq.php, with at least one on digital signage, one on phone-to-screen or QR control and one on joining online and
 *   in-store; printed as the visible FAQ (ph-ind-faq), the FAQPage JSON-LD and the twin's FAQ from that one list; copy rules.
 * - Their SEOPress title and one H2 name "<industry> Digital Signage & Personalisation" (pages/seo-targets.json); ld.php's WebPage agrees.
 * - The "Connected across app, web and store" copy on all nine industry pages: "omnichannel" and "connected experience", the three links;
 *   the twin carries it; retail media, grocery and fuel keep their FAQs.
 * - /llms.txt: the six lines name their target, list their questions; /amazon-signage/ is listed.
 * - The tour page's title names its own industry (seo-hygiene.php tour_title_fix()).
 * Own process (run from run.php); no WordPress.
 */
define( 'PH_TELCO_MODEL_TEST', true );
define( 'PH_IND_ANSWERS_TEST', true );
define( 'ABSPATH', __DIR__ . '/' );
$GLOBALS['is_n']     = 0;
$GLOBALS['is_fails'] = 0;
function ok( $cond, $msg ) {
	$GLOBALS['is_n']++;
	if ( ! $cond ) {
		$GLOBALS['is_fails']++;
		fwrite( STDERR, "FAIL: $msg\n" );
	}
}
$GLOBALS['byPath'] = array();
$GLOBALS['meta']   = array();
class WP_Post { public $ID; public $post_status = 'publish'; public $post_modified_gmt = ''; function __construct( $id, $mod ) { $this->ID = $id; $this->post_modified_gmt = $mod; } }
function get_page_by_path( $p ) { return $GLOBALS['byPath'][ $p ] ?? null; }
function get_post_meta( $id, $k, $single = false ) { return $GLOBALS['meta'][ $id ][ $k ] ?? ''; }
function add_filter( ...$a ) { return true; }
function add_action( ...$a ) { return true; }

$root = dirname( __DIR__ );
$dir  = $root . '/snippets/ph-industry-enhancements';
$tour_src = (string) file_get_contents( $dir . '/tour.php' );
ok( 1 === preg_match( '/^const TOUR_DEMOS_STD = .*?^\);$/ms', $tour_src, $t1 ) && 1 === preg_match( '/^const TOUR_DEMOS_RM = .*?^\);$/ms', $tour_src, $t2 ) && 1 === preg_match( '/^const TOUR_DEMOS_RMN = .*?^\);$/ms', $tour_src, $t4 ) && 1 === preg_match( '/^const TOUR_INDUSTRIES = .*?^\);$/ms', $tour_src, $t3 ), 'found TOUR_INDUSTRIES in tour.php' );
eval( 'namespace AngieSnippets\PhIndustryEnhancements_10063; function data( $f ) { return require ' . var_export( $dir . '/', true ) . ' . $f; } ' . $t1[0] . ' ' . $t2[0] . ' ' . $t4[0] . ' ' . $t3[0] );
require_once $dir . '/industry-answers.php';
require_once $dir . '/ai-surface.php';
require_once $dir . '/seo-hygiene.php';
use function AngieSnippets\PhIndustryEnhancements_10063\{ind_answers,ind_answers_all,ind_faq_html,ind_ld_json,ind_answers_fill,ind_twin_with_faq,ind_connected_html,ind_connected_md,ind_twin_with_connected,ind_llms_questions,ai_answers_llms_filter,industry_twin,tour_title_fix};

$all  = ind_answers_all();
$ld   = require $dir . '/ld.php';
$md   = require $dir . '/md.php';
$cfg  = json_decode( (string) file_get_contents( $root . '/pages/seo-targets.json' ), true );
$by   = array_column( $cfg['pages'], null, 'path' );
$six  = array( 'pharmacy' => 'Pharmacy', 'telco' => 'Telco', 'hospitality' => 'Hospitality', 'fashion' => 'Fashion', 'qsr' => 'QSR', 'banking' => 'Banking' );
$nine = array_merge( array_keys( $six ), array( 'convenience', 'grocery', 'retail-media' ) );
$vendors = '/\b(Amazon|Samsung|LG|BrightSign|ScreenCloud|Yodeck|Navori|Broadsign|Scala|Stratacache|Vistar|Google|Trade Desk|Criteo|Walmart|Kroger|Tesco|Coles|Woolworths|Optus|Telstra|Vodafone|McDonald|Wendy|Ampol|BP|Shell|7-Eleven|Circle K)\b/';

/* The six pages' FAQs */
foreach ( $six as $key => $word ) {
	$e = $all[ $key ] ?? null;
	ok( is_array( $e ) && ! isset( $e['definition'] ) && ! isset( $e['intro'] ), "$key: an entry, with no definition or intro (the slogan H1 and hero are unchanged)" );
	$qs = array_map( function ( $qa ) { return $qa[0]; }, $e['faq'] );
	ok( count( $qs ) >= 8 && count( $qs ) <= 12, "$key: 8 to 12 questions (" . count( $qs ) . ')' );
	ok( count( array_unique( $qs ) ) === count( $qs ), "$key: no duplicate question" );
	$joined = strtolower( json_encode( $e['faq'] ) );
	ok( (bool) preg_grep( '/digital signage/i', $qs ), "$key: a question on digital signage" );
	ok( false !== strpos( $joined, 'qr control' ) && false !== strpos( $joined, 'phone' ), "$key: a question on phone-to-screen or QR control" );
	ok( (bool) preg_grep( '/(online|app|website|bookings).*(store|pharmacy|venue|restaurant|branch)|join online/i', $qs ), "$key: a question on joining online and in-store" );
	ok( (bool) preg_grep( '/^Do we need new screens\?$/', $qs ) && (bool) preg_grep( '/^How do we get started\?$/', $qs ), "$key: the page's live questions are kept" );
	foreach ( $e['faq'] as $qa ) {
		$words = str_word_count( str_replace( array( "'", '-' ), '', $qa[1] ), 0, '0123456789$%()' );
		ok( $words >= 40 && $words <= 80, "$key: 40 to 80 words ($words): {$qa[0]}" );
		ok( preg_match( '/^(.+?[.:])(\s|$)/', $qa[1], $first ) && str_word_count( $first[1] ) <= 40, "$key: the first sentence is short and stands alone: {$qa[0]}" );
		if ( preg_match( '/^(Can|Do|Does|Is|Are)\b/', $qa[0] ) ) {
			ok( 1 === preg_match( '/^(Yes|No)\.\s/', $qa[1] ), "$key: a yes/no question is answered Yes. or No. first: {$qa[0]}" );
		}
		$txt = $qa[0] . ' ' . $qa[1];
		ok( false === stripos( $txt, 'personaliz' ) && ! preg_match( '/sydney|australia|the only platform/i', $txt ), "$key: copy rules: {$qa[0]}" );
		ok( ! preg_match( $vendors, $txt ) && ! preg_match( '/\b(dsp|programmatic|sms)\b/i', $txt ), "$key: no client, prospect or vendor name, DSP or SMS: {$qa[0]}" );
		ok( ! preg_match( '/\d+\s*(%|percent)|\$\d/', $txt ) || false !== strpos( $txt, '30-day' ), "$key: no new statistics: {$qa[0]}" );
		ok( false === strpos( $txt, '<' ) && false === stripos( $qa[1], 'white label retail media platform' ), "$key: plain text, keyword split kept: {$qa[0]}" );
		if ( preg_match( '/retail media|media fee/i', $qa[1] ) ) {
			ok( strpos( $qa[1], 'media fee' ) < strpos( $qa[1], 'joint opportunity' ), "$key: media revenue leads, the joint opportunity is the second layer (Rob, 15 Dec 2026): {$qa[0]}" );
		}
	}
	/* one list, four ways */
	$h = ind_faq_html( $key );
	ok( count( $e['faq'] ) === substr_count( $h, '<details class="ph-ind-faq-i"' ), "$key: one <details> per question" );
	$f = ind_answers_fill( '<div data-elementor-type="wp-page" data-elementor-id="9"><h1>Slogan.</h1><div class="e-con" id="ph-ind-faq"></div></div>', $key );
	ok( false !== strpos( $f, 'id="ph-ind-faq"><section class="ph-ind-faq" data-phind="faq"' ) && false !== strpos( $f, '<h1>Slogan.</h1>' ), "$key: the FAQ fills its container; the H1 is unchanged" );
	ok( ind_answers_fill( '<h1>x</h1><div class="faq">old</div>', $key ) === '<h1>x</h1><div class="faq">old</div>', "$key: no container, no generated FAQ (never two FAQs)" );
	ok( ind_ld_json( $ld[ $key ], $key, false ) === $ld[ $key ], "$key: JSON-LD unchanged until the page has the FAQ container" );
	$g    = json_decode( ind_ld_json( $ld[ $key ], $key, true ), true );
	$faqs = array_values( array_filter( $g['@graph'], function ( $n ) { return 'FAQPage' === $n['@type']; } ) );
	ok( 1 === count( $faqs ) && array_map( function ( $q ) { return array( $q['name'], $q['acceptedAnswer']['text'] ); }, $faqs[0]['mainEntity'] ) === array_map( function ( $qa ) { return array( $qa[0], $qa[1] ); }, $e['faq'] ), "$key: one FAQPage, exactly the visible questions and answers, once mounted" );
	$t = ind_twin_with_faq( $md[ $key ], $key );
	ok( 1 === substr_count( $t, "\n## FAQ\n" ) && count( $e['faq'] ) === substr_count( substr( $t, strpos( $t, "\n## FAQ\n" ) ), "\n**" ), "$key twin: one FAQ section with every question" );

	/* title and H2 */
	$p = $by[ "/industries/$key/" ] ?? null;
	ok( $p && 'seopress' === $p['source'], "$key: in seo-targets.json, written to SEOPress" );
	ok( $p && $word . ' Digital Signage & Personalisation | Personalisation Hub' === $p['title'], "$key: title \"$word Digital Signage & Personalisation | Personalisation Hub\"" );
	ok( $p && false !== stripos( $p['h2'], 'digital signage & personalisation' ) && false !== stripos( $p['h2'], 'pharmacy' === $key ? 'pharmacy' : ( 'qsr' === $key ? 'qsr' : $word ) ), "$key: one H2 names the signage and personalisation phrase ({$p['h2']})" );
	ok( $p && false === stripos( $p['h1'], 'digital signage' ) && '' !== $p['h1'], "$key: the slogan H1 stays" );
	ok( $p && false !== stripos( $p['description'], $p['target'] ) && false !== stripos( $p['description'], 'personalisation' ), "$key: meta description names the target and personalisation" );
	ok( (bool) preg_match( '/"name":"' . preg_quote( $p['title'], '/' ) . '"/', $ld[ $key ] ), "$key: ld.php WebPage name is the new title" );
}

/* The connected band on all nine industry pages */
foreach ( $nine as $key ) {
	$e = $all[ $key ];
	ok( ! empty( $e['connected'] ), "$key: connected copy" );
	$h    = ind_connected_html( $key );
	$text = strip_tags( $h );
	ok( false !== stripos( $text, 'omnichannel' ) && false !== stripos( $text, 'connected experience' ), "$key: connected copy says omnichannel and connected experience" );
	foreach ( array( '/personalisation/', '/connected-retail-experiences/', '/digital-signage/' ) as $path ) {
		ok( 1 === substr_count( $h, '<a href="' . $path . '">' ), "$key: connected copy links $path once" );
	}
	ok( 3 === substr_count( $h, '<a ' ) && substr_count( $text, '. ' ) + 1 <= 3, "$key: two or three sentences, three links" );
	ok( false === stripos( $text, 'personaliz' ) && ! preg_match( $vendors, $text ) && ! preg_match( '/sydney|australia/i', $text ), "$key: connected copy rules" );
	$m = ind_connected_md( $key );
	ok( 0 === strpos( $m, "## Connected across app, web and store\n\n" ) && false !== strpos( $m, '](https://personalisationhub.com/connected-retail-experiences/)' ), "$key: twin section with absolute links" );
	$tw = ind_twin_with_connected( "Intro\n\n## Key facts\nx\n\n## FAQ\n**Q**\nA\n", $key );
	ok( strpos( $tw, '## Connected across app, web and store' ) < strpos( $tw, "## FAQ\n" ) && ind_twin_with_connected( $tw, $key ) === $tw, "$key: twin carries the band before its FAQ, once" );
}
ok( array( 'convenience', 'grocery', 'retail-media' ) === array_values( array_filter( array_keys( $all ), function ( $k ) use ( $all ) { return ! empty( $all[ $k ]['connected'] ) && empty( $all[ $k ]['llms_faq'] ); } ) ), 'the three retail media, grocery and fuel pages gain only the connected copy (their FAQs, titles and H1s belong to other tickets)' );

/* llms.txt */
$llms = require $dir . '/llms.php';
$out  = ai_answers_llms_filter( $llms );
foreach ( $six as $key => $word ) {
	ok( 1 === preg_match( '#^- \[[^\]]+\]\(https://personalisationhub\.com/industries/' . $key . '/\?format=md\): ([^\n]*)$#m', $out, $m ), "$key: llms.txt line" );
	ok( isset( $m[1] ) && 0 === stripos( $m[1], $word . ' digital signage and personalisation' ) || ( 'hospitality' === $key && isset( $m[1] ) && 0 === stripos( $m[1], 'Pub and hospitality digital signage and personalisation' ) ), "$key: llms.txt line leads with its target" );
	foreach ( $all[ $key ]['faq'] as $qa ) {
		ok( isset( $m[1] ) && false !== strpos( $m[1], $qa[0] ), "$key: llms.txt lists the question: {$qa[0]}" );
	}
	ok( ai_answers_llms_filter( $out ) === $out, "$key: the questions are added once" );
}
ok( 1 === substr_count( $llms, '(https://personalisationhub.com/amazon-signage/)' ), 'llms.txt lists /amazon-signage/' );
ok( false !== strpos( (string) file_get_contents( $dir . '/connected.php' ), 'Mobile Store Sites' ), '/connected-retail-experiences/ is added to llms.txt by connected.php once the page is live' );

/* The tour page title */
$page = '<!doctype html><html><head><meta charset="utf-8"><title>Interactive product tour · Telco Retail | Personalisation Hub</title></head><body><title>x</title></body></html>';
ok( false !== strpos( tour_title_fix( $page, '/industries/retail-media/tour/' ), '<title>Interactive product tour · Retail Media | Personalisation Hub</title>' ), 'tour: the retail media tour is titled Retail Media, not Telco Retail' );
ok( false !== strpos( tour_title_fix( $page, '/industries/hospitality/tour' ), '<title>Interactive product tour · Pubs &amp; Hospitality | Personalisation Hub</title>' ), 'tour: hospitality, escaped' );
ok( false !== strpos( tour_title_fix( $page, '/industries/telco/tour' ), '· Telco Retail |' ) && false !== strpos( tour_title_fix( $page, '/run-your-own-rmn/tour' ), '· Run Your Own RMN |' ), 'tour: telco keeps Telco Retail, RMN is Run Your Own RMN' );
ok( 1 === substr_count( tour_title_fix( $page, '/industries/banking/tour' ), 'Banking' ) && false !== strpos( tour_title_fix( $page, '/industries/banking/tour' ), '<body><title>x</title>' ), 'tour: only the first title changes' );
ok( tour_title_fix( $page, '/industries/pharmacy/' ) === $page && tour_title_fix( $page, '/blog/' ) === $page, 'tour: any other path unchanged' );

fwrite( STDOUT, $GLOBALS['is_fails'] ? "industry-search: {$GLOBALS['is_fails']} of {$GLOBALS['is_n']} checks FAILED\n" : "industry-search: all {$GLOBALS['is_n']} checks passed\n" );
exit( $GLOBALS['is_fails'] ? 1 : 0 );
