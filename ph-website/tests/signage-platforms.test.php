<?php
/**
 * The digital signage alternatives pages, the best software guide and their questions (24 Dec 2026, ticket e2bjXjHtFzeMNnhZG7Rd): snippet
 * 10063 signage-platforms.php, data/signage-questions.json and the lines that link to them. No WordPress, no network.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
define( 'PH_SA_TEST', 1 );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$root = dirname( __DIR__ );
$dir  = $root . '/snippets/ph-industry-enhancements';
require $dir . '/comparison.php';
require $dir . '/signage-platforms.php';
require $dir . '/signage-answers.php';
$pages   = sigp_pages();
$vendors = sigp_vendors();
$alts    = array( 'optisigns-alternatives' => 'OptiSigns', 'yodeck-alternatives' => 'Yodeck', 'screencloud-alternatives' => 'ScreenCloud' );
$slugs   = array_merge( array_keys( $alts ), array( SIGP_GUIDE ) );
$layers  = array( SIGP_CMS, SIGP_MANAGED, SIGP_MEDIA, SIGP_PERSONALISED );
$ids     = array_merge( ...array_values( array_column( $pages, 'targets' ) ) );
sort( $ids );
\ok( $slugs === array_keys( $pages ), 'four pages: one per vendor and the guide' );
\ok( array_map( function ( $n ) { return 'retail-digital-signage-' . $n; }, array( '06', '07', '08', '09', '10' ) ) === $ids, 'the pages target questions 06 to 10, each once' );

$copy = '';
foreach ( $slugs as $slug ) {
	$c    = sigp_get( $slug );
	$twin = sigp_twin( $slug, '24 December 2026' );
	$w    = count( preg_split( '/\s+/', $c['answer'] ) );
	$copy .= preg_replace( '#\]\(https?://[^)]*\)#', ']', $twin ) . "\n";
	\ok( $w >= 40 && $w <= 60, "$slug: direct answer is 40 to 60 words ($w)" );
	\ok( strlen( $c['title'] ) >= 50 && strlen( $c['title'] ) <= 64 && ' | Personalisation Hub' === substr( $c['title'], -22 ), "$slug: SEO title (" . strlen( $c['title'] ) . ')' );
	\ok( strlen( $c['meta'] ) >= 140 && strlen( $c['meta'] ) <= 155, "$slug: meta description (" . strlen( $c['meta'] ) . ')' );
	\ok( 0 === strpos( $twin, '# ' . $c['h1'] . "\n" ) && strpos( $twin, $c['answer'] ) < strpos( $twin, '[' . $c['cta'][0] ) && strpos( $twin, '[' . $c['cta'][0] ) < strpos( $twin, '| Option |' ), "$slug: twin opens with the H1, the answer, the button, then the table" );
	/* the options by layer, every vendor row sourced and in the twin */
	$rows = array_merge( ...array_column( $c['tables'], 'rows' ) );
	\ok( $layers === array_values( array_intersect( $layers, array_column( $rows, 'layer' ) ) ), "$slug: all four layers" );
	foreach ( $rows as $r ) {
		\ok( 'ph' === $r['key'] ? ! $r['src'] : (bool) $r['src'], "$slug: {$r['name']} has its sources" );
		\ok( false !== strpos( $twin, '| **' . $r['option'] . '** | ' . $r['layer'] . ' | ' . $r['what'] ), "$slug: the {$r['option']} row is in the twin" );
		foreach ( $r['src'] as $s ) {
			\ok( false !== strpos( $twin, '](' . $s['url'] . ')' ), "$slug: twin links {$s['url']}" );
		}
	}
	/* the shared security claim and the Security and hosting row */
	\ok( false !== strpos( $twin, sec_claim() . ' ' . sec_mirror() ) && SEC_ROW === $c['head']['rows'][0]['topic'] && sec_cell( 'your' ) === end( $c['head']['rows'][0]['cells'] )['text'], "$slug: the one security claim, and the Security and hosting row first" );
	/* links */
	$to = array_merge( array_column( $c['also'], 1 ), array_column( $c['more'], 1 ) );
	foreach ( array_merge( array_map( function ( $s ) { return "/$s/"; }, array_diff( $slugs, array( $slug ) ) ), array( '/digital-signage/', '/fusion-signage-alternative/', '/engagis-alternative/' ) ) as $p ) {
		\ok( 1 === count( array_keys( $to, $p, true ) ) && false !== strpos( $twin, '](' . SIGP_SITE . $p . ')' ), "$slug: links $p once" );
	}
	\ok( ! in_array( "/$slug/", $to, true ), "$slug: does not link itself" );
	$alone = sigp_get( $slug, array( $slug ) );
	\ok( ! array_intersect( array_map( function ( $s ) { return "/$s/"; }, $slugs ), array_merge( array_column( $alone['also'], 1 ), array_column( $alone['more'], 1 ) ) ), "$slug: the twin links no page that is not live" );
	\ok( false === strpos( $twin, '## Questions' ) && false !== strpos( sigp_twin( $slug, '', array( array( 'Q?', 'A.' ) ) ), "## Questions\n\n### Q?\n\nA.\n" ), "$slug: questions only once published" );
	if ( isset( $alts[ $slug ] ) ) {
		$name = $alts[ $slug ];
		\ok( 'ph' === $rows[0]['key'] && 'Staying with ' . $name === end( $rows )['option'] && $c['vendor'] === end( $rows )['key'] && 1 === count( array_keys( array_column( $rows, 'key' ), $c['vendor'], true ) ), "$slug: Personalisation Hub first, staying with $name last and once" );
		\ok( false !== strpos( $c['answer'], $name . ' may already be enough' ), "$slug: the answer says when $name is enough" );
		\ok( 'When ' . $name . ' is the better choice' === $c['sections'][0]['h2'] && 0 === strpos( $c['sections'][0]['items'][0]['text'], 'You only need to schedule' ) && count( $c['sections'][0]['items'] ) >= 4, "$slug: says when $name is the better choice" );
		\ok( sec_suits() === $c['sections'][1]['items'][0]['text'] && in_array( sec_vendor_suits(), array_column( $c['sections'][0]['items'], 'text' ), true ), "$slug: the security point first, and its mirror line" );
		\ok( array_keys( $pages[ $slug ]['side'] ) === array_keys( sigp_ph_cells() ), "$slug: every row has both sides" );
		foreach ( $c['head']['rows'] as $r ) {
			\ok( (bool) $r['cells'][0]['src'], "$slug: {$r['topic']}: the $name cell has its sources" );
		}
	} else {
		\ok( false !== strpos( $c['method'], 'We make Personalisation Hub' ) && false !== strpos( $c['method'], 'not ranked' ), 'guide: says who made the list' );
		foreach ( $c['tables'] as $i => $t ) {
			$names = array_column( $t['rows'], 'name' );
			$az    = $names;
			natcasesort( $az );
			\ok( $names === array_values( $az ) && array( $layers[ $i ] ) === array_values( array_unique( array_column( $t['rows'], 'layer' ) ) ), "guide: {$t['h2']}: one layer, in alphabetical order" );
		}
	}
}

