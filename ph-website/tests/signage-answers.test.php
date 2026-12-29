<?php
/**
 * php ph-website/tests/signage-answers.test.php : the retail digital signage answers on /digital-signage/ (snippet 10063,
 * signage-answers.php; ticket T39NSNVCakiai4z6cL8I). Every target question has a section, answers are 40 to 60 words, every statement
 * has a source, a cell about another vendor has that vendor's own page and a check date and says only what comparison.php already
 * records, the only prices are the page's own two and always together, the copy rules, the links, the llms.txt line only when the page
 * carries the sections, and the tables in the page's markdown twin. Own process, no WordPress, no network.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_SA_TEST', 1 );
define( 'PH_CMP_TEST', 1 );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/comparison.php';
require $dir . '/signage-answers.php';
require dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/lib.php';

$all  = sa_content();
$help = sa_help();

/* One section per target question, in the bands the page has */
$targets = array_merge( ...array_column( $all, 'targets' ) );
foreach ( array( '01', '02', '05' ) as $n ) {
	ok( in_array( 'retail-digital-signage-' . $n, $targets, true ), "a section targets retail-digital-signage-$n" );
}
ok( ! array_intersect( array( 'retail-digital-signage-03', 'retail-digital-signage-04' ), $targets ), 'supermarkets (03) and convenience stores (04) are answered on their industry pages (ticket PxgoOzIQBmniZYthvrew)' );
ok( SA_BANDS === array_values( array_unique( array_column( $all, 'band' ) ) ), 'the sections fill the four bands, in order, the security section first' );
ok( 5 === count( array_unique( array_column( $all, 'question' ) ) ), 'five different questions' );
ok( array( 'ph-ds-formats' ) === array_keys( SA_GONE ) && ! array_intersect( array_merge( ...array_values( SA_GONE ) ), array_column( $all, 'question' ) ), 'the band that has gone, and its two questions, are not on the page' );

$known = function ( $k ) use ( $help ) {
	return isset( $help[ $k ] ) || 1 === preg_match( '#^page:/[a-z0-9/-]+/$#', $k );
};
foreach ( $all as $s ) {
	$q = $s['question'];
	$w = str_word_count( str_replace( '-', '', $s['answer'] ), 0, '0123456789' );
	ok( '?' === substr( $q, -1 ), "$q: the heading is a question" );
	ok( $w >= 40 && $w <= 60, "$q: the answer is 40 to 60 words ($w)" );
	ok( false !== strpos( $s['answer'], 'Personalisation Hub' ) || 'ph-ds-compare' === $s['band'], "$q: the answer names Personalisation Hub" );
	ok( count( $s['src'] ) > 0 && array() === array_filter( $s['src'], function ( $k ) use ( $help ) { return ! isset( $help[ $k ] ); } ), "$q: the answer has Help Centre sources" );
	if ( isset( $s['points'] ) ) { // the security section: short points, each with its Help Centre article, and the risk with its source
		foreach ( $s['points'] as $pt ) {
			ok( 3 === count( $pt ) && count( $pt[2] ) > 0 && array() === array_diff( $pt[2], array_keys( $help ) ) && str_word_count( $pt[1] ) <= 36, "$q: a short point with its source: {$pt[0]}" );
		}
		continue;
	}
	ok( count( $s['check'] ) >= 3 && count( $s['rows'] ) >= 3, "$q: what to check, and a table" );
	ok( count( $s['row_src'] ) === count( $s['rows'] ), "$q: one source entry per row" );
	foreach ( $s['rows'] as $i => $r ) {
		ok( count( $r ) === count( $s['cols'] ), "$q: row {$r[0]} fills every column" );
		$src = $s['row_src'][ $i ] ?? array();
		ok( count( $src ) > 0 && count( $src ) === count( array_filter( $src, $known ) ), "$q: row {$r[0]} has a known source" );
	}
}

