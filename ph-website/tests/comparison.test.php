<?php
/**
 * php ph-website/tests/comparison.test.php : the comparison page "Personalisation Hub vs Broadsign for in-store retail media",
 * /broadsign-alternative/ (snippet 10063, comparison.php; ticket T89jgtBB7yFC5cUzIu8h). Checks the page text against the ticket's
 * rules (H1, a three-sentence opening that leads on Personalisation Hub, "When Personalisation Hub suits better" above "When Broadsign
 * may suit better", 10 to 12 rows in the order of ticket N98EXzB14pyxehMcMp5G, a Broadsign source for every Broadsign cell and "When Broadsign
 * may suit better" line, a PH source for every PH cell, "Not stated on Broadsign's site" spelled one way, no partnership or integration
 * wording, nothing disparaging, no other brand, never "the only platform", "personalisation" with an S, no city or country positioning,
 * no figure outside the sourced set, the "Try Free with AWS" CTA), the FAQPage JSON-LD equal to the six visible questions, the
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
ok( 3 === count( $c['opening'] ), 'opening: three sentences (N98EXzB14pyxehMcMp5G: two on Personalisation Hub, one on Broadsign)' );
foreach ( $c['opening'] as $s ) {
	ok( 1 === preg_match_all( '/[.!?](\s|$)/', $s ), 'opening: each item is one sentence: ' . $s );
}
ok( 0 === strpos( $c['opening'][0], 'Personalisation Hub ' ) && false !== strpos( $c['opening'][0], 'run its own retail media network' ) && false !== strpos( $c['opening'][0], 'white-labelled' ) && false !== strpos( $c['opening'][0], 'its own AWS account' ), 'opening: leads on PH: its own network, white-labelled, in its own AWS account' );
ok( false !== strpos( $c['opening'][1], 'self-service' ) && false !== strpos( $c['opening'][1], 'closed-loop measurement' ) && false === strpos( $c['opening'][1], 'Broadsign' ), 'opening: the second sentence is PH: advertiser self-service and closed-loop sales measurement' );
ok( 0 === strpos( $c['opening'][2], 'Broadsign ' ) && str_word_count( $c['opening'][2] ) <= 25, 'opening: one short sentence on Broadsign, last' );
ok( false === strpos( implode( ' ', $c['opening'] ), '55' ) && false === stripos( implode( ' ', $c['opening'] ), 'DSPs' ), 'opening: no DSP count' );
ok( ! empty( $c['opening_bs_src'] ), 'opening: the Broadsign sentence has a Broadsign source' );
ok( 'When Personalisation Hub suits better' === $c['ph_suits_h2'] && count( $c['ph_suits'] ) >= 4 && count( $c['ph_suits'] ) <= 5, '"When Personalisation Hub suits better": 4 or 5 lines' );
foreach ( $c['ph_suits'] as $s ) {
	ok( ! empty( $s['ph_src'] ) && 0 === strpos( $s['text'], 'You want ' ), 'PH suits: each line has a PH source and starts "You want": ' . $s['text'] );
	ok( false === strpos( $s['text'], 'Broadsign' ), 'PH suits: says nothing about Broadsign: ' . $s['text'] );
}
$topics = array( 'Security and hosting', 'Personalisation at the screen', 'Built for', 'Sales attribution', 'Shopper data privacy', 'White label', 'Advertiser self-service', 'Approvals', 'Ways to sell slots', 'How DSPs connect', 'Free trial', 'Pricing and billing' );
ok( count( $c['rows'] ) >= 10 && count( $c['rows'] ) <= 12, 'table: 10 to 12 rows' );
ok( array_column( $c['rows'], 'topic' ) === $topics, 'table: Security and hosting first (CxXjJCQ1xd1Wp6LxGYyW), then PH strengths in the order of N98EXzB14pyxehMcMp5G' );
$row = function ( $t ) use ( $c, $topics ) { return $c['rows'][ array_search( $t, $topics, true ) ]; };
ok( array( 'Personalisation Hub', 'Broadsign' ) === $c['cols'], 'table: the two columns' );
$bsPaths = array( '/', '/llms.txt', '/security-statement/', '/in-store-retail-platform/', '/retail-digital-signage/', '/broadsign-platform/', '/plans/', '/ad-server/', '/global-programmatic-ssp/', '/broadsign-in-advance/', '/measurement-attribution/', '/who-we-are/' );
foreach ( $c['rows'] as $r ) {
	ok( ! empty( $r['bs_src'] ) && ! empty( $r['ph_src'] ), 'table: a source for both cells: ' . $r['topic'] );
	foreach ( $r['bs_src'] as $p ) {
		ok( in_array( $p, $bsPaths, true ) && 0 === strpos( cmp_bs_url( $p ), 'https://broadsign.com/' ), 'table: a Broadsign source is a broadsign.com page from the research note: ' . $r['topic'] . ' ' . $p );
	}
	if ( false !== stripos( $r['bs'], 'not stated' ) ) {
		ok( 1 <= substr_count( $r['bs'], 'Not stated on Broadsign\'s site' ) && substr_count( strtolower( $r['bs'] ), 'not stated' ) === substr_count( $r['bs'], 'Not stated on Broadsign\'s site' ), 'table: "Not stated on Broadsign\'s site" spelled one way: ' . $r['topic'] );
	}
}
foreach ( array( 'White label', 'Shopper data privacy', 'Free trial' ) as $t ) {
	$r = $row( $t );
	ok( 0 === strpos( $r['bs'], 'Not stated on Broadsign\'s site.' ), "table: $t is not stated on Broadsign's site, said first" );
}
/* Rob's product owner test, 14 Dec 2026: three Broadsign statements reworded to match their pages exactly */
ok( 'Cloud-hosted by Broadsign with leading public cloud providers, and SOC 2 Type 2 compliance for some of its products. Deployment in the retailer\'s own cloud account: Not stated on Broadsign\'s site.' === $row( 'Security and hosting' )['bs'], 'PO fix 1: Hosting, Broadsign cell is the approved wording ("leading public cloud providers", SOC 2 Type 2 "for some of its products")' );
ok( false !== strpos( $row( 'Pricing and billing' )['bs'], 'the pages invite you to request a quote.' ) && false === stripos( $row( 'Pricing and billing' )['bs'], 'book a call' ), 'PO fix 2: Broadsign pages invite you to request a quote, not book a call' );
ok( false === stripos( $row( 'Security and hosting' )['bs'], 'three public cloud' ), 'PO fix 1: no "three public cloud providers"' );

/* Ticket N98EXzB14pyxehMcMp5G: each Broadsign cell answers only its row; reworded PH cells */
$bsAll = implode( ' ', array_column( $c['rows'], 'bs' ) );
ok( ! preg_match( '/own DSP|header bidder|5,000|audience segments|marketing mix|sports scores/i', $bsAll ), 'Broadsign cells: no extras outside the row\'s subject (own DSP, header bidder, audience segments, marketing mix modelling)' );
ok( 'Not stated on Broadsign\'s site.' === $row( 'Shopper data privacy' )['bs'], 'Shopper data privacy: Broadsign cell is "Not stated on Broadsign\'s site."' );
ok( 0 === strpos( $row( 'Shopper data privacy' )['ph'], 'Shopper and loyalty data never leaves the retailer\'s AWS account.' ) && false !== strpos( $row( 'Shopper data privacy' )['ph'], 'only the slot, the screen\'s location and venue type, the deal and the floor price' ), 'Shopper data privacy: PH cell benefit first, then what a bid request carries' );
ok( false !== strpos( $row( 'Ways to sell slots' )['ph'], 'open auction to maximise yield on remaining slots' ) && false === strpos( $row( 'Ways to sell slots' )['ph'], 'slots left unsold' ), 'Ways to sell slots: open auction to maximise yield on remaining slots' );
$sa = $row( 'Sales attribution' );
ok( 0 === strpos( $sa['ph'], 'Built in and first-party.' ) && false !== strpos( $sa['ph'], 'store by store and screen by screen' ) && false !== strpos( $sa['ph'], 'incremental result' ), 'Sales attribution: PH built in, first-party, per store and screen, incremental' );
ok( 0 === strpos( $sa['bs'], 'Reach and impressions' ) && false !== strpos( $sa['bs'], 'through third-party data partners' ), 'Sales attribution: Broadsign reach and impressions natively, sales through data partners' );
ok( false !== strpos( $row( 'How DSPs connect' )['ph'], 'OpenRTB 2.6' ) && false !== strpos( $row( 'How DSPs connect' )['ph'], 'seller of record' ), 'How DSPs connect: OpenRTB 2.6 and the retailer as seller of record' );
ok( false !== strpos( $row( 'How DSPs connect' )['bs'], 'more than 55 DSPs' ), 'How DSPs connect: the DSP count stays in the DSP row' );
ok( false !== strpos( $row( 'Security and hosting' )['ph'], 'live in about 1 hour 15 minutes, as stated on the AWS Marketplace listing' ), 'install time in the Hosting row, attributed to the AWS Marketplace listing' );
ok( 'When Broadsign may suit better' === $c['suits_h2'] && count( $c['suits'] ) >= 2 && count( $c['suits'] ) <= 4, '"When Broadsign may suit better": 2 to 4 lines (the fourth names a retailer that uses it in store, 9z2TCoDkAvHJ7785fnRx)' );
ok( ! preg_match( '/\b35\b|108|countries|retail media networks/', implode( ' ', array_column( $c['suits'], 'text' ) ) ), '"When Broadsign may suit better": no 35 networks / 108 countries line' );
foreach ( $c['suits'] as $s ) {
	ok( ! empty( $s['bs_src'] ), 'suits: each line has a Broadsign source: ' . $s['text'] );
}
ok( 6 === count( $c['faq'] ), 'FAQ: six questions' );
$qs = array_column( $c['faq'], 0 );
ok( in_array( 'Why does self-hosting matter for retail media?', $qs, true ) && in_array( 'Can Personalisation Hub run on my existing screens?', $qs, true ), 'FAQ: the two new questions' );
foreach ( array( 'Why does self-hosting matter for retail media?', 'Can Personalisation Hub run on my existing screens?' ) as $q ) {
	ok( ! empty( $c['faq_src'][ $q ] ), 'FAQ: a PH source for the new answer: ' . $q );
}
ok( 'What is the difference between Personalisation Hub and Broadsign?' === $c['faq'][0][0] && preg_match( '/personalised version[^.]*at the screen[^.]*closed loop\.$/', $c['faq'][0][1] ), 'FAQ: the first answer closes on personalisation at the screen and closed-loop sales measurement' );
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
$visible = array( $c['title'], $c['meta'], $c['h1'], $c['ph_suits_h2'], $c['table_h2'], $c['suits_h2'], $c['faq_h2'], $c['cta'][0], $c['llms'] );
$visible = array_merge( $visible, $c['opening'], array_column( $c['ph_suits'], 'text' ), $c['cols'], array_column( $c['rows'], 'topic' ), array_column( $c['rows'], 'ph' ), array_column( $c['rows'], 'bs' ), array_column( $c['suits'], 'text' ) );
foreach ( $c['faq'] as $qa ) {
	$visible[] = $qa[0];
	$visible[] = $qa[1];
}
$all = implode( "\n", $visible );
ok( 1 === substr_count( $all, '1 hour 15 minutes' ), 'install time said once on the page (N98EXzB14pyxehMcMp5G)' );
ok( false === stripos( $all, 'personaliz' ), 'rules: personalisation spelled with an S' );
ok( ! preg_match( '/\bthe only\b|\bonly platform\b/i', $all ), 'rules: never "the only platform"' );
ok( ! preg_match( '/\b(Sydney|Australia|Australian|Melbourne|AUD)\b/', $all ), 'rules: no city or country positioning' );
ok( ! preg_match( '/integrat|alongside|interoperab|compatible|plug-?in|connector|with Broadsign|(connect\w*|link\w*|sync\w*|send\w*|add\w*|run\w*) (to|into|on|in) Broadsign|on top of Broadsign|Broadsign (partner|integration)|partner(s|ship)? with/i', $all ), 'rules: nothing suggests PH works with, integrates with or runs alongside Broadsign' );
ok( ! preg_match( '/\b(outdated|legacy|clunky|old-fashioned|expensive|costly|lacks?|lacking|limited|poor|weak|worse|inferior|struggles?|fails?|better than|unlike Broadsign|locked[- ]in|lock-in)\b/i', $all ), 'rules: no disparaging wording' );
ok( ! preg_match( '/\b(Azure|Google|Microsoft|Amazon|Place Exchange|OutMoove|In-Advance|Trade Desk|TTD|DV360|Xandr|Magnite|Vistar|Hivestack|Samsung|LG|BrightSign|ScreenCloud|Yodeck|Navori|Scala|Stratacache|Walmart|Kroger|Tesco|Coles|Woolworths|Ampol|BP|Shell|7-Eleven|Circle K|Larkspur|Fernhollow|Corvane)\b/', $all ), 'rules: no other competitor, client, prospect, DSP or brand named' );
preg_match_all( '/\d[\d,.]*\d|\d/', $all, $nums );
$allowed = array( '1', '15', '2', '2.6', '30', '55', '200' ); // 200: stores in JB Hi-Fi's network, broadsign.com
foreach ( array_unique( $nums[0] ) as $n ) {
	ok( in_array( rtrim( $n, '.,' ), $allowed, true ), 'rules: every figure is a sourced one: ' . $n );
}
ok( ! preg_match( '/<[a-z\/]/i', $all ), 'rules: plain text only' );

