<?php
/**
 * Answer-first questions on the Fuel & Convenience and Grocery & Supermarkets pages (industry-faq.php, industry-answers.php, 12 Dec 2026):
 * the definition sentence, every buyer question with a 40 to 80 word answer, one list printed as the visible FAQ, the FAQPage JSON-LD
 * and the twin's FAQ, the Last updated date once per page, copy rules and the CTA. Own process (run from run.php); no WordPress.
 * 12 Dec 2026 (18TIejjalRgqyUgGvkFJ): the three retail media pages (Retail Media, Run Your Own RMN, White Label Retail Media Platform):
 * their pointers to each other, each page's main question as an H2 with numbered steps, one H1 on the White Label page and the twins.
 * 14 Dec 2026 (rNOqtnZaCZHwubKVORvu): visible content lives in Elementor. The snippet fills only named, empty containers (ph-ind-pointers,
 * ph-ind-howto, ph-ind-compare, ph-ind-faq) and prints nothing when one is missing: never after the H1 or anywhere in a hero.
 */
define( 'PH_IND_ANSWERS_TEST', true );
define( 'ABSPATH', '/' );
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
require_once $dir . '/answer-layouts.php';
use function AngieSnippets\PhIndustryEnhancements_10063\{ind_answers,ind_answers_all,ind_faq_html,ind_faq_ld_node,ind_ld_json,ind_answers_fill,ind_faq_mounted_in,ind_twin_faq_md,ind_twin_with_faq,ind_howto_html,ind_one_h1,ind_answers_doc_id,ind_answers_key_for_path,ind_answers_url,ind_twin_answers_md,ind_twin_with_answers,ind_pointer_line_html,ind_compare_html,ind_howto_ld_node,ind_updated_end_html,ind_append_updated_end};

