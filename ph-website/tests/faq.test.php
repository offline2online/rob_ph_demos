<?php
/**
 * Feature Q&A blocks (ph-agent-endpoint/faq.php). Called from run.php; uses its ok().
 */
define( 'PH_AE_TESTS', true );
require_once dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/faq.php';
use function AngieSnippets\PhAgentEndpoint___ID__\{faq_pages,faq_for,faq_graph,faq_html,faq_answer_text,allow_list,json_ld};

$cat = json_decode( file_get_contents( dirname( __DIR__, 2 ) . '/faq/data/index.json' ), true );
$slugs = array();
foreach ( $cat['articles'] as $a ) {
	$slugs[ $a['slug'] ] = $a['status'];
}
$allowed = allow_list();
$all     = faq_pages();
ok( count( $all ) >= 5, 'faq: at least the five named features have a block' );
foreach ( $all as $id => $f ) {
	ok( isset( $allowed[ $id ] ) && in_array( $allowed[ $id ][1], array( 'feature', 'home' ), true ), "faq: $id is an allow-listed feature (or home) page" );
	ok( ! in_array( $allowed[ $id ][0], array( '/retail-media-platform/' ), true ), "faq: $id is not the old retail media slug" );
	$qn = count( $f['questions'] );
	// 15 Dec 2026 (ticket nFeLypYPSzSufeVsJzDQ): /digital-signage/ (7020) and /personalisation/ (3566) carry five sourced buyer questions on top of their six.
	ok( 3266 === $id ? 10 === $qn : ( in_array( $id, array( 7020, 3566 ), true ) ? 11 === $qn : ( $qn >= 4 && $qn <= 6 ) ), "faq: $id has 4 to 6 questions, the White Label page 10, Digital Signage and Personalisation 11 ($qn)" );
	foreach ( $f['questions'] as $q ) {
		$txt = $q['q'] . ' ' . $q['a'] . ' ' . $q['d'];
		ok( preg_match( '/personali[sz]/i', $txt ) ? stripos( $txt, 'personalization' ) === false && stripos( $txt, 'personalize' ) === false : true, 'faq: personalisation spelled with an S: ' . $q['q'] );
		if ( 3266 === $id && in_array( $q['q'], array( 'Can it sell to DSPs?', 'Can DSPs see our shopper or loyalty data?' ), true ) ) {
			/* Release 5.0 (14 Dec 2026, j8412XmF0hPmSjpKvtCI): DSP selling is available; no DSP named, nothing "coming". */
			ok( ! preg_match( '/coming|Google|Trade Desk|Amazon DSP/i', $txt ), 'faq: the White Label DSP answers name no DSP and say nothing is coming: ' . $q['q'] );
			if ( 'Can it sell to DSPs?' === $q['q'] ) {
				ok( 0 === strpos( $q['a'], 'Yes: ' ) && false !== strpos( $q['a'], 'DSP buyers over standard OpenRTB, through direct deals, programmatic guaranteed and open auction' ) && false !== strpos( $q['d'], 'DSPs bid on the slot. Your environment decides what plays. Your data and targeting rules are never sent to the buyer.' ), 'faq: the White Label DSP answer says available, with the positioning line' );
			}
		} else {
			ok( ! preg_match( '/\b(dsp|programmatic|demand[- ]side)\b/i', $txt ), 'faq: no DSP / programmatic mention: ' . $q['q'] );
		}
		if ( 3266 === $id ) {
			$w = str_word_count( $q['a'] . ' ' . $q['d'] );
			ok( $w >= 40 && $w <= 80, "faq: 3266 answer and detail are 40 to 80 words ($w): " . $q['q'] );
			ok( preg_match( '/^[^.:]+[.:]/', $q['a'], $fs ) && str_word_count( $fs[0] ) <= 40, 'faq: 3266 first sentence answers on its own: ' . $q['q'] );
			ok( ! preg_match( '/\b(Samsung|LG|BrightSign|Android|ChromeOS|Fire TV|Amazon Signage|Walmart|Tesco|Coles|Woolworths)\b/', $txt ), 'faq: 3266 names no client, prospect or signage vendor: ' . $q['q'] );
		}
		ok( preg_match_all( '/[.!?](\s|$)/', $q['a'] ) <= 2 && strlen( $q['a'] ) > 20, 'faq: direct answer is one or two sentences: ' . $q['q'] );
		ok( count( $q['links'] ) >= 1, 'faq: has a Help Centre link: ' . $q['q'] );
		foreach ( $q['links'] as $l ) {
			ok( preg_match( '#^/support-centre/[a-z0-9-]+/([a-z0-9-]+)/$#', $l[1], $m ) && ( $slugs[ $m[1] ] ?? '' ) === 'published', 'faq: link resolves to a published help article: ' . $l[1] );
		}
	}
}
foreach ( array( 7020, 3566, 6254, 2711, 3035, 3477, 3973, 2389, 3266 ) as $id ) {
	ok( faq_for( $id ) !== null, "faq: page $id has a block" );
}
ok( faq_for( 3266 ) !== null && $allowed[3266][0] === '/white-label-retail-media-platform/', 'faq: the white label retail media platform page has a block' );
ok( array( 'What is a white label retail media platform?', 'What does a white label retail media platform include?', 'Which in-store screens and players does it run on?', 'Where does it run, and who owns the data?', 'How quickly can we launch our own retail media network?', 'How is it priced?', 'How do advertisers create campaigns?', 'How do advertisers see the results of their campaigns?', 'Can it sell to DSPs?', 'Can DSPs see our shopper or loyalty data?' ) === array_column( faq_for( 3266 )['questions'], 'q' ), 'faq: the White Label page keeps its five questions and adds the ticket\'s four (18TIejjalRgqyUgGvkFJ), then Release 5.0\'s DSP data question (j8412XmF0hPmSjpKvtCI)' );
$g3266 = faq_graph( 3266 );
ok( array_column( faq_for( 3266 )['questions'], 'q' ) === array_column( $g3266['mainEntity'], 'name' ), 'faq: the White Label FAQPage lists exactly the visible questions' );
/* 14 Dec 2026 (caZ3r0V9DylWxr6e9Xn6): Title Case heading, "white label" unhyphenated, "not ours" once, one install-time wording, and
   "How is it priced?" states the pricing cards' figures, the same ones the SoftwareApplication offers use (retail_media_prices()). */
