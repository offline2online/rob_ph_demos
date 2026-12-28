<?php
/**
 * What AI agents and AI search read: robots.txt, calculator and tour text in the twins, llms.txt, /llms-full.txt, the MCP server card,
 * the tool contract and the shared JSON-LD nodes. Called from run.php (uses its ok() and the stubs and snippets it has loaded).
 */
$ind_dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
$ae_dir  = dirname( __DIR__ ) . '/snippets/ph-agent-endpoint';

/* the Industries snippet's data() and the tour constants (tour.php itself needs WordPress, so its constants are lifted from the source) */
$tour_src = (string) file_get_contents( $ind_dir . '/tour.php' );
ok( 1 === preg_match( '/^const TOUR_DEMOS_STD = .*?^\);$/ms', $tour_src, $t1 ) && 1 === preg_match( '/^const TOUR_DEMOS_RM = .*?^\);$/ms', $tour_src, $t2 ) && 1 === preg_match( '/^const TOUR_DEMOS_RMN = .*?^\);$/ms', $tour_src, $t4 ) && 1 === preg_match( '/^const TOUR_INDUSTRIES = .*?^\);$/ms', $tour_src, $t3 ), 'found TOUR_INDUSTRIES in tour.php' );
if ( ! function_exists( 'AngieSnippets\PhIndustryEnhancements_10063\data' ) ) {
	eval( 'namespace AngieSnippets\PhIndustryEnhancements_10063; function data( $f ) { return require ' . var_export( $ind_dir . '/', true ) . ' . $f; }' );
}
eval( 'namespace AngieSnippets\PhIndustryEnhancements_10063; ' . $t1[0] . ' ' . $t2[0] . ' ' . $t4[0] . ' ' . $t3[0] );
require_once $ind_dir . '/ai-surface.php';
use function AngieSnippets\PhIndustryEnhancements_10063\{robots_txt_text,ai_calc_section,ai_tour_section,ai_enrich_twin,ai_tours_llms_filter,ai_tours_llms_md,industry_twin,calculators,calc_llms_filter,data as ind_data};
use function AngieSnippets\PhAgentEndpoint___ID__\{llms_full_text,agents_llms_md,server_card,tool_annotations,feature_slug_aliases,faq_for as ai_faq_for};
const AI_IND = 'AngieSnippets\PhIndustryEnhancements_10063\\';
$TOURS = constant( AI_IND . 'TOUR_INDUSTRIES' );

/* ---- robots.txt ---- */
$wp_default = "User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n";
foreach ( array( 'WordPress default' => $wp_default, 'live today' => "User-agent: *\nAllow: /\n" ) as $label => $in ) {
	$r = robots_txt_text( $in, true );
	ok( 1 === substr_count( $r, "Sitemap: https://personalisationhub.com/sitemap_index.xml" ) && 1 === substr_count( $r, "Sitemap:" ), "robots.txt ($label): one Sitemap line, sitemap_index.xml" );
	ok( false !== strpos( $r, "User-agent: *\n" ) && preg_match( '/^Allow: \/$/m', $r ), "robots.txt ($label): keeps the Allow: / group" );
	foreach ( array( 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'Bingbot' ) as $a ) {
		ok( 1 === preg_match( '/^User-agent: ' . preg_quote( $a, '/' ) . '$/m', $r ), "robots.txt ($label) names $a" );
	}
	ok( robots_txt_text( $r, true ) === $r, "robots.txt ($label): running the filter twice changes nothing" );
}
$r = robots_txt_text( $wp_default, true );
ok( false !== strpos( $r, "Allow: /wp-admin/admin-ajax.php" ) && 2 === substr_count( $r, 'Disallow: /wp-admin/' ), 'robots.txt: WordPress defaults kept, and the named agents (which ignore the * group) keep the wp-admin Disallow' );
ok( "User-agent: *\nDisallow: /\n" === robots_txt_text( "User-agent: *\nDisallow: /\n", false ), 'robots.txt: left alone when the site discourages search engines' );
ok( ! empty( $GLOBALS['hooks']['robots_txt'] ), 'robots_txt filter registered' );

