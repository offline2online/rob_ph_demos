<?php
/**
 * php ph-website/tests/faq-answers.test.php : answer-first sections from the question bank (snippet 10063 faq-answers.php, ticket
 * LfaRMA7R22tpixAwyTDK). An answer written as a direct answer plus steps or points becomes a section; every other answer stays in the FAQ;
 * the named container is the only place it prints; /llms.txt carries the direct answers; no question or answer text lives in the snippet.
 * Own process, no WordPress.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'PH_FAQ_TEST', 1 );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/faq-entries.php';
require $dir . '/faq-answers.php';
$src = (string) file_get_contents( $dir . '/faq-answers.php' );

$steps  = faq_answer_html( "Over a standard. It is <safe> & simple.\n\n1. Connect it. Use version 2.6 now.\n\n2. Approve it. Nothing plays before.\n\nSee [the guide](/guide/)." );
$points = faq_answer_html( "Yes. It is a subscription.\n\n- Who runs it? Your team.\n\n- Display fee. Per display." );
$plain  = faq_answer_html( 'Yes. One paragraph, version 2.6 included.' );
$two    = faq_answer_html( "First paragraph.\n\nSecond paragraph." );

/* What is a section */
ok( faq_is_section( $steps ) && faq_is_section( $points ), 'a direct answer plus steps, or plus points, is a section' );
ok( ! faq_is_section( $plain ) && ! faq_is_section( $two ) && ! faq_is_section( '' ), 'a plain answer, two paragraphs and an empty answer are not' );
ok( ! faq_is_section( faq_answer_html( "Answer.\n\n1. Only one step." ) ), 'one step is not a list' );
ok( ! faq_is_section( faq_answer_html( "1. A step.\n\n2. Another step." ) ), 'steps with no direct answer before them are not a section' );
ok( ! faq_is_section( faq_answer_html( "Answer.\n\n2026 was busy.\n\n-5 degrees outside." ) ), 'a year or a minus sign does not open a list' );
$x = faq_answer_parts( $steps );
ok( array( 'ol', 'p' ) === array_column( $x['blocks'], 0 ) && 2 === count( $x['blocks'][0][1] ) && 1 === count( $x['lead'] ), 'parts: the direct answer, the steps, then the closing line' );

/* The markup */
$h = faq_section_html( 'How do "screens" connect?', $steps, 18 );
ok( 1 === preg_match( '#^<section class="ph-answer" id="faq-18" aria-labelledby="ph-answer-18">.*<h2 id="ph-answer-18">How do &quot;screens&quot; connect\?</h2><p>Over a standard\. #', $h ), 'section: the question is the h2, the direct answer straight under it, the #faq-<order> anchor kept' );
ok( false !== strpos( $h, '<ol><li><strong>Connect it.</strong> Use version 2.6 now.</li><li><strong>Approve it.</strong> Nothing plays before.</li></ol><p>See <a href="/guide/">the guide</a>.</p>' ), 'section: the steps as a numbered list, the opening phrase bold, the closing line with its link' );
ok( false !== strpos( $h, '&lt;safe&gt; &amp; simple' ), 'section: the answer stays escaped' );
ok( false !== strpos( faq_section_html( 'Q?', $points, 1 ), '<ul><li><strong>Who runs it?</strong> Your team.</li>' ), 'section: points as a bulleted list, a question mark ends the bold phrase' );
ok( faq_answer_text( $h ) !== '' && faq_section_item( 'See <a href="/x/">a. b</a> now.' ) === 'See <a href="/x/">a. b</a> now.', 'bold never cuts into a link' );
$dom = new \DOMDocument();
ok( @$dom->loadHTML( '<?xml encoding="utf-8"?>' . $h ) && 1 === $dom->getElementsByTagName( 'section' )->length && 2 === $dom->getElementsByTagName( 'li' )->length, 'section: well-formed markup' );

