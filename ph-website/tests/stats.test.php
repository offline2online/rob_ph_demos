<?php
/**
 * php ph-website/tests/stats.test.php : the in-store retail media statistics page (snippet 10063 stats.php; ticket
 * Ln0LKfIbrUTiRubxMAtq). Checks that stats-data.php is exactly ph-website/data/retail-media-stats.json; the ticket's shape (20 to 30
 * live figures, every section filled, each figure one sentence with its number, year and an https link to its source, the quote
 * carrying the value, a two-sentence opening, a "How to cite" line, four questions); that every figure on the page, in the twin and in
 * the FAQPage JSON-LD comes from the data (changing one value in a copy of the data changes all three; a retired figure disappears;
 * "Last updated" is the newest lastVerified among live figures); that the Elementor page spec holds no figure and has the three mounts;
 * the copy rules; the llms.txt line, agent page and robots line only once live; and that the file is loaded by main.php and never
 * writes a post. Own process, no WordPress, no network.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_ST_TEST', 1 );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$root = dirname( __DIR__, 2 );
$dir  = $root . '/ph-website/snippets/ph-industry-enhancements';
require $dir . '/stats.php';

/* stats-data.php is the JSON, byte for byte (the build's own check) */
exec( 'node ' . escapeshellarg( $root . '/ph-website/tools/stats-build.mjs' ) . ' --check 2>&1', $b_out, $b_rc );
ok( 0 === $b_rc, 'stats-data.php matches ph-website/data/retail-media-stats.json (node ph-website/tools/stats-build.mjs): ' . implode( ' ', $b_out ) );
$json = json_decode( file_get_contents( $root . '/ph-website/data/retail-media-stats.json' ), true );
$d    = st_data();
ok( $json === $d, 'stats-data.php decodes to the same data as the JSON' );

/* The ticket's shape */
$live = st_live( $d );
ok( count( $live ) >= 20 && count( $live ) <= 30, '20 to 30 live figures (' . count( $live ) . ')' );
$want = array( 'market-size', 'in-store-vs-online', 'screens', 'buying', 'measurement', 'fuel-convenience', 'grocery' );
ok( array_column( $d['sections'], 'id' ) === $want, 'the seven sections, in the ticket\'s order' );
foreach ( $want as $s ) {
	ok( count( array_filter( $live, function ( $f ) use ( $s ) { return $f['section'] === $s; } ) ) >= 1, "section $s has a live figure" );
}
$ids = array();
foreach ( $d['figures'] as $f ) {
	$id = $f['id'];
	ok( ! isset( $ids[ $id ] ), "$id: unique id" );
	$ids[ $id ] = 1;
	foreach ( array( 'id', 'section', 'sentence', 'value', 'unit', 'measures', 'year', 'publisher', 'sourceTitle', 'sourceUrl', 'quote', 'lastVerified', 'status' ) as $k ) {
		ok( isset( $f[ $k ] ) && '' !== $f[ $k ], "$id: has $k" );
	}
	ok( in_array( $f['status'], array( 'live', 'retired' ), true ), "$id: status live or retired" );
	ok( 0 === strpos( $f['sourceUrl'], 'https://' ), "$id: https source" );
	ok( 1 === preg_match( '/^\d{4}-\d{2}-\d{2}$/', $f['lastVerified'] ), "$id: lastVerified is a date" );
	ok( false !== stripos( $f['quote'], (string) $f['value'] ), "$id: the quote carries the value" );
	ok( false !== strpos( $f['sentence'], rtrim( (string) $f['value'], 'x' ) ), "$id: the sentence carries the value" );
	ok( 1 === preg_match( '/^[A-Z0-9][^\n]*[.]$/', $f['sentence'] ) && 1 === preg_match_all( '/[.!?](\s|$)/', $f['sentence'] ), "$id: one sentence" );
	ok( 1 === preg_match( '/(19|20)\d\d/', $f['sentence'] ), "$id: the sentence says the year" );
	ok( (int) $f['year'] >= 2015 && (int) $f['year'] <= 2027, "$id: a plausible year" );
	ok( ! preg_match( '#(medium\.com|linkedin\.com|wikipedia\.org|blogspot\.|wordpress\.com)#i', $f['sourceUrl'] ), "$id: not a secondary blog" );
}
ok( 2 === count( $d['page']['opening'] ), 'a two-sentence answer-first opening' );
ok( false === strpos( implode( ' ', $d['page']['opening'] ), '%' ) && ! preg_match( '/\d/', implode( ' ', $d['page']['opening'] ) ), 'the opening holds no figure (figures live in the data rows only)' );
ok( 0 === strpos( $d['page']['cite'], 'How to cite this page:' ), 'a "How to cite this page" line' );
ok( 'In-store retail media statistics: market size, screens and measurement' === $d['page']['h1'], 'H1 is the ticket\'s wording' );
ok( 4 === count( $d['faq'] ), 'four questions' );