/* robots.txt as WordPress printed it on 14 Dec 2026 (SEOPress's /sitemaps.xml line before our filter), and the static file in the web root */
use function AngieSnippets\PhIndustryEnhancements_10063\{robots_static_covered,robots_static_retire,robots_rule_lines};
$wp_seopress = "User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n\nSitemap: https://personalisationhub.com/sitemaps.xml\n";
$r = robots_txt_text( $wp_seopress, true, array( '/run-your-own-rmn/' ) );
ok( 1 === substr_count( $r, 'Sitemap:' ) && "Sitemap: https://personalisationhub.com/sitemap_index.xml\n" === substr( $r, -strlen( "Sitemap: https://personalisationhub.com/sitemap_index.xml\n" ) ), 'robots.txt (SEOPress line): one Sitemap line, sitemap_index.xml, last' );
ok( 0 === strpos( $r, "User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\nAllow: /\n\n" ), 'robots.txt (SEOPress line): Allow: / inside the * group, before any Sitemap line' );
ok( false !== strpos( $r, "User-agent: GPTBot\n" ) && false !== strpos( $r, "Allow: /run-your-own-rmn/\n" ), 'robots.txt (SEOPress line): the AI agents group and its allow lines kept' );
ok( robots_txt_text( $r, true, array( '/run-your-own-rmn/' ) ) === $r, 'robots.txt (SEOPress line): running the filter twice changes nothing' );
$r = robots_txt_text( "User-agent: *\nAllow: /\n\nSitemap: https://cdn.example.com/other.xml\nSitemap: https://personalisationhub.com/news-sitemap.xml\n", true );
ok( false !== strpos( $r, 'Sitemap: https://cdn.example.com/other.xml' ) && false !== strpos( $r, 'Sitemap: https://personalisationhub.com/news-sitemap.xml' ) && 3 === substr_count( $r, 'Sitemap:' ), 'robots.txt: other Sitemap lines kept' );
ok( 0 === strpos( robots_txt_text( "Sitemap: https://cdn.example.com/a.xml\n", true ), "User-agent: *\nAllow: /\n\nSitemap: https://cdn.example.com/a.xml" ), 'robots.txt: no * group, one opened at the top' );

$static = "User-agent: * \nAllow: /";
$dyn    = robots_txt_text( $wp_seopress, true );
ok( array( 'user-agent: *', 'allow: /' ) === robots_rule_lines( $static . "\n# note\n" ), 'static robots.txt: rule lines normalised, comments dropped' );
ok( robots_static_covered( $static, $dyn ), 'static robots.txt: the live 2023 file is covered by WordPress output' );
ok( ! robots_static_covered( $static . "\nDisallow: /private/", $dyn ), 'static robots.txt: a rule WordPress does not print is not covered' );
$tmp = sys_get_temp_dir() . '/ph-robots-' . getmypid();
@mkdir( $tmp );
ok( array( 'absent', '' ) === robots_static_retire( "$tmp/robots.txt", $dyn ), 'static robots.txt: absent file left alone' );
file_put_contents( "$tmp/robots.txt", $static . "\nDisallow: /private/\n" );
ok( 'mismatch' === robots_static_retire( "$tmp/robots.txt", $dyn )[0] && is_file( "$tmp/robots.txt" ), 'static robots.txt: kept when it has a rule WordPress would lose' );
file_put_contents( "$tmp/robots.txt", $static );
$res = robots_static_retire( "$tmp/robots.txt", $dyn );
ok( 'renamed' === $res[0] && ! is_file( "$tmp/robots.txt" ) && $static === file_get_contents( "$tmp/robots.txt.ph-static-bak" ), 'static robots.txt: moved aside to robots.txt.ph-static-bak, content intact' );
file_put_contents( "$tmp/robots.txt", $static );
$res = robots_static_retire( "$tmp/robots.txt", $dyn );
ok( 'renamed' === $res[0] && 0 === strpos( basename( $res[1] ), 'robots.txt.ph-static-bak-' ) && is_file( "$tmp/robots.txt.ph-static-bak" ), 'static robots.txt: an earlier backup is never overwritten' );
array_map( 'unlink', glob( "$tmp/*" ) );
@rmdir( $tmp );
ok( ! empty( $GLOBALS['hooks']['init'] ), 'static robots.txt check registered on init' );

