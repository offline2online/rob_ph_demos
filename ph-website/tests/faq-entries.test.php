<?php
/**
 * php ph-website/tests/faq-entries.test.php : FAQ entries (snippet 10063 faq-entries.php, ticket jBmGSHtgmj2i3j9IpTKR). The normalised
 * question equals the question bank's (case, punctuation, s/z spelling, stop words, plurals); the site-wide duplicate test fails on two
 * published entries that differ only in case or s/z spelling, and on two entries sharing a page order; the answer as HTML, plain text
 * and markdown; the upsert validation; the FAQPage node and the FAQPage counter the deploy check uses; the "moved page" detection;
 * the shared loop/schema query; the post type's registration (no public URL, archive, search or sitemap; read-only rights; comments
 * off); and that comparison.php steps aside for a moved page and main.php loads the file. Own process, no WordPress.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_FAQ_TEST', 1 );
define( 'PH_CMP_TEST', 1 );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/faq-entries.php';
require $dir . '/comparison.php';
$src = (string) file_get_contents( $dir . '/faq-entries.php' );

/* The normalised question (questionKey() in backlog-tracker/public/js/site-questions-core.js) */
ok( 'differencebetweenpersonalisationhubbroadsign' === faq_question_key( 'What is the difference between Personalisation Hub and Broadsign?' ), 'key: stop words and punctuation dropped' );
ok( faq_question_key( 'What is personalization?' ) === faq_question_key( 'what is PERSONALISATION' ), 'key: case and s/z spelling (-ization) are the same question' );
ok( faq_question_key( 'How do I personalize screens?' ) === faq_question_key( 'How do I personalise a screen?' ), 'key: -ize and plurals' );
ok( faq_question_key( 'Can we analyze footfall?' ) === faq_question_key( 'Can we analyse footfall?' ), 'key: -yze' );
ok( faq_question_key( "What's a DSP?" ) === faq_question_key( 'Whats a DSP' ), 'key: apostrophes removed' );
ok( 'access' === faq_stem( 'access' ) && 'screen' === faq_stem( 'screens' ) && 'query' === faq_stem( 'queries' ) && 'status' === faq_stem( 'status' ), 'stem: plurals only' );
ok( faq_question_key( 'Do DSPs see shopper data?' ) !== faq_question_key( 'Do DSPs see store data?' ), 'key: different questions stay different' );

/* Parity with the console's questionKey(): keys computed by backlog-tracker/public/js/site-questions-core.js on 16 Dec 2026, after it
   learnt contractions and hyphens (words joined with no break; tests/faq-migration.test.mjs checks every question of the import). */
foreach ( array(
	array( 'How do I personalize screens?', 'personalisescreen' ),
	array( 'Can we analyze footfall in stores?', 'analysefootfallstore' ),
	array( "What\u{2019}s the difference between retail media networks?", 'differencebetweenretailmedianetwork' ),
	array( 'Which queries does it answer?', 'queryanswer' ),
	array( 'Is access controlled by roles?', 'accesscontrolledrole' ),
	array( 'Do DSPs see shopper data on Personalisation Hub?', 'dspseeshopperdatapersonalisationhub' ),
) as $pair ) {
	ok( $pair[1] === faq_question_key( $pair[0] ), 'key parity with the console: ' . $pair[0] );
}

