<?php
/**
 * Offline tests for the PH Blog abilities (snippets/ph-blog/abilities.php). Required from run.php, or on its own:
 *   php ph-website/tests/ph-blog-abilities.test.php
 * Only the pure validation functions run here. WordPress calls (download_url, media_handle_sideload, wp_insert_post)
 * are covered by the live error-path checks after deploy.
 */
if ( ! function_exists( 'ok' ) ) {
	error_reporting( E_ALL );
	$fails = 0;
	$n     = 0;
	function ok( $cond, $msg ) {
		global $fails, $n;
		$n++;
		if ( ! $cond ) {
			$fails++;
			fwrite( STDERR, "FAIL: $msg\n" );
		}
	}
	$standalone = true;
}
if ( ! defined( 'ABSPATH' ) ) {
	define( 'ABSPATH', '/' );
}
/* the file registers hooks on load: record them */
$GLOBALS['pba_hooks'] = array();
if ( ! function_exists( 'add_action' ) ) {
	function add_action( $tag, $fn ) { $GLOBALS['pba_hooks'][ $tag ][] = $fn; }
}
if ( ! function_exists( 'add_filter' ) ) {
	function add_filter( $tag, $fn ) { $GLOBALS['pba_hooks'][ $tag ][] = $fn; }
}
require_once dirname( __DIR__ ) . '/snippets/ph-blog/abilities.php';
use function AngieSnippets\PhBlog_10116\{schema_for,validate_input,check_url,check_slug,check_mime,check_category,readnext_pick,gmt_to_mysql,check_date_gmt,scheduled_status,faq_from_html,faq_ld,post_move_target,retire_on_publish,act_with_icon,preview_hours,preview_token_ok,preview_status_ok,preview_cache_headers,preview_link_ended};

$U = schema_for( 'upload' );
$C = schema_for( 'create' );
$P = schema_for( 'update' );
$post = array( 'title' => 'T', 'slug' => 'a-b', 'content' => '<p>x</p>', 'category' => 'retail-media' );

/* slug: valid; not sanitised; taken */
ok( null === check_slug( 'experiential-retail-media', 'experiential-retail-media', false ), 'slug: valid' );
ok( null !== check_slug( 'Experiential Retail', 'experiential-retail', false ), 'slug: not sanitised is refused' );
ok( false !== strpos( (string) check_slug( 'Experiential Retail', 'experiential-retail', false ), 'experiential-retail' ), 'slug: error suggests the sanitised form' );
ok( null !== check_slug( '', '', false ), 'slug: empty refused' );
$taken = (string) check_slug( 'in-store-retail-media-explained', 'in-store-retail-media-explained', true );
ok( false !== strpos( $taken, 'already used' ) && false === strpos( $taken, '-2' ), 'slug: taken is refused, never suffixed' );

/* url: https only */
ok( null === check_url( 'https://www.canva.com/design/x/media?sig=abc' ), 'url: https accepted (no extension)' );
foreach ( array( 'http://example.com/a.jpg', 'file:///etc/passwd', 'ftp://example.com/a.jpg', '', '/relative/a.jpg', 'a.jpg', 'https://', 'javascript:alert(1)', 'https://user:pw@example.com/a.png' ) as $bad ) {
	ok( null !== check_url( $bad ), "url: refused: $bad" );
}
ok( null !== check_url( null ), 'url: null refused' );

/* mime allow-list */
foreach ( array( 'image/jpeg', 'image/png', 'image/webp' ) as $m ) {
	ok( null === check_mime( $m ), "mime: $m accepted" );
}
foreach ( array( 'image/gif', 'image/svg+xml', 'application/pdf', '', 'text/html' ) as $m ) {
	ok( null !== check_mime( $m ), "mime: '$m' refused" );
}

/* field rules */
ok( null === validate_input( $post, $C ), 'create: minimal valid input' );
ok( null === validate_input( $post + array( 'status' => 'publish', 'excerpt' => 'e', 'featured_media_id' => 5 ), $C ), 'create: all fields valid' );
ok( null !== validate_input( $post + array( 'status' => 'pending' ), $C ), 'status enum: pending refused' );
ok( null !== validate_input( $post + array( 'status' => 'private' ), $C ), 'status enum: private refused' );
ok( null !== validate_input( array_merge( $post, array( 'title' => '' ) ), $C ), 'title: empty refused' );
ok( null === validate_input( array_merge( $post, array( 'title' => str_repeat( 'a', 200 ) ) ), $C ), 'title: 200 ok' );
ok( null !== validate_input( array_merge( $post, array( 'title' => str_repeat( 'a', 201 ) ) ), $C ), 'title: 201 refused' );
ok( null === validate_input( $post + array( 'excerpt' => str_repeat( 'e', 400 ) ), $C ), 'excerpt: 400 ok' );
ok( null !== validate_input( $post + array( 'excerpt' => str_repeat( 'e', 401 ) ), $C ), 'excerpt: 401 refused' );
ok( null !== validate_input( array_merge( $post, array( 'content' => str_repeat( 'c', 100001 ) ) ), $C ), 'content: over 100,000 refused' );
ok( null !== validate_input( array_merge( $post, array( 'content' => '' ) ), $C ), 'content: empty refused' );
ok( null === validate_input( array( 'url' => 'https://x.test/a', 'alt' => 'A' ), $U ), 'upload: minimal valid' );
ok( null !== validate_input( array( 'url' => 'https://x.test/a', 'alt' => '' ), $U ), 'alt: empty refused' );
ok( null === validate_input( array( 'url' => 'https://x.test/a', 'alt' => str_repeat( 'a', 250 ) ), $U ), 'alt: 250 ok' );
ok( null !== validate_input( array( 'url' => 'https://x.test/a', 'alt' => str_repeat( 'a', 251 ) ), $U ), 'alt: 251 refused' );
ok( null !== validate_input( array( 'alt' => 'A' ), $U ), 'upload: missing url refused' );
ok( null !== validate_input( array( 'url' => 'https://x.test/a' ), $U ), 'upload: missing alt refused' );
foreach ( array( 'title', 'slug', 'content', 'category' ) as $req ) {
	$x = $post;
	unset( $x[ $req ] );
	ok( null !== validate_input( $x, $C ), "create: missing $req refused" );
}
ok( null !== validate_input( $post + array( 'post_author' => 1 ), $C ), 'create: unknown key refused' );
ok( null !== validate_input( $post + array( 'post_type' => 'page' ), $C ), 'create: post_type is not an input' );
ok( null !== validate_input( array( 'url' => 'https://x.test/a', 'alt' => 'A', 'dest' => '/tmp' ), $U ), 'upload: unknown key refused' );
ok( null !== validate_input( $post + array( 'featured_media_id' => '5' ), $C ), 'featured_media_id: string refused' );
ok( null !== validate_input( $post + array( 'featured_media_id' => 0 ), $C ), 'featured_media_id: 0 refused' );
ok( null !== validate_input( array_merge( $post, array( 'title' => array( 'x' ) ) ), $C ), 'title: array refused' );
ok( null !== validate_input( 'nope', $C ), 'non-object input refused' );
ok( null === validate_input( array( 'post_id' => 12, 'title' => 'New' ), $P ), 'update: post_id plus a field' );
ok( null !== validate_input( array( 'title' => 'New' ), $P ), 'update: post_id required' );
ok( null !== validate_input( array( 'post_id' => 12, 'status' => 'trash' ), $P ), 'update: status enum' );
ok( null !== validate_input( array( 'post_id' => 12, 'x' => 1 ), $P ), 'update: unknown key refused' );
ok( null === validate_input( array( 'post_id' => 12, 'excerpt' => '' ), $P ), 'update: empty excerpt allowed (clears it)' );