/* ---- calculator text in the twins comes from calculators() ---- */
$cals = calculators();
$md   = ind_data( 'md.php' );
foreach ( array( 'telco', 'pharmacy' ) as $k ) {
	$twin = industry_twin( $k );
	$sec  = ai_calc_section( $k );
	ok( '' !== $sec && false !== strpos( $twin, $sec ), "$k twin carries the generated calculator section" );
	ok( 1 === substr_count( $twin, '## Benefits calculator' ), "$k twin has one calculator section" );
	foreach ( $cals[ $k ]['fields'] instanceof Closure ? $cals[ $k ]['fields']() : $cals[ $k ]['fields'] as $f ) {
		ok( false !== strpos( $twin, $f['label'] ), "$k twin names the input: " . $f['label'] );
	}
	ok( false !== strpos( $twin, $cals[ $k ]['outcome'] ), "$k twin states the outcome" );
	ok( false !== strpos( $twin, '.xlsx' ) && false !== strpos( $twin, '36 months' ) && false !== strpos( $twin, 'work email' ), "$k twin names the gated 36-month .xlsx workbook" );
	$changed = $cals;
	$changed[ $k ]['outcome'] = 'A different outcome sentence for the test.';
	$changed[ $k ]['fields']  = array( array( 'id' => 'x', 'label' => 'Only input', 'def' => 1, 'min' => 0, 'max' => 9, 'step' => 1 ) );
	$twin2 = ai_enrich_twin( $k, $md[ $k ], $changed );
	ok( false !== strpos( $twin2, 'A different outcome sentence for the test.' ) && false !== strpos( $twin2, 'Only input' ) && $twin2 !== $twin, "$k: changing the calculators() entry changes the twin" );
}
ok( false === strpos( industry_twin( 'telco' ), 'average customer lifetime' ) && false === strpos( industry_twin( 'telco' ), 'visits per store per day' ) && false === strpos( industry_twin( 'telco' ), '24 months' ), 'telco twin no longer describes the old 24-month model' );
/* 4 Dec 2026: every industry page has a calculators() entry (the per-industry release switch is gone), so every one of the nine twins
   with an entry carries the generated section, with the business model download described. */
ok( array( 'telco', 'pharmacy', 'pubs', 'convenience', 'retail-media', 'grocery', 'fashion', 'qsr', 'banking' ) === array_keys( $cals ), 'calculators(): nine, one per industry page (pubs is Pubs & Hospitality, whose twin keeps its own calculator text)' );
foreach ( array_diff( array_keys( $md ), array( 'telco', 'pharmacy' ) ) as $k ) {
	if ( isset( $cals[ $k ] ) ) {
		$twin = industry_twin( $k );
		$sec  = ai_calc_section( $k );
		ok( '' !== $sec && false !== strpos( $twin, $sec ) && 1 === substr_count( $twin, '## Benefits calculator' ), "$k twin carries its one generated calculator section" );
		ok( false !== strpos( $sec, 'Workbook: ' ) && false !== strpos( $sec, '.xlsx' ), "$k twin describes the business model download" );
		continue;
	}
	if ( false === strpos( $md[ $k ], '## Benefits calculator' ) ) {
		ok( false === strpos( industry_twin( $k ), '## Benefits calculator' ), "$k has no calculator section and gets none" );
		continue;
	}
	$twin = industry_twin( $k );
	ok( false !== strpos( $twin, preg_match( '/## Benefits calculator\n(.*?)\n\n/s', $md[ $k ], $bm ) ? $bm[1] : '## Benefits calculator' ), "$k (no calculators() entry) keeps its own calculator text" );
}

