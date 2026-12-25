#!/usr/bin/env php
<?php
/**
 * Does every public page point an agent to the AWS free trial and its runbook? One row per page of the sitemap (24 Dec 2026, ticket
 * aoVCZTfBKScpZCnDz9Cr). The checks are trial_pointer_facts() in snippets/ph-agent-endpoint/trial-pointer.php.
 *
 *   php ph-website/tools/trial-pointer-audit.php                     the live site, a markdown table; about 15 minutes at the default pace
 *   php ph-website/tools/trial-pointer-audit.php --only <text>       only pages whose address contains <text>
 *   php ph-website/tools/trial-pointer-audit.php --save <dir>        also keep what was fetched (<page>.html, .md, .h)
 *   php ph-website/tools/trial-pointer-audit.php --from <dir>        audit a saved copy, no network
 *   php ph-website/tools/trial-pointer-audit.php --from <dir> --after   the same copy as this checkout's trial-pointer.php would serve it
 *   --site <url>   another origin      --pace <seconds>   the gap between requests (2)      --quiet   only the summary and the gaps
 *
 * Read-only. Exit 0: no gaps. 1: a page has a gap (each is named). 2: a page could not be fetched (Cloudflare refused it), none has a gap.
 */
namespace AngieSnippets\PhAgentEndpoint___ID__;

require dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/lib.php';
require dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/tools.php';
require dirname( __DIR__ ) . '/snippets/ph-agent-endpoint/trial-pointer.php';

$opt   = getopt( '', array( 'site:', 'only:', 'save:', 'from:', 'after', 'pace:', 'quiet' ) );
$site  = rtrim( $opt['site'] ?? PH_AE_SITE, '/' );
$pace  = (float) ( $opt['pace'] ?? 2 );
$from  = isset( $opt['from'] ) ? rtrim( $opt['from'], '/' ) : null;
$save  = isset( $opt['save'] ) ? rtrim( $opt['save'], '/' ) : null;
$after = isset( $opt['after'] );
if ( $after && ! $from ) {
	fwrite( STDERR, "--after works on a saved copy: add --from <dir>\n" );
	exit( 2 );
}

/** [ status, header lines, body ] of one GET, tried again when the edge refuses it. */
$get = function ( $url ) use ( $pace ) {
	for ( $try = 1; $try <= 6; $try++ ) {
		usleep( (int) ( $pace * 1e6 ) );
		$h    = tempnam( sys_get_temp_dir(), 'tpa' );
		$body = (string) shell_exec( 'curl -sS -m 60 -D ' . escapeshellarg( $h ) . ' ' . escapeshellarg( $url ) );
		$head = array_values( array_filter( array_map( 'trim', explode( "\n", (string) end_block( (string) file_get_contents( $h ) ) ) ) ) );
		unlink( $h );
		$status = preg_match( '#^HTTP/\S+ (\d+)#', $head[0] ?? '', $m ) ? (int) $m[1] : 0;
		if ( $status && 429 !== $status && 503 !== $status ) {
			return array( $status, $head, $body );
		}
		sleep( 12 * $try );
	}
	return array( 0, array(), '' );
};
/** The last header block curl wrote (a proxy's CONNECT answer comes first). */
function end_block( $raw ) {
	$b = array_filter( array_map( 'trim', preg_split( '/\r?\n\r?\n/', $raw ) ) );
	return end( $b );
}
$key = function ( $url ) use ( $site ) {
	return str_replace( '/', '__', trim( substr( $url, strlen( $site ) ), '/' ) ) ?: 'home';
};

$urls = array();
if ( $from ) {
	foreach ( glob( $from . '/*.html' ) as $f ) {
		$k      = basename( $f, '.html' );
		$urls[] = $site . '/' . ( 'home' === $k ? '' : str_replace( '__', '/', $k ) . '/' );
	}
} else {
	preg_match_all( '#<loc>([^<]+\.xml)</loc>#', $get( $site . '/sitemaps.xml' )[2], $maps );
	foreach ( $maps[1] as $map ) {
		preg_match_all( '#<loc>([^<]+/)</loc>#', $get( $map )[2], $m );
		$urls = array_merge( $urls, $m[1] );
	}
}
$urls = array_values( array_unique( array_filter( $urls, function ( $u ) use ( $opt ) {
	return false !== strpos( $u, $opt['only'] ?? '' );
} ) ) );
if ( ! $urls ) {
	fwrite( STDERR, "no pages found\n" );
	exit( 2 );
}

