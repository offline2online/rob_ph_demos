<?php
/**
 * php ph-website/tools/self-hosted-retail-media-content.php : /self-hosted-retail-media-platform/ and the lines that link to it (snippet 10063
 * self-hosted-retail-media.php) as JSON, for tools/self-hosted-retail-media-page.mjs. Reads the snippet files only; no WordPress, no network.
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
require $dir . '/self-hosted-retail-media.php';
$p = shrm_page();
echo json_encode( array( 'cta' => alt_labels()['cta'], 'line_id' => SHRM_LINE_ID, 'lines' => shrm_lines(), 'page' => array( 'slug' => SHRM_SLUG, 'path' => '/' . SHRM_SLUG . '/', 'help' => siga_help_links( $p['help'] ), 'twin' => shrm_twin() ) + $p ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT ), "\n";
}