/* Other vendors: the vendor's own site, a date, and nothing comparison.php does not already record */
$fusion = array();
foreach ( cmp_fusion_content()['rows'] as $r ) {
	$fusion[] = $r['vs'];
}
$fusion[] = cmp_fusion_content()['opening'][2];
$fusion   = strtolower( implode( ' ', $fusion ) );
foreach ( $all as $s ) {
	if ( isset( $s['points'] ) ) {
		$seen = $s; // what a reader sees: a source's address may name the vendor its article is about, the copy and the link text may not
		foreach ( $seen['risks'] as &$r ) {
			unset( $r['url'] );
		}
		unset( $r );
		ok( ! preg_match( '/Fusion|Yodeck|OptiSigns|ScreenCloud|Look DS|Storeplay|Engagis|Mandoe|Broadsign|onQ|Samsung|MagicINFO/i', json_encode( $seen ) ), $s['question'] . ': names no vendor' );
		continue;
	}
	if ( count( $s['cols'] ) < 3 ) {
		ok( ! preg_match( '/Fusion|Yodeck|OptiSigns|ScreenCloud|Look DS|Storeplay|Engagis|Mandoe|Broadsign|onQ/i', json_encode( array( $s['question'], $s['answer'], $s['check'], $s['rows'] ) ) ), $s['question'] . ': names no other vendor outside the comparison' );
		continue;
	}
	ok( 'https://fusionsignage.com.au' === $s['vs_site'] && 1 === preg_match( '/checked \d{1,2} [A-Z][a-z]+ 20\d\d on fusionsignage\.com\.au\.$/', $s['note'] ), 'the comparison says when and where the vendor facts were checked' );
	ok( count( $s['vs_src'] ) === count( $s['rows'] ), 'one vendor source entry per row' );
	foreach ( $s['rows'] as $i => $r ) {
		ok( ! empty( $s['vs_src'][ $i ] ), "vendor cell {$r[0]} has a source" );
		foreach ( preg_split( '/(?<=[."])\s+(?=[A-Z])/', $r[2] ) as $part ) {
			$part = strtolower( trim( $part, " .\"" ) );
			$hit  = false !== strpos( $fusion, $part )
				|| ( 'Free trial' === $r[0] && false !== strpos( $fusion, 'a 21-day free trial, with no credit card required' ) );
			ok( $hit, "vendor cell {$r[0]} says only what comparison.php records: $part" );
		}
	}
	ok( ! preg_match( '/Yodeck|OptiSigns|ScreenCloud/i', json_encode( $s ) ), 'a vendor whose site was not read is not described' );
	ok( false !== strpos( $s['answer'], 'is enough when' ), 'it says plainly when a plain CMS is enough' );
}

