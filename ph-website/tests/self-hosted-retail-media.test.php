<?php
/**
 * /self-hosted-retail-media-platform/, the lines that link to it and its questions (27 Dec 2026, ticket mn2m9o5Txj04fyRlISVq): snippet 10063
 * self-hosted-retail-media.php and data/self-hosted-retail-media-questions.json. Own process, no WordPress, no network.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$root = dirname( __DIR__ );
$dir  = $root . '/snippets/ph-industry-enhancements';
require $dir . '/comparison.php';
require $dir . '/alternatives.php';
require $dir . '/self-hosted-retail-media.php';
$p     = shrm_page();
$help  = siga_help();
$twin  = shrm_twin( '27 December 2026' );
$words = function ( $t ) { return count( preg_split( '/\s+/', trim( $t ) ) ); };
$known = function ( $keys ) use ( $help ) {
	return $keys && ! array_filter( $keys, function ( $k ) use ( $help ) { return ! isset( $help[ $k ] ) && SHRM_DOC !== $k && 1 !== preg_match( '#^page:/[a-z0-9/-]+/$#', $k ); } );
};

/* The hero, then the direct answer */
\ok( 'Self-hosted vs SaaS retail media platform' === $p['h1'] && 0 === strpos( SHRM_LINK, $p['h1'] ), 'the H1 is the question buyers ask, and so is the link text' );
\ok( strlen( $p['title'] ) >= 50 && strlen( $p['title'] ) <= 64 && ' | Personalisation Hub' === substr( $p['title'], -22 ), 'SEO title (' . strlen( $p['title'] ) . ')' );
\ok( strlen( $p['meta'] ) >= 140 && strlen( $p['meta'] ) <= 155, 'meta description (' . strlen( $p['meta'] ) . ')' );
$w = $words( $p['answer'] );
\ok( $w >= 40 && $w <= 65 && in_array( preg_match_all( '/[.!?](?= [A-Z]|$)/', $p['answer'] ), array( 2, 3 ), true ) && $known( $p['src'] ), "the direct answer: two or three sentences, $w words, sourced" );
\ok( $words( $p['intro'] ) >= 15 && $words( $p['intro'] ) <= 60, 'the hero has one intro paragraph' );

/* Each objection has its own heading, as a buyer asks it; then the comparison */
$h2 = array_column( $p['sections'], null, 'h2' );
$a  = $p['sections'][0];
$b  = $p['sections'][1];
$c  = $p['sections'][2];
\ok( preg_match( '/^Do we need our own engineers .*\?$/', $a['h2'] ) && 0 === strpos( $a['p'][0][0], 'No. ' ), 'objection 1: who runs it, answered at once' );
\ok( preg_match( '/^Can advertisers .*\?$/', $b['h2'] ) && 0 === strpos( $b['p'][0][0], 'Yes, with Release 5.0. ' ), 'objection 2: what an advertiser gets, answered at once' );
\ok( array( 'Running effort', 'Advertiser self-service', 'Data ownership', 'Commercial model' ) === array_column( $c['table']['rows'], 0 ), 'the comparison covers the four points of the ticket' );
\ok( false !== strpos( $a['p'][0][0], 'You do need someone in IT with basic AWS knowledge' ), 'it says what the retailer does need' );
foreach ( $p['sections'] as $s ) {
	\ok( false !== strpos( $twin, "\n## {$s['h2']}\n" ), "in the twin: {$s['h2']}" );
	foreach ( array_merge( $s['p'] ?? array(), $s['ul'] ?? array() ) as $i ) {
		\ok( $known( $i[1] ) && false !== strpos( $twin, $i[0] ), "sourced, and in the twin: {$i[0]}" );
	}
	foreach ( $s['table']['rows'] ?? array() as $i => $r ) {
		\ok( count( $r ) === count( $s['table']['cols'] ) && $known( $s['table']['row_src'][ $i ] ?? array() ) && false !== strpos( $twin, '| **' . $r[0] . '** | ' . implode( ' | ', array_slice( $r, 1 ) ) . ' |' ), "row {$r[0]}: filled, sourced, in the twin" );
	}
}

