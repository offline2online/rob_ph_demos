<?php
/**
 * The queue and appointment pages (1 Jan 2027, ticket w3fjNZcZyBDdmW32SKbj): snippet 10063 queue-pages.php, data/queue-questions.json and
 * the two articles' sources. Own process, no WordPress, no network.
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
foreach ( array( 'comparison', 'alternatives', 'signage-angles', 'queue-pages' ) as $f ) {
	require $dir . "/$f.php";
}
$help  = qp_help();
$known = function ( $keys ) use ( $help ) { return $keys && ! array_diff( $keys, array_keys( $help ) ); };
$words = function ( $t ) { return count( preg_split( '/\s+/', trim( $t ) ) ); };
$bank  = array_column( json_decode( (string) file_get_contents( $root . '/data/queue-questions.json' ), true )['questions'], null, 'id' );
$copy  = '';

/* Questions: the Answer Engine's words, one owner page each */
$targets = array_column( $bank, 'target' );
sort( $targets );
\ok( array_map( function ( $n ) { return sprintf( 'virtual-queue-appointments-%02d', $n ); }, range( 1, 10 ) ) === $targets, 'the ten target questions, once each; 11 to 15 are not here' );
\ok( count( array_unique( array_column( $bank, 'question' ) ) ) === count( $bank ), 'no question is owned by two pages' );
foreach ( $bank as $q ) {
	$w = $words( $q['answer'] );
	\ok( $q['ownerPageId'] > 0 && $w >= 40 && $w <= 70, "{$q['question']}: an owner page, a short answer ($w words)" );
	$copy .= $q['question'] . "\n" . $q['answer'] . "\n";
}
$added = json_decode( (string) file_get_contents( $root . '/data/queue-questions.json' ), true )['added'];
\ok( array( '/retail-queue-management/', '/retail-appointment-bookings/' ) === array_column( $added, 'ownerPath' ) && ! array_intersect( array_column( $added, 'question' ), array_column( $bank, 'question' ) ), 'the two security questions: one for each feature page, not asked elsewhere' );
foreach ( $added as $q ) {
	$w = $words( $q['answer'] );
	\ok( 1 === preg_match( '/^q-[a-z0-9]{14}$/', $q['id'] ) && $w >= 40 && $w <= 70 && false !== strpos( $q['sources'][0]['url'], $help['security'][0] ), "{$q['question']}: in the Answer Engine, short, sourced to the security article ($w words)" );
	$copy .= $q['question'] . "\n" . $q['answer'] . "\n";
}
foreach ( qp_questions() as $k => $q ) {
	\ok( isset( $bank[ $q[0] ] ) && $bank[ $q[0] ]['question'] === $q[1] && $bank[ $q[0] ]['answer'] === $q[2] && $known( $q[3] ), "$k: word for word the Answer Engine's, sourced" );
}

/* The guides */
foreach ( qp_pages() as $slug => $p ) {
	$twin  = qp_twin( $slug, '1 January 2027' );
	$copy .= preg_replace( '#\]\(https?://[^)]*\)#', ']', $twin ) . $p['title'] . "\n";
	\ok( strlen( $p['title'] ) >= 50 && strlen( $p['title'] ) <= 66 && ' | Personalisation Hub' === substr( $p['title'], -22 ), "$slug: SEO title (" . strlen( $p['title'] ) . ')' );
	\ok( strlen( $p['meta'] ) >= 140 && strlen( $p['meta'] ) <= 155, "$slug: meta description (" . strlen( $p['meta'] ) . ')' );
	\ok( $words( $p['intro'] ) <= 60 && $known( $p['src'] ) && $known( $p['help'] ), "$slug: one short, sourced intro" );
	foreach ( $p['answers'] as $k ) {
		\ok( "/$slug/" === $bank[ qp_questions()[ $k ][0] ]['ownerPath'], "$slug owns the question it answers: $k" );
	}
	$tables = array_merge( array( $p['check'] ), array_filter( array_column( $p['sections'], 'table' ) ) );
	foreach ( $tables as $t ) {
		foreach ( $t['rows'] as $i => $r ) {
			\ok( count( $r ) === count( $t['cols'] ) && $known( $t['row_src'][ $i ] ?? array() ) && false !== strpos( $twin, '| **' . $r[0] . '** | ' . implode( ' | ', array_slice( $r, 1 ) ) . ' |' ), "$slug, row {$r[0]}: filled, sourced, in the twin" );
		}
	}
	foreach ( $p['sections'] as $s ) {
		\ok( '?' !== substr( $s['h2'], -1 ), "$slug: only its own questions are asked as questions ({$s['h2']})" );
		foreach ( array_merge( $s['p'] ?? array(), $s['ul'] ?? array() ) as $i ) {
			\ok( $known( $i[1] ) && false !== strpos( $twin, $i[0] ), "$slug, sourced and in the twin: {$i[0]}" );
		}
	}
	\ok( false === strpos( $twin, '## Questions' ) && false !== strpos( qp_twin( $slug, '', array( array( 'Q?', 'A.' ) ) ), "## Questions\n\n### Q?\n\nA.\n" ), "$slug: a Questions section only for questions it does not already show" );
}

