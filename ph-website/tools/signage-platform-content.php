<?php
/**
 * php ph-website/tools/signage-platform-content.php : the digital signage alternatives pages and guide (snippet 10063 signage-platforms.php)
 * as JSON, for tools/signage-platform-pages.mjs: each page's text and twin, the fact check list, and the line for the pages that link to
 * them. Reads the snippet files only; no WordPress, no network.
 */
namespace {
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/comparison.php';
require $dir . '/signage-platforms.php';
$out = array();
foreach ( array_keys( sigp_pages() ) as $slug ) {
	$out[ $slug ] = sigp_get( $slug ) + array( 'twin' => sigp_twin( $slug ) );
}
echo json_encode( array( 'labels' => alt_labels(), 'guide' => SIGP_GUIDE, 'link_class' => SIGP_LINK_CLASS, 'more' => sigp_more_links( array_keys( sigp_pages() ) ), 'pages' => $out, 'verify' => sigp_verify() ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
}