/* Vendor facts: each on its own site, and what the vendors can do beyond scheduling is said */
$own = array( 'navori' => 'navori.com', 'scala' => 'scala.com', 'mood' => 'moodmedia.com', 'spectrio' => 'spectrio.com', 'optisigns' => 'optisigns.com', 'yodeck' => 'yodeck.com', 'screencloud' => 'screencloud.com', 'telemetrytv' => 'telemetrytv.com', 'broadsign' => 'broadsign.com', 'onq' => 'onqdigitalgroup.com.au', 'engagis' => 'engagis.com', 'fusion' => 'fusionsignage.com.au' );
$on  = function ( $urls, $d ) {
	return ! array_filter( $urls, function ( $u ) use ( $d ) { return ! preg_match( '#^https://([a-z0-9-]+\.)?' . preg_quote( $d, '#' ) . '/#', $u . '/' ); } );
};
\ok( ! array_diff( array_keys( $vendors ), array_keys( $own ), array( 'ph' ) ), 'every vendor has a domain in this test' );
foreach ( $own as $k => $d ) {
	\ok( $on( array_values( $vendors[ $k ]['src'] ), $d ), "$k: sources are on $d" );
}
// The four rows shared with alternatives.php: its words and sources, except what these pages replace because the vendor's pages do not say it (ticket 6zo4QzSCKE4F6Q8j2ScN).
$replaced = array( 'broadsign' => array( 'what', 'src' ), 'onq' => array( 'what', 'choose' ), 'fusion' => array( 'choose' ), 'engagis' => array( 'what', 'choose' ) );
foreach ( $replaced as $k => $own_words ) {
	$a = alt_vendors()[ $k ];
	foreach ( array( 'what', 'choose', 'src' ) as $f ) {
		\ok( in_array( $f, $own_words, true ) ? $a[ $f ] !== $vendors[ $k ][ $f ] : $a[ $f ] === $vendors[ $k ][ $f ], "$k: '$f' is " . ( in_array( $f, $own_words, true ) ? 'these pages\' own words' : 'alternatives.php\'s' ) );
	}
}
$all_text = json_encode( array( $vendors, $pages ) );
foreach ( array( 'sensors or cameras', 'one cloud account', 'Web-based', 'A cloud platform', 'hosted by Broadsign', 'A supplier of screens', 'fully managed', 'no advertising sales' ) as $gone ) {
	\ok( false === strpos( $all_text, $gone ), "words no source page says are gone: $gone" );
}
\ok( false === stripos( $vendors['optisigns']['what'] . $vendors['optisigns']['choose'], 'cloud' ) && false !== strpos( $vendors['optisigns']['what'], 'managed remotely from web or mobile' ), 'OptiSigns: its row says what its pricing page says, and not cloud' );
\ok( 'Managed service or turnkey solution' === $vendors['spectrio']['layer'] && 'Personalised or interactive signage' === $vendors['scala']['layer'], 'Spectrio and Scala: a layer name their own pages support' );
\ok( ! in_array( 'https://broadsign.com/security-statement/', $vendors['broadsign']['src'], true ), 'Broadsign: the security statement is no longer a source of its row' );
foreach ( $alts as $slug => $name ) {
	$k = $pages[ $slug ]['vendor'];
	foreach ( array_merge( array_values( $pages[ $slug ]['side'] ), $pages[ $slug ]['vendor_suits'] ) as $x ) {
		\ok( $x[1] && $on( array_values( $x[1] ), $own[ $k ] ), "$slug: sourced on {$own[ $k ]}: {$x[0]}" );
	}
}
\ok( false !== strpos( $pages['optisigns-alternatives']['side'][ SEC_ROW ][0], 'on-premise or private cloud option' ) && false !== strpos( $pages['optisigns-alternatives']['side']['Personalisation at the screen'][0], 'AI camera' ), 'OptiSigns: its private cloud option and AI camera are stated' );

