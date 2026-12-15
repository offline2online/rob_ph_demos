<?php
/**
 * Sourced first-party data figures on the retail media, Grocery and Fuel & Convenience pages (14 Dec 2026, ticket
 * x6f5qAMkPWKOq6MkEXLR). The visible lines are typed in Elementor (deploy recipe: ph-website/README.md → "Sourced first-party
 * data figures"); this checks the copies the repo holds (the Retail Media markdown twin in md.php, the Run Your Own RMN cards
 * in operator-content.php and its Elementor brief) keep the study's own wording, name publisher and year, link the original
 * report, and never carry the unsupported "9 out of 10" claim or the unverified multi-channel percentage.
 * Own process (run from run.php); no WordPress.
 */
define( 'ABSPATH', '/' );
$n = 0;
$fails = 0;
function sf_ok( $cond, $msg ) {
	global $n, $fails;
	$n++;
	if ( ! $cond ) {
		$fails++;
		fwrite( STDERR, "FAIL: $msg\n" );
	}
}
$root  = dirname( __DIR__ );
$dir   = $root . '/snippets/ph-industry-enhancements';
$L2    = 'https://thinkwithgoogle.com/_qs/documents/10588/TwG-BCG_first_party_data_infographic-EN.pdf';
$STAT2 = 'BCG found in 2020 that brands that make good use of first-party data get up to 2x incremental revenue from a single ad placement, communication or outreach, and up to 1.5x improvement in cost efficiency, compared with companies with limited data integration (BCG with Google, [Responsible Marketing With First-Party Data](' . $L2 . ')).';
$CTRL  = 'Advertisers want results measured against a control group, across several touchpoints rather than one channel at a time. Closed-loop attribution supplies the exposure-to-sales data that comparison needs, for every exposure in the campaign.';
$CONS  = 'Shoppers expect a consistent experience from website and app to the screen in store. Running one network across all three keeps that experience connected.';

$md = require $dir . '/md.php';
$rm = $md['retail-media'];
sf_ok( false !== strpos( $rm, "## What secure first-party data targeting means for you\n" ) && false !== strpos( $rm, "\n\nWhy first-party data matters to advertisers: " . $STAT2 . "\n" ), 'Retail Media twin: the sourced BCG line under the first-party data targeting section, word for word' );
sf_ok( false !== strpos( $rm, 'so the advertiser sees the incremental result. ' . $CTRL . ' Result: Advertisers book again.' ), 'Retail Media twin: the control group statement at the Proof step' );

eval( 'namespace AngieSnippets\\PhIndustryEnhancements_10063; ?>' . file_get_contents( $dir . '/operator-content.php' ) );
$cards = array();
foreach ( array_merge( \AngieSnippets\PhIndustryEnhancements_10063\operator_ways(), \AngieSnippets\PhIndustryEnhancements_10063\operator_standards() ) as $c ) {
	$cards[ $c[1] ] = $c[2];
}
sf_ok( isset( $cards['Your brand, your data, your network'] ) && str_ends_with( $cards['Your brand, your data, your network'], ' The case for using your own data: ' . $STAT2 ), 'RMN card "Your brand, your data, your network" ends with the sourced BCG line' );
sf_ok( isset( $cards['Small to medium retailer'] ) && str_ends_with( $cards['Small to medium retailer'], ' ' . $CONS ), 'RMN card "Small to medium retailer" ends with the consistent experience statement' );
$brief = (string) file_get_contents( $root . '/elementor/run-your-own-rmn.md' );
sf_ok( false !== strpos( $brief, $STAT2 ) && false !== strpos( $brief, $CONS ), 'RMN Elementor brief carries both new lines' );

/* Wording rules across every file that carries the figures. */
$all = $rm . "\n" . implode( "\n", $cards ) . "\n" . $brief;
sf_ok( 0 === preg_match( '/9 out of 10/i', $all ), 'no "9 out of 10" claim' );
sf_ok( 0 === preg_match( '/\b75\s*(%|percent)/i', $all ), 'no multi-channel 75 percent figure (its original could not be opened)' );
sf_ok( 0 === preg_match( '/(?<!up to )\b(2x|1\.5x)\b/', $all ), 'every 2x and 1.5x keeps "up to"' );
sf_ok( 4 === substr_count( $all, 'compared with companies with limited data integration' ), 'the scope clause appears with each of the four 2x figures (the fourth is the Example uplift source, KmslnZNbO5nA4kXK3Ftp)' );
sf_ok( 0 === preg_match( '/the only platform/i', $all ), 'never "the only platform"' );
sf_ok( 0 === preg_match( '/personaliz/i', $STAT2 . $CTRL . $CONS ), 'British spelling in the new lines' );
sf_ok( 0 === preg_match( '/control (group|store)s? (is|are) run|runs? (a )?control/i', $all ), 'no claim that the platform runs control groups' );

/* 15 Dec 2026 (KmslnZNbO5nA4kXK3Ftp): the Example uplift block's source line names publisher, report title and year next to the figure and
   links the original; the example rows are labelled illustrative, not a result. */
sf_ok( false !== strpos( $rm, "\n\nWhy your data makes the difference: BCG found in 2020 that brands that make good use of first-party data get up to 2x incremental revenue from a single ad placement, communication or outreach, and up to 1.5x improvement in cost efficiency, compared with companies with limited data integration (BCG with Google, [Responsible Marketing With First-Party Data](" . $L2 . "), 2020).\n" ), 'Retail Media twin: the Example uplift source line with publisher, title, year and the original link' );
sf_ok( false !== strpos( $rm, "### Example uplift\nIllustrative example using the Personalisation Hub benefits calculator's method; your figures will differ." ), 'Retail Media twin: the example is labelled illustrative' );
sf_ok( 14 === $n, "all 14 checks ran (got $n)" );
fwrite( STDOUT, $fails ? "sourced-figures: $fails of $n checks FAILED\n" : "sourced-figures: all $n checks passed\n" );
exit( $fails ? 1 : 0 );