/* FAQPage JSON-LD = the visible FAQ */
$ld = json_decode( cmp_faq_ld_json(), true );
ok( is_array( $ld ) && 'FAQPage' === $ld['@type'] && CMP_URL . '#faq' === $ld['@id'] && 6 === count( $ld['mainEntity'] ), 'FAQPage: one node with six questions' );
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
	ok( false !== strpos( $md, '| **' . $r['topic'] . '** | ' . $r['ph'] . ' | ' . $r['bs'] . cmp_md_links( $r ) . ' |' ), 'twin: table row: ' . $r['topic'] );
}
foreach ( $c['suits'] as $s ) {
	ok( false !== strpos( $md, '- ' . $s['text'] ), 'twin: suits line' );
}
foreach ( $c['ph_suits'] as $s ) {
	ok( false !== strpos( $md, '- ' . $s['text'] ), 'twin: PH suits line' );
}
ok( strpos( $md, '## When Personalisation Hub suits better' ) < strpos( $md, '## Side by side' ) && strpos( $md, '## Side by side' ) < strpos( $md, '## When Broadsign may suit better' ), 'twin: PH suits better, then the table, then Broadsign' );
$afterTable = strpos( $md, 'checked ' . CMP_CHECKED . '.' );
ok( false !== $afterTable && false !== strpos( substr( $md, $afterTable, 300 ), '[Try Free with AWS](' . CMP_TRIAL . ')' ) && 2 === substr_count( $md, '[Try Free with AWS](' ), 'twin: the CTA straight after the table and again at the end' );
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

/* ------------------------------------------------------------------ The onQ Digital page (16 Dec 2026, ticket 0vOCmpLtu9QR53amxrhZ) */
$O  = 'onq-digital-alternative';
$o  = cmp_get( $O );
$od = cmp_def( $O );
ok( cmp_content() === cmp_get() && cmp_get() === cmp_get( CMP_SLUG ), 'registry: the default page is still Broadsign, unchanged' );
ok( '/onq-digital-alternative/' === $od['path'] && 'https://personalisationhub.com/onq-digital-alternative/' === $od['url'] && 'https://onqdigitalgroup.com.au' === $od['site'], 'onQ: the page is /onq-digital-alternative/, sources on onqdigitalgroup.com.au' );
ok( 'Personalisation Hub vs onQ Digital for in-store retail media' === $o['h1'] && $o['h1'] === $o['title'], 'onQ: H1 is the ticket\'s wording' );
ok( 3 === count( $o['opening'] ), 'onQ opening: two PH sentences, then one onQ sentence' );
foreach ( $o['opening'] as $s ) {
	ok( 1 === preg_match_all( '/[.!?](\s|$)/', $s ), 'onQ opening: each item is one sentence: ' . $s );
}
$op = $o['opening'][0] . ' ' . $o['opening'][1];
ok( 0 === strpos( $op, 'Personalisation Hub ' ) && false === strpos( $op, 'onQ' ), 'onQ opening: the first two sentences are about Personalisation Hub' );
foreach ( array( 'run its own retail media network', 'white-labelled', 'its own AWS account', 'self-service', 'personalised version', 'closed-loop measurement', 'own sales data' ) as $w ) {
	ok( false !== strpos( $op, $w ), 'onQ opening: PH sentences say ' . $w );
}
ok( 0 === strpos( $o['opening'][2], 'onQ Digital ' ) && str_word_count( $o['opening'][2] ) <= 20 && false !== strpos( $o['opening'][2], 'screens' ) && false !== strpos( $o['opening'][2], 'installation' ) && false !== strpos( $o['opening'][2], 'cloud CMS' ) && false !== strpos( $o['opening'][2], 'SSP' ), 'onQ opening: one short sentence on onQ (screens, installation, a cloud CMS, an SSP)' );
ok( ! empty( $o['opening_vs_src'] ), 'onQ opening: the onQ sentence has an onQ source' );
ok( 'When Personalisation Hub suits better' === $o['ph_suits_h2'] && count( $o['ph_suits'] ) >= 4 && count( $o['ph_suits'] ) <= 5, 'onQ: "When Personalisation Hub suits better", 4 or 5 lines' );
foreach ( $o['ph_suits'] as $s ) {
	ok( ! empty( $s['ph_src'] ) && 0 === strpos( $s['text'], 'You want ' ) && false === stripos( $s['text'], 'onQ' ), 'onQ PH suits: PH source, starts "You want", says nothing about onQ: ' . $s['text'] );
}
$oTopics = array( 'Security and hosting', 'Personalisation at the screen', 'Sales attribution', 'White label', 'Advertiser self-service', 'How DSPs connect', 'Audience analytics', 'Hardware and installation', 'Published customer projects', 'Pricing and billing', 'Free trial' );
ok( array_column( $o['rows'], 'topic' ) === $oTopics && count( $o['rows'] ) >= 9 && count( $o['rows'] ) <= 11, 'onQ table: the 11 rows, PH strengths first' );
ok( array( 'Personalisation Hub', 'onQ Digital' ) === $o['cols'], 'onQ table: the two columns' );
$oPaths = array( '/', '/services/retail-media-cms', '/products/e-paper-displays', '/digital-signage-software', '/services/build', '/case-studies', '/project/bunnings-digital-signage', '/project/david-jones-qeii-elizabeth-street-sydney' );
foreach ( $o['rows'] as $r ) {
	ok( ! empty( $r['vs_src'] ) && ! empty( $r['ph_src'] ) && '' !== $r['ph'], 'onQ table: a source for both cells: ' . $r['topic'] );
	foreach ( $r['vs_src'] as $p ) {
		ok( in_array( $p, $oPaths, true ) && 0 === strpos( cmp_src_url( $p, $O ), 'https://onqdigitalgroup.com.au/' ), 'onQ table: an onQ source is one of the ticket\'s onQ pages: ' . $r['topic'] . ' ' . $p );
	}
	if ( false !== stripos( $r['vs'], 'not stated' ) ) {
		ok( substr_count( strtolower( $r['vs'] ), 'not stated' ) === substr_count( $r['vs'], 'Not stated on onQ\'s site' ), 'onQ table: "Not stated on onQ\'s site" spelled one way: ' . $r['topic'] );
	}
}
/* Each onQ cell is exactly the ticket's fact for its row (quoted as given), or "Not stated on onQ's site." */
$oRow = function ( $t ) use ( $o, $oTopics ) { return $o['rows'][ array_search( $t, $oTopics, true ) ]; };
$oFacts = array(
	'Personalisation at the screen' => array( 'onQ CMS adjusts content "based on time, audience patterns, demand signals, or campaign triggers".', '/services/retail-media-cms' ),
	'Sales attribution'             => array( 'A full-funnel view of campaigns "from bookings and scheduling through to impressions, delivery, proof-of-play, and ROI/ROAS". Closed-loop measurement against the retailer\'s own sales: Not stated on onQ\'s site.', '/digital-signage-software' ),
	'Security and hosting'      => array( 'onQ CMS is "a cloud-based digital signage platform", and onQ describes itself as ISO 27001 certified. Whose cloud it runs in, and who owns the shopper data: Not stated on onQ\'s site.', '/services/retail-media-cms' ),
	'White label'                   => array( 'Not stated on onQ\'s site.', null ),
	'Advertiser self-service'       => array( 'onQ offers "self-service access for advertisers who want direct control".', '/digital-signage-software' ),
	'How DSPs connect'              => array( 'Through onQ\'s own SSP, which connects to "over 35 demand-side platforms".', '/digital-signage-software' ),
	'Audience analytics'            => array( 'onQ uses Bluetooth proximity data and camera vision analytics.', '/digital-signage-software' ),
	'Hardware and installation'     => array( 'onQ supplies LCD, LED, transparent LED, kiosks and outdoor displays, with fabrication and nationwide installation.', '/services/build' ),
	'Pricing and billing'           => array( 'Not stated on onQ\'s site.', null ),
	'Free trial'                    => array( 'Not stated on onQ\'s site.', null ),
);
foreach ( $oFacts as $t => $f ) {
	ok( $f[0] === $oRow( $t )['vs'], 'onQ fact, word for word as the ticket gives it: ' . $t );
	if ( $f[1] ) {
		ok( in_array( $f[1], $oRow( $t )['vs_src'], true ), 'onQ fact: sourced to the page the ticket names: ' . $t . ' ' . $f[1] );
	}
}
ok( 0 === preg_match( '/\b20\b/', implode( ' ', array_column( $o['rows'], 'vs' ) ) ), 'onQ: no "20+" DSP figure from the CMS page' );
/* PH cells reuse the verified wording */
foreach ( array( 'Personalisation at the screen', 'Sales attribution', 'White label', 'Advertiser self-service', 'How DSPs connect', 'Pricing and billing', 'Free trial' ) as $t ) {
	ok( $oRow( $t )['ph'] === $row( $t )['ph'], 'onQ: PH cell is the verified /broadsign-alternative/ wording: ' . $t );
}
ok( false !== strpos( $oRow( 'Security and hosting' )['ph'], 'own AWS account (VPC)' ) && false !== strpos( $oRow( 'Security and hosting' )['ph'], 'about 1 hour 15 minutes, as stated on the AWS Marketplace listing' ), 'onQ: hosting PH cell from the verified Hosting row' );
ok( false !== strpos( $oRow( 'Hardware and installation' )['ph'], 'progressive web app that runs on any digital signage hardware' ) && false !== strpos( $c['faq'][4][1], 'progressive web app that runs on any digital signage hardware' ), 'onQ: hardware PH cell from the verified "existing screens" answer' );
ok( false !== strpos( (string) file_get_contents( $dir . '/industry-faq.php' ), str_replace( "'", "\\'", $oRow( 'Audience analytics' )['ph'] ) ), 'onQ: audience analytics PH cell is the verified industry-faq.php sentence' );
ok( 'When onQ Digital may suit better' === $o['suits_h2'] && count( $o['suits'] ) >= 2 && count( $o['suits'] ) <= 4, 'onQ: "When onQ Digital may suit better", 2 to 4 lines' );
foreach ( $o['suits'] as $s ) {
	ok( ! empty( $s['vs_src'] ), 'onQ suits: an onQ source: ' . $s['text'] );
}
$oq = array( 'What is the difference between Personalisation Hub and onQ Digital?', 'Is there an alternative to onQ CMS for retail media?', 'Can I run retail media on my existing screens without replacing hardware?', 'Why does self-hosting matter for retail media?', 'Does Personalisation Hub include sales attribution?', 'Which is better for a retailer launching its own retail media network?' );
ok( array_column( $o['faq'], 0 ) === $oq, 'onQ FAQ: the ticket\'s six questions, as buyers search' );
foreach ( $o['faq'] as $qa ) {
	ok( preg_match( '/^(.+?[.:])(\s|$)/', $qa[1], $first ) && str_word_count( $first[1] ) <= 40, 'onQ FAQ: the first sentence answers on its own: ' . $qa[0] );
	if ( preg_match( '/^(Can|Do|Does|Is|Are)\b/', $qa[0] ) ) {
		ok( 1 === preg_match( '/^(Yes|No)\.\s/', $qa[1] ), 'onQ FAQ: a yes/no question is answered Yes. or No. first: ' . $qa[0] );
	}
	$w = str_word_count( $qa[1] );
	ok( $w >= 35 && $w <= 80, "onQ FAQ: answer is 35 to 80 words ($w): " . $qa[0] );
	ok( 0 === strpos( $qa[0], 'What is the difference' ) || ! empty( $o['faq_src'][ $qa[0] ] ), 'onQ FAQ: a PH source for the answer: ' . $qa[0] );
}
/* Media revenue first, the joint incremental sales opportunity a clear second layer */
$last = $o['faq'][5][1];
ok( false !== strpos( $last, 'media revenue comes first' ) && strpos( $last, 'sell slots' ) < strpos( $last, 'incremental sales' ), 'onQ: media revenue leads, the joint incremental sales second' );
ok( false !== strpos( $o['faq'][4][1], 'Beyond media revenue' ) && false !== strpos( implode( ' ', array_column( $o['ph_suits'], 'text' ) ), 'incremental sales for you and the brands that fund them' ), 'onQ: the joint opportunity in a suits line and the sales attribution answer' );
ok( array( 'Try Free with AWS', CMP_TRIAL ) === $o['cta'], 'onQ CTA: Try Free with AWS' );
/* Every word the onQ page shows */
$ov = array( $o['title'], $o['meta'], $o['h1'], $o['ph_suits_h2'], $o['table_h2'], $o['suits_h2'], $o['faq_h2'], $o['cta'][0], $o['llms'], $od['note'] );
$ov = array_merge( $ov, $o['opening'], array_column( $o['ph_suits'], 'text' ), $o['cols'], array_column( $o['rows'], 'topic' ), array_column( $o['rows'], 'ph' ), array_column( $o['rows'], 'vs' ), array_column( $o['suits'], 'text' ) );
foreach ( $o['faq'] as $qa ) {
	$ov[] = $qa[0];
	$ov[] = $qa[1];
}
$oall = implode( "\n", $ov );
$phOnly = implode( "\n", array_merge( $o['opening'], array( $o['opening'][0] ), array_column( $o['ph_suits'], 'text' ), array_column( $o['rows'], 'ph' ), array_column( $o['faq'], 1 ) ) );
ok( false !== strpos( $od['note'], 'onQ facts checked 16 December 2026' ), 'onQ: "onQ facts checked 16 December 2026" under the table' );
ok( false === stripos( $oall, 'personaliz' ), 'onQ rules: personalisation spelled with an S' );
ok( ! preg_match( '/\b(Sydney|Australia|Australian|Melbourne|AUD)\b/', $phOnly ), 'onQ rules: no city or country in PH\'s own lines' );
ok( preg_match( '/\bAustralia\b/', $o['suits'][2]['text'] ) && ! preg_match( '/\b(Sydney|Australia|Australian|Melbourne)\b/', str_replace( array_column( $o['suits'], 'text' ), '', $oall ) ), 'onQ rules: Australia / Melbourne only in onQ\'s own claim, in "When onQ Digital may suit better"' );
ok( ! preg_match( '/\bthe only\b|\bonly platform\b/i', $oall ), 'onQ rules: never "the only platform"' );
ok( ! preg_match( '/integrat|alongside onQ|interoperab|compatible|with onQ|on top of onQ|onQ (partner|integration)|partner(s|ship)? with/i', $oall ), 'onQ rules: nothing suggests PH works with or integrates with onQ' );
ok( ! preg_match( '/\b(outdated|legacy|clunky|old-fashioned|expensive|costly|lacks?|lacking|limited|poor|weak|worse|inferior|struggles?|fails?|better than|unlike onQ|locked[- ]in|lock-in)\b/i', $oall ), 'onQ rules: no disparaging wording' );
ok( ! preg_match( '/\b(Broadsign|Azure|Google|Microsoft|Amazon|Place Exchange|Hivestack|Vistar|VIOOH|Trade Desk|TTD|DV360|Xandr|Magnite|PubMatic|Samsung|LG|BrightSign|ScreenCloud|Yodeck|Navori|Scala|Stratacache|Walmart|Kroger|Tesco|Coles|Woolworths|Ampol|BP|Shell|7-Eleven|Circle K|IGA|Metcash|Chemist Warehouse|Priceline|Westfield|Larkspur|Fernhollow|Corvane)\b/', $oall ), 'onQ rules: no vendor other than onQ and PH, no client, prospect, DSP or SSP partner named' );
preg_match_all( '/\d[\d,.]*\d|\d/', $oall, $onums );
foreach ( array_unique( $onums[0] ) as $n ) {
	ok( in_array( rtrim( $n, '.,' ), array( '1', '15', '2.6', '16', '2026', '27001', '30', '35', '2', '2027', '72', '300', '150' ), true ), 'onQ rules: every figure is a sourced one: ' . $n );
}
ok( ! preg_match( '/<[a-z\/]/i', $oall ), 'onQ rules: plain text only' );
/* FAQPage, twin, llms.txt, agent endpoint, robots.txt for the onQ page */
$old = json_decode( cmp_faq_ld_json( $O ), true );
ok( 'FAQPage' === $old['@type'] && $od['url'] . '#faq' === $old['@id'] && 6 === count( $old['mainEntity'] ), 'onQ FAQPage: one node, six questions, the page\'s own @id' );
foreach ( $o['faq'] as $i => $qa ) {
	ok( $old['mainEntity'][ $i ]['name'] === $qa[0] && $old['mainEntity'][ $i ]['acceptedAnswer']['text'] === $qa[1], 'onQ FAQPage: word for word: ' . $qa[0] );
}
$omd = cmp_twin( '16 December 2026', $O );
ok( 0 === strpos( $omd, '# ' . $o['h1'] . "\n" ) && false !== strpos( $omd, 'Source: ' . $od['url'] ) && false !== strpos( $omd, 'Last updated: 16 December 2026' ), 'onQ twin: H1, source, Last updated' );
foreach ( $o['rows'] as $r ) {
	ok( false !== strpos( $omd, '| **' . $r['topic'] . '** | ' . $r['ph'] . ' | ' . $r['vs'] . cmp_md_links( $r ) . ' |' ), 'onQ twin: table row: ' . $r['topic'] );
}
$oAfter = strpos( $omd, $od['note'] );
ok( false !== $oAfter && false !== strpos( substr( $omd, $oAfter, 300 + strlen( CMP_READ_NOTE ) ), '[Try Free with AWS](' . CMP_TRIAL . ')' ) && 2 === substr_count( $omd, '[Try Free with AWS](' ), 'onQ twin: the CTA straight after the table and again at the end' );
ok( strpos( $omd, '## When Personalisation Hub suits better' ) < strpos( $omd, '## Side by side' ) && strpos( $omd, '## Side by side' ) < strpos( $omd, '## When onQ Digital may suit better' ) && false === strpos( $omd, 'Broadsign' ), 'onQ twin: order, and no Broadsign anywhere' );
foreach ( $o['faq'] as $qa ) {
	ok( false !== strpos( $omd, '### ' . $qa[0] . "\n\n" . $qa[1] ), 'onQ twin: FAQ: ' . $qa[0] );
}
ok( false === strpos( $omd, 'ph-website/' ) && false === strpos( $omd, 'cmp_content' ), 'onQ twin: no repo path or source note' );
/* llms.txt: one Comparisons section, a line per live page */
$lo = cmp_llms_filter( $llms, true, $O );
ok( 1 === substr_count( $lo, '## Comparisons' ) && false !== strpos( $lo, '- [' . $o['h1'] . '](' . $od['url'] . '?format=md): How Personalisation Hub and onQ Digital compare' ) && false === strpos( $lo, CMP_URL ), 'llms.txt: onQ live alone makes the section with its line only' );
ok( cmp_llms_filter( $llms, false, $O ) === $llms, 'llms.txt: onQ not live, unchanged' );
$both = cmp_llms_filter( cmp_llms_filter( $llms, true ), true, $O );
ok( 1 === substr_count( $both, '## Comparisons' ) && strpos( $both, CMP_URL . '?format=md' ) < strpos( $both, $od['url'] . '?format=md' ) && strpos( $both, $od['url'] ) < strpos( $both, '## Pricing and trial' ), 'llms.txt: both live, one section, Broadsign then onQ, before Pricing and trial' );
ok( false !== strpos( $both, "?format=md): " . ucfirst( $c['llms'] ) . "\n- [" . $o['h1'] ), 'llms.txt: the onQ line follows the Broadsign line directly' );
ok( cmp_llms_filter( $both, true, $O ) === $both && cmp_llms_filter( $both, true ) === $both, 'llms.txt: each line added once' );
$both2 = cmp_llms_filter( cmp_llms_filter( $llms, true, $O ), true );
ok( 1 === substr_count( $both2, '## Comparisons' ) && false !== strpos( $both2, CMP_URL ) && false !== strpos( $both2, $od['url'] ), 'llms.txt: either order gives one section with both lines' );
ok( false !== strpos( cmp_llms_filter( "## Comparisons\n\n- [X](https://example.com/x?format=md): X.\n", true, $O ), "- [X](https://example.com/x?format=md): X.\n- [" . $o['h1'] ), 'llms.txt: appended to an existing list at the end of the file' );
ok( null === cmp_agent_page( false, '', $O ), 'onQ agent endpoint: nothing before the page is live' );
$oap = cmp_agent_page( true, '16 December 2026', $O );
ok( $oap && $od['url'] === $oap['url'] && $oap['md'] === $omd && $o['h1'] === $oap['title'], 'onQ agent endpoint: the page and its twin once live' );
ok( array( '/onq-digital-alternative/' ) === cmp_robots_allow( array(), true, $O ) && array() === cmp_robots_allow( array(), false, $O ) && array( CMP_PATH, '/onq-digital-alternative/' ) === cmp_robots_allow( cmp_robots_allow( array(), true ), true, $O ), 'onQ robots.txt: its path once, only when live, beside Broadsign\'s' );
/* "Also compare: onQ Digital" on the Broadsign page, only once the onQ page is live; nothing from the onQ page to Broadsign */
ok( array() === cmp_also( CMP_SLUG, array( CMP_SLUG ) ) && array( 'onQ Digital' => $od['url'] ) === cmp_also( CMP_SLUG, array( CMP_SLUG, $O ) ), 'also: Broadsign links to onQ only once onQ is live' );
ok( array() === cmp_also( $O, array( CMP_SLUG, $O ) ), 'also: the onQ page links to no other comparison until the Fusion Signage page is live (never to Broadsign)' );
$bmd = cmp_twin( '16 December 2026', CMP_SLUG, cmp_also( CMP_SLUG, array( CMP_SLUG, $O ) ) );
ok( false !== strpos( $bmd, "Also compare: [onQ Digital](" . $od['url'] . ")\n\nTry it: [Try Free with AWS]" ) && cmp_twin( '16 December 2026' ) === str_replace( "Also compare: [onQ Digital](" . $od['url'] . ")\n\n", '', $bmd ), 'also: the Broadsign twin gains exactly the "Also compare: onQ Digital" line before the closing CTA' );
ok( 1 === substr_count( $src, "'onq-digital-alternative'" ) && false !== strpos( $src, "'checked' => CMP_ONQ_CHECKED" ), 'the onQ page is registered once, with its checked date' );

