<?php
/**
 * One primary buyer search per retail media, fuel and grocery page (14 Dec 2026, ticket tz5M5gWst5PQ1QM3X97Z).
 * pages/seo-targets.json is what the deploy session writes into SEOPress; this keeps it inside the length limits, naming its target
 * search, unique, within the copy rules, and equal to what the code prints (ld.php's WebPage nodes, operator.php's title, meta and
 * Open Graph). It also checks the retired /retail-media-platform/ URL only survives as a redirect, and that the three retail media
 * pages point to each other with descriptive anchors. Run from tests/run.php in its own process; no WordPress needed.
 */
$GLOBALS['st_n']     = 0;
$GLOBALS['st_fails'] = 0;
function ok( $cond, $msg ) {
	$GLOBALS['st_n']++;
	if ( ! $cond ) {
		$GLOBALS['st_fails']++;
		fwrite( STDERR, "FAIL: $msg\n" );
	}
}

$root = dirname( __DIR__ );
$dir  = $root . '/snippets/ph-industry-enhancements';
$cfg  = json_decode( (string) file_get_contents( $root . '/pages/seo-targets.json' ), true );
ok( is_array( $cfg ) && 5 === count( $cfg['pages'] ?? array() ), 'seo-targets.json: five pages' );

$titles = array();
$descs  = array();
foreach ( $cfg['pages'] as $p ) {
	$t  = $p['title'];
	$d  = $p['description'];
	$tg = $p['target'];
	// Run Your Own RMN's title is set word for word by ticket 4CtWuldbFaHYH1KWJGXD ("Run Your Own Retail Media Network (RMN) | Personalisation Hub", 61).
	$max = '/run-your-own-rmn/' === $p['path'] ? 61 : 60;
	ok( strlen( $t ) >= 50 && strlen( $t ) <= $max, "{$p['path']}: title 50 to $max characters (" . strlen( $t ) . ')' );
	ok( strlen( $d ) >= 140 && strlen( $d ) <= 155, "{$p['path']}: meta description 140 to 155 characters (" . strlen( $d ) . ')' );
	ok( false !== stripos( $t, $tg ) || false !== stripos( str_replace( 'How to Start', 'Start', $t ), $tg ), "{$p['path']}: title names \"$tg\"" );
	ok( false !== stripos( $d, $tg ), "{$p['path']}: meta description names \"$tg\"" );
	foreach ( $p['secondary'] ?? array() as $s ) {
		ok( false !== stripos( $d, $s ), "{$p['path']}: meta description also names \"$s\"" );
	}
	ok( ' | Personalisation Hub' === substr( $t, -22 ), "{$p['path']}: title ends with the brand" );
	ok( preg_match( '/[a-z]\.$/', $d ), "{$p['path']}: meta description ends on a full sentence" );
	$all = $t . ' ' . $d . ' ' . $p['h1'];
	ok( false === stripos( $all, 'personaliz' ) && ! preg_match( '/the only platform|sydney|australia/i', $all ), "{$p['path']}: copy rules (personalisation with an S, never \"the only platform\", no Sydney or Australia)" );
	ok( ! preg_match( '/\b(dsp|dsps|google|trade desk|amazon dsp|walmart|kroger|tesco|coles|woolworths)\b/i', $all ), "{$p['path']}: no DSP, competitor or client names" );
	ok( in_array( $p['source'], array( 'seopress', 'code' ), true ) && is_int( $p['postId'] ), "{$p['path']}: source and post id" );
	$titles[] = strtolower( $t );
	$descs[]  = strtolower( $d );
}
ok( count( array_unique( $titles ) ) === 5 && count( array_unique( $descs ) ) === 5, 'every title and meta description is unique' );
$by = array_column( $cfg['pages'], null, 'path' );

/* The code prints the same values: ld.php's WebPage name and description, operator.php's title, meta, Open Graph and Twitter */
$ld = require $dir . '/ld.php';
foreach ( array( 'retail-media' => '/industries/retail-media/', 'convenience' => '/industries/convenience/', 'grocery' => '/industries/grocery/' ) as $key => $path ) {
	$g  = json_decode( $ld[ $key ], true );
	$wp = null;
	foreach ( $g['@graph'] as $node ) {
		if ( 'WebPage' === $node['@type'] ) {
			$wp = $node;
		}
	}
	ok( $wp && $by[ $path ]['title'] === $wp['name'] && $by[ $path ]['description'] === $wp['description'], "$path: JSON-LD WebPage name and description equal the SEOPress title and meta" );
}
$op = (string) file_get_contents( $dir . '/operator.php' );
$const = function ( $name ) use ( $op ) {
	return preg_match( "/const $name\s*=\s*'((?:[^'\\\\]|\\\\.)*)';/", $op, $m ) ? stripslashes( $m[1] ) : null;
};
$rmn = $by['/run-your-own-rmn/'];
ok( 'code' === $rmn['source'] && $rmn['title'] === $const( 'OPERATOR_DOC_TITLE' ) && $rmn['title'] === $const( 'OPERATOR_OG_TITLE' ) && $rmn['description'] === $const( 'OPERATOR_META_DESC' ), 'Run Your Own RMN: operator.php prints the same title, Open Graph and Twitter title and meta description' );
ok( false !== strpos( (string) file_get_contents( $dir . '/operator-content.php' ), "const OPERATOR_H1          = '" . $rmn['h1'] . "';" ), 'Run Your Own RMN: the H1 constant (used by the twin) matches' );
ok( false !== strpos( (string) file_get_contents( $root . '/elementor/run-your-own-rmn.md' ), '**H1**: "' . $rmn['h1'] . '"' ), 'Run Your Own RMN: the Elementor brief has the same H1' );

