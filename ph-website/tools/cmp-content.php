<?php
/**
 * php ph-website/tools/cmp-content.php <slug> : one comparison page's text as JSON (cmp_get() and its registry entry from snippet
 * 10063 comparison.php), for tools/onq-comparison-pages.mjs. Reads the snippet file only; no WordPress, no network.
 */
namespace {
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
require dirname( __DIR__ ) . '/snippets/ph-industry-enhancements/comparison.php';
$slug = isset( $argv[1] ) ? (string) $argv[1] : CMP_SLUG;
if ( ! isset( cmp_pages()[ $slug ] ) ) {
	fwrite( STDERR, "cmp-content: unknown comparison page $slug\n" );
	exit( 2 );
}
$def = cmp_def( $slug );
unset( $def['content'] );
echo json_encode( array( 'slug' => $slug, 'def' => $def, 'content' => cmp_get( $slug ) ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
}
