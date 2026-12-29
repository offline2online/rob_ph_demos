<?php
/**
 * php ph-website/tests/security-claim.test.php : the security point (ticket CxXjJCQ1xd1Wp6LxGYyW). One wording, kept in security-claim.php and
 * carried by every page; each page says when a vendor-hosted platform is the better fit; the twins carry it too; and nothing from the ticket's
 * "must not be claimed" list appears. Own process, no WordPress, no network.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
define( 'PH_SA_TEST', 1 );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$root = dirname( __DIR__ );
$dir  = $root . '/snippets/ph-industry-enhancements';
foreach ( array( 'comparison', 'alternatives', 'omni-platforms', 'signage-answers' ) as $f ) {
	require $dir . '/' . $f . '.php';
}

/* One place in the code */
foreach ( glob( $dir . '/*.php' ) as $f ) {
	if ( 'security-claim.php' !== basename( $f ) ) {
		$src = (string) file_get_contents( $f );
		ok( false === strpos( $src, 'own firewalls' ) && false === strpos( $src, 'exposure to cyber attacks' ) && false === strpos( $src, 'happy with shared infrastructure' ), basename( $f ) . ': has no copy of the wording' );
	}
}
ok( 'If you want signage that runs behind your own firewalls, inside your own security perimeter, to minimise your exposure to cyber attacks, Personalisation Hub is the right choice.' === sec_claim() && 'If you are happy with shared infrastructure, a vendor-hosted platform may suit you.' === sec_mirror(), 'the claim is the message of the ticket, and conditional' );