/* Security and privacy, and the connected journey (ticket PU20zOoT0kyosKZK2HV4) */
foreach ( array( 'queue', 'appt' ) as $kind ) {
	$s  = qp_security( $kind );
	$md = qp_sections_md( $kind );
	foreach ( array_merge( array( $s['intro'], $s['note'] ), array_map( function ( $p ) { return array( $p[1], $p[3] ); }, $s['points'] ) ) as $i ) {
		\ok( in_array( 'security', $i[1], true ) && $known( $i[1] ) && false !== strpos( $md, $i[0] ), "security ($kind), from the security article and in the twin: {$i[0]}" );
	}
	$all = json_encode( $s, JSON_UNESCAPED_UNICODE );
	foreach ( array( 'own AWS account', 'private VPC', 'AWS Region', 'no shared database', 'KMS', 'TLS', 'IP addresses', 'CDN', 'SAML', 'rotate or delete', '90 days by default', 'cleared from that display', 'first-party cookies', 'AWS Marketplace' ) as $say ) {
		\ok( false !== strpos( $all, $say ), "security ($kind) covers: $say" );
	}
	\ok( ( 'queue' === $kind ) === ( false !== strpos( $all, 'consent' ) ), "security ($kind): consent is said of the queue only, as the article does" );
	$copy .= preg_replace( '#\]\(https?://[^)]*\)#', ']', $md );
}
\ok( false !== strpos( qp_security( 'queue' )['note'][0], 'under your own AWS security controls' ), 'the line on certification names the customer\'s own controls' );
$j = qp_journey();
\ok( 5 === count( $j['steps'] ) && $known( $j['intro'][1] ) && $known( $j['after'][1] ), 'the journey: five stages, sourced' );
foreach ( $j['steps'] as $i ) {
	\ok( $known( $i[2] ), "the journey, sourced: {$i[0]}" );
}
foreach ( array( '/personalisation/', '/digital-signage/', '/store-sites/', '/connected-retail-experiences/' ) as $to ) {
	\ok( 1 === substr_count( json_encode( $j, JSON_UNESCAPED_SLASHES ), "]($to)" ), "the journey links to $to" );
}
\ok( ! preg_match( '/email|playlist|kafka/i', json_encode( $j ) ), 'the journey: no email, playlists or Kafka' );
foreach ( array( 'retail-queue-management' => 'queue', QP_QUEUE_GUIDE => 'queue', 'retail-appointment-bookings' => 'appt', QP_APPT_GUIDE => 'appt' ) as $slug => $kind ) {
	\ok( $kind === qp_kind( $slug ), "$slug is about: $kind" );
}
foreach ( qp_pages() as $slug => $p ) {
	\ok( array_slice( $p['check']['rows'], -4 ) === array_column( qp_data_rows(), 0 ) && 1 === substr_count( qp_twin( $slug ), qp_sections_md( qp_kind( $slug ) ) ), "$slug: four data rows in the table, and both sections once in the twin" );
}

