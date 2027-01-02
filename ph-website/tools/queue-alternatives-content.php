<?php
/**
 * php ph-website/tools/queue-alternatives-content.php : the queue alternatives pages (snippet 10063 queue-alternatives.php) as JSON, for
 * tools/queue-alternatives-pages.mjs. Reads the snippet files only; no WordPress, no network.
 */
namespace {
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/comparison.php';
require $dir . '/signage-angles.php';
require $dir . '/queue-alternatives.php';
$pages = array();
foreach ( array_keys( qalt_pages() ) as $slug ) {
	$pages[ $slug ] = qalt_get( $slug ) + array( 'twin' => qalt_twin( $slug ) );
}
$guides = array();
foreach ( array_keys( qp_pages() ) as $g ) {
	$guides[ $g ] = array( 'more' => qp_pages()[ $g ]['more'], 'links' => qalt_guide_links( array_keys( $pages ), $g ) );
}
echo json_encode( array( 'labels' => qalt_labels(), 'pages' => $pages, 'verify' => qalt_claims(), 'guides' => $guides ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
}