/* ------------------------------------------------------------------ The category difference (2 Jan 2027, ticket 9z2TCoDkAvHJ7785fnRx) */
$dated = function ( $x, $host, $m ) { ok( '2 January 2027' === $x['read'] && $x['links'] && ! array_filter( $x['links'], function ( $u ) use ( $host ) { return 0 !== strpos( $u, $host . '/' ); } ), "$m: read on the day shown, and every source is the vendor's own page" ); };
foreach ( array( array( $c, 'bs', 'https://broadsign.com', $md ), array( $o, 'vs', 'https://www.onqdigitalgroup.com.au', $omd ) ) as list( $x, $k, $host, $twin ) ) {
	$dated( $x['category'], $host, 'category sentence' );
	ok( 1 === preg_match_all( '/[.!?](\s|$)/', $x['category']['text'] ) && false !== strpos( $twin, implode( ' ', $x['opening'] ) . ' ' . $x['category']['text'] . ' Source: [' ) && false !== strpos( $twin, ', 2 January 2027.' ), 'category: one sentence, straight after the opening in the twin, sourced and dated' );
	foreach ( array_merge( array_values( array_filter( $x['rows'], function ( $r ) { return isset( $r['read'] ); } ) ), array_values( array_filter( $x['suits'], function ( $r ) { return isset( $r['read'] ); } ) ), array_values( $x['three_way'] ) ) as $r ) {
		$dated( $r, $host, isset( $r['topic'] ) ? $r['topic'] : ( isset( $r[ $k ] ) ? $r[ $k ] : $r['text'] ) );
	}
}
ok( false !== strpos( $c['category']['text'], 'Broadsign describes itself as' ) && false !== strpos( $c['category']['text'], 'in-store platform for retailers' ) && false !== strpos( $row( 'Built for' )['bs'], '"platform for managing and monetizing OOH media"' ), 'Broadsign: its own description, with its in-store platform' );
$pub = $oRow( 'Published customer projects' );
foreach ( array( '72 projects on 2 January 2027', 'Hammer Media for Bunnings (300 screens across 150 warehouses)', 'Amplify for David Jones', "Not stated on onQ's site." ) as $w ) {
	ok( false !== strpos( $pub['vs'], $w ), "onQ projects: $w" );
}
ok( 0 === strpos( $pub['ph'], 'None published on this site as of 2 January 2027.' ), 'onQ projects: Personalisation Hub says it has published none; no customer is invented' );
$say = implode( "\n", array_merge( $ov, $visible, array( $c['category']['text'], $o['category']['text'] ), array_column( $c['three_way'], 'text' ), array_column( $o['three_way'], 'text' ) ) );
ok( ! preg_match( '/onQ[^.\n]*\b(no|not a|without)\b[^.\n]*(software|CMS|retail media)|Broadsign[^.\n]*\b(cannot|can\'t|does not|doesn\'t|not built|is not)\b/i', $say ), 'category: never that onQ has no software or retail media customers, or that Broadsign does not do in-store' );
ok( false !== strpos( $o['suits'][3]['text'], 'a national screen rollout: onQ publishes its rollout for Bunnings, 300 screens across 150 warehouses, and its installation at one David Jones store.' ), 'category: the rollout is Bunnings\' only; David Jones is one store, as onQ\'s pages say' );
ok( false !== strpos( $o['three_way']['Built for']['text'], 'programmatic monetisation' ) && ! preg_match( '/\bad sales\b|rollouts for national retailers|names retailers that|retailers[^.]*such as JB/i', $say ), 'category: none of the three wider lines the fact check refused' );
ok( false !== strpos( $c['three_way']['Published customer projects']['text'], 'names JB Hi-Fi as a retailer deploying its platform' ), 'category: one retailer is named as deploying the platform in store' );
foreach ( array( 'Bunnings', 'David Jones', 'JB Hi-Fi' ) as $w ) { // named in a projects row and a "may suit better" line only
	ok( false === strpos( implode( "\n", array_merge( $c['opening'], $o['opening'], array( $c['category']['text'], $o['category']['text'] ), array_column( $c['rows'], 'ph' ), array_column( $o['rows'], 'ph' ), array_column( $c['faq'], 1 ), array_column( $o['faq'], 1 ) ) ), $w ), "category: $w is named only as the vendor's published reference" );
}