/* Rob's two BCG figures, word for word with their scope */
$bcg = array_values( array_filter( $live, function ( $f ) { return false !== strpos( $f['sourceUrl'], 'thinkwithgoogle.com' ); } ) );
ok( 2 === count( $bcg ), 'both BCG with Google figures are live' );
foreach ( $bcg as $f ) {
	ok( false !== strpos( $f['sentence'], '2020' ), $f['id'] . ': BCG figure dated 2020' );
}
$all_sent = implode( ' ', array_column( $live, 'sentence' ) );
ok( false !== strpos( $all_sent, 'up to 2x' ) && false !== strpos( $all_sent, 'up to 1.5x' ), '"up to" before 2x and 1.5x' );
ok( false === stripos( wp_json_encode_ish( $d ), '9 out of 10' ), 'no "9 out of 10" figure' );

/* Every figure on the page, the twin and the JSON-LD comes from the data */
$doc     = '<div data-elementor-id="9"><div class="e-con" id="ph-stats-figures"></div><h2>Q</h2><div id="ph-stats-faq"></div><div id="ph-stats-updated"></div></div>';
$page    = st_fill( $doc, $d );
$twin    = st_twin( $d );
$ld      = st_faq_ld( $d );
$ld_text = implode( ' ', array_map( function ( $q ) { return $q['acceptedAnswer']['text']; }, $ld['mainEntity'] ) );
foreach ( $live as $f ) {
	ok( false !== strpos( $page, htmlspecialchars( $f['sentence'], ENT_QUOTES, 'UTF-8' ) ), $f['id'] . ': on the page' );
	ok( false !== strpos( $page, 'href="' . htmlspecialchars( $f['sourceUrl'], ENT_QUOTES, 'UTF-8' ) . '" target="_blank" rel="noopener"' ), $f['id'] . ': source link opens in a new tab' );
	ok( false !== strpos( $twin, $f['sentence'] ) && false !== strpos( $twin, '(' . $f['sourceUrl'] . ')' ), $f['id'] . ': in the twin with its source' );
}
ok( $page === st_fill( $page, $d ), 'filling twice changes nothing' );
ok( 1 === substr_count( $page, 'data-phstats="figures"' ) && 1 === substr_count( $page, 'data-phstats="faq"' ) && 1 === substr_count( $page, 'data-phstats="updated"' ), 'each block once' );
ok( '<div>x</div>' === st_fill( '<div>x</div>', $d ), 'no container, nothing printed' );
ok( count( $ld['mainEntity'] ) === 4 && 'FAQPage' === $ld['@type'], 'FAQPage with four questions' );
foreach ( st_faq( $d ) as $i => $qa ) {
	ok( $ld['mainEntity'][ $i ]['name'] === $qa[0] && $ld['mainEntity'][ $i ]['acceptedAnswer']['text'] === $qa[1], 'JSON-LD question ' . ( $i + 1 ) . ' equals the visible one' );
	ok( false !== strpos( $page, htmlspecialchars( $qa[1], ENT_QUOTES, 'UTF-8' ) ), 'visible answer ' . ( $i + 1 ) );
	ok( false !== strpos( $twin, '### ' . $qa[0] . "\n\n" . $qa[1] ), 'twin answer ' . ( $i + 1 ) );
	ok( false === strpos( $qa[1], '{{' ), 'answer ' . ( $i + 1 ) . ' has no unfilled token' );
	$words = str_word_count( $qa[1] );
	ok( $words >= 25 && $words <= 140, 'answer ' . ( $i + 1 ) . ' is 25 to 140 words (' . $words . ')' );
}
$newest = max( array_column( $live, 'lastVerified' ) );
ok( st_updated_iso( $d ) === $newest && false !== strpos( $page, 'Last updated: <time datetime="' . $newest . '">' ) && false !== strpos( $twin, 'Last updated: ' . st_updated( $d ) ), '"Last updated" is the newest lastVerified among live figures, on the page and in the twin' );
ok( $ld['dateModified'] === $newest, 'FAQPage dateModified is the same date' );

