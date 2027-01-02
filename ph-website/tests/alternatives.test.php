<?php
/**
 * php ph-website/tests/alternatives.test.php : the alternatives pages (snippet 10063, alternatives.php; ticket HcHIMgZgTx5jDSk62EVT).
 * Each page opens with a 40 to 60 word answer, then the options by layer; every row about another vendor has a source; nothing about
 * another vendor that its own comparison page does not already say, except the vendors marked 'verify'; the twins, /llms.txt and agent
 * pages follow the pages; and the proposed questions keep the question bank's rules. Own process, no WordPress.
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

$pages   = alt_pages();
$vendors = alt_vendors();
$slugs   = array_keys( $pages );
ok( array( 'broadsign-alternative', 'onq-digital-alternative', 'fusion-signage-alternative', 'engagis-alternative', 'criteo-alternative', 'onq-vs-broadsign' ) === $slugs, 'the six pages' );
$targets = array_merge( ...array_values( array_column( $pages, 'targets' ) ) );
sort( $targets );
ok( array( 'retail-media-11', 'retail-media-20', 'retail-media-23', 'retail-media-24', 'retail-media-29', 'retail-media-30', 'retail-media-31' ) === $targets, 'every target question of the ticket has one page' );

/* The vendors: a source for every other vendor, https on the vendor's own site, a check date or a pending fact check */
$hosts = array( 'onq' => 'onqdigitalgroup.com.au', 'criteo' => 'criteo.com', 'kevel' => 'kevel.com', 'broadsign' => 'broadsign.com', 'vistar' => 'vistarmedia.com', 'fusion' => 'fusionsignage.com.au', 'engagis' => 'engagis.com' );
foreach ( $vendors as $k => $v ) {
	ok( in_array( $v['layer'], array( 'Retail media platform', 'Programmatic demand', 'Signage CMS' ), true ), "$k: one of the three layers" );
	ok( 0 === strpos( $v['choose'], 'You ' ) || 0 === strpos( $v['choose'], 'Most of ' ), "$k: 'Choose it when' reads as one line" );
	if ( 'ph' === $k ) {
		continue;
	}
	ok( count( $v['src'] ) > 0, "$k: has a source" );
	foreach ( $v['src'] as $u ) {
		ok( 1 === preg_match( '#^https://(www\.)?' . preg_quote( $hosts[ $k ], '#' ) . '/#', $u ), "$k: the source is the vendor's own page: $u" );
	}
	ok( isset( $v['checked'] ) xor ! empty( $v['verify'] ), "$k: either read by Rob on a date, or waiting for its fact check" );
}
ok( array( 'criteo', 'kevel', 'vistar', 'engagis' ) === array_keys( array_filter( $vendors, function ( $v ) { return ! empty( $v['verify'] ); } ) ), 'the vendors whose pages the build could not open wait for a fact check' );

/* What is said about Broadsign, onQ Digital and Fusion Signage is their comparison page's own wording (Engagis's is its own, on the fact check's list) */
$norm = function ( $s ) { return strtolower( trim( $s, '. ' ) ); };
foreach ( array( 'broadsign' => CMP_SLUG, 'fusion' => CMP_FUSION_SLUG ) as $k => $slug ) {
	$own = $norm( cmp_get( $slug )['opening'][2] );
	ok( false !== strpos( $own, preg_replace( '/^an? /', '', $norm( $vendors[ $k ]['what'] ) ) ), "$k: what it is, in its comparison page's words" );
	ok( in_array( $vendors[ $k ]['choose'], array_column( cmp_get( $slug )['suits'], 'text' ), true ), "$k: when to choose it, one of its comparison page's lines" );
}
ok( in_array( $vendors['onq']['choose'], array_column( cmp_onq_content()['suits'], 'text' ), true ) && str_replace( ' (onQ CMS)', '', $vendors['onq']['what'] ) === 'A ' . substr( cmp_onq_content()['opening'][2], strlen( 'onQ Digital is a ' ) ), 'onQ Digital: its comparison page\'s words' );