$all = require $dir . '/industry-faq.php';
$ld  = require $dir . '/ld.php';
$md  = require $dir . '/md.php';
ok( array_keys( $all ) === array( 'convenience', 'grocery', 'retail-media', 'run-your-own-rmn', 'white-label-retail-media-platform', 'pharmacy', 'telco', 'hospitality', 'fashion', 'qsr', 'banking' ), 'entries for convenience, grocery, the three retail media pages and (15 Dec 2026, tests/industry-search.test.php) the six other industry pages' );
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
		/* 12 Dec 2026 (lDrVicSGTQbXXuFAQSHj): what fuel and convenience buyers ask */
		'How do you advertise on fuel pump screens?',
		'Should a fuel retailer join a forecourt media network or run its own?',
		'Does pump and forecourt media drive in-store sales?',
		'How often should a convenience retailer message loyalty members?',
		'How do you stop pump screens annoying drivers?',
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
		/* 12 Dec 2026 (lDrVicSGTQbXXuFAQSHj): "How do virtual queues work at deli and service counters?" merged into the buyer's wording */
		'Can shoppers leave a deli or service counter queue and come back when called?',
		'How much does supermarket digital signage cost, and how fast does it pay back?',
		'Where should screens go in a supermarket?',
		'Can an independent or regional grocer run its own retail media network?',
		'What happens to shoppers\' loyalty data?',
		'Do we need new screens?',
		'How do we get started?',
	),
	'retail-media' => array(
		'What is an in-store retail media platform?',
		'How does a retailer launch an in-store retail media network?',
		'How do brands and suppliers buy screen time in our stores?',
		'How is in-store retail media measured against sales (closed-loop measurement)?',
		/* 12 Dec 2026 (lDrVicSGTQbXXuFAQSHj): "Should we run our in-store media ourselves or hand it to a media partner?" merged into build, buy or join */
		'Should a retailer build, buy or join a retail media network?',
		'How much should a retailer charge brands for in-store screen ads?',
		'How do you prove in-store media drove extra sales, not sales that would have happened anyway?',
		/* 15 Dec 2026 (KmslnZNbO5nA4kXK3Ftp): the bigger joint opportunity, after the media revenue questions */
		'Is retail media only about selling ad space?',
		'How do personalised in-store offers increase sales for retailers and brands?',
		'How do computer vision and edge AI improve in-store retail media results?',
		'How much loyalty data or audience does a retailer need to start?',
		'Who runs a retail media network day to day?',
		'Will in-store ads annoy shoppers?',
		'Can in-store screens be sold programmatically through DSPs?',
		/* Release 5.0 (14 Dec 2026, j8412XmF0hPmSjpKvtCI): five DSP questions; "How can we sell a slot?" is answered in other words by the
		   "How do retailers sell in-store screen advertising to brands?" answer (the three ways to sell a slot), so it is not added */
		'Can DSPs see our shopper or loyalty data?',
		'Can a programmatic campaign be personalised to the shopper at the screen?',
		'How do retailers sell in-store screen advertising to brands?',
		'How do in-store screens connect to DSPs?',
		'What\'s the difference between a retail media platform and digital signage software?',
		/* already on the page, merged ("How do we launch our own in-store retail media network?" became the launch question) */
		'Do we need new screens?',
		'Do advertisers get access to our shopper data?',
		'How do we get started?',
	),
);
$dspQ = 'Can in-store screens be sold programmatically through DSPs?';
/* Release 5.0: the Retail Media answers that may talk about DSPs and programmatic selling (never naming a DSP, never "coming"). */
$dspQs = array( $dspQ, 'Can DSPs see our shopper or loyalty data?', 'Can a programmatic campaign be personalised to the shopper at the screen?', 'How do retailers sell in-store screen advertising to brands?', 'How do in-store screens connect to DSPs?', 'What\'s the difference between a retail media platform and digital signage software?' );
$positioning = 'DSPs bid on the slot. Your environment decides what plays. Your data and targeting rules are never sent to the buyer.';
ok( 1 === substr_count( implode( ' ', array_map( function ( $qa ) { return $qa[1]; }, $all['retail-media']['faq'] ) ), $positioning ), 'retail-media: the Release 5.0 positioning line appears once in the FAQ' );
ok( 22 === count( $all['retail-media']['faq'] ), 'retail-media: 22 questions (14, plus five from Release 5.0, plus three on the bigger joint opportunity)' );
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
		/* Release 5.0's approved answers are kept word for word; the personalised-programmatic one is 39 words. */
		$min = ( 'retail-media' === $key && 'Can a programmatic campaign be personalised to the shopper at the screen?' === $qa[0] ) ? 35 : 40;
		ok( $words >= $min && $words <= 80, "$key: $min to 80 words ($words): {$qa[0]}" );
		ok( preg_match( '/^(.+?[.:])(\s|$)/', $qa[1], $first ) && str_word_count( $first[1] ) <= 40, "$key: the first sentence is short and stands alone: {$qa[0]}" );
		if ( preg_match( '/^(Can|Do|Does|Is|Are)\b/', $qa[0] ) ) {
			ok( 1 === preg_match( '/^(Yes|No)\.\s/', $qa[1] ), "$key: a yes/no question is answered Yes. or No. first: {$qa[0]}" );
		}
		$txt = $qa[0] . ' ' . $qa[1] . ' ' . ( $qa[2][0] ?? '' );
		ok( false === stripos( $txt, 'personaliz' ), "$key: personalisation spelled with an S: {$qa[0]}" );
		if ( 'retail-media' === $key && in_array( $qa[0], $dspQs, true ) ) {
			/* Release 5.0 (14 Dec 2026): DSP selling is available. Never "coming", never a named DSP. */
			if ( $dspQ === $qa[0] ) {
				ok( 0 === strpos( $qa[1], 'Yes. You can sell slots to DSP buyers over standard OpenRTB: direct deals, programmatic guaranteed and open auction for unsold slots.' ) && false !== strpos( $qa[1], $positioning ), "$key: programmatic: available, the Programmatic demand wording and the positioning line" );
			}
			ok( ! preg_match( '/\bcoming\b/i', $txt ), "$key: DSP selling is never described as coming: {$qa[0]}" );
			ok( ! preg_match( $vendors, $txt ) && ! preg_match( '/\b(Amazon DSP|sms)\b/i', $txt ), "$key: no SMS, DSP, client or vendor name: {$qa[0]}" );
		} else {
			ok( ! preg_match( $vendors, $txt ), "$key: no client, prospect or vendor name: {$qa[0]}" );
			ok( ! preg_match( '/\b(dsp|programmatic|demand[- ]side|sms)\b/i', $txt ), "$key: no DSP, programmatic or SMS: {$qa[0]}" );
		}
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
foreach ( array( 'convenience', 'grocery', 'retail-media' ) as $key ) {
	$e = $all[ $key ];
	$h = ind_faq_html( $key );
	ok( count( $e['faq'] ) === substr_count( $h, '<details class="ph-ind-faq-i"' ), "$key: one <details> per question" );
	foreach ( $e['faq'] as $qa ) {
		ok( false !== strpos( $h, '<span>' . htmlspecialchars( $qa[0], ENT_QUOTES, 'UTF-8' ) . '</span>' ) && false !== strpos( $h, '<p>' . htmlspecialchars( $qa[1], ENT_QUOTES, 'UTF-8' ) . '</p>' ), "$key: visible Q and A: {$qa[0]}" );
	}
	ok( false === strpos( $h, '<h1' ) && false === strpos( $h, '<h2' ), "$key: the FAQ block adds no heading (the band keeps its own)" );
	ok( 0 === strpos( $e['intro'], $e['definition'] ) && str_word_count( $e['intro'] ) <= 60 && 2 === substr_count( $e['intro'], '. ' ) + 1, "$key: the intro opens with the definition and is one paragraph of at most 60 words" );
	ok( false !== strpos( $md[ $key ], "\n\n" . $e['intro'] . "\n\n" ), "$key twin: opens with the intro the page shows" );
	$end = ind_append_updated_end( '<div>x</div>', $key, '2026-12-12T02:00:00+00:00', '12 December 2026' );
	ok( 1 === substr_count( $end, 'data-phind="updated"' ) && false !== strpos( $end, '<div>x</div><div class="ph-ind-end"><p class="ph-ind-updated ph-ind-updated-end" data-phind="updated">Last updated <time datetime="2026-12-12T02:00:00+00:00">12 December 2026</time></p></div>' ), "$key: Last updated once, at the end of the main content" );
	$wm = json_decode( \AngieSnippets\PhIndustryEnhancements_10063\ind_webpage_modified_json( $ld[ $key ], $key, '2026-12-12T02:00:00+00:00' ), true );
	$wp = array_values( array_filter( $wm['@graph'], function ( $n ) { return 'WebPage' === $n['@type']; } ) );
	ok( 1 === count( $wp ) && '2026-12-12T02:00:00+00:00' === $wp[0]['dateModified'], "$key: WebPage dateModified is the page's modified time, as its Last updated line" );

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

	/* Fill: named containers only, once only, nothing without its container */
	$page = '<div data-elementor-type="wp-page" data-elementor-id="9"><div class="e-con"><h1 class="elementor-heading-title">Fuel stops into baskets</h1></div><div class="e-con" id="ph-ind-faq"></div><div id="ph-ind-definition-x"></div></div>';
	$f    = ind_answers_fill( $page, $key, '2026-12-12T02:00:00+00:00', '12 December 2026' );
	ok( false === strpos( $f, 'data-phind="definition"' ) && false === strpos( $f, 'data-phind="pointers"' ), "$key: nothing printed under the H1 (the hero is Elementor's)" );
	ok( false !== strpos( $f, '<h1 class="elementor-heading-title">Fuel stops into baskets</h1>' ), "$key: the H1 is unchanged" );
	ok( false !== strpos( $f, 'id="ph-ind-faq"><section class="ph-ind-faq" data-phind="faq"' ), "$key: the FAQ fills its container" );
	ok( 0 === substr_count( $f, 'data-phind="howto"' ), "$key: no ph-ind-howto container, no steps (nothing falls back after the H1)" );
	ok( 0 === substr_count( $f, 'data-phind="updated"' ), "$key: no Last updated line in the hero" );
	ok( ind_answers_fill( $f, $key, '2026-12-12T02:00:00+00:00', '12 December 2026' ) === $f, "$key: filling twice changes nothing" );
	$m = ind_answers_fill( '<div><h1>T</h1><div id="ph-ind-definition"></div></div>', $key, 'x', 'y' );
	ok( '<div><h1>T</h1><div id="ph-ind-definition"></div></div>' === $m, "$key: an old definition container stays empty, and nothing follows the H1" );
	$n = ind_answers_fill( '<div><h1>T</h1><div class="faq">old</div></div>', $key, 'x', 'y' );
	ok( false === strpos( $n, 'data-phind="faq"' ), "$key: no FAQ container, no generated FAQ (never two FAQs)" );

	/* Twin (Retail Media also opens with its definition, pointers and main question, ind_twin_with_answers()) */
	$t = ind_twin_with_faq( ind_twin_with_answers( $md[ $key ], $key ), $key );
	ok( 1 === substr_count( $t, "\n## FAQ\n" ), "$key twin: one FAQ section" );
	foreach ( $e['faq'] as $qa ) {
		ok( false !== strpos( $t, '**' . $qa[0] . "**\n" . $qa[1] ), "$key twin: Q and A: {$qa[0]}" );
	}
	ok( false !== strpos( $t, "\n\nTry it: [Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=59c672e4-15c4-4782-aee9-4352db108809&sc_channel=el&source=personalisationhub)" ), "$key twin: the CTA is unchanged" );
	ok( strstr( $t, "\n## FAQ\n", true ) === strstr( ind_twin_with_answers( $md[ $key ], $key ), "\n## FAQ\n", true ), "$key twin: everything before the FAQ is unchanged" );
	ok( ( 'retail-media' === $key ) === ( ind_twin_with_answers( $md[ $key ], $key ) !== $md[ $key ] ), "$key twin: only Retail Media gains the opening answers" );
	ok( ind_twin_with_faq( $t, $key ) === $t, "$key twin: generating twice changes nothing" );
}
ok( false !== strpos( ind_twin_faq_md( 'grocery' ), '[How the retail media platform works](https://personalisationhub.com/white-label-retail-media-platform/)' ), 'grocery twin: the link is absolute' );

