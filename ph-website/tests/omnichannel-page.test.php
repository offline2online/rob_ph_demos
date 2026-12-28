<?php
/**
 * php ph-website/tests/omnichannel-page.test.php : the markdown twin of the rebuilt omnichannel personalisation page (15 Dec 2026,
 * ticket CzF19shxuN94GBbYNMQj). The twin of /personalisation/ is made from the page's rendered HTML by the PH Agent Endpoint
 * (html_to_markdown), so this renders ph-website/elementor/personalisation-page.json the way Elementor does (a heading, a paragraph,
 * a link, an image, an HTML widget as it is) and checks the twin carries the definition, the walkthrough summary and the closed loop
 * as text, and nothing from the diagrams' SVG, CSS or scripts. Run from tests/run.php in its own process; no WordPress needed.
 */
define( 'PH_AE_TESTS', true );
require_once dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/lib.php';
use function AngieSnippets\PhAgentEndpoint___ID__\{html_to_markdown,markdown_twin};

$f = 0;
$n = 0;
function ok( $c, $m ) { global $f, $n; $n++; if ( ! $c ) { $f++; fwrite( STDERR, "FAIL: $m\n" ); } }
function v( $x ) { while ( is_array( $x ) && isset( $x['$$type'] ) ) { $x = $x['value']; } return $x; }
function render( array $e ) {
	$s    = isset( $e['settings'] ) && is_array( $e['settings'] ) ? $e['settings'] : array();
	$type = $e['widgetType'] ?? $e['elType'];
	$kids = '';
	foreach ( $e['elements'] ?? array() as $c ) {
		$kids .= render( $c );
	}
	$link = v( $s['link'] ?? null );
	$href = is_array( $link ) ? v( $link['destination'] ?? '' ) : '';
	switch ( $type ) {
		case 'e-heading':
			$t = v( $s['tag'] );
			return "<$t>" . v( $s['title'] ) . "</$t>";
		case 'e-paragraph':
			return '<p>' . v( $s['paragraph'] ) . '</p>';
		case 'e-button':
			return '<a href="' . htmlspecialchars( $href ) . '">' . v( $s['text'] ) . '</a>';
		case 'e-image':
			$src = v( v( $s['image'] )['src'] );
			return '<img src="' . htmlspecialchars( v( $src['url'] ) ) . '" alt="' . htmlspecialchars( v( $src['alt'] ) ) . '">';
		case 'html':
			return $s['html'];
		default:
			return $href ? '<a href="' . htmlspecialchars( $href ) . '">' . $kids . '</a>' : '<div>' . $kids . '</div>';
	}
}

$spec = json_decode( file_get_contents( dirname( __DIR__ ) . '/elementor/personalisation-page.json' ), true );
ok( is_array( $spec ) && 3566 === $spec['page'], 'the page spec parses' );
$html = '';
foreach ( $spec['sections'] as $s ) {
	$html .= isset( $s['keep'] ) ? '' : '<section>' . render( $s ) . '</section>';
}
$md = html_to_markdown( $html );

ok( 1 === preg_match_all( '/^# /m', $md ) && false !== strpos( $md, '# Omnichannel personalisation for retail, online and in-store.' ), 'twin: one H1, the page\'s' );
ok( false !== strpos( $md, 'Omnichannel personalisation (also written omni-channel) gives each customer one connected experience' ) && strpos( $md, 'Omnichannel personalisation (also written omni-channel)' ) < strpos( $md, '## ' ), 'twin: the definition comes before the first H2' );
foreach ( array( '## See a campaign go from brief to every touchpoint', '### Automated campaign creative', '### Localisation and scheduling', '### Personalisation', 'Brief a campaign by talking or typing', 'Every store gets its own version', 'The right offer appears the moment a customer checks in' ) as $want ) {
	ok( false !== strpos( $md, $want ), "twin: the walkthrough summary is text: $want" );
}
foreach ( array( '**Campaign created:**', '**Delivered across touchpoints:** the website, the mobile app, in-store screens and staff tablets.', '**Results captured:**', '**Next version optimised:** content, timing and targeting' ) as $want ) {
	ok( false !== strpos( $md, $want ), "twin: the closed loop is text: $want" );
}
ok( 4 === preg_match_all( '/^1\. \*\*|^\d\. \*\*/m', $md ), 'twin: the closed loop is a four-step numbered list' );
ok( false !== strpos( $md, 'How it works: a shopper browses an offer on your website or app' ) && false !== strpos( $md, 'How it works: your customer data, Personalisation Hub and the screens' ), 'twin: the check-in flow and the first-party data diagram are described in text' );
ok( false !== strpos( $md, 'Open the guided walkthrough on the industry page' ), 'twin: a link to the walkthrough for a reader that cannot run it' );
ok( ! preg_match( '/@keyframes|animation|IntersectionObserver|<svg|<style|stroke-|\{[^}]*:[^}]*\}/', $md ), 'twin: nothing from the diagrams\' SVG, CSS or scripts' );
ok( ! preg_match( '/->|&gt;|A\.I\.|&\/OR|\b1st\b|nightmare|80%|personaliz/i', $md ), 'twin: none of the old wording' );
foreach ( array( '](https://personalisationhub.com/digital-signage/)', '](https://personalisationhub.com/white-label-retail-media-platform/)', '](https://personalisationhub.com/industries/retail-media/)', '](https://personalisationhub.com/industries/grocery/)', '[Try Free with AWS](https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76' ) as $want ) {
	ok( false !== strpos( $md, $want ), "twin: link $want" );
}
$levels = array();
preg_match_all( '/^(#{1,6}) /m', $md, $m );
$last = 1;
$good = true;
foreach ( $m[1] as $i => $h ) {
	$l = strlen( $h );
	if ( ( 0 === $i && 1 !== $l ) || ( $i > 0 && ( $l < 2 || $l > $last + 1 ) ) ) {
		$good = false;
	}
	$last = $l;
}
ok( $good && count( $m[1] ) >= 20, 'twin: headings run H1, H2, H3 without skipping a level' );
/* A link that is a block of its own keeps its address; popup and script links stay text; an inline link is as before. */
ok( "[Try Free with AWS](https://example.test/a)\n" === html_to_markdown( '<div><a href="https://example.test/a"><span>Try Free with AWS</span></a></div>' ), 'twin: a button keeps its link' );
ok( "Arrange a Demo\n" === html_to_markdown( '<div><a href="#elementor-action%3Aaction%3Dpopup">Arrange a Demo</a></div>' ) && "Go\n" === html_to_markdown( '<div><a href="javascript:void(0)">Go</a></div>' ), 'twin: a popup or script link stays plain text' );
ok( "### Card\n\nWhat it is.\n\n[Explore the card](https://example.test/c)\n" === html_to_markdown( '<a href="https://example.test/c"><div><h3>Card</h3><p>What it is.</p><div><p>Explore the card</p></div></div></a>' ), 'twin: a linked card prints its heading and text, and its last line is the link' );
ok( "See [the page](https://example.test/p).\n" === html_to_markdown( '<p>See <a href="https://example.test/p">the page</a>.</p>' ), 'twin: an inline link is unchanged' );
$twin = markdown_twin( 'Omnichannel Personalisation Platform for Retail', 'Summary.', 'https://personalisationhub.com/personalisation/', $html, '15 December 2026' );
ok( false !== strpos( $twin, 'Last updated: 15 December 2026' ), 'twin: carries the page\'s Last updated date' );

echo 'omnichannel-page.test.php: ' . ( $n - $f ) . "/$n checks passed\n";
exit( $f ? 1 : 0 );