/* ---- product tours: every TOUR_INDUSTRIES key, nowhere else ---- */
ok( isset( $TOURS['telco'], $TOURS['pharmacy'], $TOURS['retail-media'], $TOURS['convenience'], $TOURS['rmn'] ), 'TOUR_INDUSTRIES holds telco, pharmacy, retail-media, convenience and rmn' );
/* the Run Your Own RMN tour is the hidden page's: out of llms.txt and the twins until that page is live */
ok( '/run-your-own-rmn/tour' === $TOURS['rmn']['path'] && '/run-your-own-rmn/' === $TOURS['rmn']['page'] && 'Interactive product tour – Run Your Own RMN' === $TOURS['rmn']['label'] && true === $TOURS['rmn']['operator'], 'rmn: path /run-your-own-rmn/tour, page /run-your-own-rmn/, label "Interactive product tour – Run Your Own RMN", marked operator' );
ok( ! isset( \AngieSnippets\PhIndustryEnhancements_10063\ai_tours()['rmn'] ) && 9 === count( \AngieSnippets\PhIndustryEnhancements_10063\ai_tours() ), 'ai_tours() leaves the rmn tour out while the Run Your Own RMN page is hidden' );
ok( false === strpos( ai_tours_llms_md(), 'run-your-own-rmn' ) && false === strpos( ai_tours_llms_md(), 'Run Your Own RMN' ) && '' === ai_tour_section( 'rmn' ), 'hidden: no Run Your Own RMN tour in llms.txt or a twin section' );
foreach ( $md as $k => $text ) {
	$twin = industry_twin( $k );
	$tn   = substr_count( $twin, '## Interactive product tour' );
	if ( isset( $TOURS[ $k ] ) ) {
		ok( 1 === $tn, "$k twin has one Interactive product tour section" );
		foreach ( $TOURS[ $k ]['demos'] as $demo ) {
			ok( false !== strpos( $twin, '**' . $demo[0] . ':** ' . $demo[1] ), "$k twin lists the demo " . $demo[0] );
		}
		ok( false !== strpos( $twin, 'https://personalisationhub.com' . $TOURS[ $k ]['page'] ) && false !== strpos( $twin, "own brand" ), "$k twin gives the page URL and says it runs in the visitor's own brand" );
		ok( 3 === count( $TOURS[ $k ]['demos'] ), "$k has three demos" );
		ok( strpos( $twin, '## Interactive product tour' ) < strpos( $twin, '## FAQ' ), "$k tour section comes before the FAQ" );
	} else {
		ok( 0 === $tn, "$k twin has no tour section" );
	}
}
ok( '' === ai_tour_section( 'industries' ), 'no tour text for a page without a tour (the hub)' );
ok( array( 'telco', 'pharmacy', 'retail-media', 'convenience', 'hospitality', 'grocery', 'fashion', 'qsr', 'banking' ) === array_keys( \AngieSnippets\PhIndustryEnhancements_10063\ai_tours() ), 'ai_tours(): the nine industry walkthroughs, the five published on 4 Dec 2026 included' );

/* ---- llms.txt ---- */
$pages = array();
foreach ( \AngieSnippets\PhAgentEndpoint___ID__\allow_list() as $id => $row ) {
	$pages[ $id ] = array( 'Page ' . $id, 'Summary ' . $id );
}
$llms = calc_llms_filter( ai_tours_llms_filter( ind_data( 'llms.php' ) ) );
$llms = \AngieSnippets\PhAgentEndpoint___ID__\llms_sections( $llms, $pages );
foreach ( array( '## Key facts', '## Platform', '## Interactive product tours', '## Business model calculator', '## For AI agents', '## Pricing and trial' ) as $h ) {
	ok( 1 === substr_count( $llms, $h ), "llms.txt has $h once" );
}
ok( strpos( $llms, '## Interactive product tours' ) < strpos( $llms, '## Pricing and trial' ), 'tours section sits before Pricing and trial' );
preg_match( '/## Platform\n\n(.*?)\n\n## /s', $llms, $pm );
$plines = isset( $pm[1] ) ? array_filter( explode( "\n", $pm[1] ) ) : array();
ok( count( $plines ) >= 10, 'llms.txt Platform has its links' );
foreach ( $plines as $l ) {
	ok( 1 === preg_match( '/^- \[[^\]]+\]\([^)]+\): \S.{15,}/', $l ), 'Platform line has a description: ' . substr( $l, 0, 60 ) );
}
ok( false !== strpos( $llms, '[White Label Retail Media Platform](https://personalisationhub.com/white-label-retail-media-platform/?format=md)' ) && false === strpos( $llms, 'com/retail-media-platform/' ), 'llms.txt names the features page by its new slug and title' );
foreach ( $TOURS as $k => $t ) {
	if ( ! empty( $t['operator'] ) ) {
		ok( false === strpos( $llms, $t['page'] ), "llms.txt does not list the hidden $k tour" );
		continue;
	}
	preg_match( '/## Interactive product tours\n\n(.*?)\n\n## /s', $llms, $tm );
	ok( isset( $tm[1] ) && false !== strpos( $tm[1], '[' . $t['name'] . '](https://personalisationhub.com' . $t['page'] . '?format=md)' ), "llms.txt lists the $k tour" );
	foreach ( $t['demos'] as $demo ) {
		ok( isset( $tm[1] ) && false !== strpos( $tm[1], $demo[0] ), "llms.txt tours name the demo " . $demo[0] );
	}
}
foreach ( array( 'AI-native digital signage', 'in-store personalisation', 'white-label retail media platform', 'queue management', 'appointment booking', 'store sites', 'self-hosted', '30-day free trial on AWS Marketplace', 'Founded: 2018' ) as $term ) {
	ok( false !== stripos( $llms, $term ), "llms.txt says: $term" );
}
ok( ! preg_match( '/Sydney|Australia|Pty Ltd/i', $llms ), 'llms.txt gives no location' );
$agents = agents_llms_md();
$defs   = \AngieSnippets\PhAgentEndpoint___ID__\tool_defs();
ok( 10 === count( $defs ), 'ten tools' );
foreach ( $defs as $d ) {
	ok( 1 === preg_match( '/^  - `' . preg_quote( $d['name'], '/' ) . '`: \S/m', $agents ), 'For AI agents lists ' . $d['name'] . ' on one line' );
}
foreach ( array( '`run_business_model_calculator`', 'GET https://personalisationhub.com/wp-json/ph-agent/v1/tools', '?format=md', '/llms-full.txt', '/.well-known/mcp.json', '(https://personalisationhub.com/mcp)', '(https://personalisationhub.com/help-api/)', 'navigator.modelContext' ) as $needle ) {
	ok( false !== strpos( $llms, $needle ), "For AI agents names $needle" );
}
ok( false === strpos( $llms, 'search the Support Centre from any MCP client' ), 'the old one-line description of the MCP server is gone' );