/* Every Help Centre statement still stands, and every article used has one */
\ok( ! array_diff( array_keys( $help ), array_keys( qp_proof() ), array( 'lifecycle' ) ), 'every article the pages rest on has a sentence that proves it' );
foreach ( qp_proof() as $k => $says ) {
	$j    = json_decode( (string) file_get_contents( dirname( $root ) . '/faq/data/articles/' . $help[ $k ][2] . '.json' ), true );
	$text = preg_replace( '/\[([^\]]*)\]\([^)]*\)/', '$1', str_replace( '*', '', html_entity_decode( strip_tags( $j['bodyMd'] ?? '' ), ENT_QUOTES ) ) );
	\ok( $j['title'] === $help[ $k ][1] && basename( $help[ $k ][0] ) === $j['slug'], "Help Centre $k: title and address" );
	foreach ( $says as $say ) {
		\ok( false !== strpos( preg_replace( '/\s+/', ' ', $text ), $say ), "Help Centre $k still says: $say" );
	}
}

/* The FAQ list leaves out what a page shows as a section */
\ok( array( qp_questions()['queue'][1] ) === qp_asked_in( 2711, '', '{"x":"' . QP_ANSWER_ID . '"}' ) && array() === qp_asked_in( 2711, '', '[]' ) && array() === qp_asked_in( 9971, '', QP_ANSWER_ID ), 'a feature page: only once it carries its section, and no other page' );
\ok( 2 === count( qp_asked_in( 1, QP_QUEUE_GUIDE, '' ) ), 'the queue guide: both of its questions' );
\ok( false !== strpos( (string) file_get_contents( $dir . '/faq-answers.php' ), "qp_asked( \$page )" ), 'faq-answers.php asks' );

/* llms.txt */
$llms = (string) require $dir . '/llms.php';
$on   = qp_llms_filter( $llms, array( QP_QUEUE_GUIDE, QP_APPT_GUIDE ) );
\ok( $llms === qp_llms_filter( $llms, array() ) && $on === qp_llms_filter( $on, array( QP_QUEUE_GUIDE, QP_APPT_GUIDE ) ), 'llms.txt: unchanged before the guides are live, and never a line twice' );
\ok( 1 === preg_match( '#^- \[Queue Management\][^\n]*\n- \[' . preg_quote( qp_pages()[ QP_QUEUE_GUIDE ]['h1'], '#' ) . '\][^\n]*\n- \[Appointment Booking\][^\n]*\n- \[' . preg_quote( qp_pages()[ QP_APPT_GUIDE ]['h1'], '#' ) . '\]#m', $on ), 'llms.txt: each guide straight after its feature page' );
/* The live order: PH Agent Endpoint (priority 20) has already given both feature page links ?format=md (ticket wHnygSsE7PStB0gloTVZ) */
require_once $root . '/snippets/ph-agent-endpoint/lib.php';
$both  = array( QP_QUEUE_GUIDE, QP_APPT_GUIDE );
$twins = \AngieSnippets\PhAgentEndpoint___ID__\twin_links( $llms );
\ok( 2 === preg_match_all( '#^- \[[^\]]+\]\(https://personalisationhub\.com/(?:retail-queue-management|retail-appointment-bookings)/\?format=md\)#m', $twins ), 'llms.txt: twin_links() gives both feature page links ?format=md' );
$live = qp_llms_filter( $twins, $both );
\ok( $twins === qp_llms_filter( $twins, array() ) && $live === qp_llms_filter( $live, $both ), 'llms.txt with ?format=md links: unchanged before the guides are live, and never a line twice' );
foreach ( array( QP_QUEUE_GUIDE => 'Queue Management', QP_APPT_GUIDE => 'Appointment Booking' ) as $slug => $feature ) {
	$line = '- [' . qp_pages()[ $slug ]['h1'] . "](https://personalisationhub.com/$slug/?format=md): " . qp_pages()[ $slug ]['meta'] . "\n";
	\ok( 1 === substr_count( $live, $line ) && 1 === preg_match( '#^- \[' . $feature . '\][^\n]*\n' . preg_quote( $line, '#' ) . '#m', $live ), "llms.txt with ?format=md links: /$slug/ once, straight after $feature" );
	\ok( str_replace( $line, '', $live ) === str_replace( $line, '', qp_llms_filter( $twins, array_diff( $both, array( $slug ) ) ) ) && false === strpos( qp_llms_filter( $twins, array_diff( $both, array( $slug ) ) ), $line ), "llms.txt with ?format=md links: /$slug/ not live, only its own line is missing" );
}
\ok( $twins === str_replace( array_map( function ( $slug ) { return '- [' . qp_pages()[ $slug ]['h1'] . "](https://personalisationhub.com/$slug/?format=md): " . qp_pages()[ $slug ]['meta'] . "\n"; }, $both ), '', $live ), 'llms.txt with ?format=md links: nothing else changes' );

