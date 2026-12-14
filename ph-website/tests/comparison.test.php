<?php
/**
 * php ph-website/tests/comparison.test.php : the comparison page "Personalisation Hub vs Broadsign for in-store retail media",
 * /broadsign-alternative/ (snippet 10063, comparison.php; ticket T89jgtBB7yFC5cUzIu8h). Checks the page text against the ticket's
 * rules (H1, a two-sentence opening, 8 to 10 rows in the ticket's order, a Broadsign source for every Broadsign cell and "When Broadsign
 * may suit better" line, a PH source for every PH cell, "Not stated on Broadsign's site" spelled one way, no partnership or integration
 * wording, nothing disparaging, no other brand, never "the only platform", "personalisation" with an S, no city or country positioning,
 * no figure outside the sourced set, the "Try Free with AWS" CTA), the FAQPage JSON-LD equal to the four visible questions, the
 * markdown twin, the llms.txt section, the agent endpoint page and robots.txt allow line only once the page is live, and that the
 * file is loaded by main.php and never writes a post. Own process, no WordPress.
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
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/comparison.php';

$c = cmp_content();

/* Structure, as the ticket asks */
ok( 'Personalisation Hub vs Broadsign for in-store retail media' === $c['h1'], 'H1 is the ticket\'s wording' );
ok( 2 === count( $c['opening'] ), 'opening: two sentences' );
foreach ( $c['opening'] as $s ) {
	ok( 1 === preg_match_all( '/[.!?](\s|$)/', $s ), 'opening: each item is one sentence: ' . $s );
}
ok( false !== strpos( $c['opening'][0], 'Personalisation Hub suits a retailer that wants to run its own retail media network' ) && false !== strpos( $c['opening'][0], 'white-labelled' ) && false !== strpos( $c['opening'][0], 'its own AWS account' ), 'opening: PH suits a retailer running its own network, white-labelled, in its own AWS account' );
ok( 0 === strpos( $c['opening'][1], 'Broadsign suits ' ), 'opening: the second sentence says who Broadsign suits' );
$topics = array( 'Hosting', 'White label', 'Ways to sell slots', 'How DSPs connect', 'What a bid request carries', 'Advertiser self-service', 'Approvals', 'Personalisation at the screen', 'Sales attribution', 'Free trial' );
ok( count( $c['rows'] ) >= 8 && count( $c['rows'] ) <= 10, 'table: 8 to 10 rows' );
ok( array_column( $c['rows'], 'topic' ) === $topics, 'table: the ticket\'s rows in its order' );
ok( array( 'Personalisation Hub', 'Broadsign' ) === $c['cols'], 'table: the two columns' );
$bsPaths = array( '/', '/llms.txt', '/security-statement/', '/in-store-retail-platform/', '/retail-digital-signage/', '/broadsign-platform/', '/plans/', '/ad-server/', '/global-programmatic-ssp/', '/broadsign-in-advance/', '/measurement-attribution/' );
foreach ( $c['rows'] as $r ) {
	ok( ! empty( $r['bs_src'] ) && ! empty( $r['ph_src'] ), 'table: a source for both cells: ' . $r['topic'] );
	foreach ( $r['bs_src'] as $p ) {
		ok( in_array( $p, $bsPaths, true ) && 0 === strpos( cmp_bs_url( $p ), 'https://broadsign.com/' ), 'table: a Broadsign source is a broadsign.com page from the research note: ' . $r['topic'] . ' ' . $p );
	}
	if ( false !== stripos( $r['bs'], 'not stated' ) ) {
		ok( 1 <= substr_count( $r['bs'], 'Not stated on Broadsign\'s site' ) && substr_count( strtolower( $r['bs'] ), 'not stated' ) === substr_count( $r['bs'], 'Not stated on Broadsign\'s site' ), 'table: "Not stated on Broadsign\'s site" spelled one way: ' . $r['topic'] );
	}
}
foreach ( array( 'White label', 'What a bid request carries', 'Free trial' ) as $t ) {
	$r = $c['rows'][ array_search( $t, $topics, true ) ];
	ok( 0 === strpos( $r['bs'], 'Not stated on Broadsign\'s site.' ), "table: $t is not stated on Broadsign's site, said first" );
}
/* Rob's product owner test, 14 Dec 2026: three Broadsign statements reworded to match their pages exactly */
ok( 'Cloud-hosted by Broadsign with leading public cloud providers, and SOC 2 Type 2 compliance for some of its products. Deployment in the retailer\'s own cloud account: Not stated on Broadsign\'s site.' === $c['rows'][0]['bs'], 'PO fix 1: Hosting, Broadsign cell is the approved wording ("leading public cloud providers", SOC 2 Type 2 "for some of its products")' );
ok( false !== strpos( $c['rows'][9]['bs'], 'the pages invite you to request a quote.' ) && false === stripos( $c['rows'][9]['bs'], 'book a call' ), 'PO fix 2: Free trial, Broadsign pages invite you to request a quote, not book a call' );
ok( false !== strpos( $c['suits'][2]['text'], 'and that its network spans 108 countries.' ) && false === strpos( $c['suits'][2]['text'], 'serves ads in' ), 'PO fix 3: 108 countries is a network reach figure, not where ads are served' );
ok( false === stripos( $c['rows'][0]['bs'], 'three public cloud' ), 'PO fix 1: no "three public cloud providers"' );
ok( 'When Broadsign may suit better' === $c['suits_h2'] && count( $c['suits'] ) >= 2 && count( $c['suits'] ) <= 3, '"When Broadsign may suit better": 2 or 3 lines' );
foreach ( $c['suits'] as $s ) {
	ok( ! empty( $s['bs_src'] ), 'suits: each line has a Broadsign source: ' . $s['text'] );
}
ok( 4 === count( $c['faq'] ), 'FAQ: four questions' );
foreach ( $c['faq'] as $qa ) {
	ok( preg_match( '/^(.+?[.:])(\s|$)/', $qa[1], $first ) && str_word_count( $first[1] ) <= 40, 'FAQ: the first sentence answers on its own: ' . $qa[0] );
	if ( preg_match( '/^(Can|Do|Does|Is|Are)\b/', $qa[0] ) ) {
		ok( 1 === preg_match( '/^(Yes|No)\.\s/', $qa[1] ), 'FAQ: a yes/no question is answered Yes. or No. first: ' . $qa[0] );
	}
	$w = str_word_count( $qa[1] );
	ok( $w >= 35 && $w <= 80, "FAQ: answer is 35 to 80 words ($w): " . $qa[0] );
}
ok( array( 'Try Free with AWS', CMP_TRIAL ) === $c['cta'] && 0 === strpos( CMP_TRIAL, 'https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76' ), 'CTA: Try Free with AWS, to the AWS Marketplace listing' );
ok( false !== strpos( (string) include $dir . '/llms.php', CMP_TRIAL ), 'CTA: the same Marketplace link as llms.txt' );