/* ---- /llms-full.txt ---- */
$GLOBALS['byPath'] = array();
$industry_keys = array_merge( array( 'industries' ), \AngieSnippets\PhAgentEndpoint___ID__\INDUSTRY_SLUGS );
foreach ( $industry_keys as $k ) {
	$GLOBALS['byPath'][ 'industries' === $k ? 'industries' : 'industries/' . $k ] = (object) array( 'ID' => 900 + count( $GLOBALS['byPath'] ), 'post_status' => 'publish', 'post_password' => '', 'post_excerpt' => '' );
}
$GLOBALS['opts']['ph_ae_gen'] = 77;
$GLOBALS['tr']                = array();
$GLOBALS['posts'][7020]->post_status = 'publish';
$full = \AngieSnippets\PhAgentEndpoint___ID__\llms_full_body();
ok( 0 === strpos( $full, "# Personalisation Hub\n" ) && false !== strpos( $full, '## Key facts' ), '/llms-full.txt starts with llms.txt' );
foreach ( $industry_keys as $k ) {
	$twin = \AngieSnippets\PhAgentEndpoint___ID__\industry_md_for( $k );
	$url  = 'industries' === $k ? 'https://personalisationhub.com/industries/' : 'https://personalisationhub.com/industries/' . $k . '/';
	ok( is_string( $twin ) && false !== strpos( $full, "URL: $url\n\n" . trim( $twin ) ), "/llms-full.txt holds the $k twin under its URL" );
}
ok( false !== strpos( $full, "URL: https://personalisationhub.com/digital-signage/\n\n# Digital Signage" ), '/llms-full.txt holds the digital signage twin under its URL' );
ok( false === strpos( $full, "URL: https://personalisationhub.com/store-sites/" ) && false === strpos( $full, 'Lindt' ), '/llms-full.txt leaves out a draft page and demo pages' );
ok( $full === \AngieSnippets\PhAgentEndpoint___ID__\llms_full_body(), '/llms-full.txt is cached with the twins (second call is the transient)' );
ok( "# A\n\n---\n\nURL: u\n\n# B\n" === llms_full_text( "# A\n", array( array( 'u', "# B\n\n" ), array( 'v', '  ' ) ) ), 'llms_full_text skips an empty twin' );

/* ---- /.well-known/mcp.json ---- */
$card = json_decode( json_encode( server_card(), JSON_UNESCAPED_SLASHES ), true );
ok( is_array( $card ) && 'Personalisation Hub' === $card['name'] && strlen( $card['description'] ) > 80, 'server card is JSON with a name and description' );
ok( ! preg_match( '#backlog-tracker|\.web\.app|firebaseapp\.com|cloudfunctions\.net#i', $llms . json_encode( server_card(), JSON_UNESCAPED_SLASHES ) ), 'llms.txt and the server card never name the console host' );
ok( 'https://personalisationhub.com/help-api/' === $card['links']['helpApi'], 'server card: help API on personalisationhub.com' );
ok( 'https://personalisationhub.com/mcp' === $card['endpoint'] && 'https://personalisationhub.com/mcp' === $card['transport']['url'] && 'https://personalisationhub.com/mcp' === $card['remotes'][0]['url'] && 'streamable-http' === $card['transport']['type'] && false === $card['authentication']['required'], 'server card: remote endpoint, streamable HTTP, no auth' );
ok( json_decode( json_encode( $defs ), true ) === $card['tools'], 'server card tools equal the tool contract' );
ok( 'https://personalisationhub.com/llms.txt' === $card['links']['llms'] && 0 === strpos( $card['links']['documentation'], 'https://personalisationhub.com/' ), 'server card links to llms.txt and the docs' );