/* Change one value in a test copy: page, twin and JSON-LD all follow */
$quoted = array();
foreach ( $d['faq'] as $qa ) {
	preg_match_all( '/\{\{([a-z0-9-]+)\}\}/', $qa['a'], $m );
	$quoted = array_merge( $quoted, $m[1] );
}
$target = $quoted[0];
$copy   = $d;
foreach ( $copy['figures'] as &$f ) {
	if ( $f['id'] === $target ) {
		$old             = $f['sentence'];
		$f['sentence']   = str_replace( (string) $f['value'], '999.9', $f['sentence'] );
		$f['value']      = '999.9';
		$f['lastVerified'] = '2031-01-05';
	}
}
unset( $f );
ok( false !== strpos( st_fill( $doc, $copy ), '999.9' ) && false === strpos( st_fill( $doc, $copy ), htmlspecialchars( $old, ENT_QUOTES, 'UTF-8' ) ), 'a changed value changes the page' );
ok( false !== strpos( st_twin( $copy ), '999.9' ), 'a changed value changes the twin' );
ok( false !== strpos( st_faq_ld_json( $copy ), '999.9' ), 'a changed value changes the FAQPage JSON-LD' );
ok( false !== strpos( st_fill( $doc, $copy ), 'datetime="2031-01-05"' ), 'a newer lastVerified moves "Last updated"' );
$copy2 = $d;
foreach ( $copy2['figures'] as &$f ) {
	if ( $f['id'] === $target ) {
		$f['status'] = 'retired';
	}
}
unset( $f );
ok( false === strpos( st_fill( $doc, $copy2 ), htmlspecialchars( $old, ENT_QUOTES, 'UTF-8' ) ) && false === strpos( st_twin( $copy2 ), $old ), 'a retired figure leaves the page, the twin and the answers' );

/* The Elementor page holds no figure: its text is the page block, the figures are filled by this file */
$spec = file_get_contents( $root . '/ph-website/elementor/stats-page.json' );
foreach ( array( 'ph-stats-figures', 'ph-stats-faq', 'ph-stats-updated' ) as $mount ) {
	ok( 1 === preg_match_all( '/"_cssid":\s*\{\s*"\$\$type":\s*"string",\s*"value":\s*"' . $mount . '"/', $spec ), "spec has the $mount container once" );
}
foreach ( $live as $f ) {
	ok( false === strpos( $spec, $f['sentence'] ) && false === strpos( $spec, $f['sourceUrl'] ), $f['id'] . ': not typed in the Elementor spec' );
}
ok( 1 === substr_count( $spec, '"h1"' ), 'the spec has one H1' );
exec( 'node -e ' . escapeshellarg( 'import("' . $root . '/ph-website/tools/stats-pages.mjs").then(m=>{const s=JSON.stringify(m.pageData());process.stdout.write(String((s.match(/\{\{/g)||[]).length)+" "+(s.includes("ph-stats-figures")?1:0))})' ) . ' 2>&1', $pd_out, $pd_rc );
ok( 0 === $pd_rc && '0 1' === trim( implode( '', $pd_out ) ), 'stats-pages.mjs fills every token in the spec: ' . implode( ' ', $pd_out ) );