/* ------------------------------------------------------------------ The Fusion Signage page (16 Dec 2026, ticket frq5ya8Ktd702T5BArS9) */
$F  = 'fusion-signage-alternative';
$f  = cmp_get( $F );
$fd = cmp_def( $F );
ok( cmp_content() === cmp_get() && cmp_onq_content() === cmp_get( $O ), 'registry: the Broadsign and onQ texts are unchanged by the Fusion Signage page' );
ok( '/fusion-signage-alternative/' === $fd['path'] && 'https://personalisationhub.com/fusion-signage-alternative/' === $fd['url'] && 'https://fusionsignage.com.au' === $fd['site'] && 'Fusion Signage' === $fd['vendor'], 'Fusion: the page is /fusion-signage-alternative/, sources on fusionsignage.com.au' );
ok( 'Personalisation Hub vs Fusion Signage for in-store retail media' === $f['h1'] && $f['h1'] === $f['title'], 'Fusion: H1 is the ticket\'s wording' );
ok( 3 === count( $f['opening'] ) && $f['opening'][0] === $o['opening'][0] && $f['opening'][1] === $o['opening'][1], 'Fusion opening: the two PH sentences used on the onQ page' );
ok( 'Fusion Signage is a cloud-based digital signage CMS for designing, scheduling and managing content across screens.' === $f['opening'][2] && ! empty( $f['opening_vs_src'] ), 'Fusion opening: then the ticket\'s one Fusion Signage sentence, sourced' );
ok( 'When Personalisation Hub suits better' === $f['ph_suits_h2'] && 5 === count( $f['ph_suits'] ), 'Fusion: "When Personalisation Hub suits better", 5 lines' );
foreach ( $f['ph_suits'] as $s ) {
	ok( ! empty( $s['ph_src'] ) && 0 === strpos( $s['text'], 'You want ' ) && false === stripos( $s['text'], 'Fusion' ), 'Fusion PH suits: PH source, starts "You want", says nothing about Fusion Signage: ' . $s['text'] );
}
$fps = implode( ' ', array_column( $f['ph_suits'], 'text' ) );
foreach ( array( 'sell your screen inventory to brands as your own retail media network', 'self-service under your brand', 'personalised creative at the screen', 'closed-loop measurement', 'your own AWS account' ) as $w ) {
	ok( false !== strpos( $fps, $w ), 'Fusion PH suits: the ticket\'s line: ' . $w );
}
ok( 0 === strpos( $f['ph_suits'][1]['text'], 'You want to sell your screen inventory' ), 'Fusion PH suits: retail media revenue straight after the security point' );
$fTopics = array( 'Security and hosting', 'Personalisation at the screen', 'Retail media and advertiser self-service', 'Programmatic demand', 'Sales attribution', 'White label', 'AI and audience analytics', 'Hardware', 'Pricing and billing', 'Free trial' );
ok( array_column( $f['rows'], 'topic' ) === $fTopics && count( $f['rows'] ) >= 9 && count( $f['rows'] ) <= 11, 'Fusion table: the ticket\'s rows, PH strengths first, 9 to 11' );
ok( array( 'Personalisation Hub', 'Fusion Signage' ) === $f['cols'], 'Fusion table: the two columns' );
$fPaths = array( '/', '/features', '/solutions/retail' );
$NS     = 'Not stated on Fusion Signage\'s site';
foreach ( $f['rows'] as $r ) {
	ok( ! empty( $r['vs_src'] ) && ! empty( $r['ph_src'] ) && '' !== $r['ph'], 'Fusion table: a source for both cells: ' . $r['topic'] );
	foreach ( $r['vs_src'] as $p ) {
		ok( in_array( $p, $fPaths, true ) && 0 === strpos( cmp_src_url( $p, $F ), 'https://fusionsignage.com.au/' ), 'Fusion table: a Fusion source is one of the ticket\'s fusionsignage.com.au pages: ' . $r['topic'] . ' ' . $p );
	}
	if ( false !== stripos( $r['vs'], 'not stated' ) ) {
		ok( substr_count( strtolower( $r['vs'] ), 'not stated' ) === substr_count( $r['vs'], $NS ), 'Fusion table: "Not stated on Fusion Signage\'s site" spelled one way: ' . $r['topic'] );
	}
}
/* Each Fusion cell is exactly the ticket's fact for its row (quoted as given), or "Not stated on Fusion Signage's site." */
$fRow   = function ( $t ) use ( $f, $fTopics ) { return $f['rows'][ array_search( $t, $fTopics, true ) ]; };
$fFacts = array(
	'Personalisation at the screen'            => array( 'Scheduling and dayparting, which "updates content based on the time of day". Audience-based personalisation: Not stated on Fusion Signage\'s site.', '/features' ),
	'Retail media and advertiser self-service' => array( 'Not stated on Fusion Signage\'s site.', null ),
	'Programmatic demand'                      => array( 'Not stated on Fusion Signage\'s site.', null ),
	'Sales attribution'                        => array( 'Not stated on Fusion Signage\'s site. Reports are included in its Pro tier, and it lists BI and POS integrations.', '/features' ),
	'Security and hosting'                 => array( 'Cloud-based: "access your account from anywhere, anytime". It lists SOC 2 Type II and ISO 27001. Hosting provider and who owns the shopper data: Not stated on Fusion Signage\'s site.', '/features' ),
	'White label'                              => array( 'Not stated on Fusion Signage\'s site.', null ),
	'AI and audience analytics'                => array( 'Not stated on Fusion Signage\'s site.', '/solutions/retail' ),
	'Hardware'                                 => array( 'Hardware-agnostic: "Use a screen you already have". Runs on common media players and smart screens.', '/features' ),
	'Pricing and billing'                      => array( 'Licences are "generally per screen or media player", with prices listed on its site.', '/' ),
	'Free trial'                               => array( 'A 21-day free trial, with no credit card required.', '/solutions/retail' ),
);
foreach ( $fFacts as $t => $fact ) {
	ok( $fact[0] === $fRow( $t )['vs'], 'Fusion fact, word for word as the ticket gives it: ' . $t );
	if ( $fact[1] ) {
		ok( in_array( $fact[1], $fRow( $t )['vs_src'], true ), 'Fusion fact: sourced to the page the ticket names: ' . $t . ' ' . $fact[1] );
	}
}
ok( in_array( '/', $fRow( 'Sales attribution' )['vs_src'], true ) && in_array( '/', $fRow( 'Security and hosting' )['vs_src'], true ), 'Fusion facts from the home page (Pro tier reports; SOC 2 / ISO 27001) cite it' );
$fvs = implode( ' ', array_column( $f['rows'], 'vs' ) );
ok( ! preg_match( '/\$|\bAUD\b|per month|\/mo\b/i', $fvs ), 'Fusion: no dollar prices quoted' );
/* PH cells reuse the verified wording of /broadsign-alternative/ and /onq-digital-alternative/ */
$phSame = array( 'Personalisation at the screen' => $row( 'Personalisation at the screen' )['ph'], 'Retail media and advertiser self-service' => $row( 'Advertiser self-service' )['ph'], 'Programmatic demand' => $row( 'How DSPs connect' )['ph'], 'Sales attribution' => $row( 'Sales attribution' )['ph'], 'Security and hosting' => $oRow( 'Security and hosting' )['ph'], 'White label' => $row( 'White label' )['ph'], 'AI and audience analytics' => $oRow( 'Audience analytics' )['ph'], 'Hardware' => $oRow( 'Hardware and installation' )['ph'], 'Pricing and billing' => $row( 'Pricing and billing' )['ph'], 'Free trial' => $row( 'Free trial' )['ph'] );
foreach ( $phSame as $t => $ph ) {
	ok( $ph === $fRow( $t )['ph'], 'Fusion: PH cell is verified wording from the Broadsign or onQ page: ' . $t );
}
ok( false !== strpos( $fRow( 'Pricing and billing' )['ph'], 'AWS Marketplace listing' ) && false !== strpos( $fRow( 'Pricing and billing' )['ph'], 'AWS bill' ), 'Fusion: PH pricing on the AWS Marketplace listing, billed through the AWS bill' );
ok( 'When Fusion Signage may suit better' === $f['suits_h2'] && count( $f['suits'] ) >= 2 && count( $f['suits'] ) <= 3, 'Fusion: "When Fusion Signage may suit better", 2 or 3 lines' );
foreach ( $f['suits'] as $s ) {
	ok( ! empty( $s['vs_src'] ), 'Fusion suits: a Fusion source: ' . $s['text'] );
}
$fsu = implode( ' ', array_column( $f['suits'], 'text' ) );
ok( false !== strpos( $fsu, 'no advertising sales' ) && false !== strpos( $fsu, 'per-screen pricing' ) && false !== strpos( $fsu, 'local support in Australia' ), 'Fusion suits: the ticket\'s three fair lines' );
$fq = array( 'What is the difference between Personalisation Hub and Fusion Signage?', 'Is there an alternative to Fusion Signage for retail media?', 'Can I sell ads on my store screens with a digital signage CMS?', 'Can I keep my existing screens?', 'Does Personalisation Hub include sales attribution?', 'Which is better for a retailer launching its own retail media network?' );
ok( array_column( $f['faq'], 0 ) === $fq, 'Fusion FAQ: the ticket\'s six questions, as buyers search' );
foreach ( $f['faq'] as $qa ) {
	ok( preg_match( '/^(.+?[.:])(\s|$)/', $qa[1], $first ) && str_word_count( $first[1] ) <= 40, 'Fusion FAQ: the first sentence answers on its own: ' . $qa[0] );
	if ( preg_match( '/^(Can|Do|Does|Is|Are)\b/', $qa[0] ) ) {
		ok( 1 === preg_match( '/^(Yes|No)\.\s/', $qa[1] ), 'Fusion FAQ: a yes/no question is answered Yes. or No. first: ' . $qa[0] );
	}
	$w = str_word_count( $qa[1] );
	ok( $w >= 35 && $w <= 80, "Fusion FAQ: answer is 35 to 80 words ($w): " . $qa[0] );
	ok( 0 === strpos( $qa[0], 'What is the difference' ) || ! empty( $f['faq_src'][ $qa[0] ] ), 'Fusion FAQ: a PH source for the answer: ' . $qa[0] );
}
ok( false !== strpos( $f['faq'][0][1], $f['opening'][2] ), 'Fusion FAQ: the difference answer describes Fusion Signage in the opening\'s words' );
$flast = $f['faq'][5][1];
ok( false !== strpos( $flast, 'media revenue comes first' ) && strpos( $flast, 'sell slots' ) < strpos( $flast, 'incremental sales' ), 'Fusion: media revenue leads, the joint incremental sales second' );
ok( false !== strpos( $f['faq'][4][1], 'Beyond media revenue' ) && false !== strpos( $fps, 'incremental sales for you and the brands that fund them' ), 'Fusion: the joint opportunity in a suits line and the sales attribution answer' );
ok( array( 'Try Free with AWS', CMP_TRIAL ) === $f['cta'], 'Fusion CTA: Try Free with AWS' );
/* Every word the Fusion page shows */
$fv = array( $f['title'], $f['meta'], $f['h1'], $f['ph_suits_h2'], $f['table_h2'], $f['suits_h2'], $f['faq_h2'], $f['cta'][0], $f['llms'], $fd['note'] );
$fv = array_merge( $fv, $f['opening'], array_column( $f['ph_suits'], 'text' ), $f['cols'], array_column( $f['rows'], 'topic' ), array_column( $f['rows'], 'ph' ), array_column( $f['rows'], 'vs' ), array_column( $f['suits'], 'text' ) );
foreach ( $f['faq'] as $qa ) {
	$fv[] = $qa[0];
	$fv[] = $qa[1];
}
$fall   = implode( "\n", $fv );
$fphOnly = implode( "\n", array_merge( array( $f['opening'][0], $f['opening'][1] ), array_column( $f['ph_suits'], 'text' ), array_column( $f['rows'], 'ph' ), array_column( $f['faq'], 1 ) ) );
ok( 'Fusion Signage facts checked 16 December 2026 on fusionsignage.com.au.' === $fd['note'], 'Fusion: "Fusion Signage facts checked 16 December 2026 on fusionsignage.com.au." under the table' );
ok( false === stripos( $fall, 'personaliz' ), 'Fusion rules: personalisation spelled with an S' );
ok( ! preg_match( '/\b(Sydney|Australia|Australian|Melbourne|AUD)\b/', $fphOnly ), 'Fusion rules: no city or country in PH\'s own lines' );
ok( preg_match( '/\bAustralia\b/', $f['suits'][2]['text'] ) && ! preg_match( '/\b(Sydney|Australia|Australian|Melbourne)\b/', str_replace( $f['suits'][2]['text'], '', $fall ) ), 'Fusion rules: Australia only in Fusion Signage\'s own claim, in "When Fusion Signage may suit better"' );
ok( ! preg_match( '/\bthe only\b|\bonly platform\b/i', $fall ), 'Fusion rules: never "the only platform"' );
ok( ! preg_match( '/alongside Fusion|interoperab|compatible with|with Fusion|on top of Fusion|Fusion Signage (partner|integration)|integrat\w* (with|into) (Fusion|Personalisation Hub)|partner(s|ship)? with/i', $fall ), 'Fusion rules: nothing suggests PH works with or integrates with Fusion Signage' );
ok( ! preg_match( '/\b(outdated|legacy|clunky|old-fashioned|expensive|costly|lacks?|lacking|limited|poor|weak|worse|inferior|struggles?|fails?|better than|unlike Fusion|locked[- ]in|lock-in)\b/i', $fall ), 'Fusion rules: no disparaging wording' );
ok( ! preg_match( '/\b(Broadsign|onQ|Engagis|Azure|Google|Microsoft|Amazon Signage|Fire TV|Android|Chrome|ChromeOS|BrightSign|Samsung|Tizen|LG|webOS|Philips|Sony|Panasonic|IAdea|Raspberry|Windows|Apple|iPad|Power BI|Tableau|Square|Lightspeed|Shopify|Vend|Canva|Dropbox|YouTube|Vimeo|ScreenCloud|Yodeck|Navori|Scala|Stratacache|Trade Desk|DV360|Xandr|Magnite|Vistar|Hivestack|Place Exchange|Walmart|Kroger|Tesco|Coles|Woolworths|Ampol|BP|Shell|7-Eleven|Circle K|IGA|Bunnings|Chemist Warehouse|Priceline|Westfield|Larkspur|Fernhollow|Corvane)\b/', $fall ), 'Fusion rules: no vendor other than Fusion Signage and PH, no screen or player maker, integration, client or prospect named' );
preg_match_all( '/\d[\d,.]*\d|\d/', $fall, $fnums );
foreach ( array_unique( $fnums[0] ) as $n ) {
	ok( in_array( rtrim( $n, '.,' ), array( '1', '15', '2', '2.6', '16', '2026', '21', '27001', '30' ), true ), 'Fusion rules: every figure is a sourced one: ' . $n );
}
ok( ! preg_match( '/<[a-z\/]/i', $fall ), 'Fusion rules: plain text only' );
/* FAQPage, twin, llms.txt, agent endpoint, robots.txt for the Fusion page */
$fld = json_decode( cmp_faq_ld_json( $F ), true );
ok( 'FAQPage' === $fld['@type'] && $fd['url'] . '#faq' === $fld['@id'] && 6 === count( $fld['mainEntity'] ), 'Fusion FAQPage: one node, six questions, the page\'s own @id' );
foreach ( $f['faq'] as $i => $qa ) {
	ok( $fld['mainEntity'][ $i ]['name'] === $qa[0] && $fld['mainEntity'][ $i ]['acceptedAnswer']['text'] === $qa[1], 'Fusion FAQPage: word for word: ' . $qa[0] );
}
$fmd = cmp_twin( '16 December 2026', $F, cmp_also( $F, array( CMP_SLUG, $O, $F ) ) );
ok( 0 === strpos( $fmd, '# ' . $f['h1'] . "\n" ) && false !== strpos( $fmd, 'Source: ' . $fd['url'] ) && false !== strpos( $fmd, 'Last updated: 16 December 2026' ), 'Fusion twin: H1, source, Last updated' );
foreach ( $f['rows'] as $r ) {
	ok( false !== strpos( $fmd, '| **' . $r['topic'] . '** | ' . $r['ph'] . ' | ' . $r['vs'] . cmp_md_links( $r ) . ' |' ), 'Fusion twin: table row: ' . $r['topic'] );
}
$fAfter = strpos( $fmd, $fd['note'] );
ok( false !== $fAfter && false !== strpos( substr( $fmd, $fAfter, 300 ), '[Try Free with AWS](' . CMP_TRIAL . ')' ) && 2 === substr_count( $fmd, '[Try Free with AWS](' ), 'Fusion twin: the CTA straight after the table and again at the end' );
ok( strpos( $fmd, '## When Personalisation Hub suits better' ) < strpos( $fmd, '## Side by side' ) && strpos( $fmd, '## Side by side' ) < strpos( $fmd, '## When Fusion Signage may suit better' ) && ! preg_match( '/Broadsign|onQ|Also compare/', $fmd ), 'Fusion twin: order, and no other vendor or Also compare line' );
foreach ( $f['faq'] as $qa ) {
	ok( false !== strpos( $fmd, '### ' . $qa[0] . "\n\n" . $qa[1] ), 'Fusion twin: FAQ: ' . $qa[0] );
}
ok( false === strpos( $fmd, 'ph-website/' ) && false === strpos( $fmd, 'cmp_' ), 'Fusion twin: no repo path or source note' );
ok( cmp_llms_filter( $llms, false, $F ) === $llms, 'llms.txt: Fusion not live, unchanged' );
$all3 = cmp_llms_filter( cmp_llms_filter( cmp_llms_filter( $llms, true ), true, $O ), true, $F );
ok( 1 === substr_count( $all3, '## Comparisons' ) && false !== strpos( $all3, '- [' . $f['h1'] . '](' . $fd['url'] . '?format=md): How Personalisation Hub and Fusion Signage compare' ), 'llms.txt: the Fusion page\'s own line in the one Comparisons section' );
ok( strpos( $all3, CMP_URL . '?format=md' ) < strpos( $all3, $od['url'] . '?format=md' ) && strpos( $all3, $od['url'] . '?format=md' ) < strpos( $all3, $fd['url'] . '?format=md' ) && strpos( $all3, $fd['url'] ) < strpos( $all3, '## Pricing and trial' ), 'llms.txt: Broadsign, onQ, then Fusion Signage, before Pricing and trial' );
ok( cmp_llms_filter( $all3, true, $F ) === $all3, 'llms.txt: the Fusion line added once' );
ok( null === cmp_agent_page( false, '', $F ), 'Fusion agent endpoint: nothing before the page is live' );
$fap = cmp_agent_page( true, '16 December 2026', $F, cmp_also( $F, array( CMP_SLUG, $O, $F ) ) );
ok( $fap && $fd['url'] === $fap['url'] && $fap['md'] === $fmd && $f['h1'] === $fap['title'], 'Fusion agent endpoint: the page and its twin once live' );
ok( array( '/fusion-signage-alternative/' ) === cmp_robots_allow( array(), true, $F ) && array() === cmp_robots_allow( array(), false, $F ), 'Fusion robots.txt: its path once, only when live' );
/* "Also compare": the Broadsign and onQ pages link to the Fusion page once it is live; the Fusion page links to no other vendor */
ok( array( 'onQ Digital' => $od['url'], 'Fusion Signage' => $fd['url'] ) === cmp_also( CMP_SLUG, array( CMP_SLUG, $O, $F ) ) && array( 'onQ Digital' => $od['url'] ) === cmp_also( CMP_SLUG, array( CMP_SLUG, $O ) ), 'also: Broadsign links to onQ and, once it is live, Fusion Signage' );
ok( array( 'Fusion Signage' => $fd['url'] ) === cmp_also( $O, array( CMP_SLUG, $O, $F ) ), 'also: the onQ page links to Fusion Signage once it is live, and never to Broadsign' );
ok( array() === cmp_also( $F, array( CMP_SLUG, $O, $F ) ), 'also: the Fusion page names no other vendor, so it links to no other comparison' );
$bmd3 = cmp_twin( '16 December 2026', CMP_SLUG, cmp_also( CMP_SLUG, array( CMP_SLUG, $O, $F ) ) );
ok( false !== strpos( $bmd3, 'Also compare: [onQ Digital](' . $od['url'] . '), [Fusion Signage](' . $fd['url'] . ")\n\nTry it: [Try Free with AWS]" ), 'also: the Broadsign twin says "Also compare: onQ Digital, Fusion Signage" before the closing CTA' );
$omd3 = cmp_twin( '16 December 2026', $O, cmp_also( $O, array( CMP_SLUG, $O, $F ) ) );
ok( false !== strpos( $omd3, 'Also compare: [Fusion Signage](' . $fd['url'] . ")\n\nTry it: [Try Free with AWS]" ) && $omd === str_replace( 'Also compare: [Fusion Signage](' . $fd['url'] . ")\n\n", '', $omd3 ), 'also: the onQ twin gains exactly "Also compare: Fusion Signage" before the closing CTA' );
ok( 1 === substr_count( $src, "'fusion-signage-alternative'" ) && false !== strpos( $src, "'checked' => CMP_FUSION_CHECKED" ), 'the Fusion page is registered once, with its checked date' );