/* The site-wide duplicate test (the deploy runs it through ph-faq/v1/check) */
$e = function ( $id, $q, $status = 'publish', $page = 10927, $order = 1 ) {
	return array( 'bank_id' => $id, 'question' => $q, 'status' => $status, 'owner_page_id' => $page, 'order' => $order );
};
$clean = array( $e( 'a', 'What is personalisation?', 'publish', 1, 1 ), $e( 'b', 'Can I try it?', 'publish', 1, 2 ) );
ok( faq_duplicate_report( $clean )['ok'], 'duplicates: a clean site passes' );
$r = faq_duplicate_report( array( $e( 'a', 'What is personalisation?', 'publish', 1, 1 ), $e( 'b', 'WHAT IS PERSONALIZATION', 'publish', 2, 1 ) ) );
ok( ! $r['ok'] && array( 'a', 'b' ) === $r['duplicate_questions'][0]['bank_ids'], 'duplicates: FAILS on two published entries differing only in case and s/z spelling' );
$r = faq_duplicate_report( array( $e( 'a', 'What is personalisation?', 'publish', 1, 1 ), $e( 'b', 'What is Personalisation?', 'publish', 2, 1 ) ) );
ok( ! $r['ok'], 'duplicates: FAILS on two published entries differing only in case' );
ok( faq_duplicate_report( array( $e( 'a', 'What is personalisation?' ), $e( 'b', 'What is personalization?', 'draft', 2, 1 ) ) )['ok'], 'duplicates: an unpublished entry does not count' );
$r = faq_duplicate_report( array( $e( 'a', 'One question here?', 'publish', 5, 3 ), $e( 'b', 'Another question there?', 'publish', 5, 3 ) ) );
ok( ! $r['ok'] && array( 'owner_page_id' => 5, 'order' => 3, 'bank_ids' => array( 'a', 'b' ) ) === $r['duplicate_orders'][0], 'duplicates: two entries with the same order on one page fail' );
ok( 'a' === faq_duplicate_of( array( 'bank_id' => 'b', 'question' => 'what is PERSONALIZATION', 'status' => 'publish' ), array( $e( 'a', 'What is personalisation?' ) ) ), 'upsert guard: a published duplicate is refused' );
ok( '' === faq_duplicate_of( array( 'bank_id' => 'a', 'question' => 'What is personalisation?', 'status' => 'publish' ), array( $e( 'a', 'What is personalisation?' ) ) ), 'upsert guard: updating the same bank id is not a duplicate' );
ok( '' === faq_duplicate_of( array( 'bank_id' => 'b', 'question' => 'What is personalisation?', 'status' => 'draft' ), array( $e( 'a', 'What is personalisation?' ) ) ), 'upsert guard: a draft is not refused' );
ok( false !== strpos( $src, "'ph_faq_duplicate'" ) && false !== strpos( $src, "'status' => 409" ), 'upsert: a duplicate is answered 409 ph_faq_duplicate' );

/* The answer: console plain text -> entry HTML -> plain text (JSON-LD) and markdown (twin) */
$plain = "Yes. Start a 30-day free trial on AWS Marketplace & run it in one store's own <account>.";
$html  = faq_answer_html( $plain );
ok( 0 === strpos( $html, '<p>' ) && false === strpos( $html, '<account>' ) && false !== strpos( $html, '&amp;' ), 'answer html: one escaped paragraph' );
ok( $plain === faq_answer_text( $html ), 'answer text: equals the console text exactly' );
ok( $plain === faq_answer_md( $html ), 'answer md: equals the console text exactly' );
$linked = "See [the Help Centre](/support-centre/) and [AWS](https://aws.amazon.com/marketplace/).\n\nSecond paragraph. [bad](javascript:void)";
$lh     = faq_answer_html( $linked );
ok( false !== strpos( $lh, '<a href="/support-centre/">the Help Centre</a>' ) && false !== strpos( $lh, '<a href="https://aws.amazon.com/marketplace/">AWS</a>' ), 'answer html: site path and https links' );
ok( false === strpos( $lh, 'href="javascript' ), 'answer html: no javascript: link' );
ok( 2 === substr_count( $lh, '<p>' ), 'answer html: paragraphs on blank lines' );
ok( "See [the Help Centre](/support-centre/) and [AWS](https://aws.amazon.com/marketplace/).\n\nSecond paragraph. bad" === faq_answer_md( $lh ), 'answer md: links back as markdown, paragraphs kept' );
ok( 'See the Help Centre and AWS. Second paragraph. bad' === faq_answer_text( $lh ), 'answer text: plain, one line' );