/* A sentence reused from a comparison page links every page comparison.php names as its source (review finding K2), except onQ Digital's
   /digital-signage-software, which the deploy fact check of 23 Dec 2026 could not find: its CMS page states the SSP too. Engagis's
   sources are page names there, not addresses, so its row links the pages its own words come from, which its fact check covers. */
$cmp_src = array( 'broadsign' => array( CMP_BS, 'bs_src', CMP_SLUG ), 'onq' => array( CMP_ONQ, 'vs_src', CMP_ONQ_SLUG ), 'fusion' => array( CMP_FUSION, 'vs_src', CMP_FUSION_SLUG ) );
foreach ( $cmp_src as $k => list( $site, $key, $slug ) ) {
	$c     = cmp_get( $slug );
	$names = $c[ 'opening_' . $key ];
	foreach ( $c['suits'] as $s ) {
		if ( $s['text'] === $vendors[ $k ]['choose'] ) {
			$names = array_merge( $names, $s[ $key ] );
		}
	}
	ok( count( $names ) > count( $c[ 'opening_' . $key ] ), "$k: 'Choose it when' has its own sources in comparison.php" );
	foreach ( array_unique( $names ) as $path ) {
		$url = 'onq' === $k ? alt_onq_url( '/digital-signage-software' === $path ? '/services/retail-media-cms' : $path ) : $site . $path;
		ok( in_array( $url, $vendors[ $k ]['src'], true ), "$k: the row links the page its statement comes from: $url" );
	}
}
$must = array( // the pages the ejected build left out (its deploy fact check, 23 Dec 2026)
	'onq'       => array( 'https://www.onqdigitalgroup.com.au/services/retail-media-cms' ),
	'broadsign' => array( 'https://broadsign.com/security-statement/' ),
	'kevel'     => array( 'https://www.kevel.com/ad-server', 'https://www.kevel.com/industries/retail-media' ),
	'engagis'   => array( 'https://engagis.com/media-management-and-content-services/', 'https://engagis.com/signage-as-a-service/', 'https://engagis.com/impress-plus-software/' ),
);
foreach ( $must as $k => $urls ) {
	foreach ( $urls as $u ) {
		ok( in_array( $u, $vendors[ $k ]['src'], true ), "$k: links $u" );
	}
}
$dead = '#onqdigitalgroup\.com\.au/digital-signage-software#';
foreach ( $slugs as $slug ) {
	ok( 0 === preg_match( $dead, alt_md_top( $slug ) . json_encode( alt_sections( $slug ), JSON_UNESCAPED_SLASHES ) ), "$slug: does not link the onQ Digital address the fact check could not find" );
}
ok( 0 === preg_match( $dead, (string) file_get_contents( $root . '/data/alternatives-questions.json' ) ), 'questions: nor do their sources' );
ok( false !== strpos( alt_md_top( 'onq-vs-broadsign' ), 'https://www.onqdigitalgroup.com.au/services/digital-signage-software' ), 'onq-vs-broadsign: the quoted onQ cells link the page that holds the quotes' );
$labels_src = array_map( __NAMESPACE__ . '\\alt_src_label', $vendors['engagis']['src'] );
ok( count( $labels_src ) === count( array_unique( $labels_src ) ) && 'engagis.com/…/media-management-and-content-services' === $labels_src[0], 'source links: long addresses of one vendor read differently' );