/* ------------------------------------------------------------------ The Engagis page (16 Dec 2026, ticket reep4SA9HAgo7TDEqigX) */
$E  = 'engagis-alternative';
$e  = cmp_get( $E );
$ed = cmp_def( $E );
ok( cmp_content() === cmp_get() && cmp_onq_content() === cmp_get( $O ) && cmp_fusion_content() === cmp_get( $F ), 'registry: the Broadsign, onQ and Fusion Signage texts are unchanged by the Engagis page' );
ok( '/engagis-alternative/' === $ed['path'] && 'https://personalisationhub.com/engagis-alternative/' === $ed['url'] && 'https://engagis.com' === $ed['site'] && 'Engagis' === $ed['vendor'], 'Engagis: the page is /engagis-alternative/, facts from engagis.com' );
ok( 'Personalisation Hub vs Engagis for in-store retail media' === $e['h1'] && $e['h1'] === $e['title'], 'Engagis: H1 is the ticket\'s wording' );
ok( 3 === count( $e['opening'] ) && $e['opening'][0] === $o['opening'][0] && $e['opening'][1] === $o['opening'][1], 'Engagis opening: the two PH sentences used on the onQ page' );
ok( 'Engagis provides managed digital signage and audiovisual services on its own Impress Plus platform.' === $e['opening'][2] && ! empty( $e['opening_vs_src'] ), 'Engagis opening: then the ticket\'s one Engagis sentence, sourced' );
ok( 'When Personalisation Hub suits better' === $e['ph_suits_h2'] && count( $e['ph_suits'] ) >= 4 && count( $e['ph_suits'] ) <= 5, 'Engagis: "When Personalisation Hub suits better", 4 or 5 lines' );
foreach ( $e['ph_suits'] as $s ) {
	ok( ! empty( $s['ph_src'] ) && 0 === strpos( $s['text'], 'You want ' ) && false === stripos( $s['text'], 'Engagis' ), 'Engagis PH suits: PH source, starts "You want", says nothing about Engagis: ' . $s['text'] );
}
$eps = implode( ' ', array_column( $e['ph_suits'], 'text' ) );
foreach ( array( 'run your retail media network yourself, in your own cloud', 'self-service under your brand', 'programmatic demand alongside your direct deals', 'closed-loop measurement', 'keep the screens you already have and choose your own installer' ) as $w ) {
	ok( false !== strpos( $eps, $w ), 'Engagis PH suits: the ticket\'s line: ' . $w );
}
$eTopics = array( 'Security and hosting', 'Personalisation at the screen', 'Advertiser self-service', 'Programmatic demand', 'Sales attribution', 'White label', 'How the network is run', 'Platform', 'Hardware and installation', 'Pricing and billing', 'Free trial' );
ok( array_column( $e['rows'], 'topic' ) === $eTopics && count( $e['rows'] ) >= 9 && count( $e['rows'] ) <= 11, 'Engagis table: the ticket\'s rows, PH strengths first, 9 to 11' );
ok( array( 'Personalisation Hub', 'Engagis' ) === $e['cols'], 'Engagis table: the two columns' );
$eSrc = array( 'Impress Plus Digital Signage Software page', 'iso certified page', 'Media Management & Content Services page', 'In-Store Retail Media Screens guide', 'site navigation' );
$ENS  = 'Not stated on Engagis\'s site';
foreach ( $e['rows'] as $r ) {
	ok( ! empty( $r['vs_src'] ) && ! empty( $r['ph_src'] ) && '' !== $r['ph'], 'Engagis table: a source for both cells: ' . $r['topic'] );
	foreach ( $r['vs_src'] as $p ) {
		ok( in_array( $p, $eSrc, true ), 'Engagis table: an Engagis source is one of the ticket\'s engagis.com pages: ' . $r['topic'] . ' ' . $p );
	}
	if ( false !== stripos( $r['vs'], 'not stated' ) ) {
		ok( substr_count( strtolower( $r['vs'] ), 'not stated' ) === substr_count( $r['vs'], $ENS ), 'Engagis table: "Not stated on Engagis\'s site" spelled one way: ' . $r['topic'] );
	}
}
foreach ( array_merge( $e['opening_vs_src'], ...array_column( $e['suits'], 'vs_src' ) ) as $p ) {
	ok( in_array( $p, $eSrc, true ), 'Engagis: opening and "may suit better" sources are the ticket\'s pages: ' . $p );
}
/* Each Engagis cell is exactly the ticket's fact for its row (quoted as given), or "Not stated on Engagis's site." */
$eRow   = function ( $t ) use ( $e, $eTopics ) { return $e['rows'][ array_search( $t, $eTopics, true ) ]; };
$eFacts = array(
	'Personalisation at the screen' => array( '"Localised / personalised variants at scale" by location, state, division or offer eligibility, and "what\'s shown can change based on context", such as time of day and store location.', array( 'Media Management & Content Services page', 'In-Store Retail Media Screens guide' ) ),
	'Advertiser self-service'       => array( 'Not stated on Engagis\'s site.', null ),
	'Programmatic demand'           => array( 'Not stated on Engagis\'s site.', null ),
	'Sales attribution'             => array( 'Proof-of-play, campaign delivery, reach, frequency and network utilisation reporting. Closed-loop sales measurement: Not stated on Engagis\'s site.', array( 'Media Management & Content Services page' ) ),
	'Security and hosting'      => array( 'Engagis says it is ISO 27001 certified and that every Impress Plus plan includes hosting. Who owns the shopper data: Not stated on Engagis\'s site.', array( 'Impress Plus Digital Signage Software page', 'iso certified page' ) ),
	'White label'                   => array( 'Not stated on Engagis\'s site.', null ),
	'How the network is run'        => array( 'Engagis runs it as a managed service: "We act as your dedicated digital signage content team", with in-house content production and playback monitoring.', array( 'Media Management & Content Services page' ) ),
	'Platform'                      => array( 'Its own Impress Plus Digital Signage Platform.', array( 'Media Management & Content Services page' ) ),
	'Hardware and installation'     => array( 'Its site navigation lists LCD, LED, e-paper and touch screens or kiosks, implementation, rollout and support.', array( 'site navigation' ) ),
	'Pricing and billing'           => array( 'Not stated on Engagis\'s site.', null ),
	'Free trial'                    => array( 'Not stated on Engagis\'s site.', null ),
);
foreach ( $eFacts as $t => $fact ) {
	ok( $fact[0] === $eRow( $t )['vs'], 'Engagis fact, word for word as the ticket gives it: ' . $t );
	if ( $fact[1] ) {
		ok( $fact[1] === $eRow( $t )['vs_src'], 'Engagis fact: sourced to the page the ticket names: ' . $t );
	}
}
foreach ( array( 'Localised / personalised variants at scale', 'what\'s shown can change based on context', 'We act as your dedicated digital signage content team' ) as $q ) {
	ok( false !== strpos( implode( ' ', array_column( $e['rows'], 'vs' ) ), '"' . $q . '"' ), 'Engagis: the ticket\'s quotation kept in quotes: ' . $q );
}
/* PH cells reuse the verified wording of /broadsign-alternative/ and /onq-digital-alternative/ */
$ePhSame = array( 'Personalisation at the screen' => $row( 'Personalisation at the screen' )['ph'], 'Advertiser self-service' => $row( 'Advertiser self-service' )['ph'], 'Programmatic demand' => $row( 'How DSPs connect' )['ph'], 'Sales attribution' => $row( 'Sales attribution' )['ph'], 'Security and hosting' => $oRow( 'Security and hosting' )['ph'], 'White label' => $row( 'White label' )['ph'], 'Hardware and installation' => $oRow( 'Hardware and installation' )['ph'], 'Pricing and billing' => $row( 'Pricing and billing' )['ph'], 'Free trial' => $row( 'Free trial' )['ph'] );
foreach ( $ePhSame as $t => $ph ) {
	ok( $ph === $eRow( $t )['ph'], 'Engagis: PH cell is verified wording from the Broadsign or onQ page: ' . $t );
}
/* The two PH cells with no row to reuse are built only from verified sentences */
ok( 'Personalisation Hub lets a retailer run its own retail media network, white-labelled under its own brand and self-hosted in its own AWS account.' === cmp_content()['opening'][0] && 0 === strpos( $row( 'Approvals' )['ph'], 'Nothing plays until the retailer approves it.' ) && 'The retailer runs its own retail media network, white-labelled under its own brand and self-hosted in its own AWS account. Nothing plays until the retailer approves it.' === $eRow( 'How the network is run' )['ph'], 'Engagis: "How the network is run" PH cell is the Broadsign page\'s first sentence and the first sentence of its Approvals cell' );
$plat = $eRow( 'Platform' )['ph'];
ok( false !== strpos( $row( 'Security and hosting' )['ph'], 'Self-hosted in the retailer\'s own AWS account (VPC)' ) && false !== stripos( $plat, 'self-hosted in the retailer\'s own AWS account (VPC)' ) && false !== strpos( cmp_content()['ph_suits'][4]['text'], 'your own campaigns and paid media on one platform, together with store sites, queue management and appointment booking' ) && false !== strpos( $plat, 'your own campaigns and paid media on one platform, together with store sites, queue management and appointment booking' ), 'Engagis: "Platform" PH cell is the Hosting cell and the store sites line of the Broadsign page' );
ok( false !== strpos( $eRow( 'Pricing and billing' )['ph'], 'AWS Marketplace listing' ) && false !== strpos( $eRow( 'Pricing and billing' )['ph'], 'AWS bill' ) && false !== strpos( $eRow( 'Free trial' )['ph'], 'AWS Marketplace' ), 'Engagis: PH prices on the AWS Marketplace listing, billed through the AWS bill; free trial through AWS' );
ok( 'When Engagis may suit better' === $e['suits_h2'] && count( $e['suits'] ) >= 2 && count( $e['suits'] ) <= 3, 'Engagis: "When Engagis may suit better", 2 or 3 lines' );
$esu = implode( ' ', array_column( $e['suits'], 'text' ) );
ok( false !== strpos( $esu, 'fully managed service, including content production and playback monitoring' ) && false !== strpos( $esu, 'one supplier for hardware, installation and ongoing support' ), 'Engagis suits: the ticket\'s two fair lines' );
$eq = array( 'What is the difference between Personalisation Hub and Engagis?', 'Is there an alternative to Engagis for retail media?', 'Should a retailer run its retail media network in-house or through a managed service?', 'Can I keep my existing screens?', 'Does Personalisation Hub include sales attribution?', 'Which is better for a retailer launching its own retail media network?' );
ok( array_column( $e['faq'], 0 ) === $eq, 'Engagis FAQ: the ticket\'s six questions, as buyers search' );
foreach ( $e['faq'] as $qa ) {
	ok( preg_match( '/^(.+?[.:])(\s|$)/', $qa[1], $first ) && str_word_count( $first[1] ) <= 40, 'Engagis FAQ: the first sentence answers on its own: ' . $qa[0] );
	if ( preg_match( '/^(Can|Do|Does|Is|Are)\b/', $qa[0] ) ) {
		ok( 1 === preg_match( '/^(Yes|No)\.\s/', $qa[1] ), 'Engagis FAQ: a yes/no question is answered Yes. or No. first: ' . $qa[0] );
	}
	$w = str_word_count( $qa[1] );
	ok( $w >= 35 && $w <= 80, "Engagis FAQ: answer is 35 to 80 words ($w): " . $qa[0] );
	ok( 0 === strpos( $qa[0], 'What is the difference' ) || ! empty( $e['faq_src'][ $qa[0] ] ), 'Engagis FAQ: a PH source for the answer: ' . $qa[0] );
}
ok( false !== strpos( $e['faq'][0][1], $e['opening'][2] ), 'Engagis FAQ: the difference answer describes Engagis in the opening\'s words' );
$elast = $e['faq'][5][1];
ok( false !== strpos( $elast, 'media revenue comes first' ) && strpos( $elast, 'sell slots' ) < strpos( $elast, 'incremental sales' ), 'Engagis: media revenue leads, the joint incremental sales second' );
ok( false !== strpos( $e['faq'][4][1], 'Beyond media revenue' ), 'Engagis: the joint opportunity in the sales attribution answer' );
ok( array( 'Try Free with AWS', CMP_TRIAL ) === $e['cta'], 'Engagis CTA: Try Free with AWS' );
/* Every word the Engagis page shows */
$ev = array( $e['title'], $e['meta'], $e['h1'], $e['ph_suits_h2'], $e['table_h2'], $e['suits_h2'], $e['faq_h2'], $e['cta'][0], $e['llms'], $ed['note'] );
$ev = array_merge( $ev, $e['opening'], array_column( $e['ph_suits'], 'text' ), $e['cols'], array_column( $e['rows'], 'topic' ), array_column( $e['rows'], 'ph' ), array_column( $e['rows'], 'vs' ), array_column( $e['suits'], 'text' ) );
foreach ( $e['faq'] as $qa ) {
	$ev[] = $qa[0];
	$ev[] = $qa[1];
}
$eall    = implode( "\n", $ev );
$ephOnly = implode( "\n", array_merge( array( $e['opening'][0], $e['opening'][1] ), array_column( $e['ph_suits'], 'text' ), array_column( $e['rows'], 'ph' ), array_column( $e['faq'], 1 ) ) );
ok( 'Engagis facts checked 16 December 2026 on engagis.com. The security and hosting statement is from the pages linked beside it.' === $ed['note'], 'Engagis: "Engagis facts checked 16 December 2026 on engagis.com." under the table' );
ok( false === stripos( $eall, 'personaliz' ), 'Engagis rules: personalisation spelled with an S' );
ok( ! preg_match( '/\b(Sydney|Australia|Australian|Melbourne|AUD)\b/', $eall ), 'Engagis rules: no Sydney or Australia anywhere on the page' );
ok( ! preg_match( '/\bthe only\b|\bonly platform\b/i', $eall ), 'Engagis rules: never "the only platform"' );
ok( ! preg_match( '/alongside Engagis|interoperab|compatible with|with Engagis|on top of Engagis|Engagis (partner|integration)|integrat\w* (with|into) (Engagis|Personalisation Hub)|partner(s|ship)? with/i', $eall ), 'Engagis rules: nothing suggests PH works with or integrates with Engagis' );
ok( ! preg_match( '/\b(outdated|legacy|clunky|old-fashioned|expensive|costly|lacks?|lacking|limited|poor|weak|worse|inferior|struggles?|fails?|better than|unlike Engagis|locked[- ]in|lock-in)\b/i', $eall ), 'Engagis rules: no disparaging wording' );
ok( ! preg_match( '/\b(Broadsign|onQ|Fusion|Azure|Google|Microsoft|Amazon Signage|Fire TV|Android|Chrome|ChromeOS|BrightSign|Samsung|Tizen|LG|webOS|Philips|Sony|Panasonic|IAdea|Raspberry|Windows|Apple|iPad|Power BI|Tableau|ScreenCloud|Yodeck|Navori|Scala|Stratacache|Trade Desk|DV360|Xandr|Magnite|Vistar|Hivestack|Place Exchange|Walmart|Kroger|Tesco|Coles|Woolworths|Ampol|BP|Shell|7-Eleven|Circle K|IGA|Bunnings|Chemist Warehouse|Priceline|Westfield|Larkspur|Fernhollow|Corvane)\b/', $eall ), 'Engagis rules: no vendor other than Engagis and PH, no screen or player maker, client or prospect named' );
ok( 4 === substr_count( $eall, 'Impress Plus' ), 'Engagis: "Impress Plus" only as Engagis\'s own platform name (opening, Security and hosting row, difference answer, Platform row)' );
preg_match_all( '/\d[\d,.]*\d|\d/', $eall, $enums );
foreach ( array_unique( $enums[0] ) as $n ) {
	ok( in_array( rtrim( $n, '.,' ), array( '1', '15', '2.6', '16', '2026', '27001', '30' ), true ), 'Engagis rules: every figure is a sourced one: ' . $n );
}
ok( ! preg_match( '/<[a-z\/]/i', $eall ), 'Engagis rules: plain text only' );
/* FAQPage, twin, llms.txt, agent endpoint, robots.txt for the Engagis page */
$eld = json_decode( cmp_faq_ld_json( $E ), true );
ok( 'FAQPage' === $eld['@type'] && $ed['url'] . '#faq' === $eld['@id'] && 6 === count( $eld['mainEntity'] ), 'Engagis FAQPage: one node, six questions, the page\'s own @id' );
foreach ( $e['faq'] as $i => $qa ) {
	ok( $eld['mainEntity'][ $i ]['name'] === $qa[0] && $eld['mainEntity'][ $i ]['acceptedAnswer']['text'] === $qa[1], 'Engagis FAQPage: word for word: ' . $qa[0] );
}
$all4 = array( CMP_SLUG, $O, $F, $E );
$emd  = cmp_twin( '16 December 2026', $E, cmp_also( $E, $all4 ) );
ok( 0 === strpos( $emd, '# ' . $e['h1'] . "\n" ) && false !== strpos( $emd, 'Source: ' . $ed['url'] ) && false !== strpos( $emd, 'Last updated: 16 December 2026' ), 'Engagis twin: H1, source, Last updated' );
foreach ( $e['rows'] as $r ) {
	ok( false !== strpos( $emd, '| **' . $r['topic'] . '** | ' . $r['ph'] . ' | ' . $r['vs'] . cmp_md_links( $r ) . ' |' ), 'Engagis twin: table row: ' . $r['topic'] );
}
$eAfter = strpos( $emd, $ed['note'] );
ok( false !== $eAfter && false !== strpos( substr( $emd, $eAfter, 300 ), '[Try Free with AWS](' . CMP_TRIAL . ')' ) && 2 === substr_count( $emd, '[Try Free with AWS](' ), 'Engagis twin: the CTA straight after the table and again at the end' );
ok( strpos( $emd, '## When Personalisation Hub suits better' ) < strpos( $emd, '## Side by side' ) && strpos( $emd, '## Side by side' ) < strpos( $emd, '## When Engagis may suit better' ) && ! preg_match( '/Broadsign|onQ|Fusion|Also compare/', $emd ), 'Engagis twin: order, and no other vendor or Also compare line' );
foreach ( $e['faq'] as $qa ) {
	ok( false !== strpos( $emd, '### ' . $qa[0] . "\n\n" . $qa[1] ), 'Engagis twin: FAQ: ' . $qa[0] );
}
ok( false === strpos( $emd, 'ph-website/' ) && false === strpos( $emd, 'cmp_' ) && false === strpos( $emd, 'Media Management & Content Services page' ), 'Engagis twin: no repo path or source note' );
ok( cmp_llms_filter( $llms, false, $E ) === $llms, 'llms.txt: Engagis not live, unchanged' );
$all4l = cmp_llms_filter( cmp_llms_filter( cmp_llms_filter( cmp_llms_filter( $llms, true ), true, $O ), true, $F ), true, $E );
ok( 1 === substr_count( $all4l, '## Comparisons' ) && false !== strpos( $all4l, '- [' . $e['h1'] . '](' . $ed['url'] . '?format=md): How Personalisation Hub and Engagis compare' ), 'llms.txt: the Engagis page\'s own line in the one Comparisons section' );
ok( strpos( $all4l, $fd['url'] . '?format=md' ) < strpos( $all4l, $ed['url'] . '?format=md' ) && strpos( $all4l, $ed['url'] ) < strpos( $all4l, '## Pricing and trial' ), 'llms.txt: Broadsign, onQ, Fusion Signage, then Engagis, before Pricing and trial' );
ok( cmp_llms_filter( $all4l, true, $E ) === $all4l, 'llms.txt: the Engagis line added once' );
$only = cmp_llms_filter( cmp_llms_filter( $llms, true ), true, $E );
ok( false !== strpos( $only, $ed['url'] . '?format=md' ) && 1 === substr_count( $only, '## Comparisons' ), 'llms.txt: the Engagis line also lands when Fusion Signage is not live' );
ok( null === cmp_agent_page( false, '', $E ), 'Engagis agent endpoint: nothing before the page is live' );
$eap = cmp_agent_page( true, '16 December 2026', $E, cmp_also( $E, $all4 ) );
ok( $eap && $ed['url'] === $eap['url'] && $eap['md'] === $emd && $e['h1'] === $eap['title'], 'Engagis agent endpoint: the page and its twin once live' );
ok( array( '/engagis-alternative/' ) === cmp_robots_allow( array(), true, $E ) && array() === cmp_robots_allow( array(), false, $E ), 'Engagis robots.txt: its path once, only when live' );
/* "Also compare": the Broadsign and onQ pages link to the Engagis page (last) once it is live; the Engagis page links to no other vendor */
ok( array( 'onQ Digital' => $od['url'], 'Fusion Signage' => $fd['url'], 'Engagis' => $ed['url'] ) === cmp_also( CMP_SLUG, $all4 ) && array( 'onQ Digital' => $od['url'], 'Engagis' => $ed['url'] ) === cmp_also( CMP_SLUG, array( CMP_SLUG, $O, $E ) ), 'also: Broadsign links to Engagis last, once it is live' );
ok( array( 'Fusion Signage' => $fd['url'], 'Engagis' => $ed['url'] ) === cmp_also( $O, $all4 ) && array( 'Engagis' => $ed['url'] ) === cmp_also( $O, array( CMP_SLUG, $O, $E ) ), 'also: the onQ page links to Engagis once it is live, and never to Broadsign' );
ok( array() === cmp_also( $E, $all4 ) && array() === cmp_also( $F, $all4 ), 'also: the Engagis and Fusion Signage pages link to no other comparison' );
$bmd4 = cmp_twin( '16 December 2026', CMP_SLUG, cmp_also( CMP_SLUG, $all4 ) );
ok( false !== strpos( $bmd4, 'Also compare: [onQ Digital](' . $od['url'] . '), [Fusion Signage](' . $fd['url'] . '), [Engagis](' . $ed['url'] . ")\n\nTry it: [Try Free with AWS]" ), 'also: the Broadsign twin says "Also compare: onQ Digital, Fusion Signage, Engagis" before the closing CTA' );
$omd4 = cmp_twin( '16 December 2026', $O, cmp_also( $O, $all4 ) );
ok( false !== strpos( $omd4, 'Also compare: [Fusion Signage](' . $fd['url'] . '), [Engagis](' . $ed['url'] . ")\n\nTry it: [Try Free with AWS]" ) && $omd === str_replace( 'Also compare: [Fusion Signage](' . $fd['url'] . '), [Engagis](' . $ed['url'] . ")\n\n", '', $omd4 ), 'also: the onQ twin says "Also compare: Fusion Signage, Engagis" before the closing CTA' );
ok( 1 === substr_count( $src, "'engagis-alternative'" ) && false !== strpos( $src, "'checked' => CMP_ENG_CHECKED" ), 'the Engagis page is registered once, with its checked date' );

