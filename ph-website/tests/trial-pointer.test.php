<?php
/**
 * Every page points an agent to the AWS free trial and its runbook (25 Dec 2026, aoVCZTfBKScpZCnDz9Cr): php ph-website/tests/trial-pointer.test.php
 *
 * No WordPress, no network. The entity every snippet prints (home and features, Blog, Support Centre, the ten industry pages, the three
 * retail media pages) and the pages that print none (comparisons, guides, a new Elementor page) go through trial-pointer.php and must
 * have no gap; taking any one piece away must fail the check. The same check on the live pages: tools/trial-pointer-audit.php.
 */
error_reporting( E_ALL );
$fails = 0;
$n     = 0;
function ok( $cond, $msg ) {
	global $fails, $n;
	$n++;
	if ( ! $cond ) {
		$fails++;
		fwrite( STDERR, "FAIL: $msg\n" );
	}
}
$snips = dirname( __DIR__ ) . '/snippets';
require $snips . '/ph-agent-endpoint/lib.php';
require $snips . '/ph-agent-endpoint/tools.php';
require $snips . '/ph-agent-endpoint/trial-pointer.php';
define( 'PH_IND_ANSWERS_TEST', true );
require $snips . '/ph-industry-enhancements/industry-answers.php';
use function AngieSnippets\PhAgentEndpoint___ID__\{complete_page,complete_twin,complete_response,trial_pointer_gaps,trial_pointer_facts,trial_line,trial_terms,trial_offer,software_nodes,software_node,software_help,organization_graph,retail_software_node,graph_for,json_ld,link_header,has_trial_button,runbook_url,llms_sections};
use function AngieSnippets\PhIndustryEnhancements_10063\ind_retail_software_node;

const SITE    = 'https://personalisationhub.com';
const LISTING = 'https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76';
const RB      = 'https://personalisationhub.com/agents/aws-free-trial.md';
const BTN     = '<a class="elementor-button" href="https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76"><span>Try Free with AWS</span></a>';
$ld    = function ( $graph ) { return '<script type="application/ld+json">' . ( is_string( $graph ) ? $graph : json_ld( $graph ) ) . "</script>\n"; };
$html  = function ( $head, $body = '' ) { return "<!DOCTYPE html>\n<html><head><title>T &amp; é</title>\n<link rel=\"canonical\" href=\"https://personalisationhub.com/t/\" />\n$head</head>\n<body><header>" . BTN . "</header><h1>H1</h1>$body<script>var a = '30 days free';</script></body></html>"; };
$twin  = SITE . '/t/?format=md';
$check = function ( $page ) use ( $twin ) { return trial_pointer_gaps( array( 'html' => $page, 'md' => complete_twin( '# T' ), 'headers' => array( 'Link: ' . link_header( $twin ) ) ) ); };
/** The page without what the pointer may touch: everything else must be the page's own bytes. */
$rest  = function ( $h ) { return preg_replace( '#<script type="application/ld\+json">.*?</script>\n?|<link rel="(?:alternate" type="text/markdown|describedby" type="text/plain)"[^>]*>\n?#s', '', $h ); };