/* Every sentence about another vendor is comparison.php's, word for word, or on the fact check's list (review finding K1) */
exec( escapeshellarg( PHP_BINARY ) . ' ' . escapeshellarg( $root . '/tools/alt-content.php' ), $json, $json_rc );
$verify = json_decode( implode( "\n", $json ), true )['verify'];
$listed = array();
foreach ( $verify as $v ) {
	$listed = array_merge( $listed, array( $v['statement'], $v['choose'] ), $v['lines'] );
	ok( count( $v['urls'] ) > 0, "fact check: sources for {$v['name']}" );
	ok( ( isset( $vendors[ $v['vendor'] ] ) ? $vendors[ $v['vendor'] ]['layer'] : '' ) === $v['layer'], "fact check: the layer the table prints for {$v['name']}" );
}
$cmp_text = array();
foreach ( array_keys( cmp_pages() ) as $s ) {
	$c = cmp_get( $s );
	array_walk_recursive( $c, function ( $t, $key ) use ( &$cmp_text ) {
		if ( is_string( $t ) && 0 === preg_match( '/_src$/', (string) $key ) ) {
			$cmp_text[] = $t;
		}
	} );
}
$covered = function ( $t ) use ( $listed, $cmp_text, $norm ) {
	if ( in_array( $t, $listed, true ) || in_array( $t, $cmp_text, true ) ) {
		return true;
	}
	$own = preg_replace( '/^an? /', '', $norm( str_replace( ' (onQ CMS)', '', $t ) ) ); // a row's "A ..." is its opening's "<vendor> is a ..."
	return (bool) array_filter( $cmp_text, function ( $c ) use ( $own, $norm ) { return $own === substr( $norm( $c ), -strlen( $own ) ); } );
};
ok( ! $covered( 'You want one company for everything.' ) && ! $covered( 'A company' ), 'the coverage test finds a sentence that is in neither place' );
$labels = alt_labels();
foreach ( $pages as $slug => $p ) {
	$other = array( $p['answer'] );
	foreach ( alt_rows( $slug ) as $r ) {
		if ( 'ph' !== $r['key'] ) {
			$other[] = $r['what'];
			$other[] = $r['choose'];
		}
	}
	foreach ( alt_sections( $slug ) as $s ) {
		if ( $labels['ph_h2'] !== $s['h2'] ) {
			$other = array_merge( $other, array_column( $s['items'], 'text' ) );
		}
	}
	$h = alt_head_to_head( $slug );
	foreach ( $h ? $h['rows'] : array() as $r ) {
		$other[] = $r['cells'][0]['text'];
		$other[] = $r['cells'][1]['text'];
	}
	foreach ( $other as $t ) {
		ok( $covered( $t ), "$slug: about another vendor, and neither comparison.php's words nor in the fact check: $t" );
	}
	// Nothing else this ticket prints on the page names another vendor: take out what is covered, and only names in headings, links and notes are left.
	$md = isset( cmp_pages()[ $slug ] ) ? alt_md_top( $slug ) : alt_twin( $slug );
	usort( $other, function ( $a, $b ) { return strlen( $b ) - strlen( $a ); } ); // a whole cell before a shorter one it contains
	$md = str_replace( array_merge( array_map( __NAMESPACE__ . '\\cmp_md_cell', $other ), array( $labels['note'], $h ? $h['note'] : "\0" ) ), '', $md );
	foreach ( explode( "\n", $md ) as $line ) {
		if ( preg_match( '/^(#|>|Source: |Also compare: )/', $line ) ) {
			continue;
		}
		$line = preg_replace( array( '/ Source: \[.*?(?= \||$)/', '/^\| \*\*[^|]*\*\* \|/', '/^\| \| .*/' ), '', $line );
		ok( 0 === preg_match( '/Broadsign|onQ|Fusion Signage|Engagis|Criteo|Brandcrush|Kevel|Vistar/i', $line ), "$slug: a line outside the fact check names another vendor: $line" );
	}
}
$criteo = array_values( array_filter( $verify, function ( $v ) { return 'criteo' === $v['vendor']; } ) )[0];
ok( 'When Criteo may suit better' === alt_sections( 'criteo-alternative' )[1]['h2'] && array_column( alt_sections( 'criteo-alternative' )[1]['items'], 'text' ) === array_merge( $criteo['lines'], array( sec_vendor_suits() ) ) && 2 === count( $criteo['lines'] ), 'fact check: both "When Criteo may suit better" lines about Criteo are on its list; the third is the shared line about the reader' );