/* date_gmt (1.2.0): a UTC time in one exact form, for scheduling a post */
ok( null === validate_input( $post + array( 'status' => 'publish', 'date_gmt' => '2026-12-14T20:00:00Z' ), $C ), 'create: date_gmt accepted' );
ok( null === validate_input( array( 'post_id' => 12, 'status' => 'publish', 'date_gmt' => '2026-12-14T20:00:00Z' ), $P ), 'update: date_gmt accepted' );
ok( '2026-12-14 20:00:00' === gmt_to_mysql( '2026-12-14T20:00:00Z' ), 'date_gmt: 7:00am 15 Dec Sydney is 2026-12-14 20:00:00 UTC' );
ok( null === check_date_gmt( '2026-12-14T20:00:00Z' ), 'date_gmt: valid' );
foreach ( array( '2026-12-15T07:00:00+11:00', '2026-12-14 20:00:00', '2026-12-14T20:00:00', '2026-02-30T20:00:00Z', '2026-12-14T24:00:00Z', '2026-12-14T20:60:00Z', '1999-12-14T20:00:00Z', 'tomorrow at 7', '', 20261214 ) as $bad ) {
	ok( null !== check_date_gmt( $bad ), 'date_gmt: refused: ' . var_export( $bad, true ) );
}
ok( null !== validate_input( $post + array( 'date_gmt' => 'soon' ), $C ), 'date_gmt: wrong length refused by schema' );
ok( null !== validate_input( $post + array( 'post_date' => '2026-12-15 07:00:00' ), $C ), 'create: post_date is not an input (UTC only)' );
ok( 'future' === scheduled_status( 'publish', '2026-12-14 20:00:00', '2026-12-14 03:00:00' ), 'publish with a later time is scheduled (future)' );
ok( 'publish' === scheduled_status( 'publish', '2026-12-14 20:00:00', '2026-12-14 21:00:00' ), 'publish with a past time publishes now (deploy after the slot)' );
ok( 'publish' === scheduled_status( 'publish', '2026-12-14 20:00:30', '2026-12-14 20:00:00' ), 'under a minute ahead publishes now, as wp_insert_post does' );
ok( 'draft' === scheduled_status( 'draft', '2026-12-14 20:00:00', '2026-12-14 03:00:00' ), 'a draft with a time stays a draft' );
ok( 'publish' === scheduled_status( 'publish', null, '2026-12-14 03:00:00' ), 'no date_gmt: publish as before' );
ok( false !== strpos( $src0 = file_get_contents( dirname( __DIR__ ) . '/snippets/ph-blog/abilities.php' ), "\$out['edit_date']     = true" ) && false !== strpos( $src0, 'get_date_from_gmt( $gmt )' ), 'date_gmt sets post_date_gmt, the local post_date and edit_date' );
ok( false !== strpos( $src0, "'future' === \$old_status" ) && false !== strpos( $src0, "refresh_blog( 'publish' )" ), 'a scheduled post going live refreshes /blog/' );
ok( false !== strpos( $src0, "'post_status'      => 'future'" ) && false !== strpos( $src0, 'check_and_publish_future_post( $id )' ) && false !== strpos( $src0, "set_transient( 'ph_blog_missed_check', 1, 60 )" ) && false !== strpos( $src0, 'wp_doing_cron()' ), 'missed schedule: an overdue scheduled post is published by the next request, at most once a minute, never from cron or WP-CLI' );

/* category must exist (stubbed lookup) */
$cats = array( 'retail-media' => true );
ok( null === check_category( 'retail-media', isset( $cats['retail-media'] ) ), 'category: existing accepted' );
ok( null !== check_category( 'made-up', isset( $cats['made-up'] ) ), 'category: missing refused' );

/* content through wp_kses_post: the stub below mimics only the three behaviours that matter; real kses is checked live */
$src = file_get_contents( dirname( __DIR__ ) . '/snippets/ph-blog/abilities.php' );
ok( false !== strpos( $src, 'wp_kses_post( $in[\'content\'] )' ), 'content always passes through wp_kses_post' );
$kses = function ( $h ) { return preg_replace( '#<script\b.*?</script>#is', '', $h ); }; // wp_kses_post keeps comments and a[target|rel], drops script
$block = "<!-- wp:paragraph -->\n<p><a href=\"https://calendly.com/rob-offline2online\" target=\"_blank\" rel=\"noopener\">book a demo</a></p>\n<!-- /wp:paragraph --><script>alert(1)</script>";
$out   = $kses( $block );
ok( false !== strpos( $out, '<!-- wp:paragraph -->' ) && false !== strpos( $out, 'target="_blank" rel="noopener"' ) && false === strpos( $out, '<script' ), 'content: block comments, target and rel kept, script stripped (stub)' );