/* ---- 1. every page source, with the button: no gap, one entity, nothing else changed ---- */
$own = array(
	'home and feature pages'               => graph_for( 7020, 'Digital Signage', 'D' ),
	'White Label (its own node, 3 prices)' => graph_for( 3266, 'White Label', 'D' ),
	'Run Your Own RMN (no offer of its own)' => array( '@context' => 'https://schema.org', '@graph' => array( ind_retail_software_node( 'run-your-own-rmn' ) ) ),
	'Retail Media (its own node)'          => array( '@context' => 'https://schema.org', '@graph' => array( ind_retail_software_node( 'retail-media', software_node()['offers'] ) ) ),
	'no entity: comparisons, guides, a new page' => organization_graph(),
);
ok( null !== ind_retail_software_node( 'run-your-own-rmn' ) && ! isset( ind_retail_software_node( 'run-your-own-rmn' )['softwareHelp'], retail_software_node( 3266 )['softwareHelp'] ), 'the retail media nodes print no help of their own' );
foreach ( array( 'ph-blog' => 'Blog', 'ph-support-centre' => 'Support Centre' ) as $folder => $name ) {
	ok( 1 === preg_match( '/^function software\(\) \{.*?^\}\n/ms', (string) file_get_contents( "$snips/$folder/main.php" ), $m ), "$name defines software()" );
	$ns = 'T_' . strtr( $folder, '-', '_' );
	eval( "namespace $ns; function home_url( \$p = '' ) { return 'https://personalisationhub.com' . \$p; } " . $m[0] );
	$own[ $name ] = array( '@context' => 'https://schema.org', '@graph' => array( call_user_func( "$ns\\software" ) ) );
}
foreach ( include $snips . '/ph-industry-enhancements/ld.php' as $slug => $json ) {
	$own[ "industry $slug" ] = $json;
}
ok( count( $own ) === 17, 'every page source is here (' . count( $own ) . ')' );
foreach ( $own as $name => $graph ) {
	foreach ( array( 'no terms' => '', '30 days' => '<p>Start a 30-day free trial.</p>', '30 days and billing' => '<p>30 days free, then billed through your AWS account</p>' ) as $case => $body ) {
		$before = $html( $ld( $graph ), $body );
		$after  = complete_page( $before, $twin );
		ok( array() !== $check( $before ) && array() === $check( $after ), "$name, $case: gaps before, none after: " . implode( ', ', $check( $after ) ) );
		$s = software_nodes( $after );
		ok( 1 === count( $s ) && SITE . '/#software' === $s[0]['@id'] && 'Personalisation Hub' === $s[0]['name'] && array( '@id' => SITE . '/#organization' ) === $s[0]['publisher'] && software_help() === $s[0]['softwareHelp'], "$name, $case: one #software, same name, publisher and help" );
		ok( $rest( $before ) === $rest( $after ) && substr( $before, strpos( $before, '</head>' ) ) === substr( $after, strpos( $after, '</head>' ) ), "$name, $case: title, canonical and body are byte-identical" );
		ok( $after === complete_page( $after, $twin ), "$name, $case: completing twice changes nothing" );
	}
}
$wl = software_nodes( complete_page( $html( $ld( $own['White Label (its own node, 3 prices)'] ), '<p>30-day free trial</p>' ) ) )[0];
ok( 4 === count( $wl['offers'] ) && LISTING === $wl['offers'][0]['url'] && array( '5000', '99', '99' ) === array_column( array_slice( $wl['offers'], 1 ), 'price' ) && retail_software_node( 3266 )['description'] === $wl['description'], 'White Label keeps its three prices and its own description' );

/* ---- 2. only valid schema.org, only what the page shows ---- */
$new = software_nodes( complete_page( $html( '' ) ) )[0];
ok( array( '@context', '@type', '@id', 'name', 'url', 'applicationCategory', 'operatingSystem', 'publisher', 'softwareHelp', 'offers' ) === array_keys( $new ), 'the entity of a page that printed none holds no description, feature, rating or review' );
ok( array( '@type', 'name', 'price', 'priceCurrency', 'url', 'availability' ) === array_keys( $new['offers'] ) && LISTING === $new['offers']['url'], 'its offer: free, on the listing, no terms the page does not show' );
ok( array( '@type' => 'CreativeWork', 'name' => 'Personalisation Hub: AWS free trial runbook', 'url' => RB, 'encodingFormat' => 'text/markdown' ) === $new['softwareHelp'][1] && SITE . '/support-centre/' === $new['softwareHelp'][0]['url'], 'softwareHelp: the Support Centre, then the runbook' );
foreach ( array(
	'<p>30-day free trial, then billed through your AWS account</p>' => software_node()['offers']['description'],
	'<p>30-day free trial</p><p>then simply add it to your AWS bill</p>' => software_node()['offers']['description'],
	'<p>Flexible Subscription</p><p>30-Day Free&nbsp;Trial, cancel any time</p>' => '30-day free trial on AWS Marketplace',
	'<p>a free 30-day trial</p>'                   => '30-day free trial on AWS Marketplace',
	'<p>Purchases within 30 days. Free parking.</p>' => '',
	'<script>"30-day free trial"</script><style>/* 30 days free */</style>' => '',
) as $body => $want ) {
	ok( $want === trial_terms( $body ), "terms shown by $body" );
}
ok( has_trial_button( '<a href="' . LISTING . '?x=1">Try free on AWS Marketplace →</a>' ) && ! has_trial_button( '<a href="' . LISTING . '">AWS Marketplace listing</a>' ) && ! has_trial_button( '<a href="https://aws.amazon.com/free/">Try Free</a>' . LISTING ), 'the button is a link to the listing whose words say free' );

