<?php
/**
 * The digital signage angle pages, the Retail Media band, the lines that link to them and their questions (24 Dec 2026, ticket
 * 3Ik60BYnBoph6BMBAjpJ): snippet 10063 signage-angles.php, what it changed in signage-answers.php and ai-surface.php, and
 * data/signage-angle-questions.json. Own process, no WordPress, no network.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
define( 'PH_SA_TEST', 1 );
define( 'PH_TELCO_MODEL_TEST', 1 );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$root = dirname( __DIR__ );
$dir  = $root . '/snippets/ph-industry-enhancements';
require $dir . '/comparison.php';
require $dir . '/alternatives.php';
require $dir . '/signage-angles.php';
require $dir . '/signage-answers.php';
$pages = siga_pages();
$band  = siga_band();
$help  = siga_help();
$words = function ( $t ) { return count( preg_split( '/\s+/', trim( $t ) ) ); };
$known = function ( $keys ) use ( $help ) {
	return $keys && ! array_filter( $keys, function ( $k ) use ( $help ) { return ! isset( $help[ $k ] ) && 1 !== preg_match( '#^page:/[a-z0-9/-]+/$#', $k ); } );
};

/* One place per target question: 05 stays on /digital-signage/, 11 is a band, 12 and 14 have a page */
\ok( array( SIGA_LOYALTY => 'retail-digital-signage-12', SIGA_SELF => 'retail-digital-signage-14' ) === array_column( array_map( function ( $s, $p ) { return array( $s, $p['target'] ); }, array_keys( $pages ), $pages ), 1, 0 ), 'two pages, for questions 12 and 14' );
\ok( 'retail-digital-signage-11' === $band['target'] && 'retail-media' === $band['key'], 'question 11 is a band on the Retail Media page, not a page' );
$five = array_values( array_filter( sa_content(), function ( $s ) { return in_array( 'retail-digital-signage-05', $s['targets'], true ); } ) );
\ok( 1 === count( $five ) && 'How does personalised in-store digital signage work?' === $five[0]['question'] && 'It picks what each screen plays from signals about the store and the people in it, instead of one loop for everyone. With Personalisation Hub, a campaign can match the store, the reasons people are queueing, an anonymous estimate of who is passing, or a known customer who has checked in on their phone.' === $five[0]['answer'], 'question 05 stays on /digital-signage/, question and answer word for word as they went live on 23 Dec 2026' );
\ok( array( 'The store', 'Weather and stock', 'The queue', 'A passer-by', 'A known customer' ) === array_column( $five[0]['rows'], 0 ) && in_array( '/' . SIGA_LOYALTY . '/', $five[0]['links'], true ), 'question 05 gained one row and the link to the loyalty and POS page' );
\ok( 'How do you protect digital signage from being hacked?' !== $pages[ SIGA_SELF ]['h1'] && ! preg_match( '/hack/i', json_encode( $pages ) ), 'the hacking question stays with /digital-signage/' );

