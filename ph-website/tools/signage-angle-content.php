<?php
/**
 * php ph-website/tools/signage-angle-content.php : the digital signage angle pages, the Retail Media band and the lines that link to them
 * (snippet 10063 signage-angles.php) as JSON, for tools/signage-angle-pages.mjs. Reads the snippet files only; no WordPress, no network.
 */
namespace {
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/comparison.php';
require $dir . '/alternatives.php';
require $dir . '/signage-angles.php';
$pages = array();
foreach ( siga_pages() as $slug => $p ) {
	$pages[ $slug ] = array( 'path' => "/$slug/", 'help' => siga_help_links( $p['help'] ), 'more' => siga_more( $p['more'], array_keys( siga_pages() ) ), 'twin' => siga_twin( $slug ) ) + $p;
}
$b    = siga_band();
$band = array( 'help' => siga_help_links( $b['help'] ), 'more' => siga_more( $b['more'], array() ) ) + $b;
echo json_encode( array( 'cta' => alt_labels()['cta'], 'line_id' => SIGA_LINE_ID, 'lines' => siga_lines(), 'band' => $band, 'pages' => $pages ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
}
