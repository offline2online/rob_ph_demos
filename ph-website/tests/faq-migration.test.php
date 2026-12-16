<?php
/**
 * FAQ migration (16 Dec 2026, ticket he4yefXIPcFldnVaUng7): the snippet side. Every FAQ printer steps aside for a page that moved its
 * FAQ to the question bank's loop, so exactly one source prints at every moment: faq_moved() (false until faq-entries.php's WordPress
 * glue runs, so nothing changes before the deploy), the FAQPage dropped from a head graph, the twin's FAQ section from the entries,
 * the agent endpoint's twin reading the loop's <details> questions as "### " headings, the Key facts headings as statements (no
 * question asked on more than one page), and the step-aside wiring in each printer's source. Own process; no WordPress.
 */
define( 'ABSPATH', '/' );
define( 'PH_FAQ_TEST', 1 );
define( 'PH_AE_TESTS', 1 );
$GLOBALS['fm_n'] = 0;
$GLOBALS['fm_fails'] = 0;
function ok( $c, $m ) {
	$GLOBALS['fm_n']++;
	if ( ! $c ) {
		$GLOBALS['fm_fails']++;
		fwrite( STDERR, "FAIL: $m\n" );
	}
}
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
$ae  = dirname( __DIR__ ) . '/snippets/ph-agent-endpoint';
require $dir . '/faq-entries.php';
require $ae . '/lib.php';
require $ae . '/faq.php';
use function AngieSnippets\PhIndustryEnhancements_10063\{faq_moved,faq_ld_without_faqpage,faq_twin_md,faq_question_key};
use function AngieSnippets\PhAgentEndpoint___ID__\{html_to_markdown,faq_for};

/* Before the deploy (no glue loaded): nothing has moved, every printer keeps its own FAQ. */
ok( false === faq_moved( 3566 ), 'faq_moved() is false without the WordPress glue' );
ok( is_array( faq_for( 3566 ) ) && 'Omnichannel personalisation questions' === faq_for( 3566 )['heading'], 'the agent endpoint keeps its FAQ until the page moves' );
ok( false === \AngieSnippets\PhAgentEndpoint___ID__\faq_moved( 3566 ), 'the agent endpoint asks faq-entries.php, false when it is not loaded' );

/* The FAQPage leaves a head graph; everything else stays. */
$g = json_encode( array( '@context' => 'https://schema.org', '@graph' => array( array( '@type' => 'WebPage', '@id' => 'x#webpage' ), array( '@type' => 'FAQPage', '@id' => 'x#faq', 'mainEntity' => array() ), array( '@type' => 'BreadcrumbList' ) ) ) );
$out = json_decode( faq_ld_without_faqpage( $g ), true );
ok( 2 === count( $out['@graph'] ) && 'WebPage' === $out['@graph'][0]['@type'] && 'BreadcrumbList' === $out['@graph'][1]['@type'], 'FAQPage dropped from the @graph, the rest kept in order' );
$plain = json_encode( array( '@graph' => array( array( '@type' => 'WebPage' ) ) ) );
ok( $plain === faq_ld_without_faqpage( $plain ), 'a graph without FAQPage is returned unchanged' );
ok( '' === faq_ld_without_faqpage( json_encode( array( '@type' => 'FAQPage' ) ) ), 'a lone FAQPage node becomes nothing' );
ok( 'not json' === faq_ld_without_faqpage( 'not json' ), 'not JSON: unchanged' );
ok( false === strpos( faq_ld_without_faqpage( json_encode( array( '@graph' => array( array( '@type' => 'WebPage', 'name' => '<b>' ), array( '@type' => 'FAQPage' ) ) ) ) ), '<b>' ), 'still safe inside a script tag' );

/* The twin's FAQ section from the entries. */
ok( "## FAQ\n\n### One?\n\nA.\n\n### Two?\n\nB [x](/y/).\n\n" === faq_twin_md( 'FAQ', array( array( 'One?', 'A.' ), array( 'Two?', 'B [x](/y/).' ) ) ), 'faq_twin_md: heading, then each question and answer' );

/* The agent endpoint's twin reads the loop's <details> entries as questions. */
$md = html_to_markdown( '<h2>Omnichannel personalisation questions</h2><div class="ph-faq-loop"><details class="ph-faq-entry" id="faq-1"><summary>What is omnichannel personalisation?</summary><p>It is <a href="/x/">this</a>.</p></details></div>' );
ok( false !== strpos( $md, "## Omnichannel personalisation questions" ) && false !== strpos( $md, "### What is omnichannel personalisation?\n\nIt is [this](/x/)." ), 'twin: a <summary> question becomes "### ", its answer follows: ' . $md );

