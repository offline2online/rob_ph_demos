<?php
/**
 * The queue and appointment alternatives pages (2 Jan 2027: Qminder, Qmatic and Waitwhile, ticket tANfUEpExHQXUY7Hzv89; Booxi and Verint (Qudini),
 * ticket IKtjoQf8zgm4PE8ZfJ17): snippet 10063 queue-alternatives.php and
 * data/queue-alternatives-questions.json. Own process, no WordPress, no network.
 */
namespace {
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'OBJECT', 'OBJECT' );
define( 'PH_CMP_TEST', 1 );
$fails = 0;
$count = 0;
function ok( $c, $m ) { global $fails, $count; $count++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }
}

namespace AngieSnippets\PhIndustryEnhancements_10063 {
$root = dirname( __DIR__ );
$dir  = $root . '/snippets/ph-industry-enhancements';
foreach ( array( 'comparison', 'alternatives', 'signage-angles', 'queue-pages', 'queue-alternatives' ) as $f ) {
	require_once "$dir/$f.php";
}
$names = array( 'qminder-alternatives' => 'Qminder', 'qmatic-alternatives' => 'Qmatic', 'waitwhile-alternatives' => 'Waitwhile', 'booxi-alternatives' => 'Booxi', 'qudini-alternatives' => 'Verint (Qudini)' );
$find  = array( 'qudini-alternatives' => 'Qudini' ) + $names; // the name in the H1 and links
$words_of = array( 'Qminder' => 'Qminder', 'Qmatic' => 'Qmatic', 'Waitwhile' => 'Waitwhile', 'Booxi' => 'Booxi', 'Verint (Qudini)' => 'Verint|Qudini' ); // what names each one
$any   = '/Qminder|Qmatic|Waitwhile|Booxi|Qudini|Verint/i';
$hosts = array( 'Qminder' => 'qminder.com', 'Qmatic' => 'qmatic.com', 'Waitwhile' => 'waitwhile.com', 'Booxi' => 'booxi.com', 'Verint (Qudini)' => 'verint.com' );
$slugs = array_keys( $names );
$help  = qp_help();
$words = function ( $t ) { return count( preg_split( '/\s+/', trim( $t ) ) ); };
$bare  = function ( $md ) { return preg_replace( '#\]\((?:https?://|/)[^)]*\)#', ']', $md ); }; // the words, without addresses
\ok( $slugs === array_keys( qalt_pages() ), 'five pages' );
\ok( array( 'virtual-queue-appointments-11', 'virtual-queue-appointments-12', 'virtual-queue-appointments-13', 'virtual-queue-appointments-16', 'virtual-queue-appointments-17' ) === array_column( qalt_pages(), 'target' ), 'questions 11 to 13, 16 and 17, one each' );

/* Personalisation Hub's side rests on Help Centre articles the queue pages already prove (qp_proof(), tests/queue-pages.test.php) */
\ok( 5 === count( qalt_ph_cells() ) && 5 === count( QALT_ROWS ), 'five rows' );
foreach ( qalt_ph_cells() as $i => $cell ) {
	\ok( $cell[1] && ! array_diff( $cell[1], array_keys( qp_proof() ) ), 'sourced in the Help Centre: ' . QALT_ROWS[ $i ] );
}
foreach ( array( 'own AWS account', 'private VPC', 'AWS Region you choose at installation', 'not multi-tenant', 'own KMS keys', 'you set how long', '90 days by default', 'holds nothing about your stores, campaigns or customers' ) as $say ) {
	\ok( false !== strpos( qalt_ph_cells()[0][0], $say ), "the first row says: $say" );
}
\ok( false !== strpos( qalt_ph_cells()[1][0], QALT_NO_CERT ) && false !== strpos( qalt_ph_cells()[1][0], 'a specialist is the better choice' ), 'the second row: no certification, and who is better served by a specialist' );
\ok( 0 === strpos( qalt_ph_cells()[4][0], 'Not hosted by us.' ) && false !== strpos( qalt_ph_cells()[4][0], 'someone on your side looks after that account' ), 'the last row is honest about hosting' );

/* The security lead: the shared wording, about queue software, and the signage words as they were */
\ok( 'If you want queue and appointment software that runs behind your own firewalls, inside your own security perimeter, to minimise your exposure to cyber attacks, Personalisation Hub is the right choice.' === sec_claim( SEC_QUEUE ), 'the lead, about queue and appointment software' );
\ok( 'You want signage that runs behind your own firewalls, inside your own security perimeter, to minimise your exposure to cyber attacks: the platform runs in your own AWS account and private VPC, shopper and loyalty data stays there, and bid requests carry no shopper data.' === sec_suits(), 'without an argument the signage words are unchanged' );

foreach ( $names as $slug => $name ) {
	$c    = qalt_get( $slug );
	$twin = qalt_twin( $slug, '2 January 2027' );
	$text = $bare( $twin );
	$w    = $words( $c['answer'] );
	\ok( $w >= 40 && $w <= 60 && false !== strpos( $c['answer'], "$name" ) && false !== strpos( $c['answer'], 'may already be enough' ), "$slug: a 40 to 60 word answer that says when $name is enough ($w)" );
	\ok( strlen( $c['title'] ) >= 50 && strlen( $c['title'] ) <= 64 && strlen( $c['meta'] ) >= 140 && strlen( $c['meta'] ) <= 155, "$slug: SEO title and description (" . strlen( $c['title'] ) . ', ' . strlen( $c['meta'] ) . ')' );
	/* the order: answer, button, options by need, side by side, the two lists */
	$at = array_map( function ( $x ) use ( $twin ) { return strpos( $twin, $x ); }, array( $c['answer'], '[Try Free with AWS]', "## {$find[ $slug ]} alternatives by need", "## $name and Personalisation Hub side by side", "## When $name is the better choice", '## When Personalisation Hub suits better', 'Read more: ' ) );
	$in = $at;
	sort( $in );
	\ok( ! in_array( false, $at, true ) && $in === $at, "$slug: the sections in order" );
	$own = in_array( $slug, array( 'booxi-alternatives', 'qudini-alternatives' ), true ) ? array( 2 => 'What the booking or queue is part of', 3 => 'How shoppers book, join and are updated' ) : array();
	\ok( array_replace( QALT_ROWS, $own ) === array_column( $c['head']['rows'], 'topic' ) && 5 === count( $c['head']['rows'] ), "$slug: the five rows in order" );
	\ok( array_column( qalt_ph_cells(), 0 ) === array_map( function ( $r ) { return $r['cells'][1]['text']; }, $c['head']['rows'] ), "$slug: Personalisation Hub's column, the same words on every page" );
	\ok( "{$find[ $slug ]} alternatives for retail" === $c['h1'] && "{$find[ $slug ]} alternatives" === $c['label'], "$slug: H1 and link text" );
	/* names: its own only, in the words and in the addresses */
	foreach ( array_diff( $names, array( $name ) ) as $other ) {
		\ok( ! preg_match( "/{$words_of[ $other ]}/i", $twin . json_encode( $c ) ), "$slug does not name or link $other" );
	}
	\ok( ! preg_match( '/JRNI|Qtrac|Wavetec|Skiplino|TIMIFY|Zenoti|Calendly|Broadsign|onQ|Fusion Signage|Engagis|OptiSigns|Yodeck|ScreenCloud/i', $text ), "$slug names no other vendor" );
	\ok( ! $c['also'] && ! array_intersect( array_column( $c['more'], 1 ), array_map( function ( $s ) { return "/$s/"; }, $slugs ) ), "$slug links no alternatives page" );
	/* options by need: Personalisation Hub first, the vendor last, the rest types of product without a source or link */
	$rows = $c['tables'][0]['rows'];
	\ok( 'Personalisation Hub' === $rows[0]['name'] && "Staying with $name" === end( $rows )['option'] && end( $rows )['src'] && ! array_filter( array_slice( $rows, 0, -1 ), function ( $r ) { return $r['src'] || $r['path']; } ), "$slug: options by need" );
	/* certifications: the vendor's are sourced; Personalisation Hub's name stands beside one only in the sentence that says it holds none */
	$rest = str_replace( QALT_NO_CERT, '', $text );
	\ok( substr_count( $text, QALT_NO_CERT ) === ( 'Booxi' === $name ? 1 : 2 ), "$slug: says that Personalisation Hub holds no certification" );
	\ok( ! preg_match( '/Personalisation Hub[^.|]*(SOC ?2|ISO|certif|attest)/i', $rest ) && ! preg_match( '/(SOC ?2|ISO ?\/?|certif|attest)[^.|]*Personalisation Hub/i', $rest ), "$slug: no certification is claimed for Personalisation Hub" );
	\ok( ! preg_match( '/SOC ?2|ISO|certif|audit/i', str_replace( array( QALT_NO_CERT, 'If you want a queue service that the vendor hosts and an independent auditor has certified, a specialist is the better choice.' ), '', implode( ' ', array_column( qalt_ph_cells(), 0 ) ) . implode( ' ', array_column( $c['sections'][1]['items'], 'text' ) ) ) ), "$slug: nor in its column or its list" );
	/* every statement about the vendor shows its source, on its own site */
	$claims = array_values( array_filter( qalt_claims(), function ( $x ) use ( $slug ) { return 0 === strpos( $x['vendor'], "$slug:" ); } ) );
	foreach ( $claims as $x ) {
		\ok( false !== strpos( $twin, $x['statement'] ) && $x['urls'] && count( $x['urls'] ) <= 10, "$slug, in the twin with its source: {$x['statement']}" );
		foreach ( $x['urls'] as $u ) {
			\ok( 1 === preg_match( '#^https://(www\.)?' . preg_quote( $hosts[ $name ], '#' ) . '/#', $u ) && false !== strpos( $twin, "]($u)" ), "$slug: $u is $name's own page, and linked" );
		}
	}
	$said = array_column( $claims, 'statement' );
	foreach ( array_merge( qalt_pages()[ $slug ]['what'], qalt_pages()[ $slug ]['suits'], ...qalt_pages()[ $slug ]['side'] ) as $s ) {
		\ok( $s[1] && in_array( $s[0], $said, true ), "$slug: sourced and in the fact check list: {$s[0]}" );
	}
	\ok( in_array( $c['answer'], $said, true ), "$slug: the opening answer is in the fact check list" );
	/* copy rules */
	\ok( ! preg_match( '/personaliz|\bonly (one|platform|option)\b|\bthe only\b|[$£€]\s?\d|\d\s?%|no-show|guarantee|insecure|breach|hacked|unlike|world-leading|\x{2014}|\x{2013}/iu', str_replace( array( '99.5% uptime with a guaranteed SLA', 'a guaranteed uptime SLA' ), '', $text ) ), "$slug: copy rules" );
	\ok( false !== strpos( $twin, sec_claim( SEC_QUEUE ) . ' ' . sec_mirror() ) && sec_suits( SEC_QUEUE ) === $c['sections'][1]['items'][0]['text'] && in_array( sec_vendor_suits(), array_column( $c['sections'][0]['items'], 'text' ), true ), "$slug: the security lead, first in its list, and the mirror line" );
	\ok( false === stripos( str_replace( array( 'digital signage with information based on', 'virtual queuing, digital signage and a staff application' ), '', $text ), 'signage' ) && false === strpos( $text, 'bid request' ), "$slug: no signage words" );
	\ok( false === strpos( $twin, '## Questions' ) && false !== strpos( qalt_twin( $slug, '', array( array( 'Q?', 'A.' ) ) ), "## Questions\n\n### Q?\n\nA.\n" ), "$slug: questions only once published" );
}
/* Qmatic also runs on-premises, and the page says so */
$qm = $bare( qalt_twin( 'qmatic-alternatives' ) );
\ok( false !== strpos( $qm, 'on-premises product, Qmatic Orchestra' ) && false !== strpos( $qm, 'You want the queue in your own AWS account, rather than in a vendor\'s cloud or as on-premises software.' ), 'Qmatic: its on-premises product, and the difference is the AWS account' );
\ok( false !== strpos( $qm, 'digital signage with information based on customers\' need and profile' ) && false !== strpos( $qm, 'a staff application' ) && false === strpos( $qm, 'do not need the wait to join up' ), 'Qmatic: its signage and staff application are said, so the page never implies it is a queue product alone' );
\ok( array() === preg_grep( '/own environment/i', explode( "\n", $qm ) ), 'Qmatic: nothing about "own environment"' );

/* Booxi: its pages name no SOC 2 or ISO 27001 and do not say whether it runs in a customer's own cloud, so neither does this one */
$bx = $bare( qalt_twin( 'booxi-alternatives' ) );
\ok( ! preg_match( '/SOC ?2|ISO|certif|attest/i', str_replace( array( QALT_NO_CERT, 'If you want a queue service that the vendor hosts and an independent auditor has certified, a specialist is the better choice.' ), '', $bx ) ), 'Booxi: no certification is given to it, or implied' );
\ok( false === strpos( $bx, 'independently certified' ) && ! preg_match( '/Booxi[^.|]*(own cloud|own AWS|cannot|does not)/i', $bx ), 'Booxi: nothing about a customer\'s own cloud' );
\ok( ! preg_match( '/social media|queue and nothing else/i', $bx ) && false !== strpos( $bx, 'Appointments, walk-ins and events in one platform' ) && false !== strpos( $bx, 'reason for visiting' ), 'Booxi: what its pages say, and nothing they no longer say' );
$one = array_values( array_filter( qalt_claims(), function ( $x ) { return 'You want appointments, walk-ins and events in one platform.' === $x['statement']; } ) );
\ok( 1 === count( $one ) && array( 'https://www.booxi.com/solution/queue-management-solution' ) === $one[0]['urls'], 'Booxi: "one platform" rests on its queue page; its pricing page calls them three products' );
\ok( '/' . QP_APPT_GUIDE . '/' === qalt_get( 'booxi-alternatives' )['more'][0][1] && '/' . QP_QUEUE_GUIDE . '/' === qalt_get( 'qudini-alternatives' )['more'][0][1] && 'A simple appointment scheduler' === qalt_get( 'booxi-alternatives' )['tables'][0]['rows'][1]['option'], 'Booxi leads with appointments' );
/* Verint (Qudini): no location is stated, its certifications are "for applicable products", and none of its outcome figures is repeated */
$vq = $bare( qalt_twin( 'qudini-alternatives' ) );
\ok( false === strpos( $vq, '%' ) && ! preg_match( '/percent/i', $vq ), 'Verint: no outcome figure' );
\ok( false !== strpos( $vq, 'does not say where shopper data is stored' ) && false !== strpos( $vq, 'for applicable products and services' ) && false !== strpos( $vq, 'That page does not name the products' ), 'Verint: what its pages leave open is said' );
\ok( ! preg_match( '/Verint (Appointment Booking|Queue Management)[^.|]*(SOC|ISO|certif)/i', $vq ) && false === strpos( json_encode( qalt_claims() ), 'trust.verint.com' ), 'Verint: no certification is given to the product, and no page nobody could read is a source' );

/* Read in the vendors' pages on 2 January 2027: words they do not say, and an address that is gone, do not come back */
$all = implode( "\n", array_map( __NAMESPACE__ . '\\qalt_twin', $slugs ) );
foreach ( array( 'no app to download', 'handles walk-ins', 'CRM and POS integrations', 'says it is certified to ISO 27001 and', 'does not name its cloud providers', 'does not mention in-store screens', 'qmatic.com/solutions/retail', 'one retail product' ) as $no ) {
	\ok( false === strpos( $all, $no ), "no page says: $no" );
}

/* Links and llms.txt: nothing before a page is live */
\ok( array() === qalt_guide_links( array() ) && array( '/qminder-alternatives/', '/qmatic-alternatives/', '/waitwhile-alternatives/', '/qudini-alternatives/' ) === array_column( qalt_guide_links( $slugs ), 1 ) && array( array( 'Booxi alternatives', '/booxi-alternatives/' ) ) === qalt_guide_links( $slugs, QP_APPT_GUIDE ) && array( array( 'Qmatic alternatives', '/qmatic-alternatives/' ) ) === qalt_guide_links( array( 'qmatic-alternatives' ) ), 'each guide links its own live pages only' );
$guide = qp_twin( QP_QUEUE_GUIDE );
$with  = qp_twin( QP_QUEUE_GUIDE, '', array(), qalt_guide_links( $slugs ) );
\ok( ! preg_match( $any, $guide ) && 1 === count( preg_grep( $any, explode( "\n", $with ) ) ) && 0 === strpos( array_values( preg_grep( '/Qminder/', explode( "\n", $with ) ) )[0], 'Read more: ' ), 'the queue guide names them in its "Read more" line only' );
$appt = preg_grep( $any, explode( "\n", qp_twin( QP_APPT_GUIDE, '', array(), qalt_guide_links( $slugs, QP_APPT_GUIDE ) ) ) );
\ok( 1 === count( $appt ) && 0 === strpos( reset( $appt ), 'Read more: ' ) && ! preg_match( '/Qminder|Qmatic|Waitwhile|Qudini|Verint/i', reset( $appt ) ), 'the appointment guide names Booxi in its "Read more" line only' );
foreach ( array( '/retail-queue-management/', '/retail-appointment-bookings/' ) as $i => $x ) {
	\ok( ! preg_match( $any, json_encode( qp_features() ) . json_encode( qp_questions() ) . json_encode( qp_journey() ) . json_encode( qp_security( $i ? 'appt' : 'queue' ) ) . qp_twin( QP_APPT_GUIDE ) ), "$x and the appointment guide name none of them" );
}
foreach ( array( 'reduce-queues-and-wait-times-in-store', 'virtual-queuing-and-retail-sales' ) as $s ) {
	\ok( ! preg_match( $any, (string) file_get_contents( "$root/posts/$s.md" ) ), "the article $s names none of them" );
}
$llms = (string) require "$dir/llms.php";
$on   = qalt_llms_filter( $llms, $slugs );
\ok( $llms === qalt_llms_filter( $llms, array() ) && $on === qalt_llms_filter( $on, $slugs ), 'llms.txt: unchanged before a page is live, and never a line twice' );
foreach ( $slugs as $s ) {
	\ok( 1 === substr_count( $on, "/$s/" ), "llms.txt: /$s/ once" );
}
\ok( 1 === substr_count( sigp_llms_filter( $on, array_keys( sigp_pages() ) ), '## Comparisons' ), 'llms.txt: one Comparisons section with the signage pages' );

/* The questions: the Answer Engine's five entries */
$qs = json_decode( (string) file_get_contents( "$root/data/queue-alternatives-questions.json" ), true )['questions'];
\ok( array( 'q-mycehtfqc6208d', 'q-mycehww609c888', 'q-mycehzysa22727', 'booxi-alternatives-01', 'qudini-alternatives-01' ) === array_column( $qs, 'id' ) && array_map( function ( $s ) { return "/$s/"; }, $slugs ) === array_column( $qs, 'ownerPath' ) && array_column( $qs, 'target' ) === array_column( qalt_pages(), 'target' ), 'five questions, one for each page' );
\ok( 5 === count( array_unique( array_filter( array_column( $qs, 'ownerPageId' ) ) ) ), 'each has its own page id' );
foreach ( $qs as $q ) {
	\ok( ! array_filter( array_diff( $names, array( $names[ trim( $q['ownerPath'], '/' ) ] ) ), function ( $n ) use ( $q, $words_of ) { return 1 === preg_match( "/{$words_of[ $n ]}/i", $q['question'] . $q['answer'] ); } ), "{$q['question']} names its own vendor only" );
}

/* The file, its place and the manifest */
$src = (string) file_get_contents( "$dir/queue-alternatives.php" );
\ok( ! preg_match( '/wp_insert_post|wp_update_post|update_post_meta|the_content|FAQPage"/', $src ), 'it writes no post and prints no FAQPage of its own' );
\ok( false !== strpos( (string) file_get_contents( "$dir/main.php" ), "require_once __DIR__ . '/queue-pages.php';\nrequire_once __DIR__ . '/queue-alternatives.php';" ), 'main.php loads it after queue-pages.php' );
$man = array_column( array_values( array_filter( json_decode( (string) file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ), function ( $e ) { return 10063 === $e['id']; } ) )[0]['files'], null, 'name' );
foreach ( array( 'queue-alternatives.php', 'queue-pages.php', 'security-claim.php', 'signage-platforms.php', 'main.php' ) as $f ) {
	$b = (string) file_get_contents( "$dir/$f" );
	\ok( isset( $man[ $f ] ) && strlen( $b ) === $man[ $f ]['bytes'] && hash( 'sha256', $b ) === $man[ $f ]['sha256'], "MANIFEST.json lists $f with its bytes and sha256" );
}

fwrite( STDOUT, $fails ? "queue-alternatives: $fails of $count checks FAILED\n" : "queue-alternatives: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
