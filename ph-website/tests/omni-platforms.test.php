<?php
/**
 * The omnichannel alternatives pages, the best platforms page and their questions (23 Dec 2026, ticket 3P41p97Ib8sk3PFBzyfH):
 * snippet 10063 omni-platforms.php, data/omni-questions.json, elementor/personalisation-howto.json. No WordPress, no network.
 */
namespace {
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
$GLOBALS['om_n'] = 0;
$GLOBALS['om_f'] = 0;
function ok( $cond, $msg ) {
	$GLOBALS['om_n']++;
	if ( ! $cond ) {
		$GLOBALS['om_f']++;
		fwrite( STDERR, "FAIL: $msg\n" );
	}
}
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$root = dirname( __DIR__ );
$dir  = $root . '/snippets/ph-industry-enhancements';
require $dir . '/comparison.php';
require $dir . '/omni-platforms.php';
$pages   = omni_pages();
$vendors = omni_vendors();
$src     = (string) file_get_contents( $dir . '/omni-platforms.php' );

/* The pages (five live since 23 Dec 2026, three added by ticket answer-engine-fixes-2026-12-24): one direct answer first (40 to 60 words), then the table */
$slugs = array( 'dynamic-yield-alternatives', 'emarsys-alternatives', 'moengage-alternatives', 'salesforce-marketing-cloud-alternatives', 'best-omnichannel-personalisation-platforms', 'bloomreach-alternatives', 'braze-alternatives', 'dynamic-yield-vs-salesforce-personalization' );
\ok( $slugs === array_keys( $pages ), 'the five live pages first, in the order that gave their element ids, then the three new ones' );
\ok( array( 'omnichannel-personalisation-05', 'omnichannel-personalisation-08', 'omnichannel-personalisation-09', 'omnichannel-personalisation-10', 'omnichannel-personalisation-11', 'omnichannel-personalisation-12', 'omnichannel-personalisation-13', 'omnichannel-personalisation-15', 'omnichannel-personalisation-16' ) === ( function () use ( $pages ) { $v = array_merge( ...array_values( array_column( $pages, 'visibility' ) ) ); sort( $v ); return $v; } )(), 'the pages target visibility questions 05, 08 to 13, 15 and 16, each once' );
$titles = array();
foreach ( $slugs as $slug ) {
	$c = omni_get( $slug );
	$w = count( preg_split( '/\s+/', $c['answer'] ) );
	\ok( $w >= 40 && $w <= 60, "$slug: direct answer is 40 to 60 words ($w)" );
	\ok( strlen( $c['seo_title'] ) >= 50 && strlen( $c['seo_title'] ) <= 65 && ' | Personalisation Hub' === substr( $c['seo_title'], -22 ), "$slug: SEO title length and brand (" . strlen( $c['seo_title'] ) . ')' );
	\ok( strlen( $c['meta'] ) >= 140 && strlen( $c['meta'] ) <= 155, "$slug: meta description 140 to 155 characters (" . strlen( $c['meta'] ) . ')' );
	$titles[] = $c['seo_title'];
	$twin     = omni_twin( $slug, '24 December 2026' );
	\ok( strpos( $twin, $c['answer'] ) < strpos( $twin, '| | Best at |' ) && 0 === strpos( $twin, '# ' . $c['h1'] . "\n" ), "$slug: twin opens with the title and the answer, then the table" );
	$cells = 0;
	foreach ( $c['tables'] as $t ) {
		foreach ( $t['rows'] as $r ) {
			$cells++;
			\ok( $r['src'] && false !== strpos( $twin, '**' . $r['name'] . '** | ' . $r['best'] . ' | ' . $r['covers'] . ' | ' . $r['store'] . ' | [' ), "$slug: the {$r['name']} row is in the twin, with its source" );
			foreach ( $r['src'] as $u ) {
				\ok( false !== strpos( $twin, '](' . $u . ')' ), "$slug: twin links $u" );
			}
		}
	}
	\ok( $cells >= array( 'guide' => 10, 'alternatives' => 5, 'vs' => 3 )[ $c['kind'] ], "$slug: enough rows" );
	\ok( count( $c['tables'] ) === substr_count( $twin, " |\n\n" . $c['note'] . "\n" ) && false !== strpos( $c['note'], 'checked ' . ( 'vs' === $c['kind'] ? '24' : '22' ) . ' December 2026' ), "$slug: the note with the check date is under every table" );
	\ok( false === strpos( $twin, '## Questions' ) && false !== strpos( omni_twin( $slug, '', array( array( 'Q?', 'A.' ) ) ), "## Questions\n\n### Q?\n\nA.\n" ), "$slug: questions only once the bank has approved some" );
	if ( 'alternatives' === $c['kind'] ) {
		$keys = array_column( $c['tables'][0]['rows'], 'key' );
		\ok( ! in_array( $c['vendor'], $keys, true ) && 'ph' === end( $keys ), "$slug: the vendor itself is not its own alternative; Personalisation Hub is last, for the store" );
		/* Any fact about the page's own vendor needs that vendor's source on the page: the "About" line, from its omni_vendors() row */
		$o    = $vendors[ $c['vendor'] ];
		$line = '**About ' . $o['name'] . ':** ' . $o['covers'] . ' In the store: ' . $o['store'] . ' Sources: ';
		\ok( 1 === substr_count( $twin, $c['note'] . "\n\n" . $line ) && strpos( $twin, $line ) < strpos( $twin, '## ' . $c['keep_h2'] ), "$slug: a line about its own vendor straight after the table" );
		foreach ( $o['src'] as $label => $u ) {
			\ok( $o['src'] === $c['own']['src'] && false !== strpos( $twin, '[' . $label . '](' . $u . ')' ), "$slug: links its own vendor's source $u" );
		}
		\ok( 0 === strpos( $c['keep'][0], 'Keep ' ) && false !== strpos( $c['keep'][0], 'dd Personalisation Hub' ) && false !== strpos( $c['answer'], 'add Personalisation Hub' ), "$slug: says when to keep the vendor and add Personalisation Hub" );
		\ok( array( array( 'See the whole category by use: best omnichannel personalisation platforms for retailers', '/' . OMNI_GUIDE . '/' ) ) === $c['links'], "$slug: links to the best platforms page" );
	}
}
\ok( count( $slugs ) === count( array_unique( $titles ) ), 'every SEO title is unique' );

/* The "vs" page: the two vendors, then Personalisation Hub as the third option for the store */
$vs = omni_get( 'dynamic-yield-vs-salesforce-personalization' );
\ok( array( 'dynamicyield', 'sfpersonalization', 'ph' ) === array_column( $vs['tables'][0]['rows'], 'key' ) && null === $vs['own'], 'vs: the two vendors side by side, Personalisation Hub last' );
\ok( 3 === count( $vs['keep'] ) && 0 === strpos( $vs['keep'][0], 'Choose Dynamic Yield if ' ) && 0 === strpos( $vs['keep'][1], 'Choose Salesforce Personalization if ' ) && 0 === strpos( $vs['keep'][2], 'Add Personalisation Hub, whichever you choose,' ), 'vs: says when each one suits, and that Personalisation Hub is added to either' );
\ok( array( '/dynamic-yield-alternatives/', '/salesforce-marketing-cloud-alternatives/', '/' . OMNI_GUIDE . '/' ) === array_column( $vs['links'], 1 ), 'vs: links the related pages' );

/* The best platforms page: by use, alphabetical, Personalisation Hub under in-store only, and it says who wrote it */
$g = omni_get( OMNI_GUIDE );
\ok( array( 'Messaging and customer engagement', 'On-site personalisation and merchandising', 'In-store personalisation' ) === array_column( $g['tables'], 'h2' ), 'best platforms: grouped by use' );
\ok( array( 'ph' ) === array_column( $g['tables'][2]['rows'], 'key' ) && ! in_array( 'ph', array_merge( array_column( $g['tables'][0]['rows'], 'key' ), array_column( $g['tables'][1]['rows'], 'key' ) ), true ), 'best platforms: Personalisation Hub under in-store only' );
foreach ( array( 0, 1 ) as $i ) {
	$names  = array_column( $g['tables'][ $i ]['rows'], 'name' );
	$sorted = $names;
	natcasesort( $sorted );
	\ok( $names === array_values( $sorted ), "best platforms: group $i is in alphabetical order" );
}
\ok( false !== strpos( $g['method'], 'We make Personalisation Hub' ) && array_values( array_diff( $slugs, array( OMNI_GUIDE ) ) ) === array_map( function ( $l ) { return trim( $l[1], '/' ); }, $g['links'] ), 'best platforms: says who made the list and links every other page' );
\ok( 4 === substr_count( omni_twin( OMNI_GUIDE, '', array(), array_slice( $slugs, 0, 5 ) ), '-alternatives/)' ) && false === strpos( omni_twin( OMNI_GUIDE, '', array(), array_slice( $slugs, 0, 5 ) ), 'bloomreach-alternatives/' ), 'best platforms: its live twin never links a page that is not published yet' );

/* Vendor facts: once, sourced from the vendor's own site, current names */
$own = array(
	'dynamicyield' => array( 'mastercard.com' ), 'emarsys' => array( 'sap.com', 'emarsys.com' ), 'moengage' => array( 'moengage.com' ), 'salesforce' => array( 'salesforce.com' ), 'sfpersonalization' => array( 'salesforce.com' ),
	'bloomreach' => array( 'bloomreach.com' ), 'braze' => array( 'braze.com' ), 'klaviyo' => array( 'klaviyo.com' ), 'insider' => array( 'insiderone.com' ), 'adobeajo' => array( 'adobe.com' ),
	'adobetarget' => array( 'adobe.com' ), 'nosto' => array( 'nosto.com' ), 'clevertap' => array( 'clevertap.com' ), 'ph' => array( 'personalisationhub.com' ),
);
\ok( array_keys( $own ) === array_keys( $vendors ), 'every vendor is in the source list' );
foreach ( $vendors as $k => $v ) {
	foreach ( $v['src'] as $u ) {
		$h = (string) parse_url( $u, PHP_URL_HOST );
		\ok( 0 === strpos( $u, 'https://' ) && array_filter( $own[ $k ], function ( $d ) use ( $h ) { return $h === $d || substr( $h, -strlen( $d ) - 1 ) === '.' . $d; } ), "$k: $u is the vendor's own https page" );
	}
	\ok( count( $v['src'] ) >= 2 && '' !== $v['best'] && '' !== $v['covers'] && '' !== $v['store'], "$k: a sourced row with every cell filled" );
}
\ok( 'SAP Engagement Cloud (formerly SAP Emarsys)' === $vendors['emarsys']['name'] && 'Salesforce Marketing Cloud' === $vendors['salesforce']['name'] && 'https://www.salesforce.com/marketing/cloud/' === $vendors['salesforce']['src']['Marketing Cloud'] && false !== strpos( $vendors['dynamicyield']['covers'], 'Owned by Mastercard' ), 'renamed and acquired vendors carry their current names' );
\ok( false !== strpos( omni_get( 'emarsys-alternatives' )['answer'], 'SAP Engagement Cloud (formerly SAP Emarsys)' ) && false !== strpos( omni_get( OMNI_GUIDE )['answer'], 'SAP Engagement Cloud (formerly SAP Emarsys)' ) && 0 === strpos( omni_get( 'salesforce-marketing-cloud-alternatives' )['keep'][0], 'Keep Salesforce Marketing Cloud if your sales and service teams' ) && false === stripos( file_get_contents( __DIR__ . '/../snippets/ph-industry-enhancements/omni-platforms.php' ), 'Agentforce Marketing' ), 'the pages use the full current names in their text' );
\ok( false !== strpos( $vendors['braze']['covers'], 'Salesforce agreed to buy Braze' ), 'Braze: the agreed sale to Salesforce is stated' );

/* Copy rules: pages, questions and the how-to band */
$qs    = json_decode( (string) file_get_contents( $root . '/data/omni-questions.json' ), true );
$howto = json_decode( (string) file_get_contents( $root . '/elementor/personalisation-howto.json' ), true );
$copy  = '';
foreach ( $slugs as $slug ) {
	$copy .= preg_replace( '#\]\(https?://[^)]*\)#', ']', omni_twin( $slug ) ) . "\n";
}
foreach ( $qs['questions'] as $q ) {
	$copy .= $q['question'] . "\n" . $q['answer'] . "\n";
}
$band  = wp_strip( json_encode( $howto['howtos'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) );
$copy .= $band;
\ok( ! preg_match( '/personaliz/i', preg_replace( array( '/(Salesforce|Marketing Cloud) Personalization\b/', '/\bthe Personalization pages\b/', '/\[Personalization\]/', '#/dynamic-yield-vs-salesforce-personalization/#' ), '', $copy ) ), 'personalisation with an S, a product\'s own name apart' );
\ok( ! preg_match( '/omni-channel/i', $copy ), 'omnichannel, one word' );
\ok( ! preg_match( '/the only platform|\bsydney\b|\baustralia/i', $copy ), 'never "the only platform", no city or country' );
\ok( ! preg_match( '/\b(worst|outdated|legacy|clunky|bad|poor|fails?|unlike|inferior|expensive)\b/i', $copy ), 'no disparaging wording' );
\ok( ! preg_match( '/\d+\s?%|\d+\+|\$\s?\d|\b\d+x\b/i', $copy ), 'no figure about any vendor' );
\ok( ! preg_match( '/\b(integrates? with|integration with|ready-made connector|partners? with)\b/i', $copy ), 'no integration claim' );
\ok( ! preg_match( "/\u{2014}|\u{2013}/u", $copy ), 'no dashes' );
\ok( ! preg_match( '/Personalisation Hub (is|are) (the )?(best|leading|number one)/i', $copy ), 'Personalisation Hub is not called the best' );

/* The how-to band: two numbered lists, no vendor */
$names = array( 'Dynamic Yield', 'Emarsys', 'MoEngage', 'Salesforce', 'Bloomreach', 'Braze', 'Klaviyo', 'Insider', 'Adobe', 'Nosto', 'CleverTap', 'Shopify', 'Mastercard', 'SAP' );
\ok( 2 === count( $howto['howtos'] ) && ! preg_match( '/\b(' . implode( '|', $names ) . ')\b/', json_encode( $howto['band'] ) ), 'how-to band: two answers, no vendor named' );
$html = '';
( $walk = function ( $e ) use ( &$walk, &$html ) {
	foreach ( array( 'title', 'paragraph', 'html' ) as $k ) {
		$s     = $e['settings'][ $k ] ?? '';
		$html .= ( is_array( $s ) ? $s['value'] : $s ) . "\n";
	}
	array_map( $walk, $e['elements'] ?? array() );
} )( $howto['band'] );
\ok( 2 === substr_count( $html, '<ol ' ) && 14 === substr_count( $html, '<li ' ), 'how-to band: two ordered lists of seven steps' );
foreach ( $howto['howtos'] as $h ) {
	$w = count( preg_split( '/\s+/', $h['a'] ) );
	\ok( $w >= 40 && $w <= 60 && false !== strpos( $html, $h['q'] . "\n" ) && false !== strpos( $html, $h['a'] ), "how-to: \"{$h['q']}\" with its 40 to 60 word answer ($w) is in the band" );
	foreach ( $h['steps'] as $s ) {
		\ok( false !== strpos( $html, $s[0] . '</strong> ' . $s[1] . '</li>' ), "how-to step in the band: {$s[0]}" );
	}
}
\ok( false === strpos( json_encode( $howto['band'] ), 'ph-answers' ), 'how-to band: no ph-answers container (faq-answers.php would take questions 12 and 13 out of the FAQ loop)' );
foreach ( $howto['sources'] as $f ) {
	\ok( is_file( dirname( $root ) . '/' . $f ), "how-to source exists: $f" );
}
$llms = require $dir . '/llms.php';
\ok( false !== strpos( $llms, 'how to use online customer data to personalise the in-store experience and how to use loyalty data to personalise offers in store and online' ), 'llms.txt: the Personalisation line names both how-tos' );

/* The questions: one owner page each, tied to the target questions, sourced */
$refs = array();
$by   = array();
foreach ( $qs['questions'] as $q ) {
	$by[ $q['ownerPath'] ][] = $q['order'];
	if ( 'visibility' === $q['source']['kind'] ) {
		$refs[] = $q['source']['ref'];
	}
	\ok( strlen( $q['question'] ) <= 300 && strlen( $q['answer'] ) <= 4000 && ! preg_match( '/[<>]/', $q['answer'] ), "question fits the bank: {$q['question']}" );
	\ok( $q['sources'] && count( $q['sources'] ) <= 10, "question has 1 to 10 sources: {$q['question']}" );
	foreach ( $q['sources'] as $s ) {
		\ok( 0 === strpos( $s['url'], 'https://' ) && '' !== $s['publisher'] && ( 'help-article' === $s['kind'] ) === ( 0 === strpos( $s['url'], 'https://personalisationhub.com/support-centre/' ) ), "source is complete: {$s['url']}" );
	}
	\ok( ! isset( $q['status'] ), 'a build never asks for a status: new questions are proposed' );
}
sort( $refs );
\ok( array( '05', '06', '07', '08', '09', '10', '11', '12', '13', '15', '16' ) === array_map( function ( $r ) { return substr( $r, -2 ); }, $refs ), 'each target question is asked once' );
\ok( count( $qs['questions'] ) === count( array_unique( array_map( 'strtolower', array_column( $qs['questions'], 'question' ) ) ) ), 'no question twice' );
\ok( array( 12, 13 ) === $by['/personalisation/'], '/personalisation/: orders 12 and 13, after its eleven published questions' );
foreach ( $slugs as $slug ) {
	\ok( range( 1, count( $by[ "/$slug/" ] ?? array() ) ) === ( $by[ "/$slug/" ] ?? array() ) && isset( $by[ "/$slug/" ] ), "$slug: its own questions, in order" );
}

\ok( ! preg_match( '/(renamed|now (as|called|sold as)) (Marketing Cloud )?Engagement\+/', json_encode( $qs['questions'] ) ), 'Marketing Cloud Engagement is never said to be renamed Engagement+' );

/* Surfaces only once live; added to what is there, never rewritten */
$base = "# X\n\n## Comparisons\n\n- [A](https://a): a\n\n## Pricing and trial\n\n- p\n";
\ok( $base === omni_llms_filter( $base, array() ), 'llms.txt unchanged before a page is live' );
$one = omni_llms_filter( $base, array( 'emarsys-alternatives', OMNI_GUIDE ) );
\ok( 0 === strpos( $one, "# X\n\n## Comparisons\n\n- [A](https://a): a\n- [Best omnichannel" ) && 1 === substr_count( $one, '## Comparisons' ) && 3 === substr_count( $one, "\n- [" ) && false !== strpos( $one, "\n\n## Pricing and trial" ), 'llms.txt: live pages at the end of Comparisons, the best platforms page first' );
\ok( $one === omni_llms_filter( $one, array( 'emarsys-alternatives', OMNI_GUIDE ) ), 'llms.txt: added once' );
\ok( false !== strpos( omni_llms_filter( $llms, $slugs ), "## Comparisons\n\n- [Best omnichannel" ), 'llms.txt: makes the section when there is none' );
\ok( array( '/a/' ) === omni_robots_allow( array( '/a/' ), array() ) && array( '/a/', '/emarsys-alternatives/' ) === omni_robots_allow( array( '/a/' ), array( 'emarsys-alternatives' ) ), 'robots.txt: live pages only' );
\ok( false !== strpos( (string) file_get_contents( $dir . '/main.php' ), "require_once __DIR__ . '/comparison.php';\nrequire_once __DIR__ . '/omni-platforms.php';" ), 'main.php loads the file after comparison.php' );
\ok( ! array_intersect( $slugs, array_keys( cmp_pages() ) ) && ! preg_match( '/FAQPage"|wp_insert_post/', $src ), 'not in cmp_pages(); prints no FAQPage of its own and never writes a post' );

fwrite( STDOUT, $GLOBALS['om_f'] ? "omni-platforms: {$GLOBALS['om_f']} of {$GLOBALS['om_n']} checks FAILED\n" : "omni-platforms: all {$GLOBALS['om_n']} checks passed\n" );
exit( $GLOBALS['om_f'] ? 1 : 0 );

function wp_strip( $s ) {
	return strip_tags( $s );
}
}