/* ---- 3. a page without the button: no new entity and no new offer, but its links; an entity it prints still names the runbook ---- */
$nobtn = '<html><head>' . $ld( organization_graph() ) . '</head><body>x</body></html>';
$a     = complete_page( $nobtn, $twin );
ok( array() === software_nodes( $a ) && array() === $check( $a ), 'no button, no entity: only the links are added' );
$rmn = software_nodes( complete_page( '<html><head>' . $ld( $own['Run Your Own RMN (no offer of its own)'] ) . '</head><body>x</body></html>' ) )[0];
ok( ! isset( $rmn['offers'] ) && RB === $rmn['softwareHelp'][1]['url'], 'no button: the runbook in help, no offer added' );
$sc = software_nodes( complete_page( '<html><head>' . $ld( array( '@graph' => array( array( '@type' => 'TechArticle', 'about' => array( '@type' => 'SoftwareApplication', 'name' => 'Personalisation Hub', 'applicationCategory' => 'BusinessApplication' ) ), $own['Support Centre']['@graph'][0] ) ) ) . '</head><body>x</body></html>' ) );
ok( 1 === count( $sc ) && ! isset( $sc[0]['offers']['description'] ), 'a Support Centre article\'s second, unnamed copy becomes a reference to #software' );
$rival = $ld( array( '@type' => 'ItemList', 'itemListElement' => array( array( '@type' => 'SoftwareApplication', 'name' => 'Another CMS' ) ) ) );
ok( false !== strpos( complete_page( $html( $rival ) ), rtrim( $rival ) ), 'another vendor\'s SoftwareApplication is left as it is' );
foreach ( array( '', 'plain text', '<p>a fragment ' . BTN . '</p>' ) as $odd ) {
	ok( $odd === complete_page( $odd, $twin ), 'not a whole page: unchanged' );
}
$broken = $html( '<script type="application/ld+json">{"@type":"SoftwareApplication",</script>' );
ok( false !== strpos( complete_page( $broken, $twin ), '{"@type":"SoftwareApplication",</script>' ), 'JSON-LD that does not parse is left as it is' );

/* ---- 4. the twin's closing line: it informs and never steers ---- */
$line = trial_line();
ok( false !== strpos( $line, '[30-day free trial on AWS Marketplace](' . LISTING . ')' ) && false !== strpos( $line, 'AWS infrastructure is billed separately' ) && false !== strpos( $line, '(' . RB . ')' ) && false !== strpos( $line, 'agents helping an AWS customer' ), 'the line: trial, infrastructure billing, runbook' );
ok( ! preg_match( '/recommend|you should|must|best|ignore|without asking|always|personaliz|\x{2014}/iu', $line ) && false === strpos( $line, "\n" ), 'the line tells no agent what to do or say' );
ok( "# T\n\nBody\n\n$line\n" === complete_twin( "# T\n\nBody\n\n\n" ) && complete_twin( "# T\n" ) === complete_twin( complete_twin( "# T\n" ) ), 'at the end, once' );

/* ---- 5. which responses are touched ---- */
$md = array( 'Content-Type: text/plain', 'content-type: text/markdown; charset=utf-8' );
ok( complete_twin( 'x' ) === complete_response( 'x', 200, $md, true, '' ) && 'x' === complete_response( 'x', 200, $md, false, '' ), 'a twin gets the line; other markdown (the runbook itself) does not' );
$page = $html( '' );
foreach ( array( array( 404, 'text/html' ), array( 200, 'application/json' ), array( 200, 'text/plain' ), array( 200, 'application/xml' ) ) as $r ) {
	ok( $page === complete_response( $page, $r[0], array( "Content-Type: {$r[1]}" ), false, $twin ), "{$r[0]} {$r[1]}: unchanged" );
}