$copy = '';
foreach ( $pages as $slug => $p ) {
	$twin  = siga_twin( $slug, '24 December 2026' );
	$copy .= preg_replace( '#\]\(https?://[^)]*\)#', ']', $twin ) . "\n";
	$w     = $words( $p['answer'] );
	\ok( $w >= 40 && $w <= 60, "$slug: the answer is 40 to 60 words ($w)" );
	\ok( strlen( $p['title'] ) >= 50 && strlen( $p['title'] ) <= 64 && ' | Personalisation Hub' === substr( $p['title'], -22 ), "$slug: SEO title (" . strlen( $p['title'] ) . ')' );
	\ok( strlen( $p['meta'] ) >= 140 && strlen( $p['meta'] ) <= 155, "$slug: meta description (" . strlen( $p['meta'] ) . ')' );
	\ok( $known( $p['src'] ), "$slug: the answer has its sources" );
	\ok( count( $p['check'] ) >= 3 && count( $p['check'] ) <= 6 && ! array_filter( $p['check'], function ( $c ) { return '?' !== substr( $c, -1 ); } ), "$slug: what to check, as questions" );
	/* the table: every row filled, sourced and in the twin */
	$t = $p['table'];
	\ok( count( $t['rows'] ) >= 4 && count( $t['rows'] ) <= 7 && count( $t['rows'] ) === count( $t['row_src'] ), "$slug: a short table, one source entry per row" );
	foreach ( $t['rows'] as $i => $r ) {
		\ok( count( $r ) === count( $t['cols'] ) && $known( $t['row_src'][ $i ] ), "$slug: row {$r[0]} is filled and sourced" );
		\ok( false !== strpos( $twin, '| **' . $r[0] . '** | ' . implode( ' | ', array_slice( $r, 1 ) ) . ' |' ), "$slug: row {$r[0]} is in the twin" );
	}
	foreach ( $p['sections'] as $s ) {
		\ok( false !== strpos( $twin, "\n## " . $s['h2'] . "\n" ) && in_array( $s['list'], array( 'ul', 'ol', 'p' ), true ), "$slug: section {$s['h2']}" );
		foreach ( $s['items'] as $it ) {
			\ok( $known( $it[1] ) && false !== strpos( $twin, $it[0] ), "$slug: sourced, and in the twin: {$it[0]}" );
		}
	}
	/* order: H1, answer, button, what to check, table, then the links and the closing button */
	$at = array_map( function ( $x ) use ( $twin ) { return strpos( $twin, $x ); }, array( '# ' . $p['h1'], $p['answer'], '[' . alt_labels()['cta'][0] . ']', '## What to check', '## ' . $t['h2'], '## ' . $p['sections'][0]['h2'], 'Help Centre: ', 'Read more: ', 'Try it: ' ) );
	$so = $at;
	sort( $so );
	\ok( ! in_array( false, $at, true ) && $so === $at && 0 === $at[0], "$slug: the twin is in page order" );
	\ok( 1 === preg_match( '/\|\n\n## /', $twin ), "$slug: nothing is written under the table" );
	\ok( false !== strpos( $twin, sec_claim() . ' ' . sec_mirror() ), "$slug: the shared security wording" );
	/* links */
	\ok( count( $p['help'] ) >= 3 && ! array_diff( $p['help'], array_keys( $help ) ), "$slug: links its Help Centre articles" );
	\ok( in_array( '/digital-signage/', $p['more'], true ) && in_array( '/industries/retail-media/#' . SIGA_BAND_ID, $p['more'], true ) && ! in_array( "/$slug/", $p['more'], true ), "$slug: links /digital-signage/ and the band, not itself" );
	$other = array_values( array_diff( array_keys( $pages ), array( $slug ) ) )[0];
	\ok( false !== strpos( $twin, "/$other/)" ) && false === strpos( siga_twin( $slug, '', array(), array( $slug ) ), "/$other/)" ), "$slug: the twin links the other page only while it is live" );
	\ok( false === strpos( $twin, '## Questions' ) && false !== strpos( siga_twin( $slug, '', array( array( 'Q?', 'A.' ) ) ), "## Questions\n\n### Q?\n\nA.\n" ), "$slug: questions only once published" );
	/* the picture: from this site's library, described, and never a blank screen */
	\ok( 0 === strpos( $p['image']['url'], SIGA_SITE . '/wp-content/uploads/' ) && 1 === preg_match( '/screens? .*(shows?|showing) /', $p['image']['alt'] ), "$slug: the picture shows a screen with content" );
}
\ok( SEC_ROW === $pages[ SIGA_SELF ]['table']['rows'][0][0] && sec_cell( 'your' ) === $pages[ SIGA_SELF ]['table']['rows'][0][1], 'self-hosted: the shared Security and hosting row comes first' );
$h2 = array_column( $pages[ SIGA_SELF ]['sections'], null, 'h2' );
\ok( sec_suits() === $h2['When self-hosting suits you better']['items'][0][0] && sec_vendor_suits() === $h2['When a vendor-hosted platform suits you better']['items'][0][0] && isset( $h2['What it costs in effort'] ), 'self-hosted: what it costs in effort, and when each option suits, in the shared words' );
\ok( false !== strpos( $copy, 'Until one is active, every IP address has access.' ) && false !== strpos( $copy, 'uses one AWS Availability Zone' ) && false !== strpos( $copy, 'Pay AWS separately' ), 'self-hosted: the limits are said' );
\ok( false !== strpos( $copy, 'A sale does not switch a screen by itself.' ), 'loyalty and POS: says that a sale does not switch a screen' );