/* The fact check covers every one of those statements */
$checks = sigp_verify();
$said   = array_merge( array_column( $checks, 'statement' ), array_column( $checks, 'choose' ) );
foreach ( $vendors as $k => $v ) {
	\ok( 'ph' === $k || ( in_array( $v['what'], $said, true ) && in_array( $v['choose'], $said, true ) ), "fact check: $k" );
}
foreach ( $pages as $slug => $p ) {
	\ok( in_array( $p['answer'], $said, true ), "fact check: the answer on $slug" );
	foreach ( array_merge( array_values( $p['side'] ?? array() ), $p['vendor_suits'] ?? array() ) as $x ) {
		\ok( in_array( $x[0], $said, true ), "fact check: {$x[0]}" );
	}
}
\ok( ! array_filter( $checks, function ( $c ) { return ! $c['urls']; } ) && count( $checks ) === count( array_unique( array_column( $checks, 'vendor' ) ) ), 'fact check: every entry has its sources and its own name' );
$dash = array_values( array_filter( $checks, function ( $c ) { return in_array( 'https://screencloud.com/dashboards', $c['urls'], true ); } ) );
\ok( array( 'screencloud', 'suits:screencloud:0', 'answer:screencloud-alternatives' ) === array_column( $dash, 'vendor' ), 'fact check: the ScreenCloud dashboards page goes only with statements about dashboards' );
$guide_urls = current( array_filter( $checks, function ( $c ) { return 'answer:' . SIGP_GUIDE === $c['vendor']; } ) )['urls'];
\ok( ! array_intersect( array( 'https://broadsign.com/security-statement/', 'https://www.onqdigitalgroup.com.au/services/build' ), $guide_urls ), 'fact check: the guide answer lists no page that supports none of its clauses' );
\ok( ! array_filter( $checks, function ( $c ) { return count( $c['urls'] ) > 10; } ), 'fact check: no statement has more than 10 pages (the limit of a hand-over)' );
$named = array_filter( $checks, function ( $c ) { return 0 === strpos( $c['vendor'], 'answer:' ) && false !== strpos( $c['statement'], 'ScreenCloud' ); } );
\ok( $named && ! array_filter( $named, function ( $c ) { return ! in_array( 'https://screencloud.com/studio', $c['urls'], true ); } ), 'fact check: every answer that names ScreenCloud has its Studio page' );