/* Release 5.0: nothing an advertiser does for themselves is said without naming it */
\ok( array( 'For the advertiser', 'Today', 'Arriving with Release 5.0' ) === $b['table']['cols'], 'today and Release 5.0 are separate columns' );
foreach ( $b['table']['rows'] as $r ) {
	\ok( 0 === strpos( $r[1], 'Your team ' ), "today, {$r[0]}: the retailer's team does it" );
}
\ok( false !== strpos( $p['answer'], 'Arriving with Release 5.0: advertisers get their own login' ) && 0 === strpos( $c['table']['rows'][1][1], 'Arriving with Release 5.0: ' ), 'the answer and the comparison mark it as arriving' );
$qs = json_decode( (string) file_get_contents( $root . '/data/self-hosted-retail-media-questions.json' ), true )['questions'];
$said = array( $p['answer'], $p['meta'], $b['p'][0][0], $c['table']['rows'][1][1] );
foreach ( $qs as $q ) {
	$said[] = $q['answer'];
}
foreach ( $said as $t ) {
	\ok( ! preg_match( '/own login|self-service|sign in themselves/', $t ) || false !== strpos( $t, 'Release 5.0' ), "names Release 5.0: $t" );
}

/* Links: back to the three pages that link here */
$more = array_column( $p['more'], 1 );
\ok( ! array_diff( array( '/white-label-retail-media-platform/', '/industries/retail-media/', '/', '/release-5-0-keep-your-data/' ), $more ), 'links back to the three pages, and to the Release 5.0 post' );
$lines = shrm_lines();
\ok( array( 'white-label', 'home', 'retail-media' ) === array_keys( $lines ), 'three pages link here' );
foreach ( $lines as $k => $l ) {
	\ok( array( SHRM_LINK, '/' . SHRM_SLUG . '/' ) === $l[1] && 2 === count( $l ), "$k: one link, with the question's wording" );
}
\ok( ! array_diff( $p['help'], array_keys( $help ) ) && count( $p['help'] ) >= 3, 'links its Help Centre articles' );
\ok( 0 === strpos( $p['image']['url'], SIGA_SITE . '/wp-content/uploads/' ) && 1 === preg_match( '/screens showing /', $p['image']['alt'] ), 'the picture shows screens with content' );

/* Every Help Centre statement still stands */
foreach ( shrm_proof() as $k => $says ) {
	$j    = json_decode( (string) file_get_contents( dirname( $root ) . '/faq/data/articles/' . $help[ $k ][2] . '.json' ), true );
	$text = preg_replace( '/\[([^\]]*)\]\([^)]*\)/', '$1', str_replace( '*', '', html_entity_decode( strip_tags( $j['bodyMd'] ?? '' ), ENT_QUOTES ) ) );
	foreach ( $says as $say ) {
		\ok( false !== strpos( preg_replace( '/\s+/', ' ', $text ), $say ), "Help Centre $k still says: $say" );
	}
}

/* Twin, llms.txt and the Retail Media twin */
$at = array_map( function ( $x ) use ( $twin ) { return strpos( $twin, $x ); }, array( '# ' . $p['h1'], $p['intro'], '[' . alt_labels()['cta'][0] . ']', $p['answer'], '## ' . $a['h2'], '## ' . $b['h2'], '## ' . $c['h2'], 'Help Centre: ', 'Read more: ', 'Try it: ' ) );
$so = $at;
sort( $so );
\ok( ! in_array( false, $at, true ) && $so === $at && 0 === $at[0], 'the twin is in page order, the answer straight after the hero' );
\ok( false === strpos( $twin, '## Questions' ) && false !== strpos( shrm_twin( '', array( array( 'Q?', 'A.' ) ) ), "## Questions\n\n### Q?\n\nA.\n" ), 'questions only once published' );
$llms = (string) require $dir . '/llms.php';
$on   = shrm_llms_filter( $llms, true );
\ok( $llms === shrm_llms_filter( $llms, false ), 'llms.txt is unchanged before the page is live' );
\ok( 1 === preg_match( '/\n## Retail media\n(?:(?!\n## ).)*\n- \[' . preg_quote( $p['h1'], '/' ) . '\]\(https:\/\/personalisationhub\.com\/' . SHRM_SLUG . '\/\?format=md\): [^\n]*\n\n## /s', $on ) && $on === shrm_llms_filter( $on, true ), 'llms.txt: one line, at the end of Retail media' );
define( __NAMESPACE__ . '\\IND_CONNECTED_H', 'Connected across app, web and store' );
$md  = "# X\n\n## A\n\na\n\n## " . IND_CONNECTED_H . "\n\nc\n\n## FAQ\n\nq\n";
$has = '[{"_cssid":{"value":"' . SHRM_LINE_ID . '"}}]';
$rm  = shrm_industry_twin( $md, 'retail-media', $has );
\ok( $md === shrm_industry_twin( $md, 'retail-media', '[]' ) && $md === shrm_industry_twin( $md, 'grocery', $has ), 'the Retail Media twin is unchanged until its page carries the line; no other twin changes' );
\ok( false !== strpos( $rm, "\nc\n\n" . shrm_line_md( 'retail-media' ) . "\n\n## FAQ\n\nq\n" ) && $rm === shrm_industry_twin( $rm, 'retail-media', $has ), 'then it ends the connected section, once' );

