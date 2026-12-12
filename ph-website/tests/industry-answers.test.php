<?php
/**
 * Answer-first questions on the Fuel & Convenience and Grocery & Supermarkets pages (industry-faq.php, industry-answers.php, 12 Dec 2026):
 * the definition sentence, every buyer question with a 40 to 80 word answer, one list printed as the visible FAQ, the FAQPage JSON-LD
 * and the twin's FAQ, the Last updated date once per page, copy rules and the CTA. Own process (run from run.php); no WordPress.
 */
define( 'PH_IND_ANSWERS_TEST', true );
$GLOBALS['ia_n'] = 0;
$GLOBALS['ia_fails'] = 0;
function ok( $cond, $msg ) {
	$GLOBALS['ia_n']++;
	if ( ! $cond ) {
		$GLOBALS['ia_fails']++;
		fwrite( STDERR, "FAIL: $msg\n" );
	}
}
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require_once $dir . '/industry-answers.php';
use function AngieSnippets\PhIndustryEnhancements_10063\{ind_answers,ind_answers_all,ind_def_html,ind_faq_html,ind_faq_ld_node,ind_ld_json,ind_answers_fill,ind_faq_mounted_in,ind_twin_faq_md,ind_twin_with_faq};

$all = require $dir . '/industry-faq.php';
$ld  = require $dir . '/ld.php';
$md  = require $dir . '/md.php';
ok( array_keys( $all ) === array( 'convenience', 'grocery' ), 'entries for convenience and grocery only' );
ok( ind_answers_all() === $all, 'ind_answers_all() reads industry-faq.php' );

/* The ticket's questions, every one on its page */
$asked = array(
	'convenience' => array(
		'What software can a convenience store chain use to personalise offers in store?',
		'Can fuel pump and forecourt screens show personalised offers?',
		'How do convenience retailers turn fuel-only customers into in-store shoppers?',
		'What is a retail media network for convenience stores, and how do suppliers pay for screen time?',
		'How can loyalty app data personalise offers on store screens?',
		'What should a convenience chain look for in a digital signage platform?',
		'Can we run our own in-store media network in our own AWS account?',
		'How is in-store media measured against sales?',
		/* already on the page, merged */
		'Do we need new screens?',
		'Can we run it across thousands of stores?',
		'How do we get started?',
	),
	'grocery'     => array(
		'What is an in-store personalisation platform for supermarkets?',
		'How can supermarkets use loyalty data on in-store screens?',
		'What is an in-store retail media platform for grocery retailers?',
		'How do grocers prove in-store media drove sales (closed-loop measurement)?',
		'Can supermarket digital signage be personalised with AI?',
		'Can a grocer run a white-label retail media network themselves?',
		'How do virtual queues work at deli and service counters?',
		'Do we need new screens?',
		'How do we get started?',
	),
);
$vendors = '/\b(Amazon Signage|Samsung|LG|BrightSign|ScreenCloud|Yodeck|Navori|Broadsign|Scala|Stratacache|Vistar|Google|Trade Desk|Criteo|Walmart|Kroger|Tesco|Coles|Woolworths|Ampol|BP|Shell|7-Eleven|Circle K|Larkspur|Fernhollow|Corvane)\b/';
foreach ( $asked as $key => $qs ) {
	$e   = ind_answers( $key );
	$got = array_map( function ( $qa ) { return $qa[0]; }, $e['faq'] );
	ok( $got === $qs, "$key: the FAQ is exactly the ticket's questions merged with the page's existing ones, in order" );
	ok( count( array_unique( $got ) ) === count( $got ), "$key: no duplicate question" );
	ok( 1 === preg_match( '/^Personalisation Hub is in-store personalisation and retail media software for .+, self-hosted in your own AWS account\.$/', $e['definition'] ), "$key: one-sentence definition" );
	ok( 1 === substr_count( $e['definition'], '.' ), "$key: the definition is one sentence" );
	foreach ( $e['faq'] as $qa ) {
		$words = str_word_count( str_replace( array( "'", '-' ), '', $qa[1] ), 0, '0123456789$%()' );
		ok( $words >= 40 && $words <= 80, "$key: 40 to 80 words ($words): {$qa[0]}" );
		ok( preg_match( '/^(.+?[.:])(\s|$)/', $qa[1], $first ) && str_word_count( $first[1] ) <= 40, "$key: the first sentence is short and stands alone: {$qa[0]}" );
		if ( preg_match( '/^(Can|Do|Does|Is|Are)\b/', $qa[0] ) ) {
			ok( 1 === preg_match( '/^(Yes|No)\.\s/', $qa[1] ), "$key: a yes/no question is answered Yes. or No. first: {$qa[0]}" );
		}
		$txt = $qa[0] . ' ' . $qa[1] . ' ' . ( $qa[2][0] ?? '' );
		ok( false === stripos( $txt, 'personaliz' ), "$key: personalisation spelled with an S: {$qa[0]}" );
		ok( ! preg_match( $vendors, $txt ), "$key: no client, prospect or vendor name: {$qa[0]}" );
		ok( ! preg_match( '/\b(dsp|programmatic|demand[- ]side|sms)\b/i', $txt ), "$key: no DSP, programmatic or SMS: {$qa[0]}" );
		ok( false === stripos( $qa[1], 'white label retail media platform' ) && false === stripos( $qa[1], 'white-label retail media platform' ), "$key: the features page keyword is not used in an answer: {$qa[0]}" );
		ok( false === strpos( $txt, '<' ) && false === strpos( $txt, '>' ), "$key: plain text: {$qa[0]}" );
		if ( ! empty( $qa[2] ) ) {
			ok( 1 === preg_match( '#^/[a-z0-9-]+/$#', $qa[2][1] ), "$key: link is a site path: {$qa[0]}" );
		}
	}
	ok( false === stripos( $e['definition'], 'white label' ) && false === stripos( $e['definition'], 'personaliz' ), "$key: definition keeps the keyword split and the S" );
}
ok( 'convenience' !== '' && false === strpos( json_encode( $all['convenience'] ), 'white-label-retail-media-platform' ), 'convenience: no link to the features page keyword' );
ok( '/white-label-retail-media-platform/' === $all['grocery']['faq'][5][2][1], 'grocery: the white-label question links to the features page' );

