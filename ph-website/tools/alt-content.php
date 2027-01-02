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
			$secs[ $i ]['items'][ $j ] = array( 'text' => $it['text'], 'src' => $src( isset( $it['src'] ) ? $it['src'] : array() ) ) + ( isset( $it['checked'] ) ? array( 'checked' => $it['checked'] ) : array() );
		}
	}
	if ( isset( $p['answer_src'] ) ) {
		$p['answer_src'] = $src( $p['answer_src'] );
		$p['answer_read'] = CMP_READ;
	}
	$out[ $slug ] = $p + array( 'slug' => $slug, 'existing' => isset( cmp_pages()[ $slug ] ), 'rows' => $rows, 'sections' => $secs, 'head' => $h, 'table_h2' => alt_table_h2( $slug ), 'also' => alt_also( $slug, $all ), 'twin' => alt_twin( $slug, '', alt_also( $slug, $all ) ) );
}
// The fact check: every line of a 'verify' vendor and the layer the table puts it in, and every page's answer, which says in new words when each vendor it names suits.
$verify = array();
foreach ( alt_vendors() as $k => $v ) {
	if ( ! empty( $v['verify'] ) ) {
		$verify[] = array( 'vendor' => $k, 'name' => $v['name'], 'statement' => $v['what'], 'layer' => $v['layer'], 'choose' => $v['choose'], 'lines' => array_keys( isset( $v['suits'] ) ? $v['suits'] : array() ), 'urls' => $v['src'] );
	}
}
foreach ( alt_pages() as $slug => $p ) {
	$urls = array();
	foreach ( alt_vendors() as $v ) {
		if ( false !== strpos( $p['answer'], $v['name'] ) ) {
			$urls = array_merge( $urls, $v['src'] );
		}
	}
	$urls     = array_values( array_unique( array_merge( $urls, isset( $p['answer_src'] ) ? $p['answer_src'] : array() ) ) );
	$verify[] = array( 'vendor' => 'answer:' . $slug, 'name' => 'The answer on /' . $slug . '/', 'statement' => $p['answer'], 'layer' => '', 'choose' => '', 'lines' => array(), 'urls' => $urls );
}
echo json_encode( array( 'labels' => alt_labels(), 'table_class' => ALT_TABLE_CLASS, 'pages' => $out, 'verify' => $verify, 'guide' => array( 'path' => CMP_GUIDE_PATH ) ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
}