/* Copy rules, on the pages and the questions */
$qs = json_decode( (string) file_get_contents( $root . '/data/signage-questions.json' ), true )['questions'];
foreach ( $qs as $q ) {
	$copy .= $q['question'] . "\n" . $q['answer'] . "\n";
}
\ok( ! preg_match( '/personaliz/i', $copy ), 'personalisation with an S' );
\ok( ! preg_match( '/zitcha|vistar/i', $copy ), 'no Zitcha, no Vistar Media' );
\ok( ! preg_match( '/breach|hacked|\bhack\b|incident|attackers|insecure|vulnerab|botnet/i', $copy ), 'no security incident on any page' );
\ok( ! preg_match( '/invidis/i', json_encode( array( $pages, $vendors, $qs ) ) ), 'no link to an incident report' );
\ok( substr_count( $copy, 'December 2026' ) === substr_count( $copy, 'Last updated: 24 December 2026' ), 'December 2026 appears only as the page date' );
\ok( ! preg_match( '/the only platform|\bsydney\b|\baustralia/i', $copy ), 'never "the only platform", no city or country' );
\ok( ! preg_match( '/\b(worst|outdated|legacy|clunky|bad|poor|unlike|inferior|expensive|unhackable|safer than|more secure than)\b|the most secure/i', $copy ), 'nothing disparaging, no absolute security claim' );
\ok( ! preg_match( '/\d+\s?%|\d+\+|[$£€]\s?\d|USD/i', $copy ), 'no price or figure' );
\ok( ! preg_match( "/\u{2014}|\u{2013}/u", $copy ), 'no dashes' );
\ok( ! preg_match( '/Personalisation Hub (is|are) (the )?(best|leading|number one)/i', $copy ), 'Personalisation Hub is not called the best' );
foreach ( explode( "\n", $copy ) as $line ) {
	\ok( false === stripos( str_replace( sec_mirror(), '', $line ), 'shared infrastructure' ), 'shared infrastructure only in the line that names no vendor' );
}
\ok( ! preg_match( '/Personalisation Hub[^.|]*(SOC 2|ISO 27001)/', $copy ), 'no certification claimed for Personalisation Hub' );