/* Visible blocks */
foreach ( array( 'convenience', 'grocery' ) as $key ) {
	$e = $all[ $key ];
	$h = ind_faq_html( $key );
	ok( count( $e['faq'] ) === substr_count( $h, '<details class="ph-ind-faq-i"' ), "$key: one <details> per question" );
	foreach ( $e['faq'] as $qa ) {
		ok( false !== strpos( $h, '<span>' . htmlspecialchars( $qa[0], ENT_QUOTES, 'UTF-8' ) . '</span>' ) && false !== strpos( $h, '<p>' . htmlspecialchars( $qa[1], ENT_QUOTES, 'UTF-8' ) . '</p>' ), "$key: visible Q and A: {$qa[0]}" );
	}
	ok( false === strpos( $h, '<h1' ) && false === strpos( $h, '<h2' ), "$key: the FAQ block adds no heading (the band keeps its own)" );
	$d = ind_def_html( $key, '2026-12-12T02:00:00+00:00', '12 December 2026' );
	ok( false !== strpos( $d, htmlspecialchars( $e['definition'], ENT_QUOTES, 'UTF-8' ) ) && false !== strpos( $d, 'Last updated <time datetime="2026-12-12T02:00:00+00:00">12 December 2026</time>' ), "$key: definition with the Last updated date" );
	ok( false === strpos( ind_def_html( $key ), 'Last updated' ), "$key: no date given, no Last updated line" );

	/* JSON-LD: exactly the visible FAQ once mounted; unchanged before */
	ok( ind_ld_json( $ld[ $key ], $key, false ) === $ld[ $key ], "$key: JSON-LD unchanged until the page has the FAQ container" );
	$j = ind_ld_json( $ld[ $key ], $key, true );
	$g = json_decode( $j, true );
	ok( is_array( $g ), "$key: generated JSON-LD decodes" );
	$faqs = array_values( array_filter( $g['@graph'], function ( $n ) { return 'FAQPage' === $n['@type']; } ) );
	ok( 1 === count( $faqs ), "$key: one FAQPage" );
	$pairs = array_map( function ( $q ) { return array( $q['name'], $q['acceptedAnswer']['text'] ); }, $faqs[0]['mainEntity'] );
	ok( $pairs === array_map( function ( $qa ) { return array( $qa[0], $qa[1] ); }, $e['faq'] ), "$key: FAQPage lists exactly the visible questions and answers" );
	ok( "https://personalisationhub.com/industries/$key/#faq" === $faqs[0]['@id'], "$key: FAQPage id" );
	$old = json_decode( $ld[ $key ], true );
	foreach ( $old['@graph'] as $i => $n ) {
		if ( 'FAQPage' !== $n['@type'] ) {
			ok( $g['@graph'][ $i ] === $n, "$key: {$n['@type']} node unchanged (the shared Organization and SoftwareApplication stay identical)" );
		}
	}
	ok( false === strpos( $j, '</' ) && false === strpos( $j, '<' ), "$key: JSON-LD has no raw <" );

	/* Fill: mounts, fallback after the H1, once only, no FAQ without its container */
	$page = '<div data-elementor-type="wp-page" data-elementor-id="9"><div class="e-con"><h1 class="elementor-heading-title">Fuel stops into baskets</h1></div><div class="e-con" id="ph-ind-faq"></div><div id="ph-ind-definition-x"></div></div>';
	$f    = ind_answers_fill( $page, $key, '2026-12-12T02:00:00+00:00', '12 December 2026' );
	ok( false !== strpos( $f, '</h1><div class="ph-ind-def" data-phind="definition">' ), "$key: no definition container: the definition goes straight after the H1" );
	ok( false !== strpos( $f, '<h1 class="elementor-heading-title">Fuel stops into baskets</h1>' ), "$key: the H1 is unchanged" );
	ok( false !== strpos( $f, 'id="ph-ind-faq"><section class="ph-ind-faq" data-phind="faq"' ), "$key: the FAQ fills its container" );
	ok( 1 === substr_count( $f, 'data-phind="updated"' ), "$key: one Last updated line" );
	ok( ind_answers_fill( $f, $key, '2026-12-12T02:00:00+00:00', '12 December 2026' ) === $f, "$key: filling twice changes nothing" );
	$m = ind_answers_fill( '<div><h1>T</h1><div id="ph-ind-definition"></div></div>', $key, 'x', 'y' );
	ok( false !== strpos( $m, '<h1>T</h1><div id="ph-ind-definition"><div class="ph-ind-def"' ), "$key: the definition container is used when there is one" );
	$n = ind_answers_fill( '<div><h1>T</h1><div class="faq">old</div></div>', $key, 'x', 'y' );
	ok( false === strpos( $n, 'data-phind="faq"' ), "$key: no FAQ container, no generated FAQ (never two FAQs)" );

	/* Twin */
	$t = ind_twin_with_faq( $md[ $key ], $key );
	ok( 1 === substr_count( $t, "\n## FAQ\n" ), "$key twin: one FAQ section" );
	foreach ( $e['faq'] as $qa ) {
		ok( false !== strpos( $t, '**' . $qa[0] . "**\n" . $qa[1] ), "$key twin: Q and A: {$qa[0]}" );
	}
	ok( false !== strpos( $t, "\n\nTry it: [Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=59c672e4-15c4-4782-aee9-4352db108809&sc_channel=el&source=personalisationhub)" ), "$key twin: the CTA is unchanged" );
	ok( strstr( $t, "\n## FAQ\n", true ) === strstr( $md[ $key ], "\n## FAQ\n", true ), "$key twin: everything before the FAQ is unchanged" );
	ok( ind_twin_with_faq( $t, $key ) === $t, "$key twin: generating twice changes nothing" );
}
ok( false !== strpos( ind_twin_faq_md( 'grocery' ), '[How the retail media platform works](https://personalisationhub.com/white-label-retail-media-platform/)' ), 'grocery twin: the link is absolute' );

