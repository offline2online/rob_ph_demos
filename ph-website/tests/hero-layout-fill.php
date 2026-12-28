<?php
/**
 * php ph-website/tests/hero-layout-fill.php [path/to/industry-answers.php] : prints JSON { key: { mounted, bare } } — for every entry in
 * industry-faq.php, an Elementor-shaped page whose hero follows the documented hero pattern (eyebrow, H1, subhead, intro, buttons and,
 * for an entry with a pointer line, the ph-ind-pointers container under the buttons), run through industry-answers.php's
 * ind_answers_fill() exactly as elementor/frontend/the_content would. "mounted" has every named container (ph-ind-pointers, ph-ind-howto,
 * ph-ind-compare, ph-ind-faq); "bare" has none, plus the retired ph-ind-definition container under the H1. tests/hero-layout.test.mjs
 * renders both in Chromium and runs the hero layout check on them, so a snippet that prints into a hero turns the train red
 * (ticket rNOqtnZaCZHwubKVORvu). An optional argument loads another copy of industry-answers.php (to prove the check catches the old one).
 */
define( 'PH_IND_ANSWERS_TEST', true );
define( 'ABSPATH', '/' );
$snippet = $argv[1] ?? dirname( __DIR__ ) . '/snippets/ph-industry-enhancements/industry-answers.php';
require_once $snippet;
require_once dirname( __DIR__ ) . '/snippets/ph-industry-enhancements/answer-layouts.php';
$all = require dirname( __DIR__ ) . '/snippets/ph-industry-enhancements/industry-faq.php';
$esc = function ( $s ) {
	return htmlspecialchars( (string) $s, ENT_QUOTES, 'UTF-8' );
};
$out = array();
foreach ( $all as $key => $e ) {
	$intro = $e['intro'] ?? ( ( $e['definition'] ?? 'Personalisation Hub is a self-hosted personalisation platform.' ) . ' It runs in your own AWS account, so your data, your screens and your advertiser relationships stay yours from the first day.' );
	$line  = '';
	if ( ! empty( $e['hero_pointer'] ) ) {
		$parts = array();
		foreach ( $e['hero_pointer'] as $p ) {
			$parts[] = $esc( $p[0] ) . ' <a href="' . $esc( $p[2] ) . '">' . $esc( $p[1] ) . '</a>.';
		}
		$line = '<div class="elementor-widget"><p id="ph-ind-pointer-line">' . implode( ' ', $parts ) . '</p></div>';
	}
	$hero = function ( $mounted ) use ( $intro, $line, $e ) {
		return '<div class="e-con hero"><div class="e-con col">'
			. '<div class="elementor-widget"><p class="eyebrow">Retail media</p></div>'
			. '<div class="elementor-widget elementor-widget-heading"><h1 class="elementor-heading-title">A clear headline for this page</h1></div>'
			. ( $mounted ? '' : '<div class="e-con" id="ph-ind-definition"></div>' )
			. '<div class="elementor-widget"><p class="sub">A short subhead under it</p></div>'
			. '<div class="elementor-widget"><p class="intro">' . htmlspecialchars( $intro, ENT_QUOTES, 'UTF-8' ) . '</p></div>'
			. '<div class="elementor-widget ctas"><a class="elementor-button" href="#">Try Free with AWS</a> <a class="elementor-button alt" href="#">Arrange a Demo</a></div>'
			. $line
			. ( $mounted && ! empty( $e['pointer_line'] ) ? '<div class="e-con" id="ph-ind-pointers"></div>' : '' )
			. '</div></div>';
	};
	$rest = function ( $mounted ) {
		return ( $mounted ? '<div class="e-con" id="ph-ind-howto"></div><div class="e-con" id="ph-ind-compare"></div>' : '' )
			. '<div class="e-con band"><h2>At a glance</h2><p>Key facts.</p></div>'
			. '<div class="e-con band"><h2>Frequently asked questions</h2>' . ( $mounted ? '<div class="e-con" id="ph-ind-faq"></div>' : '' ) . '</div>';
	};
	$doc = function ( $mounted ) use ( $hero, $rest ) {
		return '<div data-elementor-type="wp-page" data-elementor-id="501" class="elementor elementor-501">' . $hero( $mounted ) . $rest( $mounted ) . '</div>';
	};
	$out[ $key ] = array(
		'mounted' => \AngieSnippets\PhIndustryEnhancements_10063\ind_answers_fill( $doc( true ), $key, '2026-12-14T03:00:00+00:00', '14 December 2026' ),
		'bare'    => \AngieSnippets\PhIndustryEnhancements_10063\ind_answers_fill( $doc( false ), $key, '2026-12-14T03:00:00+00:00', '14 December 2026' ),
	);
}
echo json_encode( $out, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ), "\n";