/* Every word the page shows (and the twin prints) */
$visible = array( $c['title'], $c['meta'], $c['h1'], $c['table_h2'], $c['suits_h2'], $c['faq_h2'], $c['cta'][0], $c['llms'] );
$visible = array_merge( $visible, $c['opening'], $c['cols'], array_column( $c['rows'], 'topic' ), array_column( $c['rows'], 'ph' ), array_column( $c['rows'], 'bs' ), array_column( $c['suits'], 'text' ) );
foreach ( $c['faq'] as $qa ) {
	$visible[] = $qa[0];
	$visible[] = $qa[1];
}
$all = implode( "\n", $visible );
ok( false === stripos( $all, 'personaliz' ), 'rules: personalisation spelled with an S' );
ok( ! preg_match( '/\bthe only\b|\bonly platform\b/i', $all ), 'rules: never "the only platform"' );
ok( ! preg_match( '/\b(Sydney|Australia|Australian|Melbourne|AUD)\b/', $all ), 'rules: no city or country positioning' );
ok( ! preg_match( '/integrat|alongside|interoperab|compatible|plug-?in|connector|with Broadsign|(connect\w*|link\w*|sync\w*|send\w*|add\w*|run\w*) (to|into|on|in) Broadsign|on top of Broadsign|Broadsign (partner|integration)|partner(s|ship)? with/i', $all ), 'rules: nothing suggests PH works with, integrates with or runs alongside Broadsign' );
ok( ! preg_match( '/\b(outdated|legacy|clunky|old-fashioned|expensive|costly|lacks?|lacking|limited|poor|weak|worse|inferior|struggles?|fails?|better than|unlike Broadsign|locked[- ]in|lock-in)\b/i', $all ), 'rules: no disparaging wording' );
ok( ! preg_match( '/\b(Azure|Google|Microsoft|Amazon|Place Exchange|OutMoove|In-Advance|Trade Desk|TTD|DV360|Xandr|Magnite|Vistar|Hivestack|Samsung|LG|BrightSign|ScreenCloud|Yodeck|Navori|Scala|Stratacache|Walmart|Kroger|Tesco|Coles|Woolworths|Ampol|BP|Shell|7-Eleven|Circle K|Larkspur|Fernhollow|Corvane)\b/', $all ), 'rules: no other competitor, client, prospect, DSP or brand named' );
preg_match_all( '/\d[\d,.]*\d|\d/', $all, $nums );
$allowed = array( '1', '15', '2', '2.6', '30', '55', '5,000', '35', '108' );
foreach ( array_unique( $nums[0] ) as $n ) {
	ok( in_array( rtrim( $n, '.,' ), $allowed, true ), 'rules: every figure is a sourced one: ' . $n );
}
ok( ! preg_match( '/<[a-z\/]/i', $all ), 'rules: plain text only' );