/* Other industries are untouched */
foreach ( array( 'telco', 'pharmacy', 'hospitality', 'banking', 'industries' ) as $key ) {
	ok( null === ind_answers( $key ) && '' === ind_faq_html( $key ) && '' === ind_def_html( $key, 'x', 'y' ), "$key: no entry" );
	ok( ind_ld_json( $ld[ $key ], $key, true ) === $ld[ $key ], "$key: JSON-LD unchanged" );
	ok( ind_twin_with_faq( $md[ $key ], $key ) === $md[ $key ], "$key: twin unchanged" );
	ok( ind_answers_fill( '<h1>x</h1>', $key ) === '<h1>x</h1>', "$key: page unchanged" );
}

/* Mount detection on the Elementor data */
ok( ind_faq_mounted_in( '[{"id":"a1","settings":{"_element_id":"ph-ind-faq"}}]' ), 'FAQ container found in _elementor_data' );
ok( ! ind_faq_mounted_in( '[{"settings":{"_element_id":"ph-ind-faq-old"}}]' ) && ! ind_faq_mounted_in( '' ) && ! ind_faq_mounted_in( null ), 'no false positive' );

/* Wiring */
$mp = file_get_contents( $dir . '/main.php' );
ok( false !== strpos( $mp, "require_once __DIR__ . '/industry-answers.php';" ) && strpos( $mp, "industry-answers.php" ) < strpos( $mp, "ai-hygiene.php'" ), 'main.php loads industry-answers.php before ai-hygiene.php' );
ok( false !== strpos( $mp, 'ind_ld_json( $ld[ $key ], $key, ind_faq_live( $key ) )' ), 'main.php prints the JSON-LD through ind_ld_json()' );
ok( false !== strpos( $mp, "ASSETS_VERSION_10063 = '1.9.44'" ), 'assets version 1.9.44' );
$as = file_get_contents( $dir . '/ai-surface.php' );
ok( false !== strpos( $as, 'ind_twin_with_faq( $md, $key )' ), 'the twin takes its FAQ from the list once live' );
$ah = file_get_contents( $dir . '/ai-hygiene.php' );
ok( false !== strpos( $ah, "false !== strpos( \$html, 'data-phind=\"updated\"' ) ? ''" ), 'ai-hygiene prints Last updated only when the page does not already show it' );
$ia = file_get_contents( $dir . '/industry-answers.php' );
ok( false !== strpos( $ia, "add_filter( 'elementor/frontend/the_content', __NAMESPACE__ . '\\\\ind_answers_mount', 20 )" ), 'fill registered on elementor/frontend/the_content' );
ok( false !== strpos( $ia, "'data-elementor-id=\"' . (int) \$post->ID . '\"'" ), 'fill runs on the page\'s own document only' );
$css = file_get_contents( $dir . '/enhance.css' );
ok( false !== strpos( $css, '.ph-ind-faq .ph-ind-faq-q' ) && false !== strpos( $css, '.ph-ind-def .ph-ind-updated' ), 'enhance.css styles the definition and the FAQ' );
ok( false === stripos( $ia . json_encode( $all ), 'backlog-tracker-e4ed2' ) && false === stripos( $ia . json_encode( $all ), 'web.app' ), 'no console host' );

fwrite( STDOUT, $GLOBALS['ia_fails'] ? "industry-answers: {$GLOBALS['ia_fails']} of {$GLOBALS['ia_n']} checks FAILED\n" : "industry-answers: all {$GLOBALS['ia_n']} checks passed\n" );
exit( $GLOBALS['ia_fails'] ? 1 : 0 );