/* Each page */
foreach ( $pages as $slug => $p ) {
	$w = count( preg_split( '/\s+/', $p['answer'] ) );
	$max = in_array( $slug, array( CMP_SLUG, CMP_ONQ_SLUG ), true ) ? 90 : 60; // these two add the category sentence after the security point (9z2TCoDkAvHJ7785fnRx)
	ok( $w >= 40 && $w <= $max, "$slug: the answer is 40 to $max words ($w)" );
	ok( false !== strpos( $p['answer'], 'Personalisation Hub' ), "$slug: the answer names Personalisation Hub" );
	ok( strlen( $p['title'] ) <= 60 && strlen( $p['meta'] ) <= 200, "$slug: title and description lengths" );
	$rows = alt_rows( $slug );
	ok( 'Personalisation Hub' === $rows[0]['option'] && count( $rows ) >= 5, "$slug: Personalisation Hub first, at least five options" );
	ok( 3 === count( array_unique( array_column( $rows, 'layer' ) ) ) || 'criteo-alternative' === $slug, "$slug: all three layers" );
	foreach ( $p['options'] as $k ) {
		ok( $k !== $p['stay'], "$slug: the page's own vendor is not listed as its alternative" );
		ok( 'ph' === $k || false !== strpos( $p['answer'], $vendors[ $k ]['name'] ) || 'onq-vs-broadsign' === $slug, "$slug: the answer and the table name the same options: $k" );
	}
	if ( $p['stay'] ) {
		ok( 'Staying with ' . $vendors[ $p['stay'] ]['name'] === end( $rows )['option'], "$slug: the last row says when its own vendor is the better choice" );
	}

	$md = alt_twin( $slug, '23 December 2026', alt_also( $slug, $slugs ), true, array( array( 'Q one?', 'A one.' ) ) );
	ok( 0 === strpos( $md, '# ' . $p['h1'] . "\n" ) && 1 === preg_match_all( '/^# /m', $md ), "$slug twin: one H1" );
	ok( strpos( $md, $p['answer'] ) < strpos( $md, '| --- |' ), "$slug twin: the answer comes before the first table" );
	ok( 1 === substr_count( $md, 'Last updated: 23 December 2026' ) && 1 === substr_count( $md, '## ' . alt_table_h2( $slug ) . "\n" ), "$slug twin: the date and the table once" );
	foreach ( $rows as $r ) {
		$at   = strpos( $md, '| **' . $r['option'] . '** | ' . $r['layer'] . ' | ' );
		$line = false === $at ? '' : substr( $md, $at, strpos( $md, "\n", $at ) - $at );
		ok( '' !== $line && ( 'ph' === $r['key'] || false !== strpos( $line, 'Source: [' ) ), "$slug twin: a row for {$r['option']}, with its source" );
	}
	foreach ( $slugs as $other ) {
		ok( $other === $slug ? ! isset( alt_also( $slug, $slugs )[ $pages[ $slug ]['label'] ] ) : false !== strpos( $md, '(https://personalisationhub.com/' . $other . '/)' ), "$slug twin: links to $other" );
	}
	ok( array() === alt_also( $slug, array() ), "$slug: no link to a page that is not live" );
	if ( isset( cmp_pages()[ $slug ] ) ) {
		$c = cmp_get( $slug );
		foreach ( $c['rows'] as $r ) {
			ok( false !== strpos( $md, '| **' . $r['topic'] . '** | ' . $r['ph'] ), "$slug twin: the head to head is kept: {$r['topic']}" );
		}
		ok( false !== strpos( $md, implode( ' ', $c['opening'] ) ), "$slug twin: the old opening is kept, under its own heading" );
	} else {
		ok( false !== strpos( $md, "## Questions\n\n### Q one?\n\nA one." ) && false === strpos( alt_twin( $slug ), '## Questions' ), "$slug twin: questions only from the bank's published entries" );
	}
	ok( 0 === preg_match( '/personaliz/i', $md ), "$slug: personalisation with an S" );
	$new = $p['h1'] . "\n" . $p['meta'] . "\n" . alt_md_top( $slug );
	ok( 0 === preg_match( '/\$|\bUSD\b|\bAUD\b|per month|per screen per/i', $new ), "$slug: no price" );
	ok( 0 === preg_match( '/works? with|integrat|alongside|partner(s|ship)? with|the only|unlike|worse|lacks?\b|poor|limited|expensive/i', $new ), "$slug: no partnership and nothing disparaging" );
	ok( 0 === preg_match( '/\b(Australia|Australian|Sydney|Melbourne)\b/', $new ), "$slug: no city or country" );
	$own = array( CMP_SLUG => array( 'JB Hi-Fi' ), CMP_ONQ_SLUG => array( 'Bunnings' ), 'onq-vs-broadsign' => array( 'JB Hi-Fi', 'Bunnings' ) ); // the vendor's own published reference
	ok( 0 === preg_match( '/\b(JB Hi-Fi|Bunnings|Telstra|Home Depot|Walmart|Western Union|Endeavour)\b/', str_replace( isset( $own[ $slug ] ) ? $own[ $slug ] : array(), '', $md ) ), "$slug: no customer named" );
	ok( 0 === preg_match( '/JB Hi-Fi|Bunnings|David Jones/', $p['answer'] . alt_md_table( $slug ) ), "$slug: no customer in the answer or the table of alternatives" );
}