/* Key facts: statement headings, so no question is asked on every page. */
$hy = (string) file_get_contents( $dir . '/ai-hygiene.php' );
ok( 1 === preg_match( '/function ai_question\( \$label, \$name \) \{(.*?)\n\}/s', $hy, $m ) && 0 === preg_match( "/\\?'/", $m[1] ), 'Key facts headings carry no question mark' );
eval( 'namespace FMtest; ' . $m[0] );
foreach ( array( 'Best for', 'Industries', 'Outcomes', 'Touchpoints', 'Data used', 'Deployment', 'Devices', 'Installation time', 'Try it', 'Something new' ) as $label ) {
	$h = \FMtest\ai_question( $label, 'Banking' );
	ok( '' !== $h && false === strpos( $h, '?' ), "Key facts heading for $label is a statement: $h" );
}
ok( 'Who it is for in Banking' === \FMtest\ai_question( 'Best for', 'Banking' ) && 'Who it is for' === \FMtest\ai_question( 'Best for', '' ), 'Best for names the industry when there is one' );

/* Each printer steps aside for a moved page (source wiring; the behaviour needs WordPress and is checked live by faq-migration.mjs check). */
$src = function ( $f ) use ( $dir ) { return (string) file_get_contents( $dir . '/' . $f ); };
ok( false !== strpos( $src( 'industry-answers.php' ), "&& ! ind_page_moved( \$key ) ) {\n\t\t\$filled  = ind_fill_mount( \$content, IND_ANSWERS_FAQ_MOUNT" ), 'industry-answers.php: no generated FAQ on a moved page' );
ok( false !== strpos( $src( 'industry-answers.php' ), "function_exists( 'get_post_meta' ) && ! ind_page_moved( \$key ) )" ), 'industry-answers.php: ind_faq_live() false on a moved page' );
ok( false !== strpos( $src( 'main.php' ), 'ind_page_moved( $key ) ? faq_ld_without_faqpage( $json ) : $json' ), 'main.php: the head graph drops its FAQPage on a moved page' );
ok( false !== strpos( $src( 'ai-surface.php' ), "faq_twin_md( 'FAQ', faq_entries_qa_md( (int) \$moved->ID ) )" ), 'ai-surface.php: a moved industry twin reads the entries' );
ok( false !== strpos( $src( 'operator.php' ), "return operator_faq_moved() ? '' : operator_faq_html();" ), 'operator.php: no FAQ block (or its FAQPage) on a moved page' );
ok( false !== strpos( $src( 'operator.php' ), 'null === $moved ? operator_faq() : $moved' ), 'operator.php: a moved twin reads the entries' );
ok( false !== strpos( $src( 'connected.php' ), "if ( ! cx_faq_moved() ) {" ) && false !== strpos( $src( 'connected.php' ), 'faq_entries_qa_md( (int) $p->ID ) : $c[\'faq\']' ), 'connected.php: no FAQPage and the entries in the twin on a moved page' );
ok( false !== strpos( $src( 'comparison.php' ), 'if ( ! cmp_faq_moved( $slug ) ) {' ), 'comparison.php: steps aside (the pilot)' );
ok( false !== strpos( (string) file_get_contents( $ae . '/faq.php' ), "if ( faq_moved( \$id ) ) {\n\t\treturn null;" ), 'agent endpoint: no block, FAQPage or styles on a moved page' );

/* The normalised question: contractions and hyphens as the console reads them. */
ok( faq_question_key( "What's in it for the venues?" ) === faq_question_key( 'What is in it for the venues?' ), "key: what's = what is" );
ok( faq_question_key( 'What is omni-channel personalisation?' ) === faq_question_key( 'What is omnichannel personalisation?' ), 'key: omni-channel = omnichannel' );
ok( faq_question_key( "Don't we need screens?" ) === faq_question_key( 'Do not we need screens' ), "key: don't = do not" );

echo $GLOBALS['fm_fails'] ? "faq-migration.test.php: {$GLOBALS['fm_fails']} of {$GLOBALS['fm_n']} checks FAILED\n" : "faq-migration.test.php: all {$GLOBALS['fm_n']} checks passed\n";
exit( $GLOBALS['fm_fails'] ? 1 : 0 );
