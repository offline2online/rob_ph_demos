<?php
/**
 * php ph-website/tests/legacy-copy-v5.test.php : Search & AI (15 Dec 2026, ticket nFeLypYPSzSufeVsJzDQ), one page each for omnichannel
 * personalisation and retail digital signage. The v5 migration's targets on fixture copies of the five pages as WordPress stores them
 * (V3 widgets, straight apostrophes and " - " dashes), the "Digital Signage by Industry" band, one H1 per page, "Professional Signage
 * Made Simple" on one page only, the home page's descriptive links, the copy rules, run-once, the lock and the rollback record.
 * Run from tests/run.php in its own process; no WordPress needed.
 */
define( 'PH_LEGACY_COPY_TEST', 1 );
$GLOBALS['opts'] = array(); $GLOBALS['meta'] = array(); $GLOBALS['cleared'] = array(); $GLOBALS['saves'] = 0;
function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['opts'] ) ? $GLOBALS['opts'][ $k ] : $d; }
function add_option( $k, $v ) { if ( array_key_exists( $k, $GLOBALS['opts'] ) ) { return false; } $GLOBALS['opts'][ $k ] = $v; return true; }
function update_option( $k, $v ) { $GLOBALS['opts'][ $k ] = $v; return true; }
function delete_option( $k ) { unset( $GLOBALS['opts'][ $k ] ); return true; }
function get_post_meta( $id, $k ) { return $GLOBALS['meta'][ $id ][ $k ] ?? ''; }
function update_post_meta( $id, $k, $v ) { if ( '_elementor_data' === $k ) { $GLOBALS['saves']++; $v = stripslashes( $v ); } $GLOBALS['meta'][ $id ][ $k ] = $v; return true; }
function delete_post_meta( $id, $k ) { $GLOBALS['cleared'][] = "$id:$k"; unset( $GLOBALS['meta'][ $id ][ $k ] ); return true; }
function wp_slash( $s ) { return addslashes( $s ); }
function wp_json_encode( $d ) { return json_encode( $d, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ); }
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/legacy-copy-v2.php';
require $dir . '/legacy-copy-v5.php';
use function AngieSnippets\PhIndustryEnhancements_10063\{legacy_copy_v5_run,legacy_copy_v5_targets,legacy_copy_v5_industries,legacy_copy_v5_intros,legacy_copy_v5_industry_html};
$f = 0;
$n = 0;
function ok( $c, $m ) { global $f, $n; $n++; if ( ! $c ) { $f++; fwrite( STDERR, "FAIL: $m\n" ); } }
function w( $id, $type, $settings ) { return array( 'id' => $id, 'elType' => 'widget', 'widgetType' => $type, 'settings' => $settings, 'elements' => array() ); }
function c( $id, $children, $settings = array() ) { return array( 'id' => $id, 'elType' => 'container', 'settings' => $settings, 'elements' => $children ); }

