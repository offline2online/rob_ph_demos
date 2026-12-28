<?php
/**
 * php ph-website/tests/connected.test.php : the connected retail experiences page, /connected-retail-experiences/ (snippet 10063,
 * connected.php; ticket owfhEJZ3iaLuz7HInaWQ). Checks the page text against the ticket (title, H1, a two-sentence definition, the four
 * sections, one example for each of six industries linking to its industry page, 8 to 10 answer-first FAQs), the copy rules (no
 * client, prospect, vendor or brand name, no city or country positioning, "personalisation" with an S, never "the only platform", no
 * figure but the 30-day trial), the FAQPage JSON-LD equal to the visible questions, the markdown twin, the llms.txt line, the agent
 * endpoint page and robots.txt allow line only once the page is live, the menu item under Features, the Store Sites llms.txt line,
 * and that the file is loaded by main.php and never writes a post. Own process, no WordPress.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CX_TEST', 1 );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$dir = dirname( __DIR__ ) . '/snippets/ph-industry-enhancements';
require $dir . '/connected.php';

$c = cx_content();

/* Structure, as the ticket asks */
ok( 'Connected Retail Experiences: QR Control and Phone-to-Screen | Personalisation Hub' === $c['title'], 'title is the ticket\'s wording' );
ok( 'Connected retail experiences, from phone to screen.' === $c['h1'], 'H1 is the ticket\'s wording' );
ok( strlen( $c['meta'] ) >= 120 && strlen( $c['meta'] ) <= 155, 'meta description is 120 to 155 characters' );
ok( 2 === count( $c['definition'] ), 'definition: two sentences' );
foreach ( $c['definition'] as $s ) {
	ok( 1 === preg_match_all( '/[.!?](\s|$)/', $s ), 'definition: each item is one sentence: ' . $s );
}
ok( 0 === strpos( $c['definition'][0], 'A connected retail experience is ' ), 'definition: opens "A connected retail experience is"' );
ok( array( 'qr-control', 'phone-to-screen', 'connected-store', 'mobile-store-sites' ) === array_column( $c['sections'], 'id' ), 'sections: QR Control, phone-to-screen browsing, the connected store, mobile store sites' );
$needs = array( 'qr-control' => array( 'QR Control', 'scans' ), 'phone-to-screen' => array( 'Phone-to-screen browsing' ), 'connected-store' => array( 'connected store', 'app', 'web', 'one customer context' ), 'mobile-store-sites' => array( 'Mobile store sites' ) );
foreach ( $c['sections'] as $s ) {
	foreach ( $needs[ $s['id'] ] as $w ) {
		ok( false !== strpos( $s['h2'], $w ), "section {$s['id']}: heading says \"$w\"" );
	}
	ok( count( $s['p'] ) >= 1 && count( $s['p'] ) <= 3, "section {$s['id']}: one to three paragraphs" );
	ok( 0 === strpos( $s['link'][1], '/' ) && '/' === substr( $s['link'][1], -1 ), "section {$s['id']}: its link is a site path" );
}
ok( false !== strpos( implode( ' ', $c['sections'][3]['p'] ), 'mobile store site' ), 'mobile store sites: says "mobile store site"' );
$inds = array( 'Grocery' => '/industries/grocery/', 'Fuel and convenience' => '/industries/convenience/', 'Pharmacy' => '/industries/pharmacy/', 'Telco' => '/industries/telco/', 'Hospitality' => '/industries/hospitality/', 'Fashion' => '/industries/fashion/' );
ok( array_keys( $inds ) === array_column( $c['industries'], 0 ) && array_values( $inds ) === array_column( $c['industries'], 1 ), 'industries: the ticket\'s six, each with its industry page' );
$llmsBase = (string) include $dir . '/llms.php';
foreach ( $c['industries'] as $i ) {
	ok( false !== strpos( $llmsBase, cx_abs( $i[1] ) ), 'industries: the page exists in llms.txt: ' . $i[1] );
	$w = str_word_count( $i[2] );
	ok( $w >= 12 && $w <= 30 && 1 === preg_match_all( '/[.!?](\s|$)/', $i[2] ), "industries: one short example ($w words): " . $i[0] );
}
ok( count( $c['faq'] ) >= 8 && count( $c['faq'] ) <= 10, 'FAQ: 8 to 10 questions' );
ok( count( array_unique( array_column( $c['faq'], 0 ) ) ) === count( $c['faq'] ), 'FAQ: no question twice' );
foreach ( $c['faq'] as $qa ) {
	ok( '?' === substr( $qa[0], -1 ), 'FAQ: a question: ' . $qa[0] );
	ok( preg_match( '/^(.+?[.:])(\s|$)/', $qa[1], $first ) && str_word_count( $first[1] ) <= 40, 'FAQ: the first sentence answers on its own: ' . $qa[0] );
	if ( preg_match( '/^(Can|Do|Does|Is|Are)\b/', $qa[0] ) ) {
		ok( 1 === preg_match( '/^(Yes|No)\.\s/', $qa[1] ), 'FAQ: a yes/no question is answered Yes. or No. first: ' . $qa[0] );
	}
	$w = str_word_count( $qa[1] );
	ok( $w >= 40 && $w <= 80, "FAQ: answer is 40 to 80 words ($w): " . $qa[0] );
}
ok( array( 'Try Free with AWS', CX_TRIAL ) === $c['cta'] && 0 === strpos( CX_TRIAL, 'https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76' ), 'CTA: Try Free with AWS, to the AWS Marketplace listing' );
ok( false !== strpos( $llmsBase, CX_TRIAL ), 'CTA: the same Marketplace link as llms.txt' );