/* The page: only entries with steps, in order, only into the named container, once */
$rows = array( array( 'Plain?', $plain, 1, 11 ), array( 'Steps?', $steps, 2, 12 ), array( 'Points?', $points, 3, 13 ) );
$s    = faq_sections_html( $rows );
ok( 2 === substr_count( $s, '<section class="ph-answer"' ) && strpos( $s, 'Steps?' ) < strpos( $s, 'Points?' ) && false === strpos( $s, 'Plain?' ), 'sections: the entries with steps, in page order' );
ok( array( 12, 13 ) === array_column( faq_section_entries( $rows ), 3 ), 'the loop leaves out exactly the entries shown as sections' );
ok( '' === faq_sections_html( array( $rows[0] ) ) && '' === faq_sections_html( array() ), 'no entry with steps: nothing to print' );
$page = '<div data-elementor-type="wp-page" data-elementor-id="9971"><h1>H</h1><div class="e-con" id="ph-answers" data-x="1"></div><div id="ph-faq"></div></div>';
$f    = faq_answers_fill( $page, $s );
ok( false !== strpos( $f, 'data-x="1"><div class="ph-answers" data-phfaq="answers"><section' ) && strlen( $f ) === strlen( $page ) + strlen( $s ), 'fill: into the container, nothing else changed' );
ok( $f === faq_answers_fill( $f, $s ), 'fill: once only' );
ok( $page === faq_answers_fill( $page, '' ), 'fill: nothing before an entry is published' );
$bare = str_replace( 'id="ph-answers"', 'id="other"', $page );
ok( $bare === faq_answers_fill( $bare, $s ), 'fill: a page without the container is unchanged (never placed by H1 or hero)' );
ok( faq_answers_mounted_in( '[{"settings":{"_cssid":{"$$type":"string","value":"ph-answers"}}}]' ) && ! faq_answers_mounted_in( '[{"title":"ph-answers band"}]' ) && ! faq_answers_mounted_in( null ), 'the container is found in the page\'s Elementor data' );

/* The FAQPage still holds every entry, with the steps as text */
ok( 'Yes. It is a subscription. - Who runs it? Your team. - Display fee. Per display.' === faq_answer_text( $points ), 'FAQPage: the whole answer as text' );
ok( false !== strpos( faq_answer_md( $steps ), "simple.\n\n1. Connect it. Use version 2.6 now.\n\n2. Approve it." ), 'twin: the steps are a markdown list' );

/* /llms.txt */
$llms = "# PH\n\n## Retail media\n\n- One.\n\n## Pricing and trial\n\n- Two.\n";
$out  = faq_answers_llms( $llms, array( array( 'https://personalisationhub.com/industries/retail-media/', $rows ) ) );
ok( false !== strpos( $out, "- One.\n- [Steps?](https://personalisationhub.com/industries/retail-media/#faq-2): Over a standard. It is <safe> & simple.\n- [Points?](https://personalisationhub.com/industries/retail-media/#faq-3): Yes. It is a subscription.\n\n## Pricing and trial" ), 'llms.txt: each section\'s question and direct answer, at the end of Retail media' );
ok( $out === faq_answers_llms( $out, array( array( 'https://personalisationhub.com/industries/retail-media/', $rows ) ) ), 'llms.txt: never listed twice' );
ok( $llms === faq_answers_llms( $llms, array( array( 'https://x/', array( $rows[0] ) ) ) ) && "# PH\n" === faq_answers_llms( "# PH\n", array( array( 'https://x/', $rows ) ) ), 'llms.txt: unchanged without sections or without the heading' );
ok( 1 === substr_count( (string) require $dir . '/llms.php', "\n## Retail media\n" ), 'llms.php has the one Retail media heading the lines go under' );

$two = "# PH\n\n## Industries\n\n- [Pharmacy](x): y.\n\n## Retail media\n\n- One.\n\n## Pricing and trial\n\n- Two.\n";
$tin = array( array( 'https://personalisationhub.com/industries/retail-media/', array( $rows[1] ) ), array( 'https://personalisationhub.com/industries/pharmacy/', array( $rows[2] ), 'Industries' ) );
$tout = faq_answers_llms( $two, $tin );
ok( false !== strpos( $tout, "- [Pharmacy](x): y.\n- [Points?](https://personalisationhub.com/industries/pharmacy/#faq-3): Yes. It is a subscription.\n\n## Retail media\n\n- One.\n- [Steps?](" ) && false !== strpos( $tout, "\n\n## Pricing and trial\n\n- Two.\n" ) && $tout === faq_answers_llms( $tout, $tin ), 'llms.txt: each page\'s lines under its own heading, once' );

