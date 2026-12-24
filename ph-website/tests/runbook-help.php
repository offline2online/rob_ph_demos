<?php
/**
 * The Help Centre as the runbook reads it, offline: the committed export (faq/data) through the Support Centre snippet's own
 * html_to_md(), with links resolved to /support-centre/ addresses as its sync does. Used by runbook.test.php.
 *
 * runbook_help( $edit ) returns the $help callable; $edit( $id, $html ) may change a test copy of an article's body (null: unpublished).
 */
function runbook_help( $edit = null ) {
	static $idx = null;
	if ( null === $idx ) {
		if ( ! function_exists( 'wp_strip_all_tags' ) ) {
			function wp_strip_all_tags( $s ) { return trim( strip_tags( (string) $s ) ); }
		}
		if ( ! function_exists( 'AngieSnippets\PhSupportCentre_10156\html_to_md' ) ) {
			$sc = file_get_contents( dirname( __DIR__ ) . '/snippets/ph-support-centre/main.php' );
			preg_match( '/^function decode\(.*?^}\n/ms', $sc, $a );
			preg_match( '/^function html_to_md\(.*?^}\n/ms', $sc, $b );
			eval( 'namespace AngieSnippets\PhSupportCentre_10156; ' . $a[0] . $b[0] );
		}
		$d    = json_decode( file_get_contents( dirname( __DIR__, 2 ) . '/faq/data/index.json' ), true );
		$cats = array_column( $d['categories'], null, 'id' );
		$idx  = array();
		foreach ( $d['articles'] as $a ) {
			if ( 'published' !== $a['status'] ) {
				continue;
			}
			$c = $cats[ $a['categoryId'] ];
			while ( ! empty( $c['parentId'] ) ) {
				$c = $cats[ $c['parentId'] ];
			}
			$idx[ $a['id'] ] = array( 'title' => $a['title'], 'url' => 'https://personalisationhub.com/support-centre/' . ( $c['slug'] ?? strtolower( preg_replace( '/[^a-z0-9]+/i', '-', str_replace( '&', 'and', $c['name'] ) ) ) ) . '/' . $a['slug'] . '/' );
		}
	}
	return function ( $id ) use ( $idx, $edit ) {
		if ( ! isset( $idx[ $id ] ) ) {
			return null;
		}
		$html = json_decode( file_get_contents( dirname( __DIR__, 2 ) . "/faq/data/articles/$id.json" ), true )['bodyMd'];
		if ( $edit ) {
			$html = $edit( $id, $html );
			if ( null === $html ) {
				return null;
			}
		}
		$html = preg_replace_callback( '/href="(article|category)\.html\?id=([A-Za-z0-9_-]+)[^"]*"/', function ( $m ) use ( $idx ) {
			return 'href="' . ( $idx[ $m[2] ]['url'] ?? 'https://personalisationhub.com/support-centre/' ) . '"';
		}, $html );
		return $idx[ $id ] + array( 'html' => $html, 'md' => \AngieSnippets\PhSupportCentre_10156\html_to_md( $html ) );
	};
}