/* Validation of an upsert */
$good = array( 'bank_id' => 'broadsign-alternative-01', 'question' => 'What is the difference?', 'answer' => 'An answer.', 'owner_page_id' => 10927, 'order' => 1 );
list( $c, $err ) = faq_validate( $good );
ok( ! $err && 'publish' === $c['status'] && 10927 === $c['owner_page_id'] && '' === $c['parent_bank_id'], 'validate: a good upsert passes, publish by default' );
foreach ( array( 'bank_id' => 'has space', 'question' => '', 'answer' => '', 'owner_page_id' => 0, 'order' => 1000, 'status' => 'private', 'parent_bank_id' => 'broadsign-alternative-01' ) as $k => $bad ) {
	list( , $err ) = faq_validate( array_merge( $good, array( $k => $bad ) ) );
	ok( (bool) $err, "validate: refuses a bad $k" );
}
list( , $err ) = faq_validate( array_merge( $good, array( 'question' => 'What is it?' ) ) );
ok( (bool) $err, 'validate: refuses a question with no meaningful words' );
list( , $err ) = faq_validate( array_merge( $good, array( 'question' => str_repeat( 'x', 301 ) ) ) );
ok( (bool) $err, 'validate: refuses a question over 300 characters' );

/* FAQPage: the node, and the counter the deploy check uses */
$qa   = array( array( 'Q one?', 'A one.' ), array( 'Q two?', 'A <two> & more.' ) );
$json = faq_ld_json( 'https://personalisationhub.com/broadsign-alternative/', $qa );
$node = json_decode( $json, true );
ok( 'FAQPage' === $node['@type'] && 'https://personalisationhub.com/broadsign-alternative/#faq' === $node['@id'] && 2 === count( $node['mainEntity'] ) && 'A <two> & more.' === $node['mainEntity'][1]['acceptedAnswer']['text'], 'FAQPage: the entries in order, plain text' );
ok( false === strpos( $json, '<' ), 'FAQPage: safe inside a script tag' );
ok( json_decode( cmp_faq_ld_json(), true )['@id'] === $node['@id'] && array_keys( json_decode( cmp_faq_ld_json(), true ) ) === array_keys( $node ), 'FAQPage: the same shape and @id as the page printed before it moved' );
$cmpQa = array_map( function ( $p ) { return array( $p[0], $p[1] ); }, cmp_content()['faq'] );
ok( json_decode( faq_ld_json( CMP_URL, $cmpQa ), true ) === json_decode( cmp_faq_ld_json(), true ), 'FAQPage: built from the six entries it equals the Broadsign page\'s FAQPage today' );
$page1 = '<script type="application/ld+json">' . $json . '</script>';
ok( 1 === faq_count_faqpage( $page1 ), 'count: one FAQPage' );
ok( 2 === faq_count_faqpage( $page1 . '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"FAQPage","mainEntity":[]}]}</script>' ), 'count: a second one inside an @graph is found' );
ok( 0 === faq_count_faqpage( '<script type="application/ld+json">{"@type":"WebPage"}</script>' ), 'count: none' );

/* The Loop Item's markup ([ph_faq_entry]) and the loop's styles */
ok( '<details class="ph-faq-entry" id="faq-3"><summary>Do DSPs see shopper data?</summary><p>No.</p></details>' === faq_entry_html( 'Do DSPs see shopper data?', '<p>No.</p>', 3 ), 'entry: question in the summary, answer below, #faq-N anchor' );
ok( false === strpos( faq_entry_html( 'A <b>bold</b> question?', '', 1 ), '<b>' ), 'entry: the question is escaped' );
ok( false !== strpos( $src, "add_shortcode( 'ph_faq_entry'" ) && false !== strpos( $src, 'wp_kses_post( (string) $p->post_content )' ), 'entry: the shortcode prints the current loop entry, its answer through wp_kses_post' );
ok( 0 === strpos( FAQ_SECTION_CSS, '.ph-faq-loop details{border-bottom:1px solid #D0D5DD' ) && false !== strpos( $src, "'<style id=\"ph-faq-loop-css\">' . FAQ_SECTION_CSS" ), 'styles: the comparison pages\' FAQ look, printed on a moved page' );