require_once dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/lib.php';
$wlf  = faq_for( 3266 );
$wltx = json_encode( $wlf ) . faq_html( 3266 );
ok( 'White Label Retail Media Platform Questions' === $wlf['heading'] && false !== strpos( faq_html( 3266 ), '>White Label Retail Media Platform Questions</h2>' ), 'faq: the White Label heading is Title Case' );
ok( false === stripos( str_replace( '/white-label-retail-media-platform/', '', $wltx ), 'white-label' ), 'faq: "white label" is never hyphenated on the White Label page' );
ok( 1 === substr_count( faq_html( 3266 ), 'not ours' ) && false === stripos( $wltx, 'hour and a quarter' ), 'faq: "not ours" at most once, and the install time is "about 1 hour 15 minutes" as elsewhere on the page' );
$wlq = array_column( $wlf['questions'], null, 'q' );
$pr  = $wlq['How is it priced?']['a'] . ' ' . $wlq['How is it priced?']['d'];
foreach ( \AngieSnippets\PhAgentEndpoint___ID__\retail_media_prices() as $p ) {
	ok( false !== strpos( $pr, 'USD ' . number_format( $p[1] ) . ' per ' . $p[2] . ' per month' ), 'faq: "How is it priced?" states the ' . $p[0] . ' card: USD ' . number_format( $p[1] ) . ' per ' . $p[2] . ' per month' );
}
ok( false !== strpos( $pr, 'saves 20%' ) && false !== strpos( $pr, '30-day free trial' ) && false !== strpos( $pr, 'negotiable for large store or display volumes and for 1, 2 or 3-year terms' ), 'faq: "How is it priced?" states the 20% annual saving, the free trial and the negotiable terms' );
ok( 0 === strpos( $wlq['How quickly can we launch our own retail media network?']['a'], 'Install it from AWS Marketplace and go live in about 1 hour 15 minutes' ), 'faq: the launch answer uses the Marketplace install time' );
$g3266t = array_column( array_column( $g3266['mainEntity'], 'acceptedAnswer' ), 'text' );
foreach ( $wlf['questions'] as $i => $q ) {
	ok( 0 === strpos( $g3266t[ $i ], $q['a'] . ' ' . $q['d'] ), 'faq: the White Label FAQPage answer is the visible answer and detail, word for word: ' . $q['q'] );
}
$home = faq_for( 2389 );
$home_txt = implode( ' ', array_map( function ( $q ) { return $q['q'] . ' ' . $q['a'] . ' ' . $q['d']; }, $home['questions'] ) );
$home_q = array_column( $home['questions'], null, 'q' );
/* 14 Dec 2026 (ocCZWvzRxaZXwiOvhXsa): the home FAQ matches the core platform architecture: OpenSearch is logs only, no MSK or Kafka. */
ok( ! preg_match( '/\b(MSK|Kafka|messaging)\b/i', $home_txt ), 'faq: the home FAQ names no Amazon MSK, Kafka or messaging service' );
ok( false !== strpos( $home_q['Where is my data stored and how is it secured?']['d'], 'logs are in Amazon OpenSearch Service' ) && false === strpos( $home_txt, 'logs and analytics' ), 'faq: the home FAQ describes OpenSearch as logs only' );
ok( false !== strpos( $home_q['Where is my data stored and how is it secured?']['d'], 'Amazon Kinesis Data Firehose to Amazon S3, where AWS Glue and Amazon Athena query it' ), 'faq: the home FAQ routes analytics through Firehose, S3, Glue and Athena' );
ok( 'A set of microservices on Amazon EKS, with managed AWS services for data, analytics, generative AI (Amazon Bedrock), email and SMS (Amazon SES and Amazon SNS), search and encryption.' === $home_q['What does the platform run on?']['a'], 'faq: the home FAQ lists the services of the reference architecture' );
ok( false !== strpos( $home_q['What does the platform run on?']['d'], 'leave through a Squid proxy' ), 'faq: the home FAQ keeps the Squid proxy line' );
ok( ! preg_match( '/Broadsign/i', $home_txt ), 'faq: the home FAQ does not mention Broadsign' );
ok( faq_for( 7062 ) === null && faq_graph( 7062 ) === null && faq_html( 7062 ) === '', 'faq: legal pages have none' );