/* Every word the page shows (and the twin prints) */
$visible = array( $c['page_title'], $c['title'], $c['meta'], $c['eyebrow'], $c['h1'], $c['subhead'], $c['intro'], $c['ind_h2'], $c['faq_h2'], $c['cta_h2'], $c['cta_p'], $c['cta'][0], $c['demo'], $c['menu'], $c['llms'] );
$visible = array_merge( $visible, $c['definition'] );
foreach ( $c['sections'] as $s ) {
	$visible   = array_merge( $visible, array( $s['h2'], $s['link'][0] ), $s['p'] );
}
foreach ( $c['industries'] as $i ) {
	$visible = array_merge( $visible, array( $i[0], $i[2], $i[3] ) );
}
foreach ( $c['faq'] as $qa ) {
	$visible[] = $qa[0];
	$visible[] = $qa[1];
}
$all = implode( "\n", $visible );
ok( false === stripos( $all, 'personaliz' ), 'rules: personalisation spelled with an S' );
ok( ! preg_match( '/\bthe only\b|\bonly platform\b/i', $all ), 'rules: never "the only platform"' );
ok( ! preg_match( '/\b(Sydney|Australia|Australian|Melbourne|Brisbane|Perth|New Zealand|AUD|APAC|ANZ)\b/', $all ), 'rules: no city or country positioning' );
ok( ! preg_match( '/\b(Salesforce|Mercaux|LivePerson|Broadsign|Azure|Google|Microsoft|Amazon|Apple|iPhone|Android|Samsung|LG|BrightSign|ScreenCloud|Yodeck|Navori|Scala|Stratacache|MIST|Juniper|Shopify|Adobe|Oracle|SAP|Trade Desk|Walmart|Kroger|Tesco|Coles|Woolworths|Ampol|BP|Shell|7-Eleven|Circle K|Telstra|Optus|Vodafone|Larkspur|Fernhollow|Corvane)\b/', $all ), 'rules: no client, prospect, vendor or brand named' );
ok( 0 === preg_match( '/\bAWS\b/', str_replace( array( 'your own AWS account', 'on AWS Marketplace', 'Try Free with AWS' ), '', $all ) ), 'rules: AWS only as where the platform runs and the trial channel' );
preg_match_all( '/\d[\d,.]*\d|\d/', $all, $nums );
foreach ( array_unique( $nums[0] ) as $n ) {
	ok( '30' === rtrim( $n, '.,' ), 'rules: no figure but the 30-day trial: ' . $n );
}
ok( ! preg_match( '/<[a-z\/]/i', $all ), 'rules: plain text only' );
ok( ! preg_match( '/\b(coming soon|will soon|roadmap)\b/i', $all ), 'rules: live features only' );