/* ---- tool contract ---- */
$schema_keys = array();
foreach ( $defs as $d ) {
	ok( isset( $d['title'] ) && strlen( $d['title'] ) >= 8, $d['name'] . ' has a title' );
	ok( strlen( $d['description'] ) >= 80 && preg_match_all( '/[.!?](\s|$)/', $d['description'] ) <= ( 'get_installation_spec' === $d['name'] || 'calculate_business_model' === $d['name'] ? 8 : 3 ), $d['name'] . ' has a description of 80+ characters, 1-3 sentences' );
	ok( $d['annotations'] === array( 'readOnlyHint' => true, 'idempotentHint' => true, 'openWorldHint' => false ) && tool_annotations() === $d['annotations'], $d['name'] . ' has the three annotations' );
	$props = (array) $d['inputSchema']['properties'];
	$schema_keys[ $d['name'] ] = array( array_keys( $props ), $d['inputSchema']['required'] ?? array() );
}
ok( $schema_keys === array(
	'describe_platform' => array( array(), array() ),
	'list_industries' => array( array(), array() ),
	'get_industry' => array( array( 'slug' ), array( 'slug' ) ),
	'get_feature' => array( array( 'slug' ), array( 'slug' ) ),
	'search_help' => array( array( 'query', 'limit' ), array( 'query' ) ),
	'get_help_article' => array( array( 'url' ), array( 'url' ) ),
	'start_free_trial' => array( array(), array() ),
	'book_demo' => array( array(), array() ),
	'get_installation_spec' => array( array(), array() ),
	'calculate_business_model' => array( array( 'industry', 'inputs' ), array() ),
), 'tool names and input properties are unchanged' );
$gf = array_values( array_filter( $defs, function ( $d ) { return 'get_feature' === $d['name']; } ) )[0]['inputSchema']['properties']['slug']['enum'];
ok( in_array( 'white-label-retail-media-platform', $gf, true ) && in_array( 'retail-media-platform', $gf, true ) && count( $gf ) === 9, 'get_feature enum: new slug plus the old one as an alias' );
ok( feature_slug_aliases() === array( 'retail-media-platform' => 'white-label-retail-media-platform' ), 'one alias' );
$pagesLive = array( 3266 => array( 'White Label Retail Media Platform', 'x' ) );
$src2 = array( 'page_md' => function ( $id ) { return 3266 === $id ? "# White Label Retail Media Platform\n" : null; } );
ok( empty( \AngieSnippets\PhAgentEndpoint___ID__\run_tool( 'get_feature', array( 'slug' => 'retail-media-platform' ), $src2 )['isError'] ) && empty( \AngieSnippets\PhAgentEndpoint___ID__\run_tool( 'get_feature', array( 'slug' => 'white-label-retail-media-platform' ), $src2 )['isError'] ), 'get_feature answers for the new slug and the old alias' );
ok( 'white-label-retail-media-platform' === \AngieSnippets\PhAgentEndpoint___ID__\feature_slugs()[3266] && '/white-label-retail-media-platform/' === \AngieSnippets\PhAgentEndpoint___ID__\allow_list()[3266][0], 'the features page is allow-listed at its new URL' );
$gi = array_values( array_filter( $defs, function ( $d ) { return 'get_industry' === $d['name']; } ) )[0];
ok( false !== stripos( $gi['description'], 'calculator' ) && false !== stripos( $gi['description'], 'product tour' ), 'get_industry says it returns the calculator and the tour' );
$dp = array_values( array_filter( $defs, function ( $d ) { return 'describe_platform' === $d['name']; } ) )[0];
foreach ( array( 'AI-native digital signage', 'white-label retail media platform', 'queue', 'store sites', 'self-hosted' ) as $term ) {
	ok( false !== stripos( $dp['description'], $term ), "describe_platform says: $term" );
}