/* registration */
$h = $GLOBALS['pba_hooks'];
ok( ! empty( $h['wp_abilities_api_categories_init'] ) && ! empty( $h['wp_abilities_api_init'] ), 'abilities hook the Abilities API init actions' );
$reg = array();
function wp_register_ability_category( $n, $a ) { $GLOBALS['pba_cat'][ $n ] = $a; }
function wp_register_ability( $n, $a ) { $GLOBALS['pba_reg'][ $n ] = $a; }
foreach ( $h['wp_abilities_api_categories_init'] as $f ) { $f(); }
foreach ( $h['wp_abilities_api_init'] as $f ) { $f(); }
ok( isset( $GLOBALS['pba_cat']['ph-blog'] ), 'category ph-blog registered' );
foreach ( array( 'ph-blog/upload-image', 'ph-blog/create-post', 'ph-blog/update-post', 'ph-blog/create-preview-link' ) as $a ) {
	$d = $GLOBALS['pba_reg'][ $a ] ?? null;
	ok( $d && true === $d['meta']['show_in_rest'] && true === $d['meta']['mcp']['public'] && isset( $d['meta']['annotations'] ) && 'ph-blog' === $d['category'], "$a: exposed to REST and MCP, annotated" );
	ok( $d && false === $d['input_schema']['additionalProperties'], "$a: unknown keys refused by schema" );
}
ok( 4 === count( $GLOBALS['pba_reg'] ?? array() ), 'exactly four abilities (1.3.0 adds create-preview-link)' );

/* blog.js and main.php */
$js = file_get_contents( dirname( __DIR__ ) . '/snippets/ph-blog/blog.js' );
ok( false !== strpos( $js, 'https://calendly.com/rob-offline2online' ) && false !== strpos( $js, 'window.PH_SITE_DEMO(null)' ) && false !== strpos( $js, 'typeof window.PH_SITE_DEMO !== "function"' ), 'blog.js: in-post Calendly links open the demo pop-up, fall back to the link' );
$mp = file_get_contents( dirname( __DIR__ ) . '/snippets/ph-blog/main.php' );
ok( false !== strpos( $mp, "const VER       = '1.3.1'" ) && false !== strpos( $mp, "require_once __DIR__ . '/abilities.php'" ), 'main.php: 1.3.1 requires abilities.php' );

/* Read next: next older post in the Articles list, series resolve to part 1 */
$rn = function ( $id, $ser = '', $part = 0 ) { return array( 'id' => $id, 'series' => $ser, 'part' => $part ); };
$list = array( $rn( 10 ), $rn( 9, 'a', 2 ), $rn( 8, 'a', 1 ), $rn( 7 ), $rn( 6, 'b', 3 ), $rn( 5, 'b', 1 ), $rn( 4, 'b', 2 ) );
ok( readnext_pick( 10, $list ) === 8, 'newest standalone -> next older is series a part 2 -> part 1 (8)' );
$l2 = array( $rn( 3 ), $rn( 2, 'x', 1 ), $rn( 1 ) );
ok( readnext_pick( 3, $l2 ) === 2, 'next older is series part 1 -> that post' );
$l3 = array( $rn( 7 ), $rn( 6, 'b', 3 ), $rn( 5, 'b', 1 ) );
ok( readnext_pick( 7, $l3 ) === 5, 'next older is series part 3 -> part 1' );
ok( readnext_pick( 1, $l2 ) === 3, 'oldest wraps to newest' );
$l4 = array( $rn( 9, 'a', 2 ), $rn( 8, 'a', 1 ), $rn( 7 ) );
ok( readnext_pick( 7, $l4 ) === 8, 'oldest wraps to newest series post -> part 1' );
ok( readnext_pick( 1, array( $rn( 1 ) ) ) === null, 'single post -> none' );
ok( readnext_pick( 99, $l2 ) === null, 'unknown post -> none' );

/* 1.2.1: FAQPage from the post's own FAQ block */
$faq_html = '<p>Intro</p><!-- wp:html --><section class="ph-blog-faq" aria-label="Frequently asked questions"><h2>Frequently asked questions</h2>'
	. '<h3>How long does it take?</h3><p>About 1 hour 15 minutes &amp; then <a href="/x/">your work</a>.</p>'
	. '<h3>Do I need   loyalty data?</h3><p>No.</p><p>Second paragraph.</p>'
	. '<h3>Empty answer?</h3>'
	. '<h3></h3><p>Orphan answer.</p></section><!-- /wp:html --><h3>Not in the FAQ</h3><p>Ignored.</p>';
$pairs = faq_from_html( $faq_html );
ok( count( $pairs ) === 2, 'faq: two complete pairs, empty question or answer dropped, h3 outside the section ignored' );
ok( $pairs[0] === array( 'q' => 'How long does it take?', 'a' => 'About 1 hour 15 minutes & then your work.' ), 'faq: answer is plain text, entities decoded, tags removed' );
ok( $pairs[1] === array( 'q' => 'Do I need loyalty data?', 'a' => 'No. Second paragraph.' ), 'faq: whitespace collapsed; an answer runs to the next question' );
ok( array() === faq_from_html( '<h2>FAQ</h2><h3>Q?</h3><p>A.</p>' ), 'faq: no ph-blog-faq section, no FAQ' );
ok( null === faq_ld( array(), 'https://personalisationhub.com/x/' ), 'faq_ld: no pairs, no node' );
$fl = faq_ld( $pairs, 'https://personalisationhub.com/x/' );
ok( 'FAQPage' === $fl['@type'] && 'https://personalisationhub.com/x/#faq' === $fl['@id'] && 2 === count( $fl['mainEntity'] ), 'faq_ld: one FAQPage, one Question per pair' );
ok( 'Question' === $fl['mainEntity'][0]['@type'] && 'How long does it take?' === $fl['mainEntity'][0]['name'] && 'Answer' === $fl['mainEntity'][0]['acceptedAnswer']['@type'] && $pairs[0]['a'] === $fl['mainEntity'][0]['acceptedAnswer']['text'], 'faq_ld: question and answer text match the visible FAQ' );
ok( false !== strpos( $mp, 'faq_ld( faq_from_html( $post->post_content ), get_permalink( $post ) )' ), 'main.php: a post graph carries its FAQPage' );
$css = file_get_contents( dirname( __DIR__ ) . '/snippets/ph-blog/blog.css' );
ok( false !== strpos( $css, 'body.ph-blog .ph-blog-faq h3{' ), 'blog.css: FAQ questions are styled' );