$rows = array();
$bad  = array();
$lost = array();
$gone = array();
foreach ( $urls as $url ) {
	$k = $key( $url );
	if ( $from ) {
		$head = array_values( array_filter( array_map( 'trim', explode( "\n", (string) end_block( (string) @file_get_contents( "$from/$k.h" ) ) ) ) ) );
		$html = array( preg_match( '#^HTTP/\S+ (\d+)#', $head[0] ?? '', $m ) ? (int) $m[1] : 0, $head, (string) file_get_contents( "$from/$k.html" ) );
		$md   = array( 200, array(), (string) @file_get_contents( "$from/$k.md" ) );
	} else {
		$html = $get( $url );
		$md   = in_array( $html[0], array( 301, 302, 0 ), true ) ? array( $html[0], array(), '' ) : $get( $url . '?format=md' );
		if ( $save ) {
			file_put_contents( "$save/$k.html", $html[2] );
			file_put_contents( "$save/$k.md", $md[2] );
			file_put_contents( "$save/$k.h", implode( "\n", $html[1] ) . "\n" );
		}
	}
	if ( in_array( $html[0], array( 301, 302 ), true ) ) {
		$gone[] = $url;
		continue;
	}
	if ( 200 !== $html[0] || ! $md[0] ) {
		$lost[] = $url;
		continue;
	}
	if ( split_head( $md[2] ) ) {
		$md[2] = ''; // The page itself answered: it has no twin.
	}
	if ( $after ) {
		// A public page without a twin gets the generic one (main.php): its text through the same converter.
		$md[2]     = complete_twin( '' !== trim( $md[2] ) ? $md[2] : markdown_twin( $k, '', $url, split_head( $html[2] )[1] ?? '' ) );
		$twin      = $url . '?format=md';
		$html[2]   = complete_page( $html[2], $twin );
		$html[1][] = 'Link: ' . link_header( $twin );
	}
	$page  = array( 'html' => $html[2], 'md' => $md[2], 'headers' => $html[1] );
	$facts = trial_pointer_facts( $page );
	$gaps  = trial_pointer_gaps( $page );
	if ( $gaps ) {
		$bad[ $url ] = $gaps;
	}
	$rows[ $url ] = $facts;
}

$cols = array( 'button', 'SoftwareApplication', 'trial offer', 'runbook in help', 'twin line', 'link to twin', 'link to llms.txt', 'Link header' );
if ( ! isset( $opt['quiet'] ) ) {
	echo '| Page | ' . implode( ' | ', $cols ) . " |\n|" . str_repeat( ' --- |', count( $cols ) + 1 ) . "\n";
	foreach ( $rows as $url => $f ) {
		echo '| ' . substr( $url, strlen( $site ) ) . ' | ' . implode( ' | ', array_map( function ( $c ) use ( $f ) {
			return empty( $f[ $c ] ) ? 'NO' : 'yes';
		}, $cols ) ) . " |\n";
	}
	echo "\n";
}
echo count( $rows ) . ' pages: ';
echo implode( ', ', array_map( function ( $c ) use ( $rows ) {
	return "$c " . count( array_filter( array_column( $rows, $c ) ) );
}, $cols ) ) . "\n";
foreach ( $gone as $u ) {
	echo "Redirect, not a page: $u\n";
}
foreach ( $lost as $u ) {
	echo "COULD NOT CHECK: $u\n";
}
foreach ( isset( $opt['quiet'] ) || $after ? $bad : array() as $u => $g ) {
	echo "GAP: $u: " . implode( ', ', $g ) . "\n";
}
echo $bad ? count( $bad ) . " pages have a gap\n" : "No gaps\n";
exit( $bad ? 1 : ( $lost ? 2 : 0 ) );