/* FAQPage JSON-LD = the visible FAQ */
$ld = json_decode( cx_faq_ld_json(), true );
ok( is_array( $ld ) && 'FAQPage' === $ld['@type'] && CX_URL . '#faq' === $ld['@id'] && count( $c['faq'] ) === count( $ld['mainEntity'] ), 'FAQPage: one node with every question' );
foreach ( $c['faq'] as $i => $qa ) {
	ok( 'Question' === $ld['mainEntity'][ $i ]['@type'] && $ld['mainEntity'][ $i ]['name'] === $qa[0] && 'Answer' === $ld['mainEntity'][ $i ]['acceptedAnswer']['@type'] && $ld['mainEntity'][ $i ]['acceptedAnswer']['text'] === $qa[1], 'FAQPage: word for word: ' . $qa[0] );
}
ok( false === strpos( cx_faq_ld_json(), '<' ), 'FAQPage: safe inside a script tag' );

/* Markdown twin */
$md = cx_twin( '15 December 2026' );
ok( 0 === strpos( $md, '# ' . $c['h1'] . "\n" ) && 0 === substr_count( $md, "\n# " ), 'twin: one H1, the page\'s' );
ok( false !== strpos( $md, 'Source: ' . CX_URL ) && false !== strpos( $md, 'Last updated: 15 December 2026' ), 'twin: source and Last updated' );
ok( false === strpos( cx_twin(), 'Last updated:' ), 'twin: no Last updated line without a date' );
ok( false !== strpos( $md, implode( ' ', $c['definition'] ) . ' ' . $c['intro'] ), 'twin: the definition and intro' );
foreach ( $c['sections'] as $s ) {
	ok( false !== strpos( $md, '## ' . $s['h2'] . "\n\n" . implode( "\n\n", $s['p'] ) ) && false !== strpos( $md, '[' . $s['link'][0] . '](' . cx_abs( $s['link'][1] ) . ')' ), 'twin: section ' . $s['id'] );
}
foreach ( $c['industries'] as $i ) {
	ok( false !== strpos( $md, '- **' . $i[0] . '**: ' . $i[2] . ' See [' . $i[3] . '](' . cx_abs( $i[1] ) . ').' ), 'twin: industry example links to its page: ' . $i[0] );
}
foreach ( $c['faq'] as $qa ) {
	ok( false !== strpos( $md, '### ' . $qa[0] . "\n\n" . $qa[1] ), 'twin: FAQ: ' . $qa[0] );
}
ok( false !== strpos( $md, 'Try it: [Try Free with AWS](' . CX_TRIAL . ')' ), 'twin: CTA' );
ok( false === strpos( $md, 'ph-website/' ), 'twin: no repo path' );