/* 1.2.1: the retired post answers 301 to its replacement once that is live, and is drafted when it goes live */
$mv = array( 'own-or-outsource-in-store-media' => 'build-buy-or-join-retail-media-network' );
ok( post_move_target( '/own-or-outsource-in-store-media/' ) === array( 'build-buy-or-join-retail-media-network', '' ), 'move: the live map sends the old post to the new one' );
ok( post_move_target( '/own-or-outsource-in-store-media', 'GET', $mv ) === array( 'build-buy-or-join-retail-media-network', '' ), 'move: without the trailing slash' );
ok( post_move_target( '/Own-Or-Outsource-In-Store-Media/?format=md', 'HEAD', $mv ) === array( 'build-buy-or-join-retail-media-network', 'format=md' ), 'move: case-insensitive, HEAD, query kept' );
ok( null === post_move_target( '/own-or-outsource-in-store-media/', 'POST', $mv ), 'move: POST is left alone' );
ok( null === post_move_target( '/blog/own-or-outsource-in-store-media/', 'GET', $mv ) && null === post_move_target( '/', 'GET', $mv ) && null === post_move_target( '/build-buy-or-join-retail-media-network/', 'GET', $mv ), 'move: other paths are left alone' );
ok( false !== strpos( $mp, "if ( ! \$to || 'publish' !== \$to->post_status ) {" ), 'main.php: no redirect until the replacement is published' );
ok( retire_on_publish( 'publish', 'future', 'build-buy-or-join-retail-media-network', $mv ) === array( 'own-or-outsource-in-store-media' ), 'retire: scheduled post going live drafts the old one' );
ok( retire_on_publish( 'publish', 'draft', 'build-buy-or-join-retail-media-network', $mv ) === array( 'own-or-outsource-in-store-media' ), 'retire: published from draft' );
ok( array() === retire_on_publish( 'publish', 'publish', 'build-buy-or-join-retail-media-network', $mv ), 'retire: an update to the live post does nothing' );
ok( array() === retire_on_publish( 'future', 'draft', 'build-buy-or-join-retail-media-network', $mv ) && array() === retire_on_publish( 'draft', 'auto-draft', 'build-buy-or-join-retail-media-network', $mv ), 'retire: scheduling or a draft does nothing' );
ok( array() === retire_on_publish( 'publish', 'draft', 'some-other-post', $mv ), 'retire: other posts do nothing' );

/* 1.2.1: the action box gets its icon back when kses removed it, once */
$stripped = '<aside class="ph-blog-act"><div><h3>One thing</h3><p>Do it.</p></div></aside>';
$fixed    = act_with_icon( $stripped );
ok( 1 === substr_count( $fixed, '<svg class="ph-blog-ic"' ) && 0 === strpos( $fixed, '<aside class="ph-blog-act"><svg' ), 'act icon: restored first in the box' );
ok( act_with_icon( $fixed ) === $fixed, 'act icon: never added twice' );
ok( 1 === substr_count( act_with_icon( '<aside aria-label="x" class="ph-blog-act">' . "\n" . '<svg class="ph-blog-ic"></svg><div></div></aside>' ), '<svg' ), 'act icon: an existing icon is kept (any attribute order, whitespace)' );
$ph = act_with_icon( '<aside class="ph-blog-act"><span class="ph-blog-ic" aria-hidden="true"></span><div><h3>One thing</h3></div></aside>' );
ok( 0 === strpos( $ph, '<aside class="ph-blog-act"><svg class="ph-blog-ic"' ) && false === strpos( $ph, '<span' ) && 1 === substr_count( $ph, '<svg' ), 'act icon: the empty placeholder span becomes the icon' );
ok( act_with_icon( $ph ) === $ph, 'act icon: placeholder replaced once' );
ok( 1 === substr_count( act_with_icon( '<aside class="ph-blog-act"><span aria-hidden="true" class="ph-blog-ic"></span><div></div></aside>' ), '<svg' ) && false === strpos( act_with_icon( '<aside class="ph-blog-act"><span aria-hidden="true" class="ph-blog-ic"></span><div></div></aside>' ), '<span' ), 'act icon: placeholder as kses saves it (attributes reordered)' );
ok( act_with_icon( '<aside class="ph-blog-rel"><div></div></aside><p>x</p>' ) === '<aside class="ph-blog-rel"><div></div></aside><p>x</p>', 'act icon: other boxes untouched' );
ok( false !== strpos( $mp, "act_with_icon( \$html )" ), 'main.php: the_content restores the icon' );