/* ---- JSON-LD ---- */
$sw = \AngieSnippets\PhAgentEndpoint___ID__\software_node();
$og = \AngieSnippets\PhAgentEndpoint___ID__\organization_node();
ok( ! empty( $sw['applicationSubCategory'] ) && count( $sw['featureList'] ) >= 8 && 'CreativeWork' === $sw['softwareHelp']['@type'] && 'https://personalisationhub.com/support-centre/' === $sw['softwareHelp']['url'], 'SoftwareApplication: applicationSubCategory, featureList, softwareHelp' );
ok( 'BusinessAudience' === $sw['audience']['@type'] && false !== stripos( $sw['audience']['audienceType'], 'physical stores' ), 'SoftwareApplication: BusinessAudience of businesses with physical stores' );
ok( count( $og['knowsAbout'] ) >= 6 && in_array( 'AI-native digital signage', $og['knowsAbout'], true ) && in_array( 'White-label retail media platform', $og['knowsAbout'], true ) && 'Worldwide' === $og['areaServed'], 'Organization: knowsAbout and areaServed Worldwide' );
ok( array_keys( $og ) === array( '@type', '@id', 'name', 'legalName', 'url', 'logo', 'description', 'foundingDate', 'founder', 'sameAs', 'knowsAbout', 'areaServed' ), 'Organization property order (the four copies must match byte for byte)' );

/* ---- banned words in everything new ---- */
$new_text = $llms . $full . json_encode( $card ) . json_encode( ai_faq_for( 3266 ) ) . robots_txt_text( $wp_default );
ok( ! preg_match( '/personali[z]/i', $new_text ), 'no US spelling of personalisation' );
ok( ! preg_match( '/\b(lindt|coca-cola|mipharmacy|australian-pork|webdemo|lego)\b/i', $new_text ), 'no client or demo names' );
// 12 Dec 2026 (18TIejjalRgqyUgGvkFJ): the White Label page's "Can it sell to DSPs?" is the one place DSP reach is named, as coming soon.
$wl_faq = ai_faq_for( 3266 );
// Release 5.0 (14 Dec 2026, j8412XmF0hPmSjpKvtCI): DSP selling is available; two DSP questions, neither naming a DSP.
$wl_faq['questions'] = array_values( array_filter( $wl_faq['questions'], function ( $q ) { return ! in_array( $q['q'], array( 'Can it sell to DSPs?', 'Can DSPs see our shopper or loyalty data?' ), true ); } ) );
ok( 8 === count( $wl_faq['questions'] ), 'the White Label FAQ has two DSP questions, set aside for the check below' );
// 13 Dec 2026 (DyEvBqNlnnA30tdlfkRL): llms.txt's "## Retail media" section opens with three fact lines the ticket gives word for word,
// two of which name DSPs and programmatic deals. They are checked exactly below and set aside here; nothing else may name them.
$rm_lines = array(
	'- Personalisation Hub is white-label retail media software that lets a retailer run its own retail media network on its store screens, self-hosted in its own AWS account.',
	'- Retailers sell each screen slot three ways: direct to an advertiser, as a programmatic guaranteed deal through a DSP, or in open auction for slots left unsold.',
	"- DSPs bid on the slot and the retailer's environment decides what plays. Bid requests never carry shopper or loyalty data.",
);
$rm_at = strpos( $llms, "## Retail media\n\n" );
ok( false !== $rm_at && 0 === strpos( substr( $llms, $rm_at ), "## Retail media\n\n" . implode( "\n", $rm_lines ) . "\n" ), 'llms.txt: the Retail media section opens with the three fact lines, exactly' );
ok( 1 === substr_count( $llms, "\n## Retail media\n" ), 'llms.txt: one Retail media section' );
$mine = str_replace( $rm_lines, '', $llms ) . json_encode( $card ) . json_encode( $wl_faq ) . ai_tours_llms_md();
foreach ( array_keys( $cals ) as $k ) {
	$mine .= ai_tour_section( $k ) . ai_calc_section( $k );
}
ok( ! preg_match( '/\b(dsp|dsps|programmatic|demand[- ]side)\b/i', $mine ), 'no DSP or programmatic text in the new copy' );
ok( ! preg_match( '/\b(price|pricing)\b[^.]*\$\d/i', $llms ), 'no invented pricing' );