/* Each page's target search: its title (above), and its answers. Since 14 Dec 2026 (ticket 4CtWuldbFaHYH1KWJGXD) the definitions are the
   short sentences that open the clean heroes' intros, so the search phrases are carried by the H1, the title and the FAQ answers. */
$faq = require $dir . '/industry-faq.php';
$opc = (string) file_get_contents( $dir . '/operator-content.php' );
ok( false !== stripos( $by['/industries/retail-media/']['h1'], 'in-store retail media network' ) && false !== stripos( json_encode( $faq['retail-media']['faq'] ), 'in-store retail media network' ), 'Retail Media: H1 and FAQ say in-store retail media network' );
ok( false !== stripos( $faq['run-your-own-rmn']['intro'], 'retail media network' ) && false !== stripos( $opc, 'How do I start my own retail media network?' ), 'Run Your Own RMN: the intro says retail media network; the FAQ still answers how to start one' );
ok( false !== stripos( json_encode( $faq['convenience'] ), 'forecourt digital signage' ) && false !== stripos( json_encode( $faq['convenience'] ), 'gas station' ) && false !== stripos( $faq['convenience']['definition'], 'fuel and convenience' ), 'Fuel & Convenience: definition says fuel and convenience; answers say forecourt digital signage and gas station' );
ok( false !== stripos( $by['/industries/grocery/']['title'], 'grocery retail media' ) && false !== stripos( json_encode( $faq['grocery'] ), 'supermarket digital signage' ) && false !== stripos( $faq['grocery']['definition'], 'supermarkets and grocers' ), 'Grocery: definition says supermarkets and grocers; title says grocery retail media; answers say supermarket digital signage' );
$cv = json_encode( $faq['convenience']['faq'] );
ok( substr_count( strtolower( $cv ), 'gas station' ) >= 2 && substr_count( strtolower( $cv ), 'forecourt' ) >= 4, 'Fuel & Convenience FAQ: gas station and forecourt alongside fuel' );
ok( false !== stripos( json_encode( $faq['grocery']['faq'] ), 'supermarket digital signage' ), 'Grocery FAQ: supermarket digital signage' );

/* The three retail media pages point to each other with descriptive anchors */
foreach ( array( 'retail-media', 'run-your-own-rmn', 'white-label-retail-media-platform' ) as $key ) {
	foreach ( $faq[ $key ]['pointers'] ?? $faq[ $key ]['pointer_line'] ?? $faq[ $key ]['hero_pointer'] as $pt ) {
		ok( str_word_count( $pt[1] ) >= 4 && ! preg_match( '/^(learn more|read more|click here|see more|here)$/i', $pt[1] ), "$key: descriptive anchor \"{$pt[1]}\"" );
	}
}

/* The retired URL: a redirect only, never a link */
$rd = (string) file_get_contents( $dir . '/redirects.php' );
ok( 1 === preg_match( "#'/retail-media-platform'\s*=>\s*'/white-label-retail-media-platform/'#", $rd ), 'redirects.php: /retail-media-platform 301s to /white-label-retail-media-platform/' );
foreach ( array( 'llms.php', 'md.php', 'industry-faq.php', 'ld.php', 'operator-content.php' ) as $f ) {
	ok( ! preg_match( '#(?<!white-label-)retail-media-platform/#', (string) file_get_contents( $dir . '/' . $f ) ), "$f: no link to the retired /retail-media-platform/" );
}
ok( 7 === count( $cfg['oldUrlLinks'] ) && $cfg['retiredUrl']['to'] === '/white-label-retail-media-platform/', 'the seven Elementor links to the retired URL are listed for the deploy session' );
$homeIds = array_column( array_filter( $cfg['oldUrlLinks'], function ( $l ) { return 2389 === $l['postId']; } ), 'elementId' );
sort( $homeIds );
ok( array( '205de96', '972d063' ) === $homeIds, 'Home lists both old-URL links: the container wrapper link and its Icon widget' );

fwrite( STDOUT, $GLOBALS['st_fails'] ? "seo-targets: {$GLOBALS['st_fails']} of {$GLOBALS['st_n']} checks FAILED\n" : "seo-targets: all {$GLOBALS['st_n']} checks passed\n" );
exit( $GLOBALS['st_fails'] ? 1 : 0 );