/* A moved page: the loop in its own data, or in a template it embeds */
ok( faq_elementor_has_loop( '[{"elType":"widget","widgetType":"loop-grid","settings":{"post_query_query_id":"ph_faq_page"}}]' ), 'moved: the loop grid\'s Query ID' );
ok( ! faq_elementor_has_loop( '[{"elType":"widget","widgetType":"html","settings":{"html":"<div class=\"ph-cmp-faq\">"}}]' ), 'moved: an HTML FAQ is not the loop' );
ok( array( 123 ) === faq_elementor_template_ids( '[{"elType":"container","elements":[{"elType":"widget","widgetType":"template","settings":{"template_id":"123"},"elements":[]}]}]' ), 'moved: a Template widget is followed' );
$fixture = (string) file_get_contents( __DIR__ . '/fixtures/faq-entries/page-10927-elementor.json' );
ok( ! faq_elementor_has_loop( $fixture ) && array() === faq_elementor_template_ids( $fixture ), 'moved: /broadsign-alternative/ today has not moved' );

/* The shared query: the loop (elementor/query/ph_faq_page) and the schema read the same entries */
$args = faq_entries_query_args( 10927 );
ok( 'ph_faq' === $args['post_type'] && 'publish' === $args['post_status'] && -1 === $args['posts_per_page'] && true === $args['nopaging'], 'query: every published entry, no paging' );
ok( 'page-10927' === $args['tax_query'][0]['terms'][0] && 'ph_faq_page' === $args['tax_query'][0]['taxonomy'], 'query: filtered to the page\'s tag' );
ok( 'ph_order' === $args['meta_key'] && 'ASC' === $args['orderby']['meta_value_num'], 'query: ordered by ph_order' );
/* The 16 Dec 2026 04:36 deploy: Elementor Pro's loop skin prints "nothing found" when $query->found_posts is 0, and no_found_rows true
   leaves found_posts at 0 even with posts; the Loop Grid printed no questions while the FAQPage had six. */
ok( array_key_exists( 'no_found_rows', $args ) && false === $args['no_found_rows'], 'query: no_found_rows is false, so the Loop Grid sees found_posts (Elementor shows "nothing found" at 0)' );
ok( false !== strpos( $src, "'answer_md'      => faq_answer_md(" ), 'sync view: carries the answer as markdown (the deploy check compares the twin with it)' );
ok( 1 === preg_match( "/function faq_find\\( \\\$bank_id \\) \\{\\s*\\\$q = get_posts\\( array\\( [^;]*'trash'/", $src ), 'sync: a re-sent bank id reuses its trashed entry, never a second one' );
/* The 16 Dec 2026 20:08 deploy: the loop listed every entry by date and each item printed nothing */
$tq = faq_entries_query_args( 10927 )['tax_query'];
/* No Elementor element cache on the FAQ templates or the pages that embed them (17 Dec 2026, every page printed home's five). */
$cache_docs = array(
	11603 => '[{"id":"f0b0011","elType":"container","elements":[{"id":"f0b0013","elType":"widget","widgetType":"loop-grid","settings":{"post_query_query_id":"ph_faq_page"},"elements":[]}]}]',
	3566  => '[{"id":"a","elType":"container","elements":[{"id":"f0b213566","elType":"widget","widgetType":"template","settings":{"template_id":"11603"},"elements":[]}]}]',
	11601 => '[{"id":"f0a0001","elType":"container","elements":[{"id":"f0a0002","elType":"widget","widgetType":"shortcode","settings":{"shortcode":"[ph_faq_entry]"},"elements":[]}]}]',
	2330  => '[{"id":"h","elType":"widget","widgetType":"heading","settings":{"title":"Header"},"elements":[]}]',
	4000  => '[{"id":"t","elType":"widget","widgetType":"template","settings":{"template_id":"2330"},"elements":[]}]',
);
$cache_of = function ( $id ) use ( $cache_docs ) { return $cache_docs[ $id ] ?? ''; };
ok( faq_element_cache_blocked( '_elementor_element_cache', 11603, $cache_of ), 'element cache: blocked on the FAQ list template itself' );
ok( faq_element_cache_blocked( '_elementor_element_cache', 11601, $cache_of ), 'element cache: blocked on the Loop Item template ([ph_faq_entry]), whose cached copy printed the last entry for every item' );
ok( faq_element_cache_blocked( '_elementor_element_cache', 3566, $cache_of ), 'element cache: blocked on a page that embeds the FAQ template' );
ok( ! faq_element_cache_blocked( '_elementor_element_cache', 2330, $cache_of ) && ! faq_element_cache_blocked( '_elementor_element_cache', 4000, $cache_of ), 'element cache: other documents and templates keep theirs' );
ok( ! faq_element_cache_blocked( '_elementor_data', 11603, $cache_of ) && ! faq_element_cache_blocked( '_elementor_element_cache', 0, $cache_of ), 'element cache: other meta keys and no post untouched' );
ok( false !== strpos( $src, "add_filter( 'get_post_metadata'" ) && false !== strpos( $src, "'add_post_metadata', 'update_post_metadata'" ), 'element cache: neither read nor stored (meta filters registered)' );

