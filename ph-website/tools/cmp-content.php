<?php
/**
 * php ph-website/tools/cmp-content.php <slug> : one comparison page's text as JSON (cmp_get() and its registry entry from snippet
 * 10063 comparison.php), for tools/onq-comparison-pages.mjs; with slug best-retail-media-platforms, the guide page's text
 * (cmp_guide_content()) for tools/retail-media-guide-pages.mjs. Reads the snippet file only; no WordPress, no network.
 */
namespace {
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
require dirname( __DIR__ ) . '/snippets/ph-industry-enhancements/comparison.php';
$slug = isset( $argv[1] ) ? (string) $argv[1] : CMP_SLUG;
if ( CMP_GUIDE_SLUG === $slug ) {
	// The guide page (ticket aAOJ3ZVetVScGaBOIcks): its text, with each table cell's source text and the twin, for
	// tools/retail-media-guide-pages.mjs.
	$g = cmp_guide_content();
	foreach ( $g['rows'] as $i => $r ) {
		foreach ( $r['cells'] as $j => $cell ) {
			$g['rows'][ $i ]['cells'][ $j ]['source'] = cmp_guide_source_text( $cell['from'] );
		}
	}
	$def = array( 'path' => CMP_GUIDE_PATH, 'url' => CMP_GUIDE_URL, 'mount' => CMP_GUIDE_MOUNT, 'link_text' => CMP_GUIDE_LINK_TEXT, 'live_at' => CMP_GUIDE_LIVE_AT, 'tz' => CMP_GUIDE_TZ, 'link_html' => cmp_guide_link_html() );
	echo json_encode( array( 'slug' => $slug, 'def' => $def, 'content' => $g, 'twin' => cmp_guide_twin() ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
	exit( 0 );
}
if ( ! isset( cmp_pages()[ $slug ] ) ) {
	fwrite( STDERR, "cmp-content: unknown comparison page $slug\n" );
	exit( 2 );
}
$def = cmp_def( $slug );
unset( $def['content'] );
echo json_encode( array( 'slug' => $slug, 'def' => $def, 'content' => cmp_get( $slug ) ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
}