/* ------------------------------------------------------------------ The guide page (16 Dec 2026, ticket aAOJ3ZVetVScGaBOIcks) */
$g    = cmp_guide_content();
$gall = json_encode( $g, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) . cmp_guide_twin() . cmp_guide_faq_ld_json() . cmp_guide_llms_filter( "## Comparisons\n\n", true );
ok( 'best-retail-media-platforms' === CMP_GUIDE_SLUG && '/best-retail-media-platforms/' === CMP_GUIDE_PATH && 'https://personalisationhub.com/best-retail-media-platforms/' === CMP_GUIDE_URL, 'guide: the slug /best-retail-media-platforms/ (no year in it)' );
ok( 'Best in-store retail media platforms and CMS in 2027' === $g['h1'] && $g['h1'] === $g['title'], 'guide: H1 and title "Best in-store retail media platforms and CMS in 2027"' );
ok( 'Best Retail Media Platforms and CMS for 2027' === $g['seo_title'] && strlen( $g['meta'] ) <= 230, 'guide: SEO title along the lines of the ticket; a meta description' );
ok( false === strpos( $gall, '2026' ), 'guide: no "2026" anywhere: text, SEO fields, twin, FAQPage and llms.txt line' );
ok( '1 January 2027' === $g['updated'] && false !== strpos( cmp_guide_twin(), "Last updated: 1 January 2027\n" ), 'guide: Last updated 1 January 2027, in the twin too' );
ok( '2027-01-01 00:01:00' === CMP_GUIDE_LIVE_AT && 'Australia/Sydney' === CMP_GUIDE_TZ, 'guide: goes live 12:01am 1 January 2027, Sydney time' );
ok( 2 === count( $g['answer'] ), 'guide: a two-sentence answer first' );
foreach ( array( 'sell your screen inventory to brands', 'advertiser self-service', 'programmatic demand', 'personalisation at the screen', 'closed-loop measurement', 'your own cloud', 'screens you already have' ) as $w ) {
	ok( false !== strpos( $g['answer'][0], $w ), 'guide answer: what to look for: ' . $w );
}
ok( false !== strpos( $g['answer'][1], 'compares five options' ) && 0 === strpos( substr( $g['answer'][1], strpos( $g['answer'][1], ': ' ) + 2 ), 'Personalisation Hub' ), 'guide answer: compares five options, Personalisation Hub first' );
$gOrder = array( 'Personalisation Hub', 'Broadsign', 'onQ Digital', 'Engagis', 'Fusion Signage' );
ok( array_column( $g['rows'], 'option' ) === $gOrder && array_column( $g['options'], 'name' ) === $gOrder, 'guide: table rows and option sections: PH first, then Broadsign, onQ Digital, Engagis, Fusion Signage' );
ok( count( $g['cols'] ) >= 6 && count( $g['cols'] ) <= 7, 'guide table: 6 or 7 criteria columns' );
ok( array( 'Sell screen inventory to brands', 'Advertiser self-service', 'Programmatic demand', 'Personalisation at the screen', 'Closed-loop sales measurement', 'Data in your own cloud' ) === $g['cols'], 'guide table: the six criteria (advisor: "works with existing screens" left out, the Broadsign page has no row for it)' );
$gstop = array( 'yes', 'its', 'site', 'not', 'stated', 'on', 'a', 'the', 'with', 'by', 'and', 'or' );
$gwords = function ( $t ) {
	preg_match_all( "/[a-z0-9][a-z0-9.\\-]*[a-z0-9]|[a-z0-9]/", str_replace( "'s", '', strtolower( $t ) ), $m );
	return $m[0];
};
foreach ( $g['rows'] as $r ) {
	ok( count( $r['cells'] ) === count( $g['cols'] ), 'guide table: a cell per column: ' . $r['option'] );
	foreach ( $r['cells'] as $i => $cell ) {
		$srcText = cmp_guide_source_text( $cell['from'] );
		$label   = $r['option'] . ' / ' . $g['cols'][ $i ];
		ok( strlen( $cell['text'] ) <= 100, 'guide table: a short answer: ' . $label );
		if ( 'Not covered on its comparison page' === $cell['text'] ) {
			ok( '' === $cell['from'][1] && 'Engagis' === $r['option'], 'guide table: "Not covered" only where the page has no row (Engagis, selling inventory): ' . $label );
			continue;
		}
		ok( '' !== $srcText, 'guide table: the cell names a row of its comparison page: ' . $label );
		$isPh = 'Personalisation Hub' === $r['option'];
		ok( ( $isPh ? 'ph' : 'vs' ) === $cell['from'][2] && ( $isPh || cmp_def( $cell['from'][0] )['vendor'] === $r['option'] ), 'guide table: a competitor cell comes from that competitor\'s own page: ' . $label );
		$missing = array_diff( $gwords( $cell['text'] ), $gwords( $srcText ), $gstop );
		ok( array() === array_values( $missing ), 'guide table: worded as its comparison page (every word in the source cell): ' . $label . ' ' . implode( ',', $missing ) );
		if ( false !== strpos( $cell['text'], 'Not stated' ) ) {
			ok( false !== strpos( $srcText, 'Not stated' ) && false !== strpos( $cell['text'], 'Not stated on its site' ), 'guide table: "Not stated on its site" only where its page says Not stated: ' . $label );
		}
	}
}
$gb = cmp_content();
$go = cmp_onq_content();
$ge = cmp_engagis_content();
$gf = cmp_fusion_content();
ok( $g['options'][0]['what'] === $go['opening'][0] . ' ' . sec_claim() . ' ' . sec_mirror() && $g['options'][1]['what'] === $gb['opening'][2] && $g['options'][2]['what'] === $go['opening'][2] && $g['options'][3]['what'] === $ge['opening'][2] && $g['options'][4]['what'] === $gf['opening'][2], 'guide options: Personalisation Hub\'s adds the shared security point; each "what it is" sentence is its comparison page\'s own, word for word' );
foreach ( $g['options'] as $o ) {
	ok( '' !== $o['best_for'] && 1 === preg_match_all( '/[.!?](\s|$)/', $o['best_for'] ), 'guide options: "Best for" in one line: ' . $o['name'] );
}
ok( array( array( 'Retail media with Personalisation Hub', '/industries/retail-media/' ), array( 'Try Free with AWS', CMP_TRIAL ) ) === $g['options'][0]['links'], 'guide options: PH links to the retail media page and Try Free with AWS' );
foreach ( array( 1 => CMP_PATH, 2 => CMP_ONQ_PATH, 3 => CMP_ENG_PATH, 4 => CMP_FUSION_PATH ) as $i => $path ) {
	ok( $path === $g['options'][ $i ]['links'][0][1] && 1 === count( $g['options'][ $i ]['links'] ), 'guide options: links to its full comparison page: ' . $g['options'][ $i ]['name'] );
}
$bsSuit = strtolower( $gb['suits'][0]['text'] . ' ' . $gb['suits'][2]['text'] );
ok( false !== strpos( $bsSuit, 'already uses broadsign' ) && false !== strpos( $bsSuit, 'static and digital out-of-home across many venue types, not only your own stores' ), 'guide options: Broadsign\'s "Best for" is its page\'s "may suit better" lines' );
ok( false !== strpos( $go['suits'][0]['text'], 'one supplier for screens, fabrication, installation and field support' ) && false !== strpos( $g['options'][2]['best_for'], 'one supplier for screens, fabrication, installation and field support' ), 'guide options: onQ\'s "Best for" from its page' );
ok( false !== strpos( $ge['suits'][0]['text'], 'a fully managed service, including content production and playback monitoring' ) && false !== strpos( $g['options'][3]['best_for'], 'a fully managed service, including content production and playback monitoring' ), 'guide options: Engagis\'s "Best for" from its page' );
ok( false !== strpos( $gf['suits'][0]['text'], 'schedule your own store content, with no advertising sales' ) && false !== strpos( $g['options'][4]['best_for'], 'schedule its own store content, with no advertising sales' ), 'guide options: Fusion Signage\'s "Best for" from its page' );
ok( 'How we compared them' === $g['method_h2'] && 4 === count( $g['method_links'] ) && false === strpos( implode( ' ', $g['method'] ), 'December' ), 'guide: "How we compared them" links each comparison page and prints no check date' );
ok( 'Retail media platform or digital signage CMS?' === $g['cms_h2'] && false !== strpos( $g['cms'][0], 'schedules content' ) && false !== strpos( $g['cms'][0], 'sells your screen inventory to advertisers and measures' ), 'guide: the CMS section: a CMS schedules, a retail media platform also sells and measures' );
foreach ( array( $gf['opening'][2], $ge['opening'][2] ) as $s ) {
	ok( false !== strpos( $g['cms'][1], rtrim( substr( $s, strpos( $s, ' is ' ) !== false ? strpos( $s, ' is ' ) + 4 : strpos( $s, ' provides ' ) + 10 ), '.' ) ), 'guide CMS section: says what it is in its page\'s words: ' . $s );
}
ok( count( $g['faq'] ) >= 5 && count( $g['faq'] ) <= 6, 'guide: 5 or 6 questions' );
foreach ( array( 'What is the best retail media platform for in-store screens in 2027?', 'What is the best retail media CMS?', 'What should a retailer look for in a retail media platform?', 'Can I run retail media on my existing screens?', 'Do I need a managed service to run an in-store retail media network?' ) as $q ) {
	ok( in_array( $q, array_column( $g['faq'], 0 ), true ), 'guide FAQ: the ticket\'s question: ' . $q );
}
foreach ( $g['faq'] as $qa ) {
	ok( isset( $g['faq_src'][ $qa[0] ] ), 'guide FAQ: a PH source for every answer: ' . $qa[0] );
}
ok( $g['faq'][3][1] === $go['faq'][2][1], 'guide FAQ: the existing screens answer is the onQ page\'s, word for word' );
$f1 = $g['faq'][0][1];
ok( strpos( $f1, 'self-service' ) < strpos( $f1, 'incremental sales' ) && false !== strpos( $f1, 'media revenue comes first' ), 'guide: retail media revenue first, the joint incremental sales opportunity second' );
ok( array( 'Try Free with AWS', CMP_TRIAL ) === $g['cta'], 'guide: the CTA is Try Free with AWS' );
/* naming and wording rules */
$gtext = json_encode( array( $g['h1'], $g['meta'], $g['answer'], $g['method'], $g['method_links'], $g['cols'], $g['rows'], $g['table_note'], $g['options'], $g['cms'], $g['faq'], $g['llms'] ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
foreach ( array( 'Criteo', 'CitrusAd', 'PromoteIQ', 'Vistar', 'Koddi', 'Amazon Ads', 'Google', 'The Trade Desk', 'Hivestack', 'Place Exchange', 'VIOOH', 'Magnite', 'Xandr', 'Yahoo', 'Coles', 'Woolworths', 'Sydney', 'Melbourne', 'Australia', 'personaliz', 'the only platform' ) as $bad ) {
	ok( false === stripos( $gtext, $bad ), 'guide: does not name or say: ' . $bad );
}
ok( 1 !== preg_match( '/\b(with|alongside|integrates? with|works with|partner\w*)\s+Broadsign\b/i', $gtext ), 'guide: never presents Personalisation Hub as working alongside Broadsign' );
/* the FAQPage and the twin */
$gld = cmp_guide_faq_ld();
ok( 'FAQPage' === $gld['@type'] && CMP_GUIDE_URL === $gld['url'] && count( $gld['mainEntity'] ) === count( $g['faq'] ), 'guide FAQPage: one Question per visible question' );
foreach ( $g['faq'] as $i => $qa ) {
	ok( $qa[0] === $gld['mainEntity'][ $i ]['name'] && $qa[1] === $gld['mainEntity'][ $i ]['acceptedAnswer']['text'], 'guide FAQPage: equal to the visible FAQ, word for word: ' . $qa[0] );
}
$gmd = cmp_guide_twin();
ok( 0 === strpos( $gmd, '# ' . $g['h1'] . "\n" ) && false !== strpos( $gmd, implode( ' ', $g['answer'] ) ) && false !== strpos( $gmd, '| **Personalisation Hub** | ' ) && false !== strpos( $gmd, "## Questions\n\n### " . $g['faq'][0][0] ), 'guide twin: H1, answer, table and questions in page order' );
foreach ( $g['options'] as $o ) {
	ok( false !== strpos( $gmd, '### ' . $o['name'] . "\n\n" . $o['what'] ), 'guide twin: the section for ' . $o['name'] );
}
ok( false !== strpos( $gmd, '[Personalisation Hub vs Engagis](https://personalisationhub.com/engagis-alternative/)' ) && 2 <= substr_count( $gmd, '[Try Free with AWS](' ), 'guide twin: links to the comparison pages; Try Free with AWS after the table and at the end' );
/* gated on the page being live */
$llmsIn = "# Personalisation Hub\n\n## Comparisons\n\n- [A](https://personalisationhub.com/broadsign-alternative/?format=md): a\n\n## Pricing and trial\n\n- x\n";
ok( $llmsIn === cmp_guide_llms_filter( $llmsIn, false ), 'guide llms.txt: nothing while the guide is not live' );
$llmsOut = cmp_guide_llms_filter( $llmsIn, true );
ok( false !== strpos( $llmsOut, "## Comparisons\n\n- [Best in-store retail media platforms and CMS in 2027](" . CMP_GUIDE_URL . "?format=md): The best in-store" ) && false !== strpos( $llmsOut, "?format=md): The best in-store retail media platforms and CMS compared: " ), 'guide llms.txt: once live, first in "## Comparisons" (no Guides section)' );
ok( $llmsOut === cmp_guide_llms_filter( $llmsOut, true ), 'guide llms.txt: added once' );
$noCmp = "# PH\n\n## Pricing and trial\n\n- x\n";
ok( 0 < strpos( cmp_guide_llms_filter( $noCmp, true ), "## Comparisons\n\n- [Best in-store" ) && strpos( cmp_guide_llms_filter( $noCmp, true ), '## Comparisons' ) < strpos( cmp_guide_llms_filter( $noCmp, true ), '## Pricing and trial' ), 'guide llms.txt: makes the Comparisons section before Pricing and trial when there is none' );
ok( null === cmp_guide_agent_page( false ) && CMP_GUIDE_URL === cmp_guide_agent_page( true )['url'] && $gmd === cmp_guide_agent_page( true )['md'], 'guide agent endpoint: only once live, with the twin' );
ok( array() === cmp_guide_robots_allow( array(), false ) && array( CMP_GUIDE_PATH ) === cmp_guide_robots_allow( array(), true ) && array( CMP_GUIDE_PATH ) === cmp_guide_robots_allow( array( CMP_GUIDE_PATH ), true ), 'guide robots.txt: its path once, only when live' );
/* the link from the retail media page and the comparison pages */
$mountV3 = '<div class="elementor-widget"><div id="ph-rmp-guide-link"></div><style>x</style></div><div id="other"></div>';
ok( $mountV3 === cmp_guide_mount( $mountV3, false ), 'guide link: the mount stays empty until the guide is live' );
$filled = cmp_guide_mount( $mountV3, true );
ok( false !== strpos( $filled, '<div id="ph-rmp-guide-link"><p class="ph-cmp-also ph-rmp-guide-link" style="margin:0"><a href="/best-retail-media-platforms/" style="text-transform:none">See all retail media platforms compared</a></p></div>' ), 'guide link: once live, "See all retail media platforms compared" inside the mount' );
ok( $filled === cmp_guide_mount( $filled, true ), 'guide link: filled once, a second render adds nothing' );
$atomic = '<div class="e-flexbox e-b7d0f001-0001" id="ph-rmp-guide-link" data-id="b7d0f001"></div>';
ok( false !== strpos( cmp_guide_mount( $atomic, true ), 'data-id="b7d0f001"><p class="ph-cmp-also ph-rmp-guide-link"' ), 'guide link: fills an atomic flexbox mount too' );
ok( '<p>no mount</p>' === cmp_guide_mount( '<p>no mount</p>', true ), 'guide link: a page with no mount is unchanged' );
$bsmd = cmp_twin( '16 December 2026', CMP_SLUG, cmp_also( CMP_SLUG, $all4 ) );
$bsmdG = cmp_twin( '16 December 2026', CMP_SLUG, cmp_also( CMP_SLUG, $all4 ), true );
ok( $bsmd === $bmd4 && false === strpos( $bsmd, CMP_GUIDE_LINK_TEXT ), 'guide link: the comparison twins are unchanged before the guide is live' );
ok( false !== strpos( $bsmdG, ")\n\n[See all retail media platforms compared](" . CMP_GUIDE_URL . ")\n\nTry it: [Try Free with AWS]" ) && $bsmd === str_replace( '[See all retail media platforms compared](' . CMP_GUIDE_URL . ")\n\n", '', $bsmdG ), 'guide link: once live, each comparison twin says "See all retail media platforms compared" after "Also compare"' );
ok( false !== strpos( cmp_agent_page( true, '', CMP_FUSION_SLUG, array(), true )['md'], CMP_GUIDE_LINK_TEXT ), 'guide link: the agent endpoint copy of a comparison page carries it too' );
/* the publish date becomes the modified date (no 2026 lastmod) */
$gp = (object) array( 'post_type' => 'page', 'post_name' => 'best-retail-media-platforms', 'post_parent' => 0, 'post_date' => '2027-01-01 00:01:00', 'post_date_gmt' => '2026-12-31 13:01:00' );
ok( array( 'post_modified' => '2027-01-01 00:01:00', 'post_modified_gmt' => '2026-12-31 13:01:00' ) === cmp_guide_publish_fix( 'publish', 'future', $gp ), 'guide: on its scheduled publish, modified = published' );
ok( null === cmp_guide_publish_fix( 'future', 'draft', $gp ) && null === cmp_guide_publish_fix( 'publish', 'publish', $gp ) && null === cmp_guide_publish_fix( 'publish', 'future', (object) array_merge( (array) $gp, array( 'post_name' => 'other' ) ) ), 'guide: no other status change or page is touched' );
ok( false !== strpos( $src, "add_filter( 'elementor/frontend/the_content'" ) && false !== strpos( $src, 'cmp_guide_live() || $preview' ) && false !== strpos( $src, "current_user_can( 'edit_pages' )" ), 'guide link: filled on Elementor pages only when live, or in a signed-in preview' );
ok( false === strpos( $src, 'wp_insert_post' ) && false === strpos( $src, 'wp_update_post' ), 'guide: the snippet never writes a post' );

fwrite( STDOUT, $fails ? "comparison: $fails of $count checks FAILED\n" : "comparison: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