ok( faq_needs_page_args( 'ph_faq', array(), false, false, false, false ), 'page args: a front-end ph_faq query with no page tag gets the page args (the Loop Grid without the hook)' );
ok( faq_needs_page_args( array( 'ph_faq' ), null, false, false, false, false ), 'page args: post_type as a one-item array too' );
ok( ! faq_needs_page_args( 'ph_faq', $tq, false, false, false, false ), 'page args: a query already filtered to a page is left alone' );
ok( ! faq_needs_page_args( 'ph_faq', array(), true, false, false, false ), 'page args: the sync\'s own query (suppress_filters) is left alone' );
ok( ! faq_needs_page_args( 'ph_faq', array(), false, true, false, false ) && ! faq_needs_page_args( 'ph_faq', array(), false, false, true, false ) && ! faq_needs_page_args( 'ph_faq', array(), false, false, false, true ), 'page args: admin, the main query and REST are left alone' );
ok( ! faq_needs_page_args( 'post', array(), false, false, false, false ) && ! faq_needs_page_args( array( 'ph_faq', 'post' ), array(), false, false, false, false ), 'page args: other post types are left alone' );
$entry = (object) array( 'ID' => 11286, 'post_type' => 'ph_faq' );
$tpl = (object) array( 'ID' => 11366, 'post_type' => 'elementor_library' );
ok( $entry === faq_loop_entry( $entry, null ), 'loop entry: the global post when it is an entry' );
ok( $entry === faq_loop_entry( $tpl, $entry ), 'loop entry: the entry the loop set up when the global post is the Loop Item template' );
ok( null === faq_loop_entry( $tpl, null ) && null === faq_loop_entry( null, $tpl ), 'loop entry: nothing when neither is an entry' );
ok( false !== strpos( $src, "add_action( 'the_post'" ) && false !== strpos( $src, "add_action( 'pre_get_posts'" ) && false !== strpos( $src, 'faq_loop_entry( get_post()' ), 'glue: the_post records the entry, the shortcode uses faq_loop_entry(), pre_get_posts applies the page args' );
ok( false !== strpos( $src, "add_action( 'elementor/query/' . FAQ_QUERY_ID" ) && false !== strpos( $src, 'faq_entries_query_args( $page )' ) && false !== strpos( $src, 'new \\WP_Query( faq_entries_query_args( $page_id ) )' ), 'query: the loop hook and the schema use faq_entries_query_args()' );