/* The questions */
$copy = preg_replace( '#\]\(https?://[^)]*\)#', ']', $twin );
foreach ( $lines as $l ) {
	$copy .= $l[0] . "\n";
}
$ours = array_column( siga_help_links( array_keys( $help ) ), 0, 1 );
foreach ( $qs as $i => $q ) {
	$copy .= $q['question'] . "\n" . $q['answer'] . "\n";
	$w     = $words( $q['answer'] );
	\ok( $w >= 40 && $w <= 70 && ! isset( $q['status'] ) && 0 === strpos( $q['id'], 'q-' ) && $i + 1 === $q['order'] && '/' . SHRM_SLUG . '/' === $q['ownerPath'] && $q['ownerPageId'] > 0, "question: short answer ($w words), this page's, no status: {$q['question']}" );
	foreach ( $q['sources'] as $s ) {
		\ok( 'help-article' === $s['kind'] ? ( $ours[ $s['url'] ] ?? '' ) === $s['title'] : SIGA_SITE . '/release-5-0-keep-your-data/' === $s['url'], "question source: {$s['url']}" );
	}
}
\ok( array( 'retail-media-12', 'retail-media-14' ) === array_column( array_column( $qs, 'source' ), 'ref' ) && SHRM_LINK === $qs[0]['question'], 'one question for each of the two target searches' );

/* Copy rules on everything above */
\ok( ! preg_match( '/personaliz/i', $copy ), 'personalisation with an s' );
\ok( ! preg_match( '/Fusion Signage|OptiSigns|Yodeck|ScreenCloud|Broadsign|onQ|Engagis|BrightSign|Vistar|Criteo|Zitcha|Osmos|Kevel|Topsort|Mirakl|Xibo|Screenly|Anthias/i', $copy ), 'no other vendor is named' );
\ok( ! preg_match( '/\bDSPs?\b|programmatic/i', $copy ), 'no DSP talk: this page answers two other questions' );
\ok( ! preg_match( '/unhackable|cannot be hacked|the most secure|safer than|more secure than|certified|\d+\s?%|\buplift\b|\bthe only\b|\bthe best\b|\bsydney\b|\baustralia/i', $copy ), 'no absolute claim, no uplift, no city or country' );
\ok( ! preg_match( "/\u{2014}|\u{2013}/u", $copy ), 'no dashes' );
\ok( ! preg_match( '/USD|[$£€]\s?\d/', $copy ), 'no price here: prices stay on the pages that hold them' );

/* The file, its place and the manifest */
$src = (string) file_get_contents( $dir . '/self-hosted-retail-media.php' );
\ok( ! preg_match( '/wp_insert_post|wp_update_post|update_post_meta|FAQPage"|the_content/', $src ), 'it writes no post, prints nothing into a page and no FAQPage' );
\ok( false !== strpos( (string) file_get_contents( $dir . '/main.php' ), "require_once __DIR__ . '/signage-angles.php';\nrequire_once __DIR__ . '/self-hosted-retail-media.php';" ), 'main.php loads it after signage-angles.php' );
$man = array_column( array_values( array_filter( json_decode( (string) file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ), function ( $e ) { return 10063 === $e['id']; } ) )[0]['files'], null, 'name' );
foreach ( array( 'self-hosted-retail-media.php', 'main.php' ) as $f ) {
	$bytes = (string) file_get_contents( $dir . '/' . $f );
	\ok( isset( $man[ $f ] ) && strlen( $bytes ) === $man[ $f ]['bytes'] && hash( 'sha256', $bytes ) === $man[ $f ]['sha256'], "MANIFEST.json lists $f with its bytes and sha256" );
}

fwrite( STDOUT, $fails ? "self-hosted-retail-media: $fails of $count checks FAILED\n" : "self-hosted-retail-media: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