$cmp  = "# PH\n\n## Comparisons\n\n- [A](x): y.\n\n## Pricing and trial\n\n- Two.\n";
$cout = faq_answers_llms( $cmp, array( array( 'https://personalisationhub.com/onq-digital-alternative/', array( $rows[2] ), 'Comparisons' ) ) );
ok( false !== strpos( $cout, "- [A](x): y.\n- [Points?](https://personalisationhub.com/onq-digital-alternative/#faq-3): Yes. It is a subscription.\n\n## Pricing and trial" ), 'llms.txt: a page that compares vendors has its lines under Comparisons' );
$ext = faq_section_html( 'Q?', faq_answer_html( "Lead.\n\n- Vendor. It does this. Source: [Vendor](https://example.com/a).\n\n- Other. That." ), 2 );
ok( 1 === preg_match( '#<li><strong>Vendor\.</strong> It does this\. Source: <a href="https://example\.com/a"[^>]*>Vendor</a>\.</li>#', $ext ), 'section: a point shows its source as a link' );

/* Wiring */
$main = (string) file_get_contents( $dir . '/main.php' );
ok( strpos( $main, "'/faq-entries.php'" ) < strpos( $main, "'/faq-answers.php'" ) && false !== strpos( $main, "require_once __DIR__ . '/faq-answers.php';" ), 'main.php loads it after faq-entries.php' );
ok( ! preg_match( '/wp_insert_post|wp_update_post|update_post_meta|wp_delete_post/', $src ), 'it never writes a post' );
ok( ! preg_match( '/add_filter\(\s*\'the_content\'/', $src ) && false !== strpos( $src, 'ind_answers_doc_id( $content )' ), 'it fills the page\'s own Elementor document only' );
ok( ! preg_match( '/US\$|\bCPM\b|OpenRTB|per cent|\d+%\s+of/i', $src ), 'no answer text, price or figure in the snippet: it all comes from the question bank' );
ok( array( '/industries/retail-media/' => 9971, '/white-label-retail-media-platform/' => 3266, '/industries/pharmacy/' => 9893, '/best-retail-media-platforms/' => 11270, '/industries/grocery/' => 9986, '/industries/convenience/' => 9845, '/onq-digital-alternative/' => 11200, '/best-digital-signage-software-for-retail/' => 11929 ) === FAQ_ANSWERS_PAGES, 'the eight owner pages' );
ok( array( '/industries/pharmacy/' => 'Industries', '/industries/grocery/' => 'Industries', '/industries/convenience/' => 'Industries', '/onq-digital-alternative/' => 'Comparisons', '/best-digital-signage-software-for-retail/' => 'Comparisons' ) === FAQ_ANSWERS_HEADINGS && 1 === substr_count( (string) require $dir . '/llms.php', "\n## Industries\n" ), 'the pharmacy, grocery and convenience pages\' lines go under Industries, which llms.php has once' );
ok( false !== strpos( $src, "add_action( 'elementor/query/' . FAQ_QUERY_ID, \$faq_answers_skip, 20 )" ) && false !== strpos( $src, '}, 98 );' ), 'the loop skips the sections on both of its query routes' );
exec( escapeshellarg( PHP_BINARY ) . ' ' . escapeshellarg( __DIR__ . '/faq-answers-glue.php' ) . ' 2>&1', $gl_out, $gl_rc );
ok( 0 === $gl_rc, 'the WordPress side (faq-answers-glue.php): ' . implode( ' ', $gl_out ) );
$mf = array();
foreach ( json_decode( (string) file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ) as $e ) {
	if ( isset( $e['folder'] ) && 'ph-industry-enhancements' === $e['folder'] ) {
		$mf = array_column( $e['files'], null, 'name' );
	}
}
ok( isset( $mf['faq-answers.php'] ) && strlen( $src ) === $mf['faq-answers.php']['bytes'] && hash( 'sha256', $src ) === $mf['faq-answers.php']['sha256'], 'MANIFEST.json lists faq-answers.php with its bytes and sha256' );

fwrite( STDOUT, $fails ? "faq-answers: $fails of $count checks FAILED\n" : "faq-answers: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