/* Every page carries it, as text for the page and as its twin */
$twins = array( 'digital-signage' => json_encode( sa_content(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) . sa_page_edit()['hero']['new'], CMP_GUIDE_SLUG => cmp_guide_twin() );
foreach ( array_keys( alt_pages() ) as $s ) {
	$twins[ $s ] = alt_twin( $s );
}
foreach ( array_keys( omni_pages() ) as $s ) {
	$twins[ $s ] = omni_twin( $s );
}
ok( 16 === count( $twins ), 'sixteen pages' );
foreach ( $twins as $s => $md ) {
	ok( false !== strpos( $md, sec_claim() . ' ' . sec_mirror() ), "$s: the claim, then when a vendor-hosted platform may suit" );
	ok( ! preg_match( '/unhackable|can(no|\')?t be hacked|cannot be hacked|closed by default|zero vendor access|already compliant|never leaves your building|unlike every|ever crossing|the only platform|safer than|more secure than/i', $md ), "$s: nothing the ticket rules out" );
	ok( ! preg_match( '/the most secure(?! way to run digital signage\?)/i', $md ), "$s: no bare \"the most secure\"" );
	ok( ! preg_match( '/Personalisation Hub[^.|]*(SOC 2|ISO 27001)/', str_replace( 'Personalisation Hub: personalisation and retail media platform', '', $md ) ), "$s: no certification claimed for Personalisation Hub" );
	ok( ! preg_match( '/\b(breach(ed)?|insecure|vulnerab\w*)\b/i', $md ), "$s: nobody is called breached or insecure" );
	foreach ( explode( "\n", $md ) as $line ) {
		ok( false === stripos( str_replace( sec_mirror(), '', $line ), 'shared infrastructure' ), "$s: shared infrastructure only in the line that names no vendor" );
	}
}

/* The six comparison pages: the first point, the mirror point, the row near the top, and the opening answer */
foreach ( array_keys( cmp_pages() ) as $s ) {
	$c = cmp_get( $s );
	ok( sec_suits() === $c['ph_suits'][0]['text'] && in_array( sec_vendor_suits(), array_column( $c['suits'], 'text' ), true ), "$s: the first point, and the mirror point" );
	ok( SEC_ROW === $c['rows'][0]['topic'] && 0 === strpos( $c['rows'][0]['ph'], sec_cell() ) && ! empty( $c['rows'][0]['links'] ), "$s: the Security and hosting row comes first, with visible sources for the vendor" );
	ok( 1 === count( array_filter( $c['rows'], function ( $r ) { return false !== stripos( $r['topic'], 'hosting' ); } ) ), "$s: one hosting row" );
	foreach ( $c['rows'][0]['links'] as $u ) {
		ok( false !== strpos( $twins[ $s ], '](' . $u . ')' ), "$s: twin links $u" );
	}
}
foreach ( array( ALT_CRITEO_SLUG, ALT_ONQ_BS_SLUG ) as $s ) {
	$ph = 0;
	foreach ( alt_sections( $s ) as $sec ) {
		$t = array_column( $sec['items'], 'text' );
		$ph += alt_labels()['ph_h2'] === $sec['h2'] ? (int) ( sec_suits() === $t[0] ) : (int) in_array( sec_vendor_suits(), $t, true );
	}
	ok( count( alt_sections( $s ) ) === $ph, "$s: the first point, and a mirror point for each vendor" );
}
ok( SEC_ROW === alt_head_to_head( ALT_ONQ_BS_SLUG )['rows'][0]['topic'], 'onq-vs-broadsign: the row comes first' );
foreach ( alt_pages() as $s => $p ) {
	ok( false !== strpos( $p['answer'], 'inside your own security perimeter' ), "$s: named in the opening answer" );
}

/* Certifications another vendor lists stay in its cell, for fairness */
$vs = function ( $s ) { return cmp_vs( cmp_get( $s )['rows'][0] ); };
ok( false !== strpos( $vs( CMP_FUSION_SLUG ), 'SOC 2 Type II and ISO 27001' ) && false !== strpos( $vs( CMP_SLUG ), 'SOC 2 Type 2 compliance for some of its products' ) && false !== strpos( $vs( CMP_ONQ_SLUG ), 'ISO 27001' ) && false !== strpos( $vs( CMP_ENG_SLUG ), 'ISO 27001' ), 'the vendors\' own certifications are in their cells' );

/* /digital-signage/: the section, what is optional, what is public, what leaves */
$sec = sa_content()[0];
$pts = implode( ' ', array_column( $sec['points'], 1 ) );
ok( 'ph-ds-security' === $sec['band'] && 'What is the most secure way to run digital signage?' === $sec['question'], 'digital-signage: the section comes first' );
ok( false !== strpos( $pts, 'until a restriction is active, every IP address has access' ) && false !== strpos( $pts, 'are public by design' ) && false !== strpos( $pts, 'Campaign briefs, copy and brand guidelines go to the AI models you choose' ), 'digital-signage: says what is optional, what is public and what leaves the account' );
/* Two cited incidents (ticket 4K05gst1iXwOxwt6tQ3J), each as its source tells it, and neither as a case for self-hosting */
ok( 2 === count( $sec['risks'] ), 'digital-signage: two cited incidents' );
list( $apr, $dec ) = $sec['risks'];
ok( array(
	'text'  => 'The risk is real. In April 2025, attackers got into a Canadian digital signage network through phishing and changed the content on hundreds of screens. A user account was hacked, not the signage software, and the customer ran that installation itself. So where you host is one part of the answer: protect every account and restrict access too.',
	'label' => 'invidis, April 2025',
	'url'   => 'https://invidis.com/news/2025/04/canada-serious-digital-signage-hack/',
) === $apr, 'digital-signage: April 2025 comes first, word for word as published' );
ok( array(
	'text'  => 'In December 2026, a single attacker broke into at least six CMS platforms within a week, as reported by invidis. In a later report, invidis said player fleets were hijacked across multiple platforms, and screens were used to mine cryptocurrency and take part in denial-of-service attacks. On one platform, unauthorised software was pushed to customers\' players, screens went blank and customer contact details were accessed.',
	'label' => 'invidis, December 2026',
	'url'   => 'https://invidis.com/news/2026/12/breaking-cms-providers-under-attack-digital-signage-industry-on-alert/',
) === $dec, 'digital-signage: December 2026 comes second, word for word in the terms of the invidis articles (ticket lDcDckf8DU99xkke2FFd), with the update that carries the count' );
$vendors = '/yodeck|novisign|algomill|ez ?ad ?tv|grafana|rockbot|screenly|optisigns|screencloud/i';
$visible = array( $sec['question'], $sec['answer'], $pts, implode( ' ', array_column( $sec['points'], 0 ) ), $apr['text'], $apr['label'], $dec['text'], $dec['label'], implode( ' ', array_keys( $sec['links'] ) ) );
ok( ! preg_match( $vendors, implode( ' ', $visible ) ), 'digital-signage: no digital signage vendor is named in the visible copy of the section' );
ok( ! preg_match( $vendors, $apr['url'] . $dec['url'] ), 'digital-signage: nor in the address of a source' );
ok( ! preg_match( '/\d|\bfifty\b|cloud platform|of those platforms|hundreds|thousands|percent|every customer|all customers/i', str_replace( 'December 2026', '', $dec['text'] ) ), 'digital-signage: the only count is the platforms invidis reported; none of devices, customers or the companies that joined the defence' );
ok( ! preg_match( '/self-host|Personalisation Hub|own (AWS|cloud|account)|safer|unhackable|most secure/i', $dec['text'] ), 'digital-signage: December 2026 is not used as proof for self-hosting' );
$rows = sa_content()[1]['rows'];
ok( SEC_ROW === $rows[0][0] && SEC_ROW === array_values( array_filter( sa_content(), function ( $s ) { return 'ph-ds-compare' === $s['band']; } ) )[0]['rows'][0][0], 'digital-signage: the row in "What should retailers look for" and in "When is a plain CMS enough"' );

/* What the Help Centre articles must keep saying for the claims to stand */
$help = '';
foreach ( array( 'faq-art-security-and-data', 'faq-art-51000496164', 'faq-art-51000463209', 'faq-art-51000359801' ) as $a ) {
	$help .= json_decode( (string) file_get_contents( dirname( $root ) . "/faq/data/articles/$a.json" ), true )['bodyMd'];
}
foreach ( array( 'not a multi-tenant SaaS service', 'there is no shared database', 'customer-managed KMS keys', 'in transit with TLS', 'every IP address has access', 'nothing is pushed into your account automatically', 'Campaign briefs, copy and brand guidelines are sent to those models', 'Public, intentionally', 'SAML' ) as $w ) {
	ok( false !== strpos( str_replace( array( '**', '*' ), '', strip_tags( $help ) ), $w ), "Help Centre still says: $w" );
}

/* The proposed question */
$q = json_decode( (string) file_get_contents( $root . '/data/security-question.json' ), true )['questions'];
ok( 1 === count( $q ) && '/digital-signage/' === $q[0]['ownerPath'] && 7020 === $q[0]['ownerPageId'] && false !== strpos( $q[0]['answer'], sec_claim() . ' ' . sec_mirror() ) && count( $q[0]['sources'] ) >= 2, 'one question, owned by /digital-signage/, in the shared words, with its sources' );

fwrite( STDOUT, $fails ? "security-claim: $fails of $count checks FAILED\n" : "security-claim: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
