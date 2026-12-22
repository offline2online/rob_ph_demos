<?php
/**
 * php ph-website/tools/omni-content.php : the five omnichannel platform pages' text as JSON (omni_get(), snippet 10063 omni-platforms.php),
 * with each page's twin, for tools/omni-platform-pages.mjs. Reads the snippet files only; no WordPress, no network.
 */
namespace {
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/comparison.php';
require $dir . '/omni-platforms.php';
$out = array();
foreach ( array_keys( omni_pages() ) as $slug ) {
	$out[ $slug ] = omni_get( $slug ) + array( 'twin' => omni_twin( $slug ) );
}
echo json_encode( array( 'checked' => OMNI_CHECKED, 'guide' => OMNI_GUIDE, 'pages' => $out ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
}