/* The Retail Media band */
$w = $words( $band['answer'] );
\ok( $w >= 40 && $w <= 60 && $known( $band['src'] ), "band: a sourced answer of 40 to 60 words ($w)" );
\ok( array( 'Slots', 'Direct deals', 'Programmatic guaranteed', 'Open auction', 'Approvals', 'Shopper data', 'Measurement' ) === array_column( $band['rows'], 0 ) && count( $band['rows'] ) === count( $band['row_src'] ) && ! array_filter( $band['row_src'], function ( $s ) use ( $known ) { return ! $known( $s ); } ), 'band: slots, the three ways to sell, approvals and measurement, each sourced' );
$bmd   = siga_band_md();
$copy .= preg_replace( '#\]\([^)]*\)#', ']', $bmd );
foreach ( $band['rows'] as $r ) {
	\ok( false !== strpos( $bmd, "| **{$r[0]}** | {$r[1]} |" ), "band: row {$r[0]} is in the twin" );
}
/* its rows say what that page's own published answers say */
$bank = json_decode( (string) file_get_contents( $root . '/data/faq-migration-source.json' ), true );
$rm   = '';
foreach ( $bank['entries'] ?? $bank['questions'] ?? $bank as $e ) {
	$rm .= '/industries/retail-media/' === ( $e['ownerPath'] ?? '' ) ? $e['answer'] . "\n" : '';
}
foreach ( array( 'rotation is split into slots', 'keeps some for its own campaigns and sells the rest', 'by store, screen and daypart, at a fixed price over an agreed period', 'programmatic guaranteed deal through a DSP', 'deals for named buyers', 'in open auction for slots left unsold', 'only the criteria the retailer offers, and nothing plays until the retailer approves it', 'the slot, the screen\'s location and venue type, and the floor price, but never shopper or loyalty data', 'sales of the advertised products, store by store and screen by screen' ) as $x ) {
	\ok( false !== strpos( $rm, $x ), "the Retail Media page's answers say: $x" );
}

/* Every Help Centre statement still stands, every article exists at the address linked */
foreach ( $help as $k => $a ) {
	$f = dirname( $root ) . '/faq/data/articles/' . $a[2] . '.json';
	$j = is_file( $f ) ? json_decode( (string) file_get_contents( $f ), true ) : array();
	\ok( isset( $j['slug'] ) && basename( $a[0] ) === $j['slug'] && 'published' === ( $j['status'] ?? '' ), "Help Centre article $k: " . $a[0] );
	$text = preg_replace( '/\[([^\]]*)\]\([^)]*\)/', '$1', str_replace( '*', '', html_entity_decode( strip_tags( $j['bodyMd'] ?? '' ), ENT_QUOTES ) ) );
	foreach ( siga_proof()[ $k ] ?? array() as $say ) {
		\ok( false !== strpos( preg_replace( '/\s+/', ' ', $text ), $say ), "Help Centre $k still says: $say" );
	}
}
\ok( ! array_diff( array_keys( siga_proof() ), array_keys( $help ) ) && count( siga_proof() ) >= 12, 'every proof names an article' );

/* The lines on the other pages */
$lines = siga_lines();
\ok( array( 'home', 'grocery', 'convenience', 'retail-media' ) === array_keys( $lines ), 'a line on the home page and three industry pages' );
foreach ( $lines as $k => $l ) {
	$to    = array_column( array_filter( $l, 'is_array' ), 1 );
	$copy .= implode( '', array_map( function ( $x ) { return is_array( $x ) ? $x[0] : $x; }, $l ) ) . "\n";
	\ok( ! array_diff( array( '/' . SIGA_LOYALTY . '/', '/' . SIGA_SELF . '/' ), $to ), "$k: links both pages" );
}
\ok( in_array( '/digital-signage/', array_column( array_filter( $lines['home'], 'is_array' ), 1 ), true ) && in_array( '/industries/retail-media/#' . SIGA_BAND_ID, array_column( array_filter( $lines['home'], 'is_array' ), 1 ), true ), 'the home page links all four answers' );

/* The industry twins follow the page */
if ( ! defined( __NAMESPACE__ . '\\IND_CONNECTED_H' ) ) {
	define( __NAMESPACE__ . '\\IND_CONNECTED_H', 'Connected across app, web and store' );
}
\ok( false !== strpos( (string) file_get_contents( $dir . '/industry-answers.php' ), "const IND_CONNECTED_H = 'Connected across app, web and store';" ), 'the connected heading is the one in industry-answers.php' );
$md  = "# X\n\n## A\n\na\n\n## " . IND_CONNECTED_H . "\n\nc\n\n## FAQ\n\nq\n";
$all = '[{"_element_id":"' . SIGA_BAND_ID . '"},{"_cssid":{"value":"' . SIGA_LINE_ID . '"}}]';
\ok( $md === siga_industry_twin( $md, 'grocery', '[]' ) && $md === siga_industry_twin( $md, 'telco', $all ), 'a twin is unchanged until its page carries the line' );
$g = siga_industry_twin( $md, 'grocery', $all );
\ok( false !== strpos( $g, "\nc\n\n" . siga_line_md( 'grocery' ) . "\n\n## FAQ\n\nq\n" ) && false === strpos( $g, $band['question'] ) && $g === siga_industry_twin( $g, 'grocery', $all ), 'the line ends the connected section, once; the band is on Retail Media only' );
$m = siga_industry_twin( $md, 'retail-media', $all );
\ok( false !== strpos( $m, "\na\n\n## " . $band['question'] . "\n\n" . $band['answer'] ) && strpos( $m, $band['question'] ) < strpos( $m, IND_CONNECTED_H ) && $m === siga_industry_twin( $m, 'retail-media', $all ), 'the band is a section straight before the connected one, once' );
\ok( false !== strpos( (string) file_get_contents( $dir . '/ai-surface.php' ), "apply_filters( 'ph_industry_twin', \$md, \$key )" ), 'ai-surface.php passes each industry twin to the filter' );