/* onQ vs Broadsign: each vendor's cell is its own page's cell, with its source */
$h = alt_head_to_head( 'onq-vs-broadsign' );
ok( array( 'onQ Digital', 'Broadsign', 'Personalisation Hub' ) === $h['cols'] && 10 === count( $h['rows'] ), 'head to head: Personalisation Hub is the third option, ten rows' );
ok( array( 'Security and hosting', 'Personalisation at the screen', 'Built for' ) === array_slice( array_column( $h['rows'], 'topic' ), 0, 3 ) && in_array( 'Published customer projects', array_column( $h['rows'], 'topic' ), true ), 'head to head: security first, and both category rows' );
foreach ( $h['rows'] as $r ) {
	if ( in_array( $r['topic'], array( 'Built for', 'Published customer projects' ), true ) ) {
		ok( '2 January 2027' === $r['cells'][0]['checked'] && '2 January 2027' === $r['cells'][1]['checked'] && false !== strpos( $r['cells'][0]['src'][0], 'onqdigitalgroup.com.au' ) && false !== strpos( $r['cells'][1]['src'][0], 'broadsign.com' ), 'head to head: each category cell has its own vendor\'s source and date: ' . $r['topic'] );
	}
}
$oq = array_merge( array_column( cmp_onq_content()['rows'], 'vs' ), array_column( cmp_onq_content()['three_way'], 'text' ) );
$bs = array_merge( array_column( cmp_content()['rows'], 'bs' ), array_column( cmp_content()['three_way'], 'text' ) );
foreach ( $h['rows'] as $r ) {
	ok( in_array( $r['cells'][0]['text'], $oq, true ) && $r['cells'][0]['src'], 'head to head: onQ cell and source: ' . $r['topic'] );
	ok( in_array( $r['cells'][1]['text'], $bs, true ) && $r['cells'][1]['src'], 'head to head: Broadsign cell and source: ' . $r['topic'] );
	ok( false === strpos( $r['cells'][2]['text'], 'every exposure' ), 'head to head: no claim the bank\'s fact check failed: ' . $r['topic'] );
}
ok( null === alt_head_to_head( 'criteo-alternative' ), 'head to head: only on onQ vs Broadsign' );

/* llms.txt, agent endpoint, guide */
$base = "# X\n\n## Comparisons\n\n- [" . cmp_content()['h1'] . '](' . CMP_URL . "?format=md): Old line.\n\n## Pricing and trial\n\nY\n";
$one  = alt_llms_filter( $base, 'broadsign-alternative' );
ok( 1 === substr_count( $one, CMP_URL ) && false !== strpos( $one, '- [' . $pages['broadsign-alternative']['h1'] . '](' ) && false === strpos( $one, 'Old line.' ), 'llms.txt: a comparison page\'s line is replaced, not repeated' );
$two = alt_llms_filter( $one, 'criteo-alternative' );
ok( strpos( $two, '/criteo-alternative/?format=md' ) < strpos( $two, '## Pricing' ) && strpos( $two, '/broadsign-alternative/' ) < strpos( $two, '/criteo-alternative/' ), 'llms.txt: a new page goes last in Comparisons' );
ok( alt_llms_filter( $two, 'criteo-alternative' ) === $two && 1 === substr_count( alt_llms_filter( "# X\n", 'criteo-alternative' ), '## Comparisons' ), 'llms.txt: once, with or without a Comparisons section' );
$ap = alt_agent_pages( array( array( 'url' => CMP_URL, 'md' => 'old' ), array( 'url' => 'https://personalisationhub.com/other/', 'md' => 'x' ) ), array( array( 'url' => CMP_URL, 'md' => 'new' ) ) );
ok( array( 'x', 'new' ) === array_column( $ap, 'md' ), 'agent endpoint: the page replaces comparison.php\'s copy of it' );
$g = alt_guide_twin( cmp_guide_twin(), $slugs );
ok( false !== strpos( $g, 'Also compare: [Criteo alternatives for in-store screens](https://personalisationhub.com/criteo-alternative/), [onQ vs Broadsign](https://personalisationhub.com/onq-vs-broadsign/)' ) && alt_guide_twin( cmp_guide_twin(), array() ) === cmp_guide_twin(), 'guide twin: links the two new pages, only while they are live' );
ok( false === strpos( $g, '2026' ), 'guide twin: still no 2026' );