/* The industries hub has no entry and is untouched (the six other industry pages have entries since 15 Dec 2026: tests/industry-search.test.php) */
foreach ( array( 'industries' ) as $key ) {
	ok( null === ind_answers( $key ) && '' === ind_faq_html( $key ), "$key: no entry" );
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
ok( preg_match( "/ASSETS_VERSION_10063 = '([0-9.]+)'/", $mp, $av ) && version_compare( $av[1], '1.9.51', '>=' ), 'assets version 1.9.51 or later (1.9.52: the RMN calculator note, KmslnZNbO5nA4kXK3Ftp)' );
$as = file_get_contents( $dir . '/ai-surface.php' );
ok( false !== strpos( $as, 'ind_twin_with_faq( $md, $key )' ), 'the twin takes its FAQ from the list once live' );
$ah = file_get_contents( $dir . '/ai-hygiene.php' );
ok( false !== strpos( $ah, "ai_date_shown_elsewhere( \$html ) ? ''" ) && false !== strpos( $ah, "false !== strpos( (string) \$html, 'data-phind=\"updated\"' )" ) && false !== strpos( $ah, "! empty( \$e['updated_end'] )" ), 'ai-hygiene prints Last updated only when the page does not show it itself (under the H1, or at the end with updated_end)' );
$ia = file_get_contents( $dir . '/industry-answers.php' );
ok( false !== strpos( $ia, "add_filter( 'elementor/frontend/the_content', __NAMESPACE__ . '\\\\ind_answers_mount', 20 )" ), 'fill registered on elementor/frontend/the_content' );
ok( false !== strpos( $ia, "'data-elementor-id=\"' . (int) \$post->ID . '\"'" ), 'fill runs on the page\'s own document only' );
$css = file_get_contents( $dir . '/enhance.css' );
ok( false !== strpos( $css, '.ph-ind-faq .ph-ind-faq-q' ) && false !== strpos( $css, '.ph-ind-def .ph-ind-updated' ), 'enhance.css styles the definition and the FAQ' );

/* ---- The three retail media pages (12 Dec 2026, 18TIejjalRgqyUgGvkFJ) ---- */
$rm  = $all['retail-media'];
$rmn = $all['run-your-own-rmn'];
$wl  = $all['white-label-retail-media-platform'];
$paths = array( 'retail-media' => '/industries/retail-media/', 'run-your-own-rmn' => '/run-your-own-rmn/', 'white-label-retail-media-platform' => '/white-label-retail-media-platform/' );
foreach ( $paths as $key => $path ) {
	$e = $all[ $key ];
	ok( 'https://personalisationhub.com' . $path === ind_answers_url( $key ), "$key: its own address" );
	/* One reader each: pointers to the other two pages ("If you are a ..." lines; one small line on the White Label page) */
	$pl = $e['pointers'] ?? $e['pointer_line'] ?? $e['hero_pointer'];
	$to = array_column( $pl, 2 );
	sort( $to );
	$want = array_values( array_diff( array_values( $paths ), array( $path ) ) );
	sort( $want );
	ok( $to === $want, "$key: points to the other two pages" );
	foreach ( $pl as $pt ) {
		ok( ( isset( $e['pointers'] ) ? 0 === strpos( $pt[0], 'If you are ' ) : 1 === preg_match( '/\? See( the)?$/', $pt[0] ) ) && 1 === preg_match( '#^/[a-z0-9/-]+/$#', $pt[2] ), "$key: a pointer to a site path: {$pt[1]}" );
	}
	if ( isset( $e['hero_pointer'] ) || isset( $e['pointers'] ) ) {
		ok( '' === ind_pointer_line_html( $key ), "$key: the pointer line is the page's own (Elementor), never printed by the snippet" );
	} else {
		$ph = ind_pointer_line_html( $key );
		ok( 1 === substr_count( $ph, '<p' ) && count( $pl ) === substr_count( $ph, '<a href="' ), "$key: the pointers are one line of links (for the ph-ind-pointers container)" );
	}
	/* The main question as an H2 with numbered steps */
	$h = ind_howto_html( $key );
	ok( 1 === substr_count( preg_replace( '#<section class="ph-ind-compare".*?</section>#s', '', $h ), '<h2' ) && false !== strpos( $h, '>' . htmlspecialchars( $e['howto']['q'], ENT_QUOTES, 'UTF-8' ) . '</h2>' ) && '?' === substr( $e['howto']['q'], -1 ), "$key: the main question is a question H2" );
	ok( count( $e['howto']['steps'] ) >= 3 && count( $e['howto']['steps'] ) === substr_count( $h, '<li class="ph-ans-card">' ) && false !== strpos( $h, '<ol class="ph-ans-grid ph-ans-g5"' ), "$key: numbered step tiles, five in a row" );
	ok( 0 === strpos( $h, '<div data-phind="howto"><section class="ph-ans ph-ans-steps ' ) && 0 === preg_match( '/\sid="ph-ind-howto"/', $h ) && 1 === substr_count( $h, 'id="ph-ind-howto-h"' ), "$key: the shared layout; the container keeps the ph-ind-howto id and the heading the HowTo's" );
	$cards = array();
	preg_match_all( '#<li class="ph-ans-card">(.*?)</li>#s', $h, $cm );
	foreach ( $cm[1] as $c ) {
		$cards[] = html_entity_decode( strip_tags( $c ), ENT_QUOTES, 'UTF-8' );
	}
	ok( $cards === array_map( function ( $s ) { return $s[0] . '. ' . $s[1]; }, $e['howto']['steps'] ), "$key: each card is its step, word for word" );
	ok( isset( $e['howto']['look']['eyebrow'] ) && 1 === substr_count( $h, '<p class="ph-ans-eyebrow">' . $e['howto']['look']['eyebrow'] . '</p>' ), "$key: one eyebrow above the question" );
	$copy = json_encode( $e );
	ok( false === stripos( $copy, 'personaliz' ), "$key: personalisation spelled with an S" );
	ok( ! preg_match( '/\b(dsp|programmatic|sms|mcp)\b/i', json_encode( array( $e['howto'], $pl, $e['definition'] ?? '', $e['compare'] ?? '' ) ) ), "$key: the steps, pointers, definition and table say nothing about DSPs, programmatic, SMS or MCP" );
	ok( ! preg_match( '/\b(Amazon Signage|Samsung|LG|BrightSign|ScreenCloud|Broadsign|Vistar|Walmart|Kroger|Tesco|Coles|Woolworths|Larkspur|Fernhollow|Corvane)\b/', $copy ), "$key: no client, prospect or signage vendor name" );
	ok( ! preg_match( '/[$%]|\b\d+(\.\d+)?\s*(x|times)\b/i', json_encode( array( $e['howto'], $pl, $e['compare'] ?? '' ) ) ), "$key: no invented figures in the steps" );
	ok( false === stripos( $copy, 'backlog-tracker-e4ed2' ) && false === stripos( $copy, 'web.app' ), "$key: no console host" );
	/* The twin opens with the same answers */
	$tm = ind_twin_answers_md( $key );
	ok( false !== strpos( $tm, '## ' . $e['howto']['q'] . "\n\n1. **" . $e['howto']['steps'][0][0] . ':** ' . $e['howto']['steps'][0][1] . "\n" ), "$key twin: the main question and its first step" );
	if ( isset( $e['pointers'] ) ) {
		ok( false !== strpos( $tm, $e['pointers'][0][0] . ' [' . $e['pointers'][0][1] . '](https://personalisationhub.com' . $e['pointers'][0][2] . ').' ), "$key twin: the pointers, absolute" );
	}
	if ( isset( $e['hero_pointer'] ) ) {
		$hp = $e['hero_pointer'];
		ok( false !== strpos( $tm, $hp[0][0] . ' [' . $hp[0][1] . '](https://personalisationhub.com' . $hp[0][2] . '). ' . $hp[1][0] . ' [' . $hp[1][1] . '](https://personalisationhub.com' . $hp[1][2] . ").\n\n" ) && false === strpos( $tm, $e['definition'] . "\n" ), "$key twin: the one pointer line, absolute; no separate definition line" );
	}
}
ok( 'How does a retailer launch an in-store retail media network?' === $rm['howto']['q'] && 'How do I start my own retail media network?' === $rmn['howto']['q'] && 'How Do You Launch A Retail Media Network On A White Label Platform?' === $wl['howto']['q'], 'each page has its own main question (the White Label page\'s in Title Case, like its other headings)' );
$hpl = array_map( function ( $p ) { return $p[0] . ' [' . $p[1] . '](https://personalisationhub.com' . $p[2] . ').'; }, $rmn['hero_pointer'] );
ok( false !== strpos( (string) file_get_contents( dirname( __DIR__ ) . '/elementor/run-your-own-rmn.md' ), '"' . implode( ' ', $hpl ) . '"' ), 'Run Your Own RMN: the Elementor brief\'s pointer line is hero_pointer word for word (the twin and the page cannot drift)' );
/* 4CtWuldbFaHYH1KWJGXD, 2nd review: a page-wide "white-label" -> "white label" edit put a space in an href. URL slugs keep their hyphen; no link path may hold whitespace. */
$hp_bad = array();
foreach ( array( 'retail-media', 'run-your-own-rmn' ) as $hk ) {
	foreach ( $all[ $hk ]['hero_pointer'] ?? array() as $hp_row ) {
		if ( ! preg_match( '#^/[a-z0-9/-]*$#', $hp_row[2] ) ) { $hp_bad[] = "$hk: " . $hp_row[2]; }
	}
}
foreach ( glob( dirname( __DIR__ ) . '/elementor/*.md' ) as $brief ) {
	preg_match_all( '#(?:href="|\]\()(https?://[^")]*|/[^")]*)#', (string) file_get_contents( $brief ), $bm );
	foreach ( $bm[1] as $u ) {
		if ( preg_match( '#\s#', $u ) ) { $hp_bad[] = basename( $brief ) . ': ' . $u; }
	}
}
ok( 2 === count( $rmn['hero_pointer'] ) && 2 === count( $all['retail-media']['hero_pointer'] ) && array() === $hp_bad, 'hero pointer links and every link in the Elementor briefs are clean paths, no whitespace (the slug keeps "white-label")' . ( $hp_bad ? ': ' . implode( ', ', $hp_bad ) : '' ) );
ok( 'Personalisation Hub is a white label retail media and in-store personalisation platform, self-hosted in your own AWS account.' === $rmn['definition'] && 0 === strpos( $rmn['intro'], $rmn['definition'] ) && false !== strpos( (string) file_get_contents( $dir . '/operator-content.php' ), "const OPERATOR_HERO_P      = '" . $rmn['intro'] . "';" ), 'Run Your Own RMN: its one-sentence definition opens the hero intro (OPERATOR_HERO_P)' );
ok( false !== strpos( end( $rmn['howto']['steps'] )[1], 'our model is based on outcomes' ) && false !== strpos( end( $rmn['howto']['steps'] )[1], 'commercial model with venues' ) && false === stripos( str_replace( '/white-label-retail-media-platform/', '', json_encode( $rmn, JSON_UNESCAPED_SLASHES ) ), 'white-label' ), 'Run Your Own RMN: step 5 carries the outcomes model (the three-step band is gone); "white label" unhyphenated' );
ok( ! isset( $wl['definition'] ) && ! isset( $wl['faq'] ) && ! isset( $rmn['faq'] ) && ! empty( $wl['one_h1'] ), 'White Label: its opening paragraph is its definition; its FAQ (PH Agent Endpoint) and the RMN FAQ (operator-content.php) are not duplicated here; one H1' );
ok( '' === ind_faq_html( 'run-your-own-rmn' ) && null === ind_faq_ld_node( 'white-label-retail-media-platform' ) && null === ind_twin_faq_md( 'run-your-own-rmn' ), 'no second FAQ or FAQPage for the pages that have their own' );
/* Keyword split: only the White Label page asks the white label question; the industry page's main question and steps never use the keyword */
ok( false === stripos( json_encode( array( $rm['howto'], $rm['definition'], $rmn['howto'] ) ), 'white label retail media platform' ), 'keyword split: the Retail Media and RMN steps do not use the features page keyword' );
/* Page matching outside /industries/ */
ok( 'run-your-own-rmn' === ind_answers_key_for_path( 'run-your-own-rmn' ) && 'white-label-retail-media-platform' === ind_answers_key_for_path( '/white-label-retail-media-platform/' ) && '' === ind_answers_key_for_path( 'digital-signage' ) && '' === ind_answers_key_for_path( 'industries/retail-media' ), 'pages are matched by their own path' );
ok( 3266 === ind_answers_doc_id( '<div data-elementor-type="wp-page" data-elementor-id="3266" class="elementor elementor-3266">' ) && 10785 === ind_answers_doc_id( '<div class="x" data-elementor-id="10785" data-elementor-type="wp-page">' ) && 0 === ind_answers_doc_id( '<div data-elementor-type="header" data-elementor-id="12">' ), 'the page document id is read from the page document only' );
/* Fill: Run Your Own RMN, steps into the container when there is one, nothing without it (rNOqtnZaCZHwubKVORvu) */
$rp = '<div data-elementor-type="wp-page" data-elementor-id="10785"><div class="e-con"><h1>Run your own retail media network</h1><p>Without the upfront cost</p></div><div id="ph-rmn-faq"></div></div>';
$rf = ind_answers_fill( $rp, 'run-your-own-rmn', '2026-12-12T03:00:00+00:00', '12 December 2026' );
ok( false === strpos( $rf, 'data-phind="definition"' ) && false === strpos( $rf, 'data-phind="pointers"' ) && false === strpos( $rf, 'data-phind="updated"' ), 'RMN: clean hero, nothing printed under the H1 (definition, pointer line and footnote are Elementor copy)' );
ok( $rp === $rf, 'RMN: no named containers, the page comes back unchanged (no steps after the H1, no fallback)' );
$rf = ind_answers_fill( '<div data-elementor-type="wp-page" data-elementor-id="10785"><div class="e-con"><h1>Run your own retail media network</h1><p>Without the upfront cost</p></div><div class="e-con" id="ph-ind-howto"></div><div id="ph-rmn-faq"></div></div>', 'run-your-own-rmn', '2026-12-12T03:00:00+00:00', '12 December 2026' );
ok( 1 === substr_count( $rf, 'data-phind="howto"' ) && false !== strpos( $rf, 'id="ph-ind-howto"><div data-phind="howto"><section class="ph-ans ph-ans-steps ph-ans-t-blue ph-ans-w1216"' ) && false !== strpos( $rf, '</h1><p>Without the upfront cost</p></div>' ) && false === strpos( $rf, 'data-phind="faq"' ), 'RMN: steps once in their container, the subhead still directly under the H1, no FAQ added (operator-content.php prints it)' );
ok( 1 === substr_count( ind_append_updated_end( $rf, 'run-your-own-rmn', '2026-12-12T03:00:00+00:00', '12 December 2026' ), 'data-phind="updated"' ), 'RMN: Last updated once, at the end of the main content' );
ok( ind_answers_fill( $rf, 'run-your-own-rmn', 'x', 'y' ) === $rf, 'RMN: filling twice changes nothing' );
$rc = ind_answers_fill( '<div><h1>T</h1><div class="e-con" id="ph-ind-howto"></div></div>', 'run-your-own-rmn', 'x', 'y' );
ok( false !== strpos( $rc, 'id="ph-ind-howto"><div data-phind="howto">' ) && 1 === substr_count( $rc, 'data-phind="howto"' ), 'the steps fill their container when the page has one' );
/* White Label: one H1 */
$wp = '<div data-elementor-type="wp-page" data-elementor-id="3266"><h1 class="elementor-heading-title">White label retail media platform, branded as your own</h1><div><h1 class="elementor-heading-title elementor-size-default">White label, branded as yours</h1></div><p>A white label retail media platform lets a retailer run its own retail media network under its own brand.</p></div>';
$wf = ind_answers_fill( $wp, 'white-label-retail-media-platform', '2026-12-12T03:00:00+00:00', '12 December 2026' );
ok( 1 === substr_count( $wf, '<h1' ) && 1 === substr_count( $wf, '</h1>' ), 'White Label: exactly one H1' );
ok( false !== strpos( $wf, '<h1 class="elementor-heading-title">White label retail media platform, branded as your own</h1>' ) && false !== strpos( $wf, '<h2 class="elementor-heading-title elementor-size-default">White label, branded as yours</h2>' ), 'White Label: the first H1 is kept, the second becomes an H2 with its classes' );
ok( false === strpos( $wf, 'data-phind="definition"' ) && false === strpos( $wf, 'data-phind="updated"' ) && 0 === substr_count( $wf, 'class="ph-ind-for"' ), 'White Label: no definition block and no date in the hero; its own opening paragraph stays its definition' );
ok( false === strpos( $wf, 'data-phind="pointers"' ) && false === strpos( $wf, 'data-phind="howto"' ) && false === strpos( $wf, 'data-phind="compare"' ), 'White Label without containers: no pointer line, steps or table anywhere (nothing falls back under the H1)' );
ok( ind_one_h1( $wp ) === $wf, 'White Label without containers: only the one-H1 rule changes the page' );
ok( ind_answers_fill( $wf, 'white-label-retail-media-platform', 'x', 'y' ) === $wf, 'White Label: filling twice changes nothing' );
/* White Label with its containers (draft page 10877): the pointer line under the buttons, steps, then the table */
$wc = '<div data-elementor-type="wp-page" data-elementor-id="3266"><div class="hero"><h1>White Label Retail Media Platform</h1><p>Your retail media network, under your own brand.</p><p>A white label retail media platform lets a retailer run its own retail media network under its own brand.</p><div class="ctas"><a href="#">Try Free With AWS</a></div><div class="e-flexbox" id="ph-ind-pointers"></div></div><div class="e-flexbox" id="ph-ind-howto"></div><div class="e-flexbox" id="ph-ind-compare"></div><h2>Your Brand, Your Domain, Your Advertiser Relationships</h2></div>';
$wcf = ind_answers_fill( $wc, 'white-label-retail-media-platform', '2026-12-14T03:00:00+00:00', '14 December 2026' );
ok( false !== strpos( $wcf, 'id="ph-ind-pointers"><p class="ph-ind-pointer-line" data-phind="pointers">Launching media in your own stores? See <a href="/industries/retail-media/">Retail Media For Retailers</a>. Building a network across venues you don&#039;t own? See <a href="/run-your-own-rmn/">Run Your Own RMN</a>.</p></div>' ), 'White Label: exactly the ticket\'s pointer line, in its container under the buttons' );
ok( false !== strpos( $wcf, 'id="ph-ind-howto"><div data-phind="howto"><section class="ph-ans ph-ans-steps ph-ans-t-blue ph-ans-w1260"' ) && false !== strpos( $wcf, '</ol><div class="ph-ans-below"><section class="ph-ind-compare" data-phind="compare"' ) && 1 === substr_count( $wcf, '<table' ) && false !== strpos( $wcf, 'id="ph-ind-compare"></div>' ), 'White Label: the steps, then the table in the same section, once; the table\'s own container stays empty' );
$wco = ind_answers_fill( '<div><h1>T</h1><div class="e-flexbox" id="ph-ind-compare"></div></div>', 'white-label-retail-media-platform', 'x', 'y' );
ok( false !== strpos( $wco, 'id="ph-ind-compare"><section class="ph-ind-compare" data-phind="compare"' ) && false === strpos( $wco, 'data-phind="howto"' ), 'White Label with the table container only: the table still shows, in it' );
ok( ind_answers_fill( $wcf, 'white-label-retail-media-platform', 'x', 'y' ) === $wcf, 'White Label with containers: filling twice changes nothing, the empty table container included' );
ok( 1 === substr_count( $wcf, 'data-phind="pointers"' ) && false === strpos( $wcf, 'data-phind="updated"' ) && false === strpos( $wcf, 'data-phind="definition"' ) && 1 === substr_count( $wcf, '<h1' ), 'White Label: one pointer line, no hero date, no definition block, one H1' );
ok( false === stripos( strip_tags( $wcf ), 'white-label' ) && false === stripos( $wcf, 'not ours' ) && false === stripos( json_encode( array_diff_key( $wl, array( 'path' => 1 ) ) ), 'white-label' ) && false === stripos( json_encode( $wl ), 'not ours' ), 'White Label: no "white-label" and no "not ours" in what this snippet prints' );
/* White Label: Last updated at the end of the page, once */
$end = ind_updated_end_html( 'white-label-retail-media-platform', '2026-12-14T03:00:00+00:00', '14 December 2026' );
ok( '<div class="ph-ind-end"><p class="ph-ind-updated ph-ind-updated-end" data-phind="updated">Last updated <time datetime="2026-12-14T03:00:00+00:00">14 December 2026</time></p></div>' === $end, 'White Label: the end-of-page Last updated line, the modified time as dateModified' );
ok( '' === ind_updated_end_html( 'industries', 'x', 'y' ) && '' === ind_updated_end_html( 'white-label-retail-media-platform', '', '' ) && '' !== ind_updated_end_html( 'run-your-own-rmn', 'x', 'y' ), 'only a page with updated_end, and only with a date' );
$ec = ind_append_updated_end( $wcf . '<section class="ph-faq" id="questions"></section>', 'white-label-retail-media-platform', '2026-12-14T03:00:00+00:00', '14 December 2026' );
ok( '<section class="ph-faq" id="questions"></section>' . $end === substr( $ec, -strlen( '<section class="ph-faq" id="questions"></section>' . $end ) ) && 1 === substr_count( $ec, 'data-phind="updated"' ), 'White Label: Last updated comes after the FAQ, at the end of the main content' );
ok( ind_append_updated_end( $ec, 'white-label-retail-media-platform', 'x', 'y' ) === $ec && ind_append_updated_end( 'c', 'pubs', 'x', 'y' ) === 'c', 'appended once, and only on a page with updated_end' );
ok( ! function_exists( 'AngieSnippets\\PhIndustryEnhancements_10063\\ind_def_html' ), 'no answer page prints a definition or date under the H1 any more (ind_def_html removed, rNOqtnZaCZHwubKVORvu)' );
/* White Label: the Build / Join / White label table */
$ct = ind_compare_html( 'white-label-retail-media-platform' );
ok( 'Build, Join Or White Label: Which Retail Media Route Fits?' === $wl['compare']['h'] && false !== strpos( $ct, '<h2 class="ph-ans-h ph-ind-compare-h" id="ph-ind-compare-h">Build, Join Or White Label: Which Retail Media Route Fits?</h2>' ), 'table: the ticket\'s heading, as an H2' );
ok( array( 'Build in-house', 'Join a third-party network', 'White label platform' ) === $wl['compare']['cols'] && 3 === substr_count( $ct, '<th scope="col"' ), 'table: three columns, Build in-house / Join a third-party network / White label platform' );
ok( array( 'Time to launch', 'Brand advertisers see', 'Who owns the data', 'Who owns advertiser relationships', 'Upfront technology cost' ) === array_column( $wl['compare']['rows'], 0 ) && 5 === substr_count( $ct, '<th scope="row">' ) && 15 === substr_count( $ct, '<td' ) - 1, 'table: the five rows, each with a cell per column' );
ok( 1 === substr_count( $ct, '<table' ) && false !== strpos( $ct, '<div class="ph-ind-compare-scroll" role="region" aria-labelledby="ph-ind-compare-h" tabindex="0">' ), 'table: a real HTML table in a region that scrolls sideways on a phone' );
$cc = json_encode( $wl['compare'] );
ok( ! preg_match( '/\b(Amazon|Walmart|Kroger|Tesco|Coles|Woolworths|Target|Instacart|Criteo|Broadsign|Vistar|ScreenCloud|Google|Trade Desk|Samsung|LG|BrightSign)\b/', $cc ), 'table: no vendor, network or client names' );
foreach ( $wl['compare']['rows'] as $r ) {
	ok( ! in_array( trim( $r[1] ), array( 'Yours', 'High', 'Low' ), true ) && 0 === strpos( $r[2], 'Typically' ) && 4 === count( $r ), 'table: the Join column is hedged and no cell is a bare Yours/High/Low: ' . $r[0] );
}
ok( false !== strpos( $wl['compare']['rows'][0][3], 'about 1 hour 15 minutes' ) && false !== strpos( $wl['compare']['rows'][2][3], 'own AWS account' ) && false !== strpos( $wl['compare']['rows'][4][3], '30-day free trial' ), 'table: the White label column states only the page\'s own claims (install time, own AWS account, free trial)' );
ok( false !== strpos( $css, '.ph-ind-compare .ph-ind-compare-scroll{overflow-x:auto' ) && false !== strpos( $css, '.ph-ind-pointer-line{' ) && false !== strpos( $css, '.ph-ind-end .ph-ind-updated-end{' ), 'enhance.css styles the pointer line, the scrolling table and the end date' );
/* White Label: the HowTo JSON-LD is the visible steps, word for word; no other page gets one */
$hl = ind_howto_ld_node( 'white-label-retail-media-platform' );
ok( 'HowTo' === $hl['@type'] && $wl['howto']['q'] === $hl['name'] && 'https://personalisationhub.com/white-label-retail-media-platform/#webpage' === $hl['isPartOf']['@id'], 'HowTo: named after the main question, part of the page' );
ok( 5 === count( $hl['step'] ) && array_column( $wl['howto']['steps'], 0 ) === array_column( $hl['step'], 'name' ) && array_column( $wl['howto']['steps'], 1 ) === array_column( $hl['step'], 'text' ) && array( 1, 2, 3, 4, 5 ) === array_column( $hl['step'], 'position' ), 'HowTo: five steps, word for word' );
ok( null === ind_howto_ld_node( 'retail-media' ) && null === ind_howto_ld_node( 'run-your-own-rmn' ) && null === ind_howto_ld_node( 'convenience' ), 'HowTo: the White Label page only' );
ok( false !== strpos( $ia, "add_filter( 'the_content', __NAMESPACE__ . '\\\\ind_answers_updated_end', 100 )" ) && false !== strpos( $ia, "add_action( 'wp_head', __NAMESPACE__ . '\\\\ind_answers_howto_ld', 23 )" ), 'wiring: end date after the FAQ (priority 100), HowTo in the head' );
ok( '<div><h1>One</h1><h2>Two</h2></div>' === ind_one_h1( '<div><h1>One</h1><h2>Two</h2></div>' ) && '<p>none</p>' === ind_one_h1( '<p>none</p>' ), 'one H1: unchanged with one H1 or none' );
ok( false === strpos( ind_answers_fill( '<div><h1>A</h1><h1>B</h1></div>', 'retail-media', 'x', 'y' ), '<h2>B</h2>' ), 'one H1: only on a page whose entry asks for it' );
/* Twins */
$rt = ind_twin_with_answers( "# Run your own retail media network\n\n> summary\n\n## Key facts\n\n- x\n", 'run-your-own-rmn' );
ok( false !== strpos( $rt, "> summary\n\nLaunching media in your own stores? See [Retail Media For Retailers](https://personalisationhub.com/industries/retail-media/). Comparing platforms? See the [White Label Retail Media Platform](https://personalisationhub.com/white-label-retail-media-platform/).\n\n## How do I start" ) && false === strpos( $rt, $rmn['definition'] . "\n" ) && strpos( $rt, '## How do I start my own retail media network?' ) < strpos( $rt, '## Key facts' ), 'RMN twin: the pointer line and main question before Key facts (the intro, OPERATOR_HERO_P, carries the definition)' );
ok( ind_twin_with_answers( $rt, 'run-your-own-rmn' ) === $rt, 'RMN twin: adding twice changes nothing' );
$rmt = ind_twin_with_faq( ind_twin_with_answers( $md['retail-media'], 'retail-media' ), 'retail-media' );
ok( false !== strpos( $rmt, "## How does a retailer launch an in-store retail media network?\n\n1. **Install it in your own AWS account:**" ) && strpos( $rmt, '## How does a retailer launch' ) < strpos( $rmt, '## Key facts' ), 'Retail Media twin: the main question with its steps before Key facts' );
ok( false === strpos( $rmt, 'How do we launch our own in-store retail media network?' ) && 22 === substr_count( substr( $rmt, strpos( $rmt, "\n## FAQ\n" ) ), "\n**" ), 'Retail Media twin: the old launch question is merged, twenty-two questions (five from Release 5.0, three on the bigger joint opportunity)' );
ok( false !== strpos( $rmt, "\n\nTry it: [Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76?trk=59c672e4-15c4-4782-aee9-4352db108809&sc_channel=el&source=personalisationhub)" ), 'Retail Media twin: the CTA is unchanged' );
/* Wiring for the two pages outside /industries/ */
$op = file_get_contents( $dir . '/operator.php' );
ok( false !== strpos( $op, "require_once __DIR__ . '/industry-answers.php';" ) && false !== strpos( $op, '$md = ind_twin_with_answers( $md, OPERATOR_SLUG );' ), 'operator.php: the RMN twin opens with the same answers' );
ok( false !== strpos( $mp, "if ( '' !== ind_answers_current_key() ) {" ), 'main.php: enhance.css on the two answer pages outside /industries/' );
ok( false !== strpos( $as, 'ind_twin_with_answers( $md, $key )' ), 'ai-surface.php: industry twins open with the answers' );
ok( false !== strpos( $css, '#ph-ind-howto:has(>[data-phind]){' ) && false === strpos( $css, '.ph-ind-steps' ) && false !== strpos( $css, '.ph-ind-def .ph-ind-for' ), 'enhance.css styles the steps and the pointers' );
ok( false !== strpos( $css, '#ph-ind-pointer-line a{font-size:inherit;' ) && false !== strpos( $css, 'text-decoration:underline' ) && false !== strpos( $css, '#ph-ind-pointer-line a:focus-visible{outline:3px solid' ), 'enhance.css: the Elementor pointer line\'s links keep its size and are underlined, with a visible focus ring' );
/* 1Sxz34HKpqV1DRgjC70I: the kit's link style (.elementor-kit-6 a) and Elementor's .elementor a load after enhance.css, so the pointer line's link rule must outrank them (rendered check: hero-layout.test.mjs). */
ok( false !== strpos( $css, '.elementor .ph-ind-pointer-line a,.ph-ind-pointer-line.ph-ind-pointer-line a,#ph-ind-pointer-line a{font-family:inherit;font-size:inherit;font-weight:inherit;font-style:inherit;line-height:inherit;letter-spacing:inherit;text-transform:none;color:inherit;text-decoration:underline;' ), 'enhance.css: pointer line links (class and CSS ID) outrank the kit link style and keep the line\'s font, size, weight and case, underlined' );
ok( false === stripos( $ia . json_encode( $all ), 'backlog-tracker-e4ed2' ) && false === stripos( $ia . json_encode( $all ), 'web.app' ), 'no console host' );

/* 12 Dec 2026 (lDrVicSGTQbXXuFAQSHj): only live features. No control-store or lift reporting is claimed, no competitive separation, no invented prices */
$newCopy = json_encode( array( $all['retail-media']['faq'], $all['convenience']['faq'], $all['grocery']['faq'] ) );
ok( ! preg_match( '/competitive separation|competitor separation|control stores? (is|are) (built|included)|reports? (the )?lift/i', $newCopy ), 'no claim of competitive separation or built-in lift reporting' );
ok( ! preg_match( '/\\$\s?\d|\d+\s?%|\bCPM of\b/i', json_encode( array( $all['retail-media']['faq'], $all['grocery']['faq'] ) ) ), 'retail media and grocery: no prices or percentages' );
ok( 0 === strpos( ind_answers( 'grocery' )['faq'][10][1], 'It stays in your own AWS account.' ) && false !== strpos( ind_answers( 'grocery' )['faq'][10][1], 'never the underlying shopper data' ), 'grocery: loyalty data stays in your AWS account; advertisers never see the underlying data (as the Retail Media answer says)' );
ok( '/run-your-own-rmn/' === ind_answers( 'grocery' )['faq'][9][2][1], 'grocery: the independent grocer question links to Run Your Own RMN' );
ok( false !== strpos( ind_answers( 'grocery' )['faq'][7][1], 'calculator on this page' ), 'grocery: cost and payback point to the page calculator' );

/* 13 Dec 2026 (DyEvBqNlnnA30tdlfkRL): the Retail Media page's own SoftwareApplication, in place of the shared #software node */
$rmj = \AngieSnippets\PhIndustryEnhancements_10063\ind_retail_software_json( $ld['retail-media'], 'retail-media' );
$rmg = json_decode( $rmj, true );
$rms = array_values( array_filter( $rmg['@graph'], function ( $n ) { return 'SoftwareApplication' === $n['@type']; } ) );
ok( 1 === count( $rms ) && 'https://personalisationhub.com/#software' === $rms[0]['@id'], 'retail media: one SoftwareApplication, the shared id' );
ok( 'Personalisation Hub' === $rms[0]['name'] && 'BusinessApplication' === $rms[0]['applicationCategory'] && 'Self-hosted in your AWS account' === $rms[0]['operatingSystem'] && $all['retail-media']['intro'] === $rms[0]['description'], "retail media: name, category, self-hosted, the page's intro (which opens with its definition)" );
ok( 'https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76' === $rms[0]['offers']['url'] && '0' === $rms[0]['offers']['price'] && ! isset( $rms[0]['aggregateRating'] ) && ! isset( $rms[0]['review'] ), 'retail media: the free trial offer (the page shows it), no rating or review' );
ok( false !== strpos( $all['retail-media']['faq'][ count( $all['retail-media']['faq'] ) - 1 ][1], '30-day free trial on AWS Marketplace' ), 'retail media: the page shows the trial (its FAQ)' );
ok( $ld['grocery'] === \AngieSnippets\PhIndustryEnhancements_10063\ind_retail_software_json( $ld['grocery'], 'grocery' ), 'other industries keep the shared #software node' );
ok( null === \AngieSnippets\PhIndustryEnhancements_10063\ind_retail_software_node( 'grocery' ), 'no retail node for another page' );
ok( false !== strpos( file_get_contents( $dir . '/main.php' ), 'ind_retail_software_json( ind_ld_json(' ), 'main.php prints the retail media node' );

/* 14 Dec 2026 (rNOqtnZaCZHwubKVORvu): visible content lives in Elementor. Named containers only; a missing container prints nothing. */
$bare_pages = array();
foreach ( array_keys( $all ) as $key ) {
	$bare = '<div data-elementor-type="wp-page" data-elementor-id="77"><div class="e-con hero"><p class="eyebrow">Eyebrow</p><h1 class="elementor-heading-title">Heading</h1><p class="sub">Subhead</p><p>Intro paragraph.</p><div class="ctas"><a class="elementor-button" href="#">Go</a></div></div><div class="e-con"><h2>Band</h2><p>Copy</p></div></div>';
	$out  = ind_answers_fill( $bare, $key, '2026-12-14T03:00:00+00:00', '14 December 2026' );
	ok( ( empty( $all[ $key ]['one_h1'] ) ? $bare : ind_one_h1( $bare ) ) === $out, "$key: a page with none of the named containers comes back unchanged" );
	$mounted = str_replace( '<div class="e-con"><h2>Band</h2>', '<div class="e-con" id="ph-ind-pointers"></div><div class="e-con" id="ph-ind-howto"></div><div class="e-con" id="ph-ind-compare"></div><div class="e-con" id="ph-ind-faq"></div><div class="e-con"><h2>Band</h2>', $bare );
	$mo = ind_answers_fill( $mounted, $key, '2026-12-14T03:00:00+00:00', '14 December 2026' );
	ok( false !== strpos( $mo, '<h1 class="elementor-heading-title">Heading</h1><p class="sub">Subhead</p><p>Intro paragraph.</p><div class="ctas">' ), "$key: with every container, the hero is untouched (subhead directly under the H1, then the intro)" );
	foreach ( array( 'pointers' => 'ph-ind-pointers', 'howto' => 'ph-ind-howto', 'compare' => empty( $all[ $key ]['howto'] ) ? 'ph-ind-compare' : 'ph-ind-howto', 'faq' => 'ph-ind-faq' ) as $ph => $cid ) {
		if ( false !== strpos( $mo, 'data-phind="' . $ph . '"' ) ) {
			ok( 1 === substr_count( $mo, 'data-phind="' . $ph . '"' ) && false !== strpos( $mo, 'id="' . $cid . '"><' ) && strpos( $mo, 'id="' . $cid . '"' ) < strpos( $mo, 'data-phind="' . $ph . '"' ), "$key: $ph printed once, inside its own container" );
		}
	}
	ok( false === strpos( $mo, 'data-phind="definition"' ) && false === strpos( $mo, 'data-phind="updated"' ), "$key: no definition block and no date anywhere in the fill" );
}
$src = preg_replace( '#/\*.*?\*/|//[^\n]*#s', '', $ia );
ok( false === strpos( $src, 'function ind_after_h1' ) && false === strpos( $src, 'function ind_after(' ) && false === strpos( $src, 'function ind_def_html' ) && false === strpos( $src, 'function ind_pointers_html' ) && false === strpos( $src, 'IND_ANSWERS_DEF_MOUNT' ), 'industry-answers.php: the under-H1 fallbacks are gone' );
ok( 0 === preg_match( '#</h1|<h1#i', $src ) || 1 === preg_match_all( '#<h1#i', $src ), 'industry-answers.php: no code places output relative to an H1 (only ind_one_h1 reads <h1>)' );
foreach ( glob( $dir . '/*.php' ) as $f ) {
	$code = preg_replace( '#/\*.*?\*/|//[^\n]*#s', '', (string) file_get_contents( $f ) );
	ok( 0 === preg_match( "#stripos\\(\\s*\\\$\\w+\\s*,\\s*'</h1>'#", $code ), basename( $f ) . ': nothing searches the content for </h1> to print after it' );
}

fwrite( STDOUT, $GLOBALS['ia_fails'] ? "industry-answers: {$GLOBALS['ia_fails']} of {$GLOBALS['ia_n']} checks FAILED\n" : "industry-answers: all {$GLOBALS['ia_n']} checks passed\n" );
exit( $GLOBALS['ia_fails'] ? 1 : 0 );