/* 1.2.1: the post file for the Build, buy or join post */
$pf = dirname( __DIR__ ) . '/posts/build-buy-or-join-retail-media-network.md';
$pt = is_file( $pf ) ? file_get_contents( $pf ) : '';
ok( '' !== $pt, 'posts/build-buy-or-join-retail-media-network.md exists' );
$body = substr( $pt, (int) strpos( $pt, "\n---\n" ) + 5 );
$words = str_word_count( preg_replace( '/\]\([^)]*\)/', ']', preg_replace( '/^(Related on|Sources:|\*\*\[Try Free|Or \[book).*$/m', '', $body ) ) );
ok( $words >= 900 && $words <= 1400, "post: 900 to 1,400 words ($words)" );
ok( 3 === preg_match_all( '/^### .+\?$/m', $body ), 'post: three FAQ questions' );
foreach ( array( '/industries/retail-media/', '/white-label-retail-media-platform/', '/run-your-own-rmn/' ) as $l ) {
	ok( false !== strpos( $body, 'https://personalisationhub.com' . $l ), "post: links to $l" );
}
ok( false !== strpos( $body, '[Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76' ) && false !== strpos( $body, 'https://calendly.com/rob-offline2online/30min' ), 'post: standard Try Free with AWS and demo CTA' );
ok( ! preg_match( '/the only platform|personaliz|australia|sydney|\$\{(?![A-Za-z]+\})/i', $body ), 'post: no "the only platform", no z spelling, no Sydney or Australia positioning' );

/* Week 2, rewritten (uTHt578cqPVqGVHvaLL0): the endemic retail media post */
$ef = dirname( __DIR__ ) . '/posts/endemic-retail-media.md';
$et = is_file( $ef ) ? file_get_contents( $ef ) : '';
ok( '' !== $et, 'posts/endemic-retail-media.md exists' );
$eb = substr( $et, (int) strpos( $et, "\n---\n" ) + 5 );
$ew = str_word_count( preg_replace( '/\]\([^)]*\)/', ']', preg_replace( '/^(Related on|Sources:|\*\*\[Try Free|Or \[book).*$/m', '', $eb ) ) );
ok( $ew >= 600 && $ew <= 900, "endemic post: 600 to 900 words, a short read ($ew)" );
ok( false !== strpos( $et, '**Slug**: `endemic-retail-media`' ) && false !== strpos( $et, '**Category**: Retail Media' ), 'endemic post: slug and Retail Media category' );
ok( false !== strpos( $eb, '](https://personalisationhub.com/release-5-0-keep-your-data/)' ), 'endemic post: links to the Release 5.0 post' );
ok( false !== stripos( $eb, 'endemic** advertisers sell in your store' ) && false !== stripos( $eb, 'non-endemic** advertisers don' ), 'endemic post: explains endemic and non-endemic the first time' );
ok( false !== strpos( $eb, 'nappy aisle' ) && false !== strpos( $eb, 'home loan' ), 'endemic post: built around the home loan in the nappy aisle' );
foreach ( array( 'loyalty', 'AI agent', 'edge AI', 'own AWS account' ) as $w ) {
	ok( false !== strpos( $eb, $w ), "endemic post: mentions $w" );
}
ok( false !== strpos( $eb, '[Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76' ) && false !== strpos( $eb, 'https://calendly.com/rob-offline2online/30min' ), 'endemic post: standard Try Free with AWS and demo CTA' );
ok( ! preg_match( '/the only platform|personaliz|australia|sydney|[\x{2013}\x{2014}]/iu', $eb ), 'endemic post: no "the only platform", no z spelling, no long dashes, no Sydney or Australia positioning' );
// Every figure in a sentence carries an inline source link in that sentence.
$figs = 0;
$unsourced = array();
foreach ( preg_split( '/(?<=[.!?])\s+/', preg_replace( '/^(Related on|Sources:|\*\*\[Try Free|Or \[book).*$/m', '', $eb ) ) as $sent ) {
	if ( preg_match( '/\d+%/', $sent ) ) {
		$figs++;
		if ( ! preg_match( '/\]\(https:\/\/(www\.)?(iab\.com|fmi\.org|singjupost\.com)\//', $sent ) ) {
			$unsourced[] = $sent;
		}
	}
}
ok( $figs >= 3 && ! $unsourced, 'endemic post: every percentage has its source linked in the same sentence (' . $figs . ' figures' . ( $unsourced ? '; unsourced: ' . implode( ' | ', $unsourced ) : '' ) . ')' );
ok( array() === retire_on_publish( 'publish', 'draft', 'endemic-retail-media' ) && array() === retire_on_publish( 'publish', 'future', 'endemic-retail-media' ) && null === post_move_target( '/endemic-retail-media/' ), 'endemic post: publishing it retires no post and redirects nothing (not in POST_MOVES)' );
ok( false !== strpos( $pt, 'held (Rob, 21 Dec 2026' ), 'build, buy or join: marked held for a later week' );
// The preview a tester opens must not 404 when they are signed out (failed testing, 20 Dec 2026): it goes through wp-login.php.
$rm  = (string) file_get_contents( dirname( __DIR__ ) . '/README.md' );
$sec = (string) substr( $rm, (int) strpos( $rm, '## Retail media week 2, rewritten' ) );
$sec = (string) substr( $sec, 0, (int) strpos( $sec, "\n## ", 5 ) );
ok( false !== strpos( $sec, 'https://personalisationhub.com/wp-login.php?redirect_to=https%3A%2F%2Fpersonalisationhub.com%2F%3Fp%3D11653%26preview%3Dtrue' ) && ! preg_match( '/\(https:\/\/personalisationhub\.com\/\?p=11653&preview=true\)/', $sec ), 'endemic post: README gives the preview as the sign-in link, not the bare draft preview that 404s when signed out' );