/* The proposed questions */
$bank = json_decode( (string) file_get_contents( $root . '/data/alternatives-questions.json' ), true )['questions'];
$paths = array_map( function ( $s ) { return '/' . $s . '/'; }, $slugs );
foreach ( $bank as $q ) {
	ok( in_array( $q['ownerPath'], $paths, true ), 'question: one owner page, one of these: ' . $q['question'] );
	$w = count( preg_split( '/\s+/', $q['answer'] ) );
	ok( $w >= 35 && $w <= 80 && 0 === preg_match( '/personaliz|\$|the only/i', $q['answer'] ), "question: 35 to 80 words ($w), the copy rules: " . $q['question'] );
	foreach ( array( 'programmatic SSP' => 'https://www.onqdigitalgroup.com.au/services/retail-media-cms', 'hosted by Broadsign' => 'https://broadsign.com/security-statement/' ) as $says => $u ) {
		ok( false === strpos( $q['answer'], $says ) || in_array( $u, array_column( $q['sources'], 'url' ), true ), "question: says \"$says\", so its sources hold $u: " . $q['question'] );
	}
	ok( ! empty( $q['id'] ) && ! empty( $q['ownerPageId'] ), 'question: in the bank, with its owner page id: ' . $q['question'] );
	foreach ( $vendors as $k => $v ) {
		if ( 'ph' !== $k && false !== strpos( $q['answer'], $v['name'] ) ) {
			ok( (bool) array_filter( $q['sources'], function ( $s ) use ( $hosts, $k ) { return false !== strpos( $s['url'], $hosts[ $k ] . '/' ); } ), "question: a source for {$v['name']}: " . $q['question'] );
		}
	}
}
ok( count( $bank ) === count( array_unique( array_column( $bank, 'question' ) ) ) && ! array_diff( $paths, array_column( $bank, 'ownerPath' ) ), 'questions: none twice, and every page has one' );

/* Wiring */
$src = (string) file_get_contents( $dir . '/alternatives.php' );
ok( 1 === preg_match( "#/comparison\.php';\n.*/alternatives\.php';\n#s", (string) file_get_contents( $dir . '/main.php' ) ), 'main.php loads alternatives.php after comparison.php' );
ok( ! preg_match( '/wp_insert_post|wp_update_post|wp_delete_post|update_post_meta/', $src ), 'alternatives.php never writes a post' );
$man = json_decode( (string) file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true );
foreach ( array( 'alternatives.php' ) as $f ) {
	$b  = (string) file_get_contents( $dir . '/' . $f );
	$mf = array_values( array_filter( array_values( array_filter( $man, function ( $e ) { return 10063 === $e['id']; } ) )[0]['files'], function ( $x ) use ( $f ) { return $f === $x['name']; } ) );
	ok( $mf && strlen( $b ) === $mf[0]['bytes'] && hash( 'sha256', $b ) === $mf[0]['sha256'], "MANIFEST.json lists $f with its bytes and sha256" );
}

fwrite( STDOUT, $fails ? "alternatives: $fails of $count checks FAILED\n" : "alternatives: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