/* llms.txt, agent endpoint, robots.txt: only once the page is live */
ok( cx_llms_filter( $llmsBase, false ) === $llmsBase, 'llms.txt: unchanged before the page is live' );
$l2   = cx_llms_filter( $llmsBase, true );
$line = '- [Connected Retail Experiences](' . CX_URL . '?format=md): ';
ok( 1 === substr_count( $l2, $line ) && 1 === substr_count( $l2, '## Platform' ), 'llms.txt: one line, in the one Platform section' );
ok( strpos( $l2, '## Platform' ) < strpos( $l2, $line ) && strpos( $l2, 'Mobile Store Sites](' ) < strpos( $l2, $line ) && strpos( $l2, $line ) < strpos( $l2, '- [Personalisation](' ), 'llms.txt: placed straight after the Store Sites line' );
ok( strlen( $l2 ) - strlen( $llmsBase ) === strlen( $line . ucfirst( $c['llms'] ) . "\n" ), 'llms.txt: nothing else changes' );
ok( cx_llms_filter( $l2, true ) === $l2, 'llms.txt: added once' );
$noStore = cx_llms_filter( "# X\n\n## Platform\n\n- [A](https://personalisationhub.com/a/): a.\n\n## Company\n\n- [B](https://personalisationhub.com/b/)\n", true );
ok( false !== strpos( $noStore, "- [A](https://personalisationhub.com/a/): a.\n" . $line ) && strpos( $noStore, $line ) < strpos( $noStore, '## Company' ) && false !== strpos( $noStore, "\n\n## Company\n\n- [B]" ), 'llms.txt: at the end of Platform when there is no Store Sites line' );
ok( false !== strpos( cx_llms_filter( "# X\n", true ), "## Platform\n\n" . $line ), 'llms.txt: a Platform section is added when there is none' );
ok( false !== strpos( $llmsBase, '- [Mobile Store Sites](https://personalisationhub.com/store-sites/): a mobile store site for every store' ), 'llms.txt: the Store Sites line says "mobile store site"' );
ok( null === cx_agent_page( false ), 'agent endpoint: nothing before the page is live' );
$ap = cx_agent_page( true, '15 December 2026' );
ok( $ap && CX_URL === $ap['url'] && $ap['md'] === $md && 'Connected Retail Experiences' === $ap['title'] && $c['meta'] === $ap['summary'], 'agent endpoint: the page and its twin once live' );
ok( array() === cx_robots_allow( array(), false ) && array( CX_PATH ) === cx_robots_allow( array(), true ) && array( CX_PATH ) === cx_robots_allow( array( CX_PATH ), true ), 'robots.txt: the path once, only when live' );