/* Copy rules, on the pages and both articles */
foreach ( qp_corrections() as $fix ) {
	$copy .= implode( "\n", array_column( $fix, 1 ) ) . "\n";
}
foreach ( array( 'reduce-queues-and-wait-times-in-store', 'virtual-queuing-and-retail-sales' ) as $slug ) {
	$md    = (string) file_get_contents( "$root/posts/$slug.md" );
	$body  = substr( $md, strpos( $md, "\n---\n" ) + 5 );
	$copy .= preg_replace( '#\]\([^)]*\)#', ']', $body );
	$q     = array_values( array_filter( $bank, function ( $x ) use ( $slug ) { return "/$slug/" === $x['ownerPath']; } ) )[0];
	\ok( false !== strpos( $body, "? {$q['question']}\n? {$q['answer']}\n" ), "$slug: its question and answer, word for word" );
	\ok( 1 === substr_count( $body, '/retail-queue-management/#' . QP_SECURITY_ID . ')' ) && 1 === substr_count( $body, '/retail-queue-management/#' . QP_JOURNEY_ID . ')' ), "$slug: one link to each section" );
	$w = $words( $body );
	\ok( $w >= 600 && $w <= 900, "$slug: 600 to 900 words ($w)" );
}
\ok( ! preg_match( '/\bSOC ?2\b|\bISO\b|\bcertified\b|\baudited\b|world-leading/i', $copy ) && 8 === preg_match_all( '/certif/i', $copy ), 'no certification is claimed: only the one line on it, and no superlative' );
\ok( ! preg_match( '/personaliz/i', $copy ), 'personalisation with an s' );
\ok( ! preg_match( '/Qminder|Qmatic|Waitwhile|Booxi|Qudini|Verint|Qtrac|Wavetec|Skiplino|iQmetrix|TIMIFY|Zenoti|Calendly|Cal\.com|Appointy|Koalendar|Endear|Shopify|Engagis|onQ|Broadsign|Fusion Signage/i', $copy ), 'no other vendor is named' );
\ok( ! preg_match( '/\d\s?%|\buplift\b|no-show|\bthe only\b|guarantee/i', $copy ), 'no sales, wait-time or no-show figure, no absolute claim' );
\ok( 0 === preg_match_all( '/[^.\n|]*\bemail\b[^.\n|]*/i', str_replace( array( 'Your shoppers need queue updates by email. Ours go out by SMS only. Email is for appointments.', 'A link to confirm, a confirmation and a reminder, by SMS and email.', 'Appointment SMS and email notifications', 'SMS and email messages sent to visitors' ), '', $copy ) ), 'nothing says queue updates go out by email' );
\ok( ! preg_match( "/\u{2014}|\u{2013}/u", $copy ), 'no dashes' );

/* The file, its place and the manifest */
$src = (string) file_get_contents( $dir . '/queue-pages.php' );
\ok( ! preg_match( '/wp_insert_post|wp_update_post|update_post_meta|the_content/', $src ), 'it writes no post and prints nothing into a page' );
\ok( false !== strpos( (string) file_get_contents( $dir . '/main.php' ), "require_once __DIR__ . '/self-hosted-retail-media.php';\nrequire_once __DIR__ . '/queue-pages.php';" ), 'main.php loads it after signage-angles.php' );
$man = array_column( array_values( array_filter( json_decode( (string) file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ), function ( $e ) { return 10063 === $e['id']; } ) )[0]['files'], null, 'name' );
foreach ( array( 'queue-pages.php', 'llms.php', 'faq-answers.php', 'main.php' ) as $f ) {
	$bytes = (string) file_get_contents( "$dir/$f" );
	\ok( isset( $man[ $f ] ) && strlen( $bytes ) === $man[ $f ]['bytes'] && hash( 'sha256', $bytes ) === $man[ $f ]['sha256'], "MANIFEST.json lists $f with its bytes and sha256" );
}

fwrite( STDOUT, $fails ? "queue-pages: $fails of $count checks FAILED\n" : "queue-pages: all $count checks passed\n" );
exit( $fails ? 1 : 0 );
}