/* /digital-signage/ cites the incidents, so it links the guide and names none of the three vendors in its words */
$sa  = sa_content();
$cmp = array_values( array_filter( $sa, function ( $s ) { return isset( $s['links']['Best digital signage software for retail'] ); } ) )[0];
\ok( '/' . SIGP_GUIDE . '/' === ( $cmp['links'][ $pages[ SIGP_GUIDE ]['label'] ] ?? '' ), '/digital-signage/ links the guide' );
array_walk_recursive( $sa, function ( &$v ) { $v = is_string( $v ) ? preg_replace( '#https?://\S+#', '', $v ) : $v; } );
\ok( ! preg_match( '/OptiSigns|Yodeck|ScreenCloud/i', json_encode( $sa ) . json_encode( array_keys( $cmp['links'] ) ) ), '/digital-signage/ names none of the three vendors' );

/* The Fusion Signage and Engagis pages' line, in their twins */
$md = "text\n\nTry it: [x](y)\n";
\ok( $md === sigp_alt_twin( $md, array() ) && 0 === strpos( sigp_alt_twin( $md, $slugs ), "text\n\nDigital signage: [Best digital signage software for retail](" ) && 4 === substr_count( sigp_alt_twin( $md, $slugs ), '](' . SIGP_SITE ), 'the linking pages\' twins: the line before "Try it", once the pages are live' );
\ok( false !== strpos( (string) file_get_contents( $dir . '/alternatives.php' ), "apply_filters( 'ph_alt_twin', \$twin, \$slug )" ), 'alternatives.php offers its twin to the filter' );

/* llms.txt and wiring */
$base = "# X\n\n## Comparisons\n\n- [A](https://a): a\n\n## Pricing and trial\n\n- p\n";
\ok( $base === sigp_llms_filter( $base, array() ), 'llms.txt unchanged before a page is live' );
$one = sigp_llms_filter( $base, $slugs );
\ok( 0 === strpos( $one, "# X\n\n## Comparisons\n\n- [A](https://a): a\n- [Best digital signage" ) && 5 === substr_count( $one, "\n- [" ) && $one === sigp_llms_filter( $one, $slugs ), 'llms.txt: the live pages at the end of Comparisons, the guide first, once' );
\ok( false !== strpos( sigp_llms_filter( require $dir . '/llms.php', $slugs ), "## Comparisons\n\n- [Best digital signage" ), 'llms.txt: makes the section when there is none' );
\ok( false !== strpos( (string) file_get_contents( $dir . '/main.php' ), "require_once __DIR__ . '/alternatives.php';\nrequire_once __DIR__ . '/signage-platforms.php';" ), 'main.php loads the file after alternatives.php' );
$src = (string) file_get_contents( $dir . '/signage-platforms.php' );
\ok( ! preg_match( '/wp_insert_post|wp_update_post|update_post_meta|FAQPage"/', $src ) && ! array_intersect( $slugs, array_keys( cmp_pages() + alt_pages() + ( function_exists( __NAMESPACE__ . '\\omni_pages' ) ? omni_pages() : array() ) ) ), 'never writes a post, prints no FAQPage, and each page has one owner file' );
$man = array_column( array_values( array_filter( json_decode( (string) file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ), function ( $e ) { return 10063 === $e['id']; } ) )[0]['files'], null, 'name' );
foreach ( array( 'signage-platforms.php', 'alternatives.php', 'signage-answers.php', 'main.php' ) as $f ) {
	$b = (string) file_get_contents( $dir . '/' . $f );
	\ok( isset( $man[ $f ] ) && strlen( $b ) === $man[ $f ]['bytes'] && hash( 'sha256', $b ) === $man[ $f ]['sha256'], "MANIFEST.json lists $f with its bytes and sha256" );
}