/* FAQPage JSON-LD = the visible FAQ */
$ld = json_decode( cmp_faq_ld_json(), true );
ok( is_array( $ld ) && 'FAQPage' === $ld['@type'] && CMP_URL . '#faq' === $ld['@id'] && 4 === count( $ld['mainEntity'] ), 'FAQPage: one node with four questions' );
foreach ( $c['faq'] as $i => $qa ) {
	ok( $ld['mainEntity'][ $i ]['name'] === $qa[0] && $ld['mainEntity'][ $i ]['acceptedAnswer']['text'] === $qa[1], 'FAQPage: word for word: ' . $qa[0] );
}
ok( false === strpos( cmp_faq_ld_json(), '<' ), 'FAQPage: safe inside a script tag' );

/* Markdown twin */
$md = cmp_twin( '15 December 2026' );
ok( 0 === strpos( $md, '# ' . $c['h1'] . "\n" ) && 1 === substr_count( $md, "\n# " ) + ( 0 === strpos( $md, '# ' ) ? 1 : 0 ), 'twin: one H1, the page\'s' );
ok( false !== strpos( $md, 'Source: ' . CMP_URL ) && false !== strpos( $md, 'Last updated: 15 December 2026' ), 'twin: source and Last updated' );
ok( false === strpos( cmp_twin(), 'Last updated:' ), 'twin: no Last updated line without a date' );
ok( false !== strpos( $md, implode( ' ', $c['opening'] ) ), 'twin: the opening' );
foreach ( $c['rows'] as $r ) {
	ok( false !== strpos( $md, '| **' . $r['topic'] . '** | ' . $r['ph'] . ' | ' . $r['bs'] . ' |' ), 'twin: table row: ' . $r['topic'] );
}
foreach ( $c['suits'] as $s ) {
	ok( false !== strpos( $md, '- ' . $s['text'] ), 'twin: suits line' );
}
foreach ( $c['faq'] as $qa ) {
	ok( false !== strpos( $md, '### ' . $qa[0] . "\n\n" . $qa[1] ), 'twin: FAQ: ' . $qa[0] );
}
ok( false !== strpos( $md, '## When Broadsign may suit better' ) && false !== strpos( $md, '## Questions' ) && false !== strpos( $md, 'Try it: [Try Free with AWS](' . CMP_TRIAL . ')' ), 'twin: sections and CTA' );
ok( false === strpos( $md, 'ph-website/' ) && false === strpos( $md, 'dsp-integration/' ), 'twin: no repo path (sources are for the build comment and tests only)' );

/* llms.txt, agent endpoint, robots.txt: only once the page is live */
$llms = (string) include $dir . '/llms.php';
ok( cmp_llms_filter( $llms, false ) === $llms, 'llms.txt: unchanged before the page is live' );
$l2 = cmp_llms_filter( $llms, true );
ok( 1 === substr_count( $l2, '## Comparisons' ) && 1 === substr_count( $l2, '- [' . $c['h1'] . '](' . CMP_URL . '?format=md): ' ), 'llms.txt: one Comparisons section with the twin' );
ok( strpos( $l2, '## Comparisons' ) < strpos( $l2, '## Pricing and trial' ), 'llms.txt: placed before Pricing and trial' );
ok( cmp_llms_filter( $l2, true ) === $l2, 'llms.txt: added once' );
ok( false !== strpos( cmp_llms_filter( "# X\n", true ), '## Comparisons' ), 'llms.txt: appended when there is no Pricing section' );
ok( null === cmp_agent_page( false ), 'agent endpoint: nothing before the page is live' );
$ap = cmp_agent_page( true, '15 December 2026' );
ok( $ap && CMP_URL === $ap['url'] && $ap['md'] === $md && $c['h1'] === $ap['title'], 'agent endpoint: the page and its twin once live' );
ok( array() === cmp_robots_allow( array(), false ) && array( CMP_PATH ) === cmp_robots_allow( array(), true ) && array( CMP_PATH ) === cmp_robots_allow( array( CMP_PATH ), true ), 'robots.txt: the path once, only when live' );

/* Wiring */
$src = (string) file_get_contents( $dir . '/comparison.php' );
ok( false !== strpos( (string) file_get_contents( $dir . '/main.php' ), "require_once __DIR__ . '/comparison.php';" ), 'main.php loads comparison.php' );
ok( ! preg_match( '/wp_insert_post|wp_update_post|wp_delete_post|update_post_meta/', $src ), 'comparison.php never writes a post' );
ok( false !== strpos( $src, "'broadsign-alternative'" ) && '/broadsign-alternative/' === CMP_PATH && 'https://personalisationhub.com/broadsign-alternative/' === CMP_URL, 'the page is /broadsign-alternative/' );

fwrite( STDOUT, $fails ? "comparison: $fails of $count checks FAILED\n" : "comparison: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
