<?php
/**
 * php ph-website/tools/queue-content.php : the queue and appointment pages (snippet 10063 queue-pages.php) as JSON, for
 * tools/queue-pages.mjs. Reads the snippet files only; no WordPress, no network.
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
require $dir . '/queue-pages.php';
$pages = array();
foreach ( qp_pages() as $slug => $p ) {
	$pages[ $slug ] = array( 'help' => qp_help_links( $p['help'] ), 'twin' => qp_twin( $slug ) ) + $p;
}
$help = array();
foreach ( array_keys( qp_help() ) as $k ) {
	$help[ $k ] = qp_help_links( array( $k ) )[0];
}
echo json_encode( array( 'cta' => alt_labels()['cta'], 'questions' => qp_questions(), 'pages' => $pages, 'features' => qp_features(), 'corrections' => qp_corrections(), 'answer_id' => QP_ANSWER_ID, 'more_id' => QP_MORE_ID, 'help' => $help ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
}
