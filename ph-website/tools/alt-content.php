<?php
/**
 * php ph-website/tools/alt-content.php : the alternatives pages (snippet 10063 alternatives.php) as JSON, for
 * tools/alternatives-pages.mjs: per slug its text, table rows, sections, head to head, "Also compare" links and twin. Reads the snippet
 * files only; no WordPress, no network.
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
$out = array();
$all = array_keys( alt_pages() );
$src = function ( $urls ) {
	return array_map( function ( $u ) { return array( 'url' => $u, 'label' => alt_src_label( $u ) ); }, isset( $urls ) ? $urls : array() );
};
foreach ( alt_pages() as $slug => $p ) {
	$rows = array_map( function ( $r ) use ( $src ) { return array( 'src' => $src( $r['src'] ) ) + $r; }, alt_rows( $slug ) );
	$h    = alt_head_to_head( $slug );
	if ( $h ) {
		foreach ( $h['rows'] as $i => $r ) {
			foreach ( $r['cells'] as $j => $c ) {
				$h['rows'][ $i ]['cells'][ $j ]['src'] = $src( $c['src'] );
			}
		}
	}
	$secs = alt_sections( $slug );
	foreach ( $secs as $i => $s ) {
		foreach ( $s['items'] as $j => $it ) {
			$secs[ $i ]['items'][ $j ] = array( 'text' => $it['text'], 'src' => $src( isset( $it['src'] ) ? $it['src'] : array() ) );
		}
	}
	$out[ $slug ] = $p + array( 'slug' => $slug, 'existing' => isset( cmp_pages()[ $slug ] ), 'rows' => $rows, 'sections' => $secs, 'head' => $h, 'table_h2' => alt_table_h2( $slug ), 'also' => alt_also( $slug, $all ), 'twin' => alt_twin( $slug, '', alt_also( $slug, $all ) ) );
}
$verify = array();
foreach ( alt_vendors() as $k => $v ) {
	if ( ! empty( $v['verify'] ) ) {
		$verify[] = array( 'vendor' => $k, 'name' => $v['name'], 'statement' => $v['what'], 'choose' => $v['choose'], 'urls' => $v['src'] );
	}
}
echo json_encode( array( 'labels' => alt_labels(), 'table_class' => ALT_TABLE_CLASS, 'pages' => $out, 'verify' => $verify, 'guide' => array( 'path' => CMP_GUIDE_PATH ) ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
}