/* Week 2, revised (Rob's review, 21 Dec 2026): the shopper thread and personalisation */
ok( false !== strpos( $eb, '## What the shopper gets' ) && false !== strpos( $eb, 'better, more informed choice' ), 'endemic post: a shopper section (relevant information at the point of sale, a better, more informed choice)' );
ok( false !== strpos( $eb, 'better informed your shoppers become' ), 'endemic post: more supplier campaigns and creative, better informed shoppers' );
ok( false !== strpos( $eb, 'where Personalisation Hub is different' ) && false !== strpos( $eb, 'in real time' ), 'endemic post: personalisation as the differentiator, in real time' );
/* Revised again (Rob, 21 Dec 2026, 10:24 to 10:33am Sydney): baby-aisle examples on local data, the Amazon marketplace example, new-tab approval links */
$rv = substr( $eb, (int) strpos( $eb, '## The right version for the shopper in front of the screen' ) );
$rv = substr( $rv, 0, (int) strpos( $rv, '## Keep the data at home' ) );
foreach ( array( '**Game day.**', 'overnight, extra-absorbent nappies', 'travel wipes', '**Lift and learn.**', 'size guide', 'next size up', 'swim nappies' ) as $w ) {
	ok( false !== strpos( $rv, $w ), "endemic post: baby-aisle example $w" );
}
$ex = preg_match_all( '/^- \*\*/m', $rv );
ok( $ex >= 3 && $ex <= 4, "endemic post: three or four in-store examples ($ex)" );
ok( ! preg_match( '/sunscreen|computer vision|camera|sold out|dwell/i', $eb ), 'endemic post: no sunscreen, shelf computer vision or camera examples (lift and learn only)' );
ok( ! preg_match( '/cures|prevents|rash|eczema|sensitive skin|hypoallergenic/i', $eb ), 'endemic post: no health claims' );
ok( false !== strpos( $eb, '## Amazon learned this online' ) && false !== strpos( $eb, 'zShops' ) && false !== strpos( $eb, 'cul-de-sac' ) && false !== strpos( $eb, 'same product pages' ) && false !== strpos( $eb, '](https://singjupost.com/all-in-interview-w-andy-jassy-on-amazons-ai-buildout-transcript/)' ), 'endemic post: the Amazon marketplace example, sourced inline to the All-In interview' );
ok( false !== strpos( $eb, 'My takeaway:' ) && ! preg_match( '/Jassy[^.]*intent/', $eb ), 'endemic post: the purchase-intent point is Rob\'s takeaway, not attributed to Jassy' );
$sr = (string) file_get_contents( dirname( __DIR__ ) . '/README.md' );
ok( false !== strpos( $sr, 'Every link on the approval ticket opens in a new tab' ) && false !== strpos( $sr, 'target="_blank" rel="noopener"' ), 'approval standard: preview, LinkedIn and video links open in a new tab' );
ok( false !== strpos( $eb, 'teaches them nothing' ) && false !== strpos( $eb, 'parent learns nothing' ), 'endemic post: the home loan does nothing for the shopper either' );
$li = (string) file_get_contents( dirname( __DIR__ ) . '/social/week-2-endemic-retail-media/linkedin-post.txt' );
$lw = str_word_count( preg_replace( '/^https:.*$/ms', '', $li ) );
ok( $lw >= 120 && $lw <= 150 && false !== strpos( $li, 'https://personalisationhub.com/endemic-retail-media/' ), "linkedin: 120 to 150 words before the link, links to the post ($lw)" );
ok( false !== stripos( $li, 'shopper' ) && false !== strpos( $li, 'Personalisation picks the right version' ) && ! preg_match( '/the only platform|personaliz|[\x{2013}\x{2014}]/iu', $li ), 'linkedin: carries the shopper thread and personalisation; naming and spelling rules' );
ok( false !== strpos( $li, 'nappies' ) && ! preg_match( '/sunscreen|camera|computer vision/i', $li ), 'linkedin: baby-aisle examples, no sunscreen or cameras' );