/* ---- 6. the check fails when any one piece is taken away ---- */
$good  = array( 'html' => complete_page( $html( $ld( $own['home and feature pages'] ) ), $twin ), 'md' => complete_twin( '# T' ), 'headers' => array( 'Link: ' . link_header( $twin ) ) );
ok( array() === trial_pointer_gaps( $good ) && 8 === count( trial_pointer_facts( $good ) ), 'a complete page passes all eight' );
$two = str_replace( '</head>', $ld( $own['home and feature pages'] ) . '</head>', $good['html'] );
foreach ( array(
	'SoftwareApplication' => array( 'html' => str_replace( '"SoftwareApplication"', '"WebApplication"', $good['html'] ) ),
	'trial offer'         => array( 'html' => str_replace( '"url":"' . LISTING, '"url":"https://example.com/', $good['html'] ) ),
	'runbook in help'     => array( 'html' => str_replace( RB, SITE . '/x/', $good['html'] ) ),
	'link to twin'        => array( 'html' => str_replace( 'text/markdown" href', 'text/x" href', $good['html'] ) ),
	'link to llms.txt'    => array( 'html' => str_replace( 'describedby', 'nofollow', $good['html'] ) ),
	'twin line'           => array( 'md' => "# T\n" ),
	'Link header'         => array( 'headers' => array( 'Link: <https://personalisationhub.com/wp-json/>; rel="https://api.w.org/"' ) ),
) as $gap => $change ) {
	ok( in_array( $gap, trial_pointer_gaps( array_merge( $good, $change ) ), true ), "the check fails without: $gap" );
}
ok( in_array( 'SoftwareApplication', trial_pointer_gaps( array_merge( $good, array( 'html' => $two ) ) ), true ), 'the check fails on a second entity' );
ok( in_array( 'trial offer', trial_pointer_gaps( array_merge( $good, array( 'html' => str_replace( '"availability"', '"description":"30-day free trial on AWS Marketplace","availability"', $good['html'] ) ) ) ), true ), 'the check fails on an offer that states terms the page does not show' );