/* Header menu: the item under Features, only while live */
$mk = function ( $id, $title, $parent, $url ) {
	return (object) array( 'ID' => $id, 'db_id' => $id, 'title' => $title, 'menu_item_parent' => (string) $parent, 'url' => $url, 'classes' => array( 'menu-item' ), 'current' => false, 'menu_order' => 0 );
};
$menu = function () use ( $mk ) {
	return array(
		$mk( 3208, 'Features', 0, '#' ), $mk( 7275, 'Digital Signage', 3208, 'https://personalisationhub.com/digital-signage/' ), $mk( 3505, '(Context-Aware) Store Sites', 3208, 'https://personalisationhub.com/store-sites/' ), $mk( 3997, 'Localisation', 3208, 'https://personalisationhub.com/localisation-geo-targeting/' ),
		$mk( 4815, 'Industry', 0, '#' ), $mk( 4816, 'Telco Retail', 4815, 'https://personalisationhub.com/industries/telco/' ), $mk( 9468, 'Support', 0, 'https://personalisationhub.com/support-centre/' ),
	);
};
$url = CX_URL;
ok( $menu() == cx_menu_objects( $menu(), false, 123, $url ) && $menu() == cx_menu_objects( $menu(), true, 0, $url ), 'menu: unchanged before the page is live' );
$m2 = cx_menu_objects( $menu(), true, 123, $url );
ok( 8 === count( $m2 ) && CX_MENU_ID === $m2[4]->ID && '3208' === $m2[4]->menu_item_parent && 'Connected Retail Experiences' === $m2[4]->title && $url === $m2[4]->url && '123' === $m2[4]->object_id, 'menu: the item is the last one under Features' );
ok( 3997 === $m2[3]->ID && 4815 === $m2[5]->ID && range( 1, 8 ) === array_column( $m2, 'menu_order' ), 'menu: every other item keeps its place, and the order is renumbered' );
ok( 8 === count( cx_menu_objects( $m2, true, 123, $url ) ), 'menu: never added twice' );
$foot = array( $mk( 1, 'Privacy', 0, '/privacy-policy/' ), $mk( 2, 'Legal', 0, '/legal/' ) );
ok( $foot == cx_menu_objects( $foot, true, 123, $url ), 'menu: a menu without Features (the footer) is untouched' );
$solo = array( $mk( 3208, 'Features', 0, '#' ), $mk( 9468, 'Support', 0, '/support-centre/' ) );
ok( 2 === count( cx_menu_objects( $solo, true, 123, $url ) ), 'menu: Features with no child items is left alone' );
$deep   = $menu();
$deep[] = $mk( 4000, 'Geo', 3997, '/x/' );
usort( $deep, function ( $a, $b ) { $o = array( 3208, 7275, 3505, 3997, 4000, 4815, 4816, 9468 ); return array_search( $a->ID, $o, true ) - array_search( $b->ID, $o, true ); } );
$m3 = cx_menu_objects( $deep, true, 123, $url );
ok( CX_MENU_ID === $m3[5]->ID && 4000 === $m3[4]->ID, 'menu: placed after the last child\'s own sub-items' );
$cur             = $menu();
$cur[1]->current = true;
$cur[1]->classes = array( 'menu-item', 'current-menu-item' );
$m4              = cx_menu_objects( $cur, true, 123, $url, true );
ok( true === $m4[4]->current && in_array( 'current-menu-item', $m4[4]->classes, true ) && false === $m4[1]->current && ! in_array( 'current-menu-item', $m4[1]->classes, true ), 'menu: on the page itself the item is the current one' );
ok( array( 'aria-current' => 'page' ) === cx_menu_link_atts( array(), $m4[4] ) && array() === cx_menu_link_atts( array(), $m2[4] ) && array() === cx_menu_link_atts( array(), $m2[1] ), 'menu: aria-current on the current item only' );
ok( 'Platform' === 'Platform' && 8 === count( cx_menu_objects( array_merge( array( $mk( 3208, 'Platform', 0, '#' ) ), array_slice( $menu(), 1 ) ), true, 123, $url ) ), 'menu: a parent renamed Platform is found too' );

/* Wiring */
$src = (string) file_get_contents( $dir . '/connected.php' );
ok( false !== strpos( (string) file_get_contents( $dir . '/main.php' ), "require_once __DIR__ . '/connected.php';" ), 'main.php loads connected.php' );
ok( ! preg_match( '/wp_insert_post|wp_update_post|wp_delete_post|update_post_meta|wp_update_nav_menu/', $src ), 'connected.php never writes a post or a menu' );
ok( ! preg_match( '/add_filter\(\s*\'the_content\'/', $src ), 'connected.php prints nothing into a page\'s content (visible content lives in Elementor)' );
ok( false !== strpos( $src, "'connected-retail-experiences'" ) && '/connected-retail-experiences/' === CX_PATH && 'https://personalisationhub.com/connected-retail-experiences/' === CX_URL, 'the page is /connected-retail-experiences/' );
$man = json_decode( (string) file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true );
$mf  = array();
foreach ( $man as $e ) {
	if ( isset( $e['folder'] ) && 'ph-industry-enhancements' === $e['folder'] ) {
		foreach ( $e['files'] as $f ) {
			if ( 'connected.php' === $f['name'] ) {
				$mf = $f;
			}
		}
	}
}
ok( $mf && strlen( $src ) === $mf['bytes'] && hash( 'sha256', $src ) === $mf['sha256'], 'MANIFEST.json lists connected.php with its bytes and sha256' );

fwrite( STDOUT, $fails ? "connected: $fails of $count checks FAILED\n" : "connected: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
