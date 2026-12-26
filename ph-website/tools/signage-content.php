<?php
/** php ph-website/tools/signage-content.php : sa_content() (snippet 10063 signage-answers.php) as JSON, for signage-answers-pages.mjs. */
namespace {
define( 'ABSPATH', '/' );
define( 'PH_SA_TEST', 1 );
}
namespace AngieSnippets\PhIndustryEnhancements_10063 {
require dirname( __DIR__ ) . '/snippets/ph-industry-enhancements/signage-answers.php';
echo json_encode( array( 'bands' => SA_BANDS, 'gone' => SA_GONE, 'help' => sa_help(), 'sections' => sa_content(), 'page' => sa_page_edit() ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ), "\n";
}