/* Public preview links (1.3.0): no-login, expiring, unpublished posts only */
$P = schema_for( 'preview' );
ok( null === validate_input( array( 'post_id' => 5 ), $P ) && null === validate_input( array( 'post_id' => 5, 'hours' => 24 ), $P ), 'preview: post_id, optional hours' );
ok( null !== validate_input( array( 'hours' => 24 ), $P ) && null !== validate_input( array( 'post_id' => 5, 'status' => 'publish' ), $P ), 'preview: post_id required, unknown fields refused' );
ok( 72 === preview_hours( array() ) && 168 === preview_hours( array( 'hours' => 168 ) ) && 1 === preview_hours( array( 'hours' => 1 ) ), 'preview: 72 hours by default, 1 to 168 allowed' );
ok( is_string( preview_hours( array( 'hours' => 169 ) ) ) && is_string( preview_hours( array( 'hours' => 0 ) ) ) && is_string( preview_hours( array( 'hours' => '24' ) ) ), 'preview: over 7 days, zero or a string refused' );
$tok = str_repeat( 'ab', 16 );
$rec = array( 'hash' => hash( 'sha256', $tok ), 'exp' => 2000 );
ok( preview_token_ok( $tok, $rec, 1999 ), 'preview: the right token before expiry opens' );
ok( ! preview_token_ok( $tok, $rec, 2000 ) && ! preview_token_ok( $tok, $rec, 2001 ), 'preview: an expired token does not' );
ok( ! preview_token_ok( str_repeat( 'cd', 16 ), $rec, 1 ) && ! preview_token_ok( '', $rec, 1 ) && ! preview_token_ok( $tok, '', 1 ) && ! preview_token_ok( $tok, array( 'hash' => $tok, 'exp' => 2000 ), 1 ), 'preview: a wrong token, no token, no record, or a stored plain token does not' );
ok( ! preview_token_ok( strtoupper( $tok ), $rec, 1 ) && ! preview_token_ok( $tok . "'", $rec, 1 ), 'preview: only 32 lowercase hex characters are a token' );
ok( preview_status_ok( 'draft' ) && preview_status_ok( 'pending' ) && preview_status_ok( 'future' ) && ! preview_status_ok( 'publish' ) && ! preview_status_ok( 'private' ) && ! preview_status_ok( 'trash' ), 'preview: unpublished posts only, never private or trashed' );
$src = (string) file_get_contents( dirname( __DIR__ ) . '/snippets/ph-blog/abilities.php' );
ok( false !== strpos( $src, "wp_register_ability( 'ph-blog/create-preview-link'" ) && false !== strpos( $src, "'X-Robots-Tag'                 => 'noindex, nofollow, noarchive'" ) && false !== strpos( $src, "'noindex' => true" ) && false !== strpos( $src, 'nocache_headers()' ), 'preview: ability registered; page sent noindex and uncached' );
/* 1.3.1 (ticket TDD5QwjmGC2oCUF09Gc2): the edge cached a valid preview for up to 7 days (s-maxage=604800, cf HIT) */
$H = preview_cache_headers();
ok( false !== strpos( $H['Cache-Control'], 'private' ) && false !== strpos( $H['Cache-Control'], 'no-store' ) && false === strpos( $H['Cache-Control'], 'public' ) && false === strpos( implode( ' ', $H ), 's-maxage' ), 'preview cache: Cache-Control is private, no-store, never public or s-maxage' );
ok( 'no-store' === ( $H['CDN-Cache-Control'] ?? '' ) && 'no-store' === ( $H['Cloudflare-CDN-Cache-Control'] ?? '' ), 'preview cache: CDN-Cache-Control and Cloudflare-CDN-Cache-Control say no-store' );
ok( 'noindex, nofollow, noarchive' === ( $H['X-Robots-Tag'] ?? '' ), 'preview cache: X-Robots-Tag noindex, nofollow, noarchive' );
ok( false !== strpos( $src, "}, PHP_INT_MAX );\nadd_filter( 'template_include'" ) && preg_match( "/add_filter\( 'template_include'.*?send_preview_nocache\(\);.*?\}, PHP_INT_MAX \);/s", $src ), 'preview cache: headers sent again last, at template_redirect and template_include PHP_INT_MAX, so the host\'s public Cache-Control does not win' );
ok( false !== strpos( $src, "define( 'DONOTCACHEPAGE', true )" ), 'preview cache: DONOTCACHEPAGE for page caches' );
ok( isset( $GLOBALS['pba_hooks']['template_include'] ) && isset( $GLOBALS['pba_hooks']['seopress_titles_robots'] ) && isset( $GLOBALS['pba_hooks']['redirect_canonical'] ), 'preview: template_include, seopress_titles_robots and redirect_canonical hooks registered' );
ok( false !== strpos( $src, "add_filter( 'seopress_titles_robots', function ( \$html ) {\n\treturn in_public_preview() ? '' : \$html;" ) && false !== strpos( $src, "remove_action( 'wp_head', 'seopress_titles_advanced_robots_hook', 1 )" ), 'preview robots: SEOPress prints no robots meta in a preview, so WordPress\'s noindex is the only one' );
ok( preview_link_ended( $tok, false, 11653 ) && ! preview_link_ended( $tok, true, 11653 ) && ! preview_link_ended( '', false, 11653 ) && ! preview_link_ended( $tok, false, 0 ), 'preview: a token on a post that is not a valid preview (wrong, expired, or published since) answers 404; a valid one, no token, or no post id is left alone' );
ok( false !== strpos( $src, "return '' !== preview_request_token() ? false : \$redirect;" ), 'preview: a request with a token is never redirected to the live post' );
ok( false !== strpos( $src, "hash( 'sha256', \$token )" ) && false === strpos( $src, "'token' => \$token" ), 'preview: only the token hash is stored' );
// The standard (Rob, 21 Dec 2026): every blog approval carries a no-login preview link, checked signed out.
$rm2 = (string) file_get_contents( dirname( __DIR__ ) . '/README.md' );
ok( false !== strpos( $rm2, '## Blog approvals carry a no-login preview link' ) && false !== strpos( $rm2, 'private window' ), 'README: the no-login preview standard and its signed-out check' );