/* Prices: the page's own two, always together */
$pair = 'USD 99 per display per month, on top of the Base Platform Licence of USD 5,000 per instance per month';
$json = json_encode( $all, JSON_UNESCAPED_SLASHES );
ok( 2 === substr_count( $json, $pair ), 'the price is stated in two rows, in the words of the published cost answer' );
ok( ! preg_match( '/USD|\$|\b(99|5,?000)\b/', str_replace( $pair, '', $json ) ), 'no other price anywhere' );
ok( false !== strpos( (string) file_get_contents( dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/faq-data.php' ), $pair ), 'the same words as the published cost answer (faq-data.php)' );
$prices = array_column( \AngieSnippets\PhAgentEndpoint___ID__\retail_media_prices(), 1, 0 );
ok( 5000 === $prices['Base Platform Licence'] && 99 === $prices['AI-Native Digital Signage'], 'and the figures of the pricing cards' );

/* Copy rules and links */
ok( ! preg_match( '/personaliz|\b(Sydney|Australian?)\b|\bthe only\b|\bthe best\b|\x{2014}/iu', json_encode( $all, JSON_UNESCAPED_UNICODE ) ), 'copy rules' );
$links = array();
foreach ( $all as $s ) {
	foreach ( $s['links'] as $p ) {
		$links[ $s['targets'][0] ?? 'security' ][] = $p;
		ok( 1 === preg_match( '#^/[a-z0-9/-]+/$#', $p ), "link $p is a site path" );
	}
}

/* llms.txt */
$llms = (string) require $dir . '/llms.php';
$on   = sa_llms_filter( $llms, true );
ok( $llms === sa_llms_filter( $llms, false ), 'llms.txt is unchanged until the page carries the sections' );
ok( strlen( $on ) === strlen( $llms ) + strlen( sa_llms_text() ) && $on === sa_llms_filter( $on, true ), 'then its line gains the questions, once' );
preg_match( '/^- \[Digital Signage\][^\n]*/m', $on, $line );
foreach ( $all as $s ) {
	ok( false !== strpos( $line[0] ?? '', $s['question'] ), 'llms.txt line has: ' . $s['question'] );
}
foreach ( SA_GONE['ph-ds-formats'] as $gone ) {
	ok( false === strpos( $on, $gone ), 'llms.txt does not list on this page: ' . $gone );
}
$twin = str_replace( SA_URL . ')', SA_URL . '?format=md)', $llms );
ok( $twin !== $llms && $twin !== sa_llms_filter( $twin, true ), 'also when the line already points at the markdown twin' );
$bands = implode( ',', array_map( function ( $id ) { return '{"settings":{"_element_id":"' . $id . '"}}'; }, SA_BANDS ) );
ok( sa_has_bands( "[$bands]" ) && ! sa_has_bands( '[{"settings":{"_element_id":"ph-ds-ai"}}]' ) && ! sa_has_bands( '' ) && ! sa_has_bands( null ), 'live only with all four bands' );
$old = str_replace( '{"settings":{"_element_id":"ph-ds-compare"}}', '{"settings":{"_element_id":"ph-ds-formats"}},{"settings":{"_element_id":"ph-ds-compare"}}', "[$bands]" );
ok( sa_has_bands( $old ), 'a page still holding the band that goes keeps its /llms.txt questions between the snippet publish and the page edit' );

/* The markdown twin is made from the rendered page: the tool's own sections (the shared layouts) keep every word */
$html = (string) shell_exec( 'node --input-type=module -e ' . escapeshellarg( 'import(' . json_encode( 'file://' . dirname( __DIR__ ) . '/tools/signage-answers-pages.mjs' ) . ').then((m)=>process.stdout.write(m.content().bands.flatMap(m.bandHtml).join("")))' ) );
$md   = \AngieSnippets\PhAgentEndpoint___ID__\html_to_markdown( $html );
foreach ( $all as $s ) {
	ok( 1 === substr_count( $md, '## ' . $s['question'] . "\n\n" . $s['answer'] . "\n" ), 'twin has the question and its whole answer, once: ' . $s['question'] );
	foreach ( $s['points'] ?? array() as $pt ) {
		ok( false !== strpos( $md, '- **' . $pt[0] . '** ' . $pt[1] . "\n" ), 'twin has the point: ' . $pt[0] );
	}
	foreach ( $s['check'] ?? array() as $c ) {
		ok( false !== strpos( $md, "\n- $c\n" ), "twin has the check: $c" );
	}
	foreach ( $s['links'] as $label => $path ) {
		ok( false !== strpos( $md, "\n[$label]($path)\n" ), "twin has the link: $label" );
	}
	foreach ( $s['rows'] ?? array() as $i => $r ) {
		$end = in_array( $i, $s['vs_show'] ?? array(), true ) ? ' Source: [' : ' |';
		ok( false !== strpos( $md, '| ' . implode( ' | ', $r ) . $end ), 'twin has the row: ' . $r[0] );
	}
}
ok( 3 === substr_count( $md, 'Source:' ) && false === strpos( $md, '<!--' ) && false !== strpos( $md, '](https://invidis.com/news/2025/04/canada-serious-digital-signage-hack/)' ) && false !== strpos( $md, '](https://fusionsignage.com.au/features)' ) && false === strpos( $md, 'border-collapse' ), 'twin shows the three visible sources, and has no comment and no style' );
foreach ( $all[0]['risks'] as $r ) {
	ok( false !== strpos( $md, $r['text'] . ' Source: [' . $r['label'] . '](' . $r['url'] . ').' ), 'twin has the incident with its source: ' . $r['label'] );
}
ok( false !== strpos( $md, 'at least six CMS platforms within a week, as reported by invidis.' ) && false !== strpos( $md, '[invidis, December 2026](https://invidis.com/news/2026/12/breaking-cms-providers-under-attack-digital-signage-industry-on-alert/)' ), 'twin has the December 2026 count, linked to the update that carries it' );
ok( false === strpos( $md, 'a major digital signage provider' ), 'twin no longer says one provider' );
ok( ! preg_match( '/yodeck/i', preg_replace( '/\]\([^)]*\)/', ']', $md ) ) && ! preg_match( '/yodeck/i', preg_replace( '/ href="[^"]*"/', '', $html ) ), 'the vendor\'s name is in the link address only, on the page and in the twin' );

/* The file */
$src = (string) file_get_contents( $dir . '/signage-answers.php' );
ok( false !== strpos( (string) file_get_contents( $dir . '/main.php' ), "require_once __DIR__ . '/signage-answers.php';" ), 'main.php loads signage-answers.php' );
ok( ! preg_match( '/wp_insert_post|wp_update_post|update_post_meta|the_content|wp_head|wp_footer/', $src ), 'it writes nothing and prints nothing into a page' );

echo $fails ? "signage-answers: $fails of $count FAILED\n" : "signage-answers: all $count checks passed\n";
exit( $fails ? 1 : 0 );
}