/* Copy rules on everything the page shows */
$shown = $page . ' ' . $twin . ' ' . implode( ' ', array_map( function ( $x ) { return is_array( $x ) ? implode( ' ', $x ) : $x; }, $d['page'] ) );
$words_only = implode( ' ', array_column( $live, 'sentence' ) ) . ' ' . implode( ' ', array_column( st_faq( $d ), 1 ) ) . ' ' . implode( ' ', array_map( function ( $x ) { return is_array( $x ) ? implode( ' ', $x ) : $x; }, $d['page'] ) );
ok( ! preg_match( '/personaliz/i', $shown ), '"personalisation" with an S' );
ok( ! preg_match( '/\b(sydney|australia|australian)\b/i', $words_only ), 'no Sydney or Australia positioning' );
ok( ! preg_match( '/\b(walmart|amazon(?! web services)|kroger|tesco|sainsbury|target corp|costco|instacart|criteo|the trade desk|vistar|broadsign|stroer|ströer|hivestack|place exchange|google|meta|seven-eleven|7-eleven|circle k|bp|shell|exxon|coles|woolworths|aldi|lidl|carrefour|ocado|dunnhumby|cooler screens|scala|navori|samsung|lg)\b/i', $words_only ), 'no retailer, competitor, platform or DSP named in the page\'s own words' );
ok( ! preg_match( '/the only platform|market[- ]leading|world[- ]leading|#1\b/i', $words_only ), 'no PH superiority claim' );
ok( ! preg_match( '/Personalisation Hub (delivers|guarantees|increases|boosts)/i', $words_only ), 'no PH outcome claim' );

/* Live-only surfaces */
$llms = "# Personalisation Hub\n\n## Retail media\n\n- a line\n\n## Pricing and trial\n\n- trial\n";
ok( $llms === st_llms_filter( $llms, false, $d ), 'llms.txt unchanged until the page is live' );
$l2 = st_llms_filter( $llms, true, $d );
ok( 1 === substr_count( $l2, ST_URL . '?format=md' ) && preg_match( '/## Retail media\n\n- a line\n- \[In-store Retail Media Statistics\]/', $l2 ), 'llms.txt: one line at the end of "## Retail media"' );
ok( false !== strpos( $l2, (string) count( $live ) . ' sourced figures' ) && false !== strpos( $l2, 'Last updated ' . st_updated( $d ) ), 'llms.txt line carries the figure count and the date from the data' );
ok( $l2 === st_llms_filter( $l2, true, $d ), 'never twice' );
ok( null === st_agent_page( false, $d ) && st_twin( $d ) === st_agent_page( true, $d )['md'], 'agent page only once live, with the twin' );
ok( array( '/x/' ) === st_robots_allow( array( '/x/' ), false ) && in_array( ST_PATH, st_robots_allow( array( '/x/' ), true ), true ), 'robots allow line only once live' );

/* Loaded by main.php; never writes a post */
ok( false !== strpos( file_get_contents( $dir . '/main.php' ), "require_once __DIR__ . '/stats.php';" ), 'main.php loads stats.php' );
$src = file_get_contents( $dir . '/stats.php' );
ok( ! preg_match( '/wp_insert_post|wp_update_post|update_post_meta|wp_delete_post/', $src ), 'stats.php never writes a post' );
ok( false === strpos( $src, 'echo' ) || 4 === substr_count( $src, 'echo ' ), 'stats.php prints only the head style, JSON-LD, alternate link and the twin' );

function wp_json_encode_ish( $x ) {
	return json_encode( $x );
}

fwrite( STDOUT, $fails ? "stats.test.php: $fails of $count FAILED\n" : "stats.test.php: all $count passed\n" );
exit( $fails ? 1 : 0 );
}