/* llms.txt */
$llms = (string) require $dir . '/llms.php';
\ok( $llms === siga_llms_filter( $llms, array(), false ), 'llms.txt is unchanged before anything is live' );
$on = siga_llms_filter( $llms, array_keys( $pages ), true );
\ok( 1 === preg_match( '#\n- \[Digital Signage\][^\n]*\n- \[' . preg_quote( $pages[ SIGA_LOYALTY ]['h1'], '#' ) . '\]\(https://personalisationhub\.com/' . SIGA_LOYALTY . '/\?format=md\): [^\n]*\n- \[' . preg_quote( $pages[ SIGA_SELF ]['h1'], '#' ) . '\][^\n]*\n- \[Amazon#', $on ), 'llms.txt: the two pages straight after Digital Signage' );
\ok( 1 === preg_match( '/\n## Retail media\n.*?\n- \[' . preg_quote( $band['question'], '/' ) . '\]\([^)]*#' . SIGA_BAND_ID . '\): [^\n]*\n\n## /s', $on ) && $on === siga_llms_filter( $on, array_keys( $pages ), true ), 'llms.txt: the band\'s question ends "## Retail media"; a second run changes nothing' );
\ok( false === strpos( siga_llms_filter( $llms, array( SIGA_SELF ), false ), SIGA_LOYALTY ), 'llms.txt: only the live page' );
\ok( false !== strpos( sa_llms_filter( $on, true ), sa_llms_text() . "\n- [" . $pages[ SIGA_LOYALTY ]['h1'] ), 'llms.txt: the Digital Signage line still gains its questions' );

/* /digital-signage/: its answer-first sections stay (four since ticket q7L6Cy5Gm5tngSw6Ri1B took out the competitor comparison), and it links to the pages */
$sa = sa_content();
\ok( 4 === count( $sa ) && in_array( '/' . SIGA_SELF . '/', $sa[0]['links'], true ), '/digital-signage/ keeps its four sections and its security section links the self-hosted page' );
$sum = sa_page_edit()['summaries'];
$to  = array();
foreach ( $sum as $id => $s ) {
	$text  = implode( '', array_map( function ( $x ) use ( &$to ) { if ( is_array( $x ) ) { $to[] = $x[1]; return $x[0]; } return $x; }, $s['new'] ) );
	$copy .= $text . "\n";
	\ok( $words( $text ) <= 45 && $words( $text ) < $words( strip_tags( $s['old'] ) ) + 5 && false === strpos( $s['old'], 'href' ), "summary $id: short, and it replaces a text with no link" );
}
\ok( 3 === count( $sum ) && array( '/' . SIGA_LOYALTY . '/', '/' . SIGA_LOYALTY . '/', '/industries/retail-media/#' . SIGA_BAND_ID ) === $to, 'three lower sections are summaries that link to the page that answers them' );