/* The post for 29 Dec 2026 (B9lrdecJg0tnwi55cTZC): self-hosted or shared cloud signage after the December 2026 attacks */
$hf = dirname( __DIR__ ) . '/posts/self-hosted-or-shared-cloud-digital-signage.md';
$ht = is_file( $hf ) ? (string) file_get_contents( $hf ) : '';
ok( '' !== $ht, 'posts/self-hosted-or-shared-cloud-digital-signage.md exists' );
$hb = substr( $ht, (int) strpos( $ht, "\n---\n" ) + 5 );
$hx = (string) preg_replace( '/^(Related on|Sources:|\*\*\[Try Free|Or \[book).*$/m', '', $hb );
$hw = str_word_count( preg_replace( '/\]\([^)]*\)/', ']', $hx ) );
ok( $hw >= 600 && $hw <= 900, "hosting post: 600 to 900 words ($hw)" );
ok( false !== strpos( $ht, '**Slug**: `self-hosted-or-shared-cloud-digital-signage`' ) && false !== strpos( $ht, '**Category**: Stores & Experience' ) && false !== strpos( $ht, '2026-12-28T20:00:00Z' ), 'hosting post: slug, category and the 7:00am Tue 29 Dec go-live time' );
$hfirst = (string) substr( $hb, 0, (int) strpos( $hb, '## ' ) );
ok( false !== stripos( $hfirst, 'Should a retail chain self-host its digital signage software' ) && false !== strpos( $hfirst, 'Self-hosted means' ) && false !== strpos( $hfirst, 'Shared cloud means' ), 'hosting post: the buyer\'s question is asked and answered before the first heading' );
// No vendor is named in the copy: link addresses may hold a name, the words may not.
$hvis = (string) preg_replace( '/\]\([^)]*\)/', ']', $hb );
ok( ! preg_match( '/yodeck|screenly|novisign|algomill|rockbot|grafana|ez ad|optisigns|screencloud|fusion signage|broadsign|engagis|onq\b/i', $hvis ), 'hosting post: no vendor named in the copy or in link text' );
ok( ! preg_match( '/unhackable|can(no|\')?t be hacked|cannot be hacked|the most secure|most secure|safer than|more secure than|ISO ?27001|SOC ?2|certifi|crypto|botnet|miner|the only platform|personaliz|australia|sydney|[\x{2013}\x{2014}]/iu', $hvis ), 'hosting post: none of the excluded claims, no certification, no cryptomining or botnet, wording rules' );
ok( ! preg_match( '/\bsix\b|\b\d[\d,.]*\s*(platforms|players|devices|screens|customers|licen[cs]es)\b|hundreds|thousands/i', $hvis ), 'hosting post: no count of platforms, devices, screens or customers' );
ok( false !== strpos( $hb, 'so I won\'t repeat it as fact' ) && false !== strpos( $hb, 'the facts are still moving' ), 'hosting post: the wider press report is not stated as fact, and the facts are dated' );
// The shared security wording, word for word from security-claim.php.
$hsec = (string) file_get_contents( dirname( __DIR__ ) . '/snippets/ph-industry-enhancements/security-claim.php' );
ok( preg_match( "/const SEC_CORE = '([^']+)'/", $hsec, $hm ) && false !== strpos( $hb, 'If you want ' . $hm[1] . ', Personalisation Hub is the right choice. If you are happy with shared infrastructure, a vendor-hosted platform may suit you.' ) && false !== strpos( $hsec, "'If you are happy with shared infrastructure, a vendor-hosted platform may suit you.'" ), 'hosting post: the shared security claim, word for word' );
ok( false !== strpos( $hb, 'This doesn\'t prove self-hosting is safer' ) && false !== strpos( $hb, 'the customer ran that installation itself' ) && false !== strpos( $hb, 'No platform is immune to an attack, mine included' ), 'hosting post: not proof that self-hosting is safer, and no claim that Personalisation Hub could not be attacked' );
foreach ( array( '**Where is it hosted?**', '**Who can push code to my players?**', '**Who holds my data?**', '**How is it restored?**' ) as $w ) {
	ok( false !== strpos( $hb, $w ), "hosting post: vendor question $w" );
}
ok( false !== strpos( $hb, 'Self-hosting has real downsides' ) && false !== strpos( $hb, '**The work is yours.**' ) && false !== strpos( $hb, 'every address has access' ), 'hosting post: the honest downsides of self-hosting' );
ok( false !== strpos( $hb, '## When a vendor-hosted platform is the right choice' ) && false !== strpos( $hb, 'a vendor-hosted platform is probably right for you' ), 'hosting post: an honest reason to choose vendor-hosted signage' );
ok( false !== strpos( $hb, '](https://personalisationhub.com/digital-signage/)' ) && false !== strpos( $hb, '](https://personalisationhub.com/support-centre/getting-started/where-is-my-data-stored-and-how-is-the-platform-secured/)' ), 'hosting post: links /digital-signage/ and the Help Centre security article' );
ok( ! preg_match( '/-alternative\/|alternatives\//', $hb ), 'hosting post: does not link the alternatives pages' );
// Every paragraph that states a fact about an incident carries its source link, and its last sentence of fact is followed by one.
$hinc  = 0;
$hbare = array();
foreach ( preg_split( '/\n\s*\n/', $hx ) as $para ) {
	if ( preg_match( '/19 December 2026, an unauthorised|have since said they were targeted|In April 2025, attackers/', $para ) ) {
		$hinc++;
		if ( ! preg_match( '/\]\(https:\/\/(invidis\.com\/news\/|www\.screenly\.io\/blog\/)[^)]*\)\)[.,]?( so I won\'t repeat it as fact\.)?$/', trim( $para ) ) ) {
			$hbare[] = $para;
		}
	}
}
ok( 3 === $hinc && ! $hbare, 'hosting post: each paragraph of fact about an incident ends on its source link (' . $hinc . ' paragraphs' . ( $hbare ? '; unsourced: ' . implode( ' | ', $hbare ) : '' ) . ')' );
ok( 4 === preg_match_all( '/\]\(https:\/\/invidis\.com\/news\/2026\/12\//', $hx ) && 2 === preg_match_all( '/\]\(https:\/\/www\.screenly\.io\/blog\/2026\/12\/22\//', $hx ) && 1 === preg_match_all( '/\]\(https:\/\/invidis\.com\/news\/2025\/04\//', $hx ), 'hosting post: seven inline source links, one after each sourced statement' );
ok( false !== strpos( $hb, '[Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76' ) && false !== strpos( $hb, 'https://calendly.com/rob-offline2online/30min' ), 'hosting post: standard Try Free with AWS and demo CTA' );
ok( array() === retire_on_publish( 'publish', 'draft', 'self-hosted-or-shared-cloud-digital-signage' ) && null === post_move_target( '/self-hosted-or-shared-cloud-digital-signage/' ), 'hosting post: publishing it retires no post and redirects nothing' );
$hl  = (string) file_get_contents( dirname( __DIR__ ) . '/social/2026-12-29-self-hosted-or-shared-cloud-signage/linkedin-post.txt' );
$hlw = str_word_count( preg_replace( '/^https:.*$/ms', '', $hl ) );
ok( $hlw >= 120 && $hlw <= 150 && false !== strpos( $hl, 'https://personalisationhub.com/self-hosted-or-shared-cloud-digital-signage/' ), "hosting linkedin: 120 to 150 words before the link, links to the post ($hlw)" );
ok( ! preg_match( '/yodeck|screenly|novisign|unhackable|most secure|certifi|crypto|botnet|\bsix\b|the only platform|personaliz|[\x{2013}\x{2014}]/iu', $hl ) && false !== strpos( $hl, 'vendor-hosted platform is the right choice' ), 'hosting linkedin: no vendor names or excluded claims, and it says when vendor-hosted is right' );
$hr = (string) file_get_contents( dirname( __DIR__ ) . '/README.md' );
$hs = (string) substr( $hr, (int) strpos( $hr, '## Blog post: self-hosted or shared cloud signage' ) );
ok( false !== strpos( $hs, 'Do not publish draft 11842' ) && false !== strpos( $hs, 'one approval ticket' ), 'hosting post: README says the deploy publishes nothing and the weekly run raises the one approval ticket' );

if ( ! empty( $standalone ) ) {
	fwrite( STDOUT, $fails ? "ph-blog-abilities: $fails of $n FAILED\n" : "ph-blog-abilities: all $n checks passed\n" );
	exit( $fails ? 1 : 0 );
}