/* The questions: one owner page each, tied to the target questions, sourced */
$refs = array();
$by   = array();
foreach ( $qs as $q ) {
	$by[ $q['ownerPath'] ][] = $q['order'];
	if ( 'visibility' === $q['source']['kind'] ) {
		$refs[ $q['source']['ref'] ] = $q['ownerPath'];
	}
	\ok( strlen( $q['question'] ) <= 300 && strlen( $q['answer'] ) <= 4000 && ! preg_match( '/[<>]/', $q['answer'] ) && ! isset( $q['status'] ) && '' !== $q['why'], "question fits, asks for no status: {$q['question']}" );
	\ok( $q['sources'] && count( $q['sources'] ) <= 10, "1 to 10 sources: {$q['question']}" );
	foreach ( $q['sources'] as $s ) {
		\ok( 0 === strpos( $s['url'], 'https://' ) && '' !== $s['publisher'] && ( 'help-article' === $s['kind'] ) === ( 0 === strpos( $s['url'], 'https://personalisationhub.com/support-centre/' ) ), "source is complete: {$s['url']}" );
	}
	/* a vendor named in an answer has its own page among the sources */
	foreach ( $vendors as $k => $v ) {
		\ok( 'ph' === $k || false === strpos( $q['answer'], $v['name'] ) || array_filter( $q['sources'], function ( $s ) use ( $v ) { return $s['publisher'] === $v['name']; } ), "{$q['question']}: a source for {$v['name']}" );
	}
}
foreach ( $pages as $slug => $p ) {
	\ok( range( 1, count( $by[ "/$slug/" ] ?? array( 0 ) ) ) === ( $by[ "/$slug/" ] ?? array() ) && count( $by[ "/$slug/" ] ) >= 2, "$slug: its own questions, in order" );
	foreach ( $p['targets'] as $t ) {
		\ok( "/$slug/" === ( $refs[ $t ] ?? '' ), "$slug: asks $t" );
	}
}
\ok( count( $refs ) === count( $ids ) && count( $by ) === count( $slugs ), 'each target question is asked once, on its own page' );

// Corrections after the fact check of 24 Dec 2026 (ticket QfiyxgaktTahLYTOWCHB).
$src_all = file_get_contents( __DIR__ . '/../snippets/ph-industry-enhancements/signage-platforms.php' );
\ok( 'Digital signage software for retail, with touch and sensor-based interactive displays that help shoppers explore and compare products.' === $vendors['scala']['what'] && array( 'Interactive experiences' => 'https://www.scala.com/solutions/interactive-experiences/', 'IXM Platform' => 'https://www.scala.com/ixm-platform/' ) === $vendors['scala']['src'], 'Scala: the corrected sentence and the two pages it rests on' );
\ok( false !== strpos( $src_all, "'Its guide explains how to set up an advertising network on your screens, and its Vengo app lets national programmatic campaigns bid for spots on them.', array( 'Ad networks' => 'https://screencloud.com/digital-signage/ad-network' )" ), 'ScreenCloud: the corrected ad-selling sentence, with the ad network page as its only source' );
\ok( false === stripos( $src_all, 'Lift and Learn' ) && false === stripos( $src_all, 'time slots or screen zones' ) && false === strpos( $src_all, 'monetize-your-stores-digital-signage' ) && false === strpos( $src_all, 'scala.com/en/' ), 'the statements and addresses that failed the fact check are gone' );
$sq = file_get_contents( __DIR__ . '/../data/signage-questions.json' );
\ok( false !== strpos( $sq, "ScreenCloud's guide explains how to set up an advertising network on your screens" ) && false === strpos( $sq, 'monetize-your-stores-digital-signage' ) && false === strpos( $sq, 'time slots or screen zones' ), 'the ScreenCloud question carries the same correction' );

fwrite( STDOUT, $fails ? "signage-platforms: $fails of $count checks FAILED\n" : "signage-platforms: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