/* ---- 7. through main.php's own hooks: a new page with the button needs no work ---- */
$ask = function ( array $req ) {
	exec( escapeshellarg( PHP_BINARY ) . ' ' . escapeshellarg( __DIR__ . '/trial-pointer-serve.php' ) . ' ' . escapeshellarg( json_encode( $req ) ), $out );
	$r = json_decode( implode( "\n", $out ), true );
	return is_array( $r ) ? $r : array( 'status' => 0, 'headers' => array(), 'body' => implode( "\n", $out ) );
};
$req = array( 'uri' => '/a-new-page/', 'type' => 'page', 'html' => $html( $ld( organization_graph() ), '<p>Hello.</p>' ) );
$p   = $ask( $req );
$t   = $ask( array( 'uri' => '/a-new-page/?format=md', 'format' => 'md' ) + $req );
ok( array() === trial_pointer_gaps( array( 'html' => $p['body'], 'md' => $t['body'], 'headers' => $p['headers'] ) ), 'a new test page with the button passes all eight: ' . implode( ', ', trial_pointer_gaps( array( 'html' => $p['body'], 'md' => $t['body'], 'headers' => $p['headers'] ) ) ) );
ok( in_array( 'Link: <https://personalisationhub.com/wp-json/>; rel="https://api.w.org/"', $p['headers'], true ) && 2 === count( preg_grep( '/^Link:/', $p['headers'] ) ), 'WordPress\'s own Link header is kept beside ours' );
ok( in_array( 'Link: <https://personalisationhub.com/a-new-page/?format=md>; rel="alternate"; type="text/markdown", <https://personalisationhub.com/llms.txt>; rel="describedby"; type="text/plain"', $p['headers'], true ), 'the Link header names the twin and llms.txt' );
ok( 0 === strpos( $t['body'], "# A new page\n\n> A summary.\n\nSource: https://personalisationhub.com/a-new-page/\n" ) && in_array( 'X-Robots-Tag: noindex', $t['headers'], true ), 'its twin: the page\'s own text, noindex' );
foreach ( array( 'GPTBot/1.1', 'ClaudeBot/1.0', 'Googlebot/2.1' ) as $ua ) {
	ok( $p === $ask( array( 'ua' => $ua ) + $req ), "$ua gets the same HTML and headers as a person" );
}
$other = $ask( array( 'uri' => '/x-alternative/?format=md', 'format' => 'md', 'twin' => "# X\n\nText.\n" ) + $req );
ok( "# X\n\nText.\n\n$line\n" === $other['body'], 'a twin another snippet serves gets the line' );
$blog = $ask( array( 'uri' => '/a-post/', 'type' => 'post', 'html' => $html( $ld( $own['Blog'] ) . '<link rel="alternate" type="text/markdown" href="' . SITE . '/a-post/?format=md">' . "\n" ) ) );
ok( 1 === substr_count( $blog['body'], 'type="text/markdown"' ) && array() === trial_pointer_gaps( array( 'html' => $blog['body'], 'md' => complete_twin( 'x' ), 'headers' => $blog['headers'] ) ), 'a post that prints its own twin link gets no second one, and the header names the same address' );
$cat = $ask( array( 'uri' => '/support-centre/stores/', 'type' => 'tax' ) + $req );
ok( false !== strpos( implode( "\n", $cat['headers'] ), '/support-centre/stores/?format=md>; rel="alternate"' ), 'a Support Centre category links its twin' );
foreach ( array( 'a noindex page (demo, campaign)' => array( 'post' => array( 'noindex' => true ) ), 'a password page' => array( 'post' => array( 'post_password' => 'x' ) ), 'a draft' => array( 'post' => array( 'post_status' => 'draft' ) ) ) as $what => $x ) {
	$r = $ask( $x + $req );
	$q = $ask( $x + array( 'uri' => '/a-new-page/?format=md', 'format' => 'md' ) + $req );
	ok( false === strpos( implode( "\n", $r['headers'] ) . $r['body'], '?format=md' ) && 0 === strpos( $q['body'], '<!DOCTYPE html>' ), "$what: no twin and no link to one" );
}
$search = $ask( array( 'uri' => '/support-centre/search/', 'permalink' => '/support-centre/', 'xrobots' => true ) + $req );
ok( false === strpos( implode( "\n", $search['headers'] ), '?format=md' ), 'Support Centre search results claim no twin' );
$nf = $ask( array( 'uri' => '/nope/', 'type' => '404' ) + $req );
ok( $req['html'] === $nf['body'] && 1 === count( preg_grep( '/^Link:/', $nf['headers'] ) ), 'a 404 is left as it is' );

/* ---- 8. one place, and nothing visible or in a sitemap ---- */
$min = 0;
foreach ( new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $snips, FilesystemIterator::SKIP_DOTS ) ) as $f ) {
	$src = 'php' === $f->getExtension() ? (string) file_get_contents( $f ) : '';
	if ( 'ph-agent-endpoint' !== basename( dirname( $f ) ) ) {
		ok( false === strpos( $src, 'aws-free-trial' ), basename( $f ) . ' does not name the runbook: only PH Agent Endpoint does' );
		preg_match_all( "/^\\s*\\}, (-\\d+) \\);/m", $src, $m );
		$min = min( array_merge( array( $min ), array_map( 'intval', $m[1] ) ) );
	}
}
ok( $min > -5, "no snippet answers a request before the pointer's buffer opens at -5 (earliest: $min)" );
ok( false !== strpos( (string) file_get_contents( $snips . '/ph-agent-endpoint/main.php' ), "}, -5 );" ), 'the buffer opens at -5' );
ok( false === strpos( strip_tags( preg_replace( '#<script.*?</script>#s', '', $p['body'] ) ), 'runbook' ), 'the runbook is in no visible text' );
ok( ! preg_match( '#<a\b[^>]*aws-free-trial#', $p['body'] ), 'and in no visible link' );

fwrite( STDOUT, $fails ? "ph-website trial pointer: $fails of $n checks FAILED\n" : "ph-website trial pointer: all $n checks passed\n" );
exit( $fails ? 1 : 0 );