/* The five pages as WordPress stores them today (the parts the migration reads; text copied from the live pages on 15 Dec 2026). */
function fixtures() {
	$hero = function ( $eyebrow, $h1, $intro, $buttons ) {
		return c( '8dd72b1', array( c( '56d8bb6', array(
			w( '00329e1', 'text-editor', array( 'editor' => '<p>' . $eyebrow . '</p>' ) ),
			w( 'cbd2dbf', 'heading', array( 'title' => $h1, 'header_size' => 'h1', 'typography_typography' => 'custom', 'typography_font_size' => array( 'unit' => 'px', 'size' => 80, 'sizes' => array() ) ) ),
			w( '16ba2fa', 'text-editor', array( 'editor' => $intro ) ),
			c( '281ba34', $buttons ),
		) ) ) );
	};
	return array(
		2389 => array(
			c( '155fba3', array( w( 'ebefcf2', 'text-editor', array( 'editor' => '<h1>AI-Native Digital Signage &amp; Omnichannel Personalisation Platform</h1>' ) ) ) ),
			c( 'fd5ef6a', array( w( '1971c5d', 'text-editor', array( 'editor' => '<p><span style="font-weight: 400;">Personalisation Hub is a self-hosted, self-optimising platform that reinvents how enterprises deliver omnichannel personalisation across every touchpoint.</span></p><p>Build one campaign - then seamlessly launch it everywhere.</p>' ) ) ) ),
			c( 'a9a1192', array( c( '857aaf5', array(
				w( '746b1cd', 'heading', array( 'title' => 'Professional Signage Made Simple' ) ),
				w( '04f25c2', 'text-editor', array( 'editor' => '<p>The Personalisation Hub player is a progressive web app (PWA).</p><p><a href="https://personalisationhub.com/digital-signage/"><span style="color: #3366ff;"><strong>&gt;&gt; Learn More</strong></span></a></p>' ) ),
			) ) ) ),
		),
		3566 => array(
			$hero( 'Personalisation That Connects Every Touchpoint', 'Omnichannel Personalisation Bridging Online and In-Store',
				'<p>Personalisation Hub extends digital personalisation into the physical world -> seamlessly.</p><p>Our platform connects online customer behaviour with in-store experiences in real time.</p><p><strong>Client Benefits</strong></p><ul><li><p>Deliver seamless continuity</p></li></ul>',
				array( w( 'a5b396e', 'button', array( 'text' => 'Try Free with AWS' ) ) ) ),
		),
		6254 => array(
			$hero( 'Omnichannel Personalisation | Built for AI', 'An AI-First Platform Since Day One',
				'<p>Personalisation Hub was built for real-time personalisation -> long before AI became a buzzword.</p><p>Our initial platform build began in 2018.</p>',
				array( w( '8299f5d', 'button', array( 'text' => 'Try Free with AWS' ) ) ) ),
		),
		7020 => array(
			$hero( 'Personalise | Digital Signage', "Your Screens Know Who Just Walked In. Most Digital Signage Doesn't",
				'<p><strong>Every other digital signage platform plays the same content to everyone in the room. </strong></p><p>Personalisation Hub checks customers in the moment they arrive - by queue, appointment, QR, proximity or your own check-in.</p>',
				array( w( '4133de7', 'html', array( 'html' => '<a href="#">Arrange a Demo</a>' ) ), w( '8d1fdbe', 'button', array( 'text' => 'Try Free with AWS', 'hide_tablet' => 'hidden-tablet', 'hide_mobile' => 'hidden-mobile' ) ) ) ),
			c( '1fd8c23', array( w( '734ac2a', 'heading', array( 'title' => 'Digital Signage Features' ) ) ) ),
			c( '5b2e9ef', array( w( '6244832', 'heading', array( 'title' => 'Stop Broadcasting. Start Personalising' ) ) ) ),
			c( 'e52ba8e', array( c( 'eeb6a76', array( w( '688a154', 'heading', array( 'title' => 'Professional Signage Made Simple' ) ) ) ) ) ),
		),
		8877 => array(
			$hero( 'Personalisation Hub x Amazon Signage x AWS', 'Professional Signage Made Simple', '<p>Amazon Signage Stick is a powerful, affordable media player.</p>',
				array( w( 'da1be28', 'button', array( 'text' => 'Buy on Amazon' ) ) ) ),
			c( '52f9157', array( w( 'ac488c3', 'heading', array( 'title' => 'Getting Started', 'header_size' => 'h1' ) ) ) ),
		),
	);
}
function load_fixtures() {
	$GLOBALS['opts'] = array(); $GLOBALS['meta'] = array(); $GLOBALS['cleared'] = array();
	foreach ( fixtures() as $post => $els ) {
		$GLOBALS['meta'][ $post ]['_elementor_data'] = json_encode( $els, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
	}
}
function els( $post ) { return json_decode( $GLOBALS['meta'][ $post ]['_elementor_data'], true ); }
function find_el( array $els, $id ) {
	foreach ( $els as $el ) {
		if ( ( $el['id'] ?? '' ) === $id ) { return $el; }
		$r = find_el( $el['elements'] ?? array(), $id );
		if ( $r ) { return $r; }
	}
	return null;
}
/** Every H1 an Elementor tree renders: heading widgets with header_size h1, and <h1> inside text editors. */
function h1s( array $els ) {
	$out = array();
	foreach ( $els as $el ) {
		$s = $el['settings'] ?? array();
		if ( 'heading' === ( $el['widgetType'] ?? '' ) && 'h1' === ( $s['header_size'] ?? 'h2' ) ) { $out[] = $s['title']; }
		if ( isset( $s['editor'] ) && preg_match_all( '#<h1[^>]*>(.*?)</h1>#s', $s['editor'], $m ) ) { $out = array_merge( $out, $m[1] ); }
		$out = array_merge( $out, h1s( $el['elements'] ?? array() ) );
	}
	return $out;
}
/** Every heading text (widget titles and headings inside text editors). */
function headings( array $els ) {
	$out = array();
	foreach ( $els as $el ) {
		$s = $el['settings'] ?? array();
		if ( 'heading' === ( $el['widgetType'] ?? '' ) ) { $out[] = $s['title']; }
		if ( isset( $s['editor'] ) && preg_match_all( '#<h[1-6][^>]*>(.*?)</h[1-6]>#s', $s['editor'], $m ) ) { $out = array_merge( $out, $m[1] ); }
		$out = array_merge( $out, headings( $el['elements'] ?? array() ) );
	}
	return $out;
}

/* Targets are complete */
$all = legacy_copy_v5_targets();
ok( 15 === count( $all ), 'v5 target count: ' . count( $all ) );
foreach ( $all as $t ) {
	ok( isset( $t['post'], $t['element'], $t['marker'] ) && '' !== (string) $t['marker'] && ( isset( $t['tree'] ) ? isset( $t['after'] ) : ( array_key_exists( 'to', $t ) ? isset( $t['setting'], $t['from'] ) : array_key_exists( 'find', $t ) && isset( $t['setting'], $t['replace'] ) ) ), 'target complete: ' . $t['post'] . ' ' . $t['element'] );
}

/* Run on the fixtures */
load_fixtures();
legacy_copy_v5_run();
$done = get_option( 'ph_legacy_copy_v5' );
ok( is_array( $done ) && 15 === $done['changed'] && 0 === $done['skipped'] && 0 === $done['missing'], 'v5 run: every target changed ' . json_encode( $done ) );
ok( null === get_option( 'ph_legacy_copy_v5_lock', null ), 'lock released' );
foreach ( array( 2389, 3566, 6254, 7020, 8877 ) as $post ) {
	ok( in_array( "$post:_elementor_css", $GLOBALS['cleared'], true ) && in_array( "$post:_elementor_element_cache", $GLOBALS['cleared'], true ), "caches cleared on $post" );
}

/* Test step 1: a single H1 on each page, as the ticket and seo-targets.json say */
$seo = array_column( json_decode( (string) file_get_contents( dirname( __DIR__ ) . '/pages/seo-targets.json' ), true )['pages'], null, 'postId' );
foreach ( array( 3566, 6254, 7020, 8877 ) as $post ) {
	$h = h1s( els( $post ) );
	ok( 1 === count( $h ) && $seo[ $post ]['h1'] === $h[0], "$post: one H1, \"{$seo[ $post ]['h1']}\" (" . json_encode( $h ) . ')' );
}
ok( 1 === count( h1s( els( 2389 ) ) ), 'home: still one H1 (the brand page)' );
ok( 'Omnichannel personalisation for retail, online and in-store.' === h1s( els( 3566 ) )[0], '/personalisation/: the ticket\'s H1 word for word' );
ok( false !== stripos( h1s( els( 7020 ) )[0], 'retail digital signage' ), '/digital-signage/: H1 includes "retail digital signage"' );
ok( false === stripos( h1s( els( 6254 ) )[0] . ' ' . find_el( els( 6254 ), '00329e1' )['settings']['editor'], 'omnichannel' ), '/ai-agents/: no Omnichannel in its H1 or eyebrow' );
$fs = find_el( els( 3566 ), 'cbd2dbf' )['settings']['typography_font_size'];
ok( 42 === $fs['size'] && 'px' === $fs['unit'], '/personalisation/: the 60-character H1 is set at 42px so it fits three lines at 1280 (was 80px: five lines, buttons below the fold)' );
ok( 80 === find_el( els( 7020 ), 'cbd2dbf' )['settings']['typography_font_size']['size'], '/digital-signage/: its shorter H1 keeps the 80px size' );
ok( 'h2' === find_el( els( 8877 ), 'ac488c3' )['settings']['header_size'] && 'Getting Started' === find_el( els( 8877 ), 'ac488c3' )['settings']['title'], '/amazon-signage/: "Getting Started" is an H2 now' );

/* Test step 2: each page opens with a two-sentence definition, the hero has one intro paragraph */
$intros = legacy_copy_v5_intros();
foreach ( array( 3566 => 'Omnichannel personalisation', 6254 => 'Personalisation Hub', 7020 => 'AI-native digital signage is' ) as $post => $opens ) {
	$ed = find_el( els( $post ), '16ba2fa' )['settings']['editor'];
	ok( '<p>' . $intros[ $post ] . '</p>' === $ed && 1 === substr_count( $ed, '<p>' ), "$post: the hero holds one intro paragraph" );
	ok( 0 === strpos( $intros[ $post ], $opens ), "$post: the intro opens with \"$opens\"" );
	ok( 2 === preg_match_all( '/[.!?](\s|$)/', $intros[ $post ] ), "$post: the intro is two sentences" );
	$wc = str_word_count( $intros[ $post ] );
	ok( $wc >= 40 && $wc <= 70, "$post: the intro is about 60 words ($wc)" );
}
ok( 1 === substr_count( strtolower( $intros[3566] ), 'omni-channel' ), '/personalisation/: "omni-channel" once in the body' );
ok( false !== stripos( $intros[3566], 'omnichannel personalisation platform for retail' ), '/personalisation/: the intro says "omnichannel personalisation platform for retail"' );
ok( false !== strpos( $intros[7020], 'for retail' ), '/digital-signage/: the definition is for retail' );
$b = find_el( els( 7020 ), '8d1fdbe' )['settings'];
ok( '' === $b['hide_mobile'] && '' === $b['hide_tablet'], '/digital-signage/: Try Free with AWS shows on tablets and phones (a primary button in the hero)' );

/* Test step 3: the "Digital Signage by Industry" band links all eight industry pages, right after the features band */
$top = array_column( els( 7020 ), 'id' );
ok( array_search( 'b5d1a01', $top, true ) === array_search( '1fd8c23', $top, true ) + 1, '/digital-signage/: the industry band follows the features band' );
$band = find_el( els( 7020 ), 'b5d1a01' );
ok( 'ph-ds-industries' === $band['settings']['_element_id'] && 'Digital Signage by Industry' === $band['elements'][0]['settings']['title'] && 'h2' === $band['elements'][0]['settings']['header_size'], 'band: CSS ID ph-ds-industries and an H2 "Digital Signage by Industry"' );
$html = $band['elements'][1]['settings']['editor'];
$want = array( 'grocery', 'convenience', 'pharmacy', 'telco', 'hospitality', 'fashion', 'qsr', 'banking' );
ok( array_column( legacy_copy_v5_industries(), 0 ) === $want && 8 === substr_count( $html, '<li>' ), 'band: one line per industry, in the ticket\'s order (grocery, fuel and convenience, pharmacy, telco, hospitality, fashion, QSR, banking)' );
$hy = (string) file_get_contents( $dir . '/ai-hygiene.php' );
foreach ( $want as $slug ) {
	ok( 1 === substr_count( $html, 'href="https://personalisationhub.com/industries/' . $slug . '/"' ), "band: links /industries/$slug/ once" );
	ok( false !== strpos( $hy, "'$slug'" ), "band: /industries/$slug/ is a real industry page (ai_industry_names)" );
}
foreach ( legacy_copy_v5_industries() as $row ) {
	ok( false !== stripos( $row[1], 'digital signage' ) && str_word_count( $row[1] ) >= 3, 'band: descriptive link text "' . $row[1] . '"' );
}
ok( $html === legacy_copy_v5_industry_html(), 'band: the text is the one helper\'s' );

/* Test step 4: "Professional Signage Made Simple" is a heading on one page at most */
$with = array();
foreach ( array( 2389, 3566, 6254, 7020, 8877 ) as $post ) {
	foreach ( headings( els( $post ) ) as $h ) {
		if ( false !== stripos( $h, 'Professional Signage Made Simple' ) ) { $with[] = $post; }
	}
}
ok( array( 8877 ) === $with, '"Professional Signage Made Simple" is a heading on /amazon-signage/ only (' . json_encode( $with ) . ')' );

/* The home page links down with descriptive text */
$home = json_encode( els( 2389 ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
ok( false !== strpos( $home, '<a href=\"https://personalisationhub.com/personalisation/\">omnichannel personalisation for retail</a>' ), 'home: links /personalisation/ as "omnichannel personalisation for retail"' );
ok( false !== strpos( find_el( els( 2389 ), '04f25c2' )['settings']['editor'], 'digital-signage/"><span style="color: #3366ff;"><strong>&gt;&gt; AI digital signage software for retail</strong>' ) && false === strpos( $home, 'Learn More' ), 'home: links /digital-signage/ as "AI digital signage software for retail", no "Learn More"' );
ok( 'AI Digital Signage on Any Screen' === find_el( els( 2389 ), '746b1cd' )['settings']['title'], 'home: the signage band heading renamed' );

/* Copy rules on everything v5 writes */
$copy = json_encode( $all, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
$new  = implode( ' ', array_map( function ( $t ) { return isset( $t['tree'] ) ? json_encode( $t['tree'] ) : (string) ( $t['replace'] ?? '' ); }, $all ) );
ok( false === stripos( $new, 'personaliz' ) && ! preg_match( '/sydney|australia|the only platform/i', $new ), 'copy rules: personalisation with an S, no Sydney or Australia, never "the only platform"' );
ok( ! preg_match( '/\b(Samsung|LG|BrightSign|Walmart|Tesco|Coles|Woolworths|Telstra|Optus|Google|Amazon)\b/', $new ), 'copy rules: no client, prospect or vendor names in the new copy' );
ok( false === strpos( $copy, '/retail-media-platform/' ), 'no link to the retired /retail-media-platform/' );

/* Rollback record, run once, lock */
$rb = get_option( 'ph_legacy_copy_v5_rollback' );
ok( is_array( $rb ) && 15 === count( $rb ), 'rollback: one row per target' );
$h1row = array_values( array_filter( $rb, function ( $r ) { return 3566 === $r['post'] && 'cbd2dbf' === $r['element']; } ) )[0];
ok( 'Omnichannel Personalisation Bridging Online and In-Store' === $h1row['before'] && 'Omnichannel personalisation for retail, online and in-store.' === $h1row['after'], 'rollback keeps before and after' );
$ins = array_values( array_filter( $rb, function ( $r ) { return 'b5d1a01' === $r['element']; } ) )[0];
ok( 'insert-after:1fd8c23' === $ins['setting'] && '' === $ins['before'] && false !== strpos( $ins['after'], 'ph-ds-industries' ), 'rollback: the insert is recorded with its tree' );
$saves = $GLOBALS['saves']; $snap = $GLOBALS['meta'];
legacy_copy_v5_run();
ok( $saves === $GLOBALS['saves'] && $snap === $GLOBALS['meta'], 'second run is a no-op' );
unset( $GLOBALS['opts']['ph_legacy_copy_v5'] ); $GLOBALS['opts']['ph_legacy_copy_v5_lock'] = '1';
legacy_copy_v5_run();
ok( $saves === $GLOBALS['saves'] && null === get_option( 'ph_legacy_copy_v5', null ), 'held lock blocks a concurrent run' );
/* Re-run on migrated posts (options deleted): nothing changes, the band is not inserted twice */
$GLOBALS['opts'] = array();
legacy_copy_v5_run();
$again = get_option( 'ph_legacy_copy_v5' );
ok( 0 === $again['changed'] && 15 === $again['skipped'], 're-run on migrated posts changes nothing ' . json_encode( $again ) );
ok( 1 === substr_count( $GLOBALS['meta'][7020]['_elementor_data'], '"b5d1a01"' ), 'the band is inserted once' );
/* A page that changed since (marker gone) is skipped, never overwritten; a missing post is reported */
load_fixtures();
$GLOBALS['meta'][3566]['_elementor_data'] = str_replace( 'extends digital personalisation into the physical world', 'was rewritten by hand', $GLOBALS['meta'][3566]['_elementor_data'] );
unset( $GLOBALS['meta'][8877] );
legacy_copy_v5_run();
$rb = get_option( 'ph_legacy_copy_v5_rollback' );
$st = array();
foreach ( $rb as $r ) { $st[ $r['post'] . ':' . $r['element'] . ':' . $r['setting'] ] = $r['status']; }
ok( 'skipped' === $st['3566:16ba2fa:editor'] && false !== strpos( $GLOBALS['meta'][3566]['_elementor_data'], 'was rewritten by hand' ), 'an intro edited since is skipped, not overwritten' );
ok( 'missing' === $st['8877:ac488c3:header_size'], 'a post without Elementor data is reported missing' );

/* Wired into the snippet, after v4 */
$main = (string) file_get_contents( $dir . '/main.php' );
ok( false !== strpos( $main, "require_once __DIR__ . '/legacy-copy-v4.php';\nrequire_once __DIR__ . '/legacy-copy-v5.php';" ), 'main.php requires legacy-copy-v5.php after v4' );
ok( false !== strpos( (string) file_get_contents( $dir . '/legacy-copy-v5.php' ), "add_action( 'init', __NAMESPACE__ . '\\\\legacy_copy_v5_run', 26 );" ), 'runs on init at priority 26, after v4 (25)' );

echo $f ? "legacy-copy-v5: $f of $n checks FAILED\n" : "legacy-copy-v5: all $n checks passed\n";
exit( $f ? 1 : 0 );