/* Registration: no public URL, archive, search or sitemap; read-only rights; comments off; REST and Abilities */
foreach ( array( "'public'              => false", "'publicly_queryable'  => false", "'exclude_from_search' => true", "'has_archive'         => false", "'rewrite'             => false", "'show_in_rest'        => true", "'capability_type'     => array( 'ph_faq', 'ph_faqs' )", "'map_meta_cap'        => true", "'create_posts' => FAQ_CAP" ) as $needle ) {
	ok( false !== strpos( $src, $needle ), 'post type: ' . $needle );
}
ok( false === strpos( $src, "'comments'" ), 'post type: no comments support' );
ok( false !== strpos( $src, "'wp_sitemaps_post_types'" ) && false !== strpos( $src, 'seopress_sitemaps_single_query' ), 'sitemaps: core and SEOPress leave it out' );
ok( false !== strpos( $src, "'wp_insert_post_empty_content'" ) && false !== strpos( $src, '! current_user_can( FAQ_CAP )' ), 'read-only: a save by anyone without ph_faq_sync is refused' );
ok( false !== strpos( $src, "get_user_by( 'login', FAQ_SYNC_USER )" ) && 'ph-mcp' === FAQ_SYNC_USER && 'ph_faq_sync' === FAQ_CAP, 'read-only: ph-mcp holds ph_faq_sync' );
ok( false !== strpos( FAQ_CONSOLE_NOTE, 'Edit this question in the PH Agent Console' ) && substr_count( $src, 'FAQ_CONSOLE_NOTE' ) >= 3, 'read-only: the console note on the list and the read-only view' );
ok( false !== strpos( $src, "add_action( 'load-post.php'" ), 'read-only: the editor sends other admins to the read-only view' );
ok( false !== strpos( $src, "'comment_status'] = 'closed'" ) && false !== strpos( $src, "'ping_status']    = 'closed'" ), 'comments and pings closed on every save' );
foreach ( array( "'/entries'", "'/entries/(?P<bank_id>[A-Za-z0-9_-]{1,64})/unpublish'", "'/check'", "'ph-faq/upsert'", "'ph-faq/unpublish'", "'ph-faq/list'", "'ph-faq/check'" ) as $route ) {
	ok( false !== strpos( $src, $route ), 'sync route: ' . $route );
}
ok( 0 === preg_match( '/\$wpdb|eval\(|base64_decode|shell_exec/', $src ), 'no raw SQL, eval or shell' );

/* comparison.php steps aside for a moved page; main.php loads the file */
$cmp = (string) file_get_contents( $dir . '/comparison.php' );
ok( false !== strpos( $cmp, "if ( ! cmp_faq_moved( \$slug ) ) {" ), 'comparison.php: no second FAQPage on a moved page' );
ok( false !== strpos( $cmp, 'foreach ( cmp_faq_md( $slug ) as $qa )' ), 'comparison.php: the twin (and /llms-full.txt) read the entries on a moved page' );
ok( ! cmp_faq_moved() && cmp_faq_md() === cmp_content()['faq'], 'comparison.php: not moved, the twin reads the page text as before' );
$main = (string) file_get_contents( $dir . '/main.php' );
ok( false !== strpos( $main, "require_once __DIR__ . '/faq-entries.php';" ), 'main.php loads faq-entries.php' );
$man = json_decode( (string) file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true );
$mf  = null;
foreach ( $man as $s ) {
	if ( 10063 === $s['id'] ) {
		foreach ( $s['files'] as $f ) {
			if ( 'faq-entries.php' === $f['name'] ) {
				$mf = $f;
			}
		}
	}
}
ok( $mf && strlen( $src ) === $mf['bytes'] && hash( 'sha256', $src ) === $mf['sha256'], 'MANIFEST.json lists faq-entries.php with its bytes and sha256' );

if ( $fails ) {
	fwrite( STDERR, "faq-entries: $fails of $count checks failed\n" );
	exit( 1 );
}
echo "faq-entries: all $count checks passed\n";
}