$g = faq_graph( 7020 );
$j = json_ld( $g );
$d = json_decode( $j, true );
ok( $d['@type'] === 'FAQPage' && $d['@id'] === 'https://personalisationhub.com/digital-signage/#faq', 'faq: FAQPage with its own @id' );
ok( $d['isPartOf']['@id'] === 'https://personalisationhub.com/digital-signage/#webpage', 'faq: tied to the page node' );
ok( count( $d['mainEntity'] ) === count( faq_for( 7020 )['questions'] ), 'faq: every question is in the JSON-LD' );
ok( stripos( $j, '</script' ) === false, 'faq: JSON-LD cannot close the script tag' );
$html = faq_html( 7020 );
foreach ( faq_for( 7020 )['questions'] as $i => $q ) {
	ok( strpos( $html, htmlspecialchars( $q['q'], ENT_QUOTES ) ) !== false && strpos( $html, htmlspecialchars( $q['a'], ENT_QUOTES ) ) !== false, 'faq: visible block carries question and answer ' . $i );
	ok( strpos( $d['mainEntity'][ $i ]['acceptedAnswer']['text'], $q['a'] ) === 0 && $d['mainEntity'][ $i ]['name'] === $q['q'], 'faq: JSON-LD matches the visible text ' . $i );
}
ok( strpos( $html, '<script' ) === false && strpos( $html, 'position:fixed' ) === false, 'faq: no script, nothing fixed' );

use function AngieSnippets\PhAgentEndpoint___ID__\faq_css;
$css = faq_css();
ok( strpos( $html, 'style=' ) === false && strpos( $html, '<style' ) === false, 'faq: styles live in the scoped stylesheet, not inline' );
ok( strpos( $css, '#169BC2' ) !== false && strpos( $css, '#0F7A9A' ) !== false && strpos( $css, 'text-transform:none' ) !== false, 'faq css: brand teal links, no title-casing' );
ok( strpos( $css, '@media (max-width:767px)' ) !== false && strpos( $css, 'position:fixed' ) === false, 'faq css: mobile rule, nothing fixed' );
ok( strlen( $css ) < 2500, 'faq css: small (design guide s.7)' );