/* The questions: one owner page each, in the page's words, sourced */
$qs   = json_decode( (string) file_get_contents( $root . '/data/signage-angle-questions.json' ), true )['questions'];
$refs = array();
$own  = array();
foreach ( $qs as $q ) {
	$copy                    .= $q['question'] . "\n" . $q['answer'] . "\n";
	$own[ $q['ownerPath'] ][] = array( $q['order'], $q['ownerPageId'] );
	if ( 'visibility' === $q['source']['kind'] ) {
		$refs[ $q['source']['ref'] ] = $q['ownerPath'];
	}
	$w = $words( $q['answer'] );
	\ok( $w >= 40 && $w <= 65 && ! isset( $q['status'] ) && 0 === strpos( $q['id'], 'q-' ) && '' !== $q['why'], "question: short answer ($w words), asks for no status: {$q['question']}" );
	foreach ( $q['sources'] as $s ) {
		$ours = array_column( siga_help_links( array_keys( $help ) ), 0, 1 );
		\ok( 'help-article' === $s['kind'] ? ( $ours[ $s['url'] ] ?? '' ) === $s['title'] : 'product-doc' === $s['kind'] && SIGA_SITE . '/industries/retail-media/' === $s['url'], "question source: {$s['url']}" );
	}
	\ok( count( $q['sources'] ) >= 3, "question has its sources: {$q['question']}" );
}
\ok( array( 'retail-digital-signage-12' => '/' . SIGA_LOYALTY . '/', 'retail-digital-signage-14' => '/' . SIGA_SELF . '/', 'retail-digital-signage-11' => '/industries/retail-media/' ) === $refs, 'each target question has one owner page' );
\ok( array( 1, 2 ) === array_column( $own[ '/' . SIGA_LOYALTY . '/' ], 0 ) && array( 1, 2 ) === array_column( $own[ '/' . SIGA_SELF . '/' ], 0 ) && array( array( 25, 9971 ) ) === $own['/industries/retail-media/'], 'the questions are in order on their pages' );
$last = end( $qs );
\ok( $band['question'] === $last['question'] && $band['answer'] === $last['answer'], 'the band and its Answer Engine entry have the same words' );

/* Copy rules on everything above */
\ok( ! preg_match( '/personaliz/i', $copy ), 'personalisation with an s' );
\ok( ! preg_match( '/Fusion Signage|OptiSigns|Yodeck|ScreenCloud|Broadsign|onQ|Engagis|BrightSign|Vistar|Navori|Scala|Mood Media|Criteo/i', $copy ), 'no other vendor is named' );
\ok( ! preg_match( '/breach|hacked|\bhack\b|incident|attackers|invidis|botnet|ransom/i', $copy ), 'no security incident' );
\ok( ! preg_match( '/unhackable|cannot be hacked|the most secure|safer than|more secure than|ISO 27001|SOC 2|certified/i', $copy ), 'no absolute security claim and no certification' );
\ok( ! preg_match( '/\d+\s?%|\buplift\b|\bthe only\b|\bthe best\b|\bnumber one\b|\bsydney\b|\baustralia/i', $copy ), 'no sales uplift, no superlative, no city' );
\ok( ! preg_match( "/\u{2014}|\u{2013}/u", $copy ), 'no dashes' );
$price = 'USD 99 per display per month, on top of the Base Platform Licence of USD 5,000 per instance per month';
\ok( 1 === substr_count( $copy, $price ) && ! preg_match( '/USD|[$£€]\s?\d/', str_replace( $price, '', $copy ) ) && false !== strpos( (string) file_get_contents( $root . '/snippets/ph-agent-endpoint/faq-data.php' ), $price ), 'one price, in the words of the published cost answer' );
foreach ( explode( "\n", $copy ) as $line ) {
	\ok( false === stripos( str_replace( sec_mirror(), '', $line ), 'shared infrastructure' ), 'shared infrastructure only in the shared line' );
}
\ok( 1 === substr_count( (string) file_get_contents( $dir . '/security-claim.php' ), "const SEC_CORE" ) && false === strpos( (string) file_get_contents( $dir . '/signage-angles.php' ), SEC_CORE ), 'signage-angles.php holds no copy of the security wording' );

/* The file, its place and the manifest */
$src = (string) file_get_contents( $dir . '/signage-angles.php' );
\ok( ! preg_match( '/wp_insert_post|wp_update_post|update_post_meta|FAQPage"|the_content/', $src ), 'it writes no post, prints nothing into a page and no FAQPage' );
\ok( false !== strpos( (string) file_get_contents( $dir . '/main.php' ), "require_once __DIR__ . '/signage-platforms.php';\nrequire_once __DIR__ . '/signage-angles.php';" ), 'main.php loads it after signage-platforms.php' );
$man = array_column( array_values( array_filter( json_decode( (string) file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ), function ( $e ) { return 10063 === $e['id']; } ) )[0]['files'], null, 'name' );
foreach ( array( 'signage-angles.php', 'signage-answers.php', 'ai-surface.php', 'main.php' ) as $f ) {
	$b = (string) file_get_contents( $dir . '/' . $f );
	\ok( isset( $man[ $f ] ) && strlen( $b ) === $man[ $f ]['bytes'] && hash( 'sha256', $b ) === $man[ $f ]['sha256'], "MANIFEST.json lists $f with its bytes and sha256" );
}

fwrite( STDOUT, $fails ? "signage-angles: $fails of $count checks FAILED\n" : "signage-angles: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