/* Search & AI (15 Dec 2026, ticket nFeLypYPSzSufeVsJzDQ): the buyer questions on /digital-signage/ and /personalisation/, first in each block,
   in the FAQPage JSON-LD in the same order; the cost answer states the pricing cards; no client, vendor or player brand in the new answers. */
$ds_new = array( 'What is retail digital signage software?', 'How much does digital signage software cost?', 'Does digital signage increase sales?', 'How do you measure whether digital signage is working?', 'How do you keep digital signage content fresh?' );
$ps_new = array( 'What is omnichannel personalisation?', 'What is the difference between omnichannel and multichannel personalisation?', 'How do you personalise the in-store experience?', 'What are the benefits of omnichannel personalisation for retailers?', 'Is omnichannel personalisation safe for customer data?' );
foreach ( array( 7020 => array( $ds_new, 'Retail digital signage questions' ), 3566 => array( $ps_new, 'Omnichannel personalisation questions' ) ) as $pid => $want ) {
	$fq = faq_for( $pid );
	ok( $want[0] === array_slice( array_column( $fq['questions'], 'q' ), 0, 5 ), "faq: $pid opens with its five buyer questions" );
	ok( $want[1] === $fq['heading'], "faq: $pid heading is \"{$want[1]}\"" );
	ok( array_column( $fq['questions'], 'q' ) === array_column( faq_graph( $pid )['mainEntity'], 'name' ), "faq: $pid FAQPage lists exactly the visible questions" );
	foreach ( array_slice( $fq['questions'], 0, 5 ) as $q ) {
		$t = $q['q'] . ' ' . $q['a'] . ' ' . $q['d'];
		ok( ! preg_match( '/\b(Samsung|LG|BrightSign|Android|ChromeOS|Fire TV|Amazon Signage|Walmart|Tesco|Coles|Woolworths|Sephora|Shopify|Salesforce|McKinsey|Sydney|Australia)\b/i', $t ), "faq: $pid names no client, vendor or player brand and no city or country: " . $q['q'] );
		$w = str_word_count( $q['a'] . ' ' . $q['d'] );
		ok( $w >= 40 && $w <= 80, "faq: $pid buyer answer and detail are 40 to 80 words ($w): " . $q['q'] );
	}
}
$cost = '';
foreach ( faq_for( 7020 )['questions'] as $q ) { if ( 'How much does digital signage software cost?' === $q['q'] ) { $cost = $q['a'] . ' ' . $q['d']; } }
foreach ( \AngieSnippets\PhAgentEndpoint___ID__\retail_media_prices() as $p ) {
	if ( 'store' !== $p[2] ) {
		ok( false !== strpos( $cost, $p[0] . ' is USD ' . number_format( $p[1] ) . ' per ' . $p[2] . ' per month' ) || false !== strpos( $cost, $p[0] . ' of USD ' . number_format( $p[1] ) . ' per ' . $p[2] . ' per month' ), 'faq: the digital signage cost answer states the ' . $p[0] . ' card' );
	}
}
ok( false !== strpos( $cost, '30-day free trial' ), 'faq: the digital signage cost answer names the 30-day free trial' );

/* Owner's comments, 15 Dec 2026 (and ticket KmslnZNbO5nA4kXK3Ftp): value copy leads with retail media revenue, then the joint incremental in-store sales. */
foreach ( array( 7020 => 'Does digital signage increase sales?', 3566 => 'What are the benefits of omnichannel personalisation for retailers?' ) as $pid => $qq ) {
	$va = '';
	foreach ( faq_for( $pid )['questions'] as $q ) { if ( $qq === $q['q'] ) { $va = $q['a']; } }
	$m = stripos( $va, 'retail media revenue' );
	$j = stripos( $va, 'incremental' );
	ok( false !== $m && false !== $j && $m < $j && false !== stripos( $va, 'retailer and the brand' ) && ! preg_match( '/\d+\s*%/', $va ), "faq: $pid value answer: retail media revenue first, then joint incremental sales for retailer and brand, no new statistics" );
}
