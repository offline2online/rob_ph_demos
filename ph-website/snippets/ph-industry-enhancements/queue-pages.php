<?php
/**
 * Queue and appointment pages (1 Jan 2027, ticket w3fjNZcZyBDdmW32SKbj; the gap plan is PH Agent Console document 4haSAbfEOVdoN8NBhtF9).
 * See ph-website/README.md -> "Queue and appointment pages: two guides, two articles, two answer sections".
 *
 *   /best-retail-queue-management-software/        visibility questions virtual-queue-appointments-01 and -03
 *   /best-retail-appointment-scheduling-software/  visibility question -05
 *   /retail-queue-management/ (2711)               gains the answer section for -02, and a line of links
 *   /retail-appointment-bookings/ (3035)           gains the answer section for -04, and a line of links
 * The two blog articles (-06, -07) are posts, written in posts/*.md. Questions -08, -09 and -10 are FAQ entries only.
 *
 * The visible pages are ELEMENTOR content built from this text by tools/queue-pages.mjs. This file never writes a post and prints nothing
 * visible: once a guide is published it adds its ?format=md twin, its /llms.txt line, its PH Agent Endpoint page and its robots.txt allow
 * line. A question shown as a section is left out of that page's FAQ list (qp_asked(), used by faq-answers.php), so it is there once.
 * Before the pages carry their sections every hook is a no-op, so this file can deploy ahead of them.
 *
 * Questions and answers are the Answer Engine's, word for word (data/queue-questions.json is the copy the tests compare). Change them there first.
 * Sourcing (binding, from the ticket): every row and item names its Help Centre articles (qp_help() keys). qp_proof() lists the sentences
 * they rest on; tests/queue-pages.test.php fails when an article stops saying one. No other vendor is named, and no sales, wait-time or
 * no-show figure is given.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const QP_QUEUE_GUIDE = 'best-retail-queue-management-software';
const QP_APPT_GUIDE  = 'best-retail-appointment-scheduling-software';
/** CSS ids on the two feature pages: the answer section and the line of links. */
const QP_ANSWER_ID = 'ph-qp-answer';
const QP_MORE_ID   = 'ph-qp-more';

/** Help Centre articles the statements rest on, read on 1 January 2027: key => [ path under /support-centre/, title, article id ]. */
function qp_help() {
	$q = 'queue-management/';
	$a = 'appointment-bookings/';
	return array_intersect_key( siga_help(), array_flip( array( 'about', 'security', 'prereq', 'lifecycle', 'visitor' ) ) ) + array(
		'enable'    => array( $q . 'enable-virtual-store-queueing/', 'Enable virtual store queueing', 'faq-art-51000359765' ),
		'display'   => array( $q . 'let-a-visitor-join-the-queue-by-scanning-a-qr-code-on-a-display/', 'Let a visitor join the queue by scanning a QR code on a display', 'faq-art-51000360012' ),
		'tablet'    => array( $q . 'let-a-visitor-join-the-queue-by-scanning-the-qr-code-on-the-staff-tablet/', 'Let a visitor join the queue by scanning the QR code on the staff tablet', 'faq-art-51000360011' ),
		'manual'    => array( $q . 'add-a-visitor-to-the-queue-manually/', 'Add a visitor to the queue manually', 'faq-art-51000358424' ),
		'kiosk'     => array( $q . 'set-up-a-dedicated-concierge-display-or-kiosk/', 'Set up a dedicated concierge display or kiosk', 'faq-art-51000363265' ),
		'sms'       => array( $q . 'sms-and-email-messages-sent-to-visitors/', 'SMS and email messages sent to visitors', 'faq-art-51000360033' ),
		'sender'    => array( $q . 'update-the-platform-s-sms-sender-id/', 'Update the platform\'s SMS sender ID', 'faq-art-51000360036' ),
		'pickup'    => array( $q . 'pick-up-a-visitor-from-the-queue/', 'Pick up a visitor from the queue', 'faq-art-51000359918' ),
		'profile'   => array( $q . 'view-a-visitor-s-recent-interactions-and-profile-data/', 'View a visitor\'s recent interactions and profile data', 'faq-art-51000360027' ),
		'hold'      => array( $q . 'place-a-visitor-on-hold/', 'Place a visitor on hold', 'faq-art-51000359919' ),
		'reasons'   => array( $q . 'add-reason-for-visit-categories-and-sub-categories/', 'Add reason-for-visit categories and sub-categories', 'faq-art-51000359322' ),
		'stats'     => array( $q . 'view-store-queueing-stats-and-the-staff-status-widget/', 'View store queueing stats and the staff status widget', 'faq-art-51000359916' ),
		'settings'  => array( $q . 'queue-settings-reference/', 'Queue settings reference', 'faq-art-queue-settings-reference' ),
		'bookings'  => array( $a . 'enable-appointment-bookings/', 'Enable appointment bookings', 'faq-art-51000483636' ),
		'template'  => array( $a . 'appointment-template-settings-reference/', 'Appointment template settings reference', 'faq-art-appointment-template' ),
		'messages'  => array( $a . 'appointment-sms-and-email-notifications/', 'Appointment SMS and email notifications', 'faq-art-appointment-messages' ),
		'slots'     => array( $a . 'set-appointment-slots-per-store-and-per-day/', 'Set appointment slots per store and per day', 'faq-art-appointment-slots' ),
		'blocks'    => array( $a . 'block-out-dates-and-times-for-appointments/', 'Block out dates and times for appointments', 'faq-art-calendar-blocking' ),
		'campaigns' => array( 'launching-campaigns/localise-campaigns-by-visitors-reason-for-visit/', 'Localise campaigns by visitors\' reason for visit', 'faq-art-51000508014' ),
	);
}

/** The Help Centre sentences the pages rest on (qp_help() key => plain text). The test fails when an article no longer says one. */
function qp_proof() {
	return array(
		'about'     => array( 'It has 2 roles, Store Manager and Retail Staff', 'they receive SMS updates so they can browse rather than stand in line' ),
		'security'  => array( 'in the AWS Region you chose at installation', 'queue and appointment records', '90 days by default' ),
		'prereq'    => array( 'Ongoing operation assumes the following baseline knowledge.' ),
		'enable'    => array( 'takes about 15 minutes', 'Part 4 — Enable queueing for each store', 'Each reason carries a time to serve, which drives the estimated wait time' ),
		'display'   => array( 'they scan the display\'s QR code and choose Join the queue' ),
		'tablet'    => array( 'They scan it and complete the join form on their own phone' ),
		'manual'    => array( 'A concierge or any staff member can add a visitor to the queue from the staff tablet.' ),
		'kiosk'     => array( 'lets visitors join the queue the moment they arrive, without a staff member' ),
		'sms'       => array( 'No email is sent for queueing events.', 'A link the visitor opens to track their place in the queue' ),
		'sender'    => array( 'Your AWS account is out of SMS sandbox mode' ),
		'pickup'    => array( 'Picking up sends the visitor an It\'s your turn SMS' ),
		'profile'   => array( 'the platform surfaces that interaction to staff', 'The visitor joined the queue from their own phone' ),
		'hold'      => array( 'without sending them back to the end of the queue' ),
		'reasons'   => array( 'sets the estimated wait time for everyone behind them' ),
		'stats'     => array( 'Current Est. Waiting time', 'Select an individual staff member\'s chip to see that person\'s stats instead.' ),
		'settings'  => array( 'Records whether a sale was made when a visit is completed.', 'How long queue and appointment records are kept before deletion.' ),
		'bookings'  => array( 'The same list is used for queueing.', '4 short procedures in HQ Admin and about 10 minutes', 'the store can start accepting appointments', 'SMS sending approved in AWS' ),
		'template'  => array( 'holds the booking rules that apply to every store it is assigned to', 'The latest a customer can cancel or reschedule themselves.', '24 hours before their appointment', 'for example by scanning the store\'s QR code', '12 hours before their appointment start time' ),
		'messages'  => array( 'The customer must open the link', 'When the customer confirms the booking.' ),
		'slots'     => array( 'Each store decides how many appointments it can take at the same time on a given day.', 'or 0 to take no bookings that day' ),
		'blocks'    => array( 'Calendar blocking stops appointments being booked during a named period' ),
		'campaigns' => array( 'When more than a set percentage of everyone in the queue is there for one reason' ),
		'visitor'   => array( 'Staff are notified of the arrival.', 'The platform does not hold your customer data.' ),
	);
}

/** The questions shown as sections, word for word as in the Answer Engine: key => [ entry id, question, answer, sources ]. */
function qp_questions() {
	return array(
		'best-queue' => array( 'q-mycegrjnd21504', 'What is the best virtual queue software for retail?', 'It depends on what the wait should do. If you only need to order a line, a dedicated queue tool may be enough. If the wait should be part of a connected store visit, look at Personalisation Hub: shoppers scan a QR code on a display to join, track their place by SMS link, and staff see why they came when they pick them up on the tablet.', array( 'display', 'sms', 'pickup' ) ),
		'choose'     => array( 'q-mycegwze3a4037', 'How should a retailer choose queue management software?', 'Check four things: how shoppers join, what staff see, what the wait is used for, and where the data sits. In Personalisation Hub shoppers join by QR code or are added by staff, each reason for visit has its own time to serve, and a campaign can play when enough waiting visitors share a reason. It runs in your own AWS account.', array( 'enable', 'campaigns', 'security' ) ),
		'best-appt'  => array( 'q-mycehgjn27169a', 'What is the best appointment scheduling software for retail?', 'It depends on what happens after the booking. A simple scheduler may suit one store that only needs a calendar. If bookings should join the rest of the store visit, look at Personalisation Hub: stores set their own slots, head office sets the rules, customers check in by QR code, and staff see booked customers and walk-ins on one tablet.', array( 'about', 'bookings', 'template' ) ),
		'queue'      => array( 'q-myceh04f282409', 'What is a queue management system for retail stores?', 'A queue management system lets shoppers hold a place in line without standing in it, and shows staff who is next. In Personalisation Hub, shoppers join from a QR code or are added by staff, then get an SMS when it is their turn. Staff see each reason for visit on the tablet, and managers see wait and serve times for the store.', array( 'about', 'pickup', 'stats' ) ),
		'appt'       => array( 'q-myceh9qrc6ac01', 'How does in-store appointment booking software work?', 'The customer picks a store, a reason for visit and a time. In Personalisation Hub they confirm by a link, get a reminder, and can reschedule or cancel up to a cut-off you set. On arrival they scan the store\'s QR code to check in, staff are notified, and the staff member who picks them up sees the insights you have connected.', array( 'template', 'bookings', 'visitor' ) ),
	);
}

/**
 * The two guides. 'intro': the hero's one paragraph. 'answers': qp_questions() keys in page order. 'check': the table inside the last answer
 * section. 'sections': h2 and a 'table' (cols, rows, row_src) or 'ul' (items as [ text, sources ]). 'help': the Help Centre line.
 */
function qp_pages() {
	return array(
		QP_QUEUE_GUIDE => array(
			'h1'       => 'Best retail queue management software: how to choose',
			'title'    => 'Best Retail Queue Management Software | Personalisation Hub',
			'meta'     => 'Best retail queue management software, sorted by what you need: a line on its own, queue plus bookings, or a wait that is part of the store visit.',
			'targets'  => array( 'virtual-queue-appointments-01', 'virtual-queue-appointments-03' ),
			'intro'    => 'Queue management software lets shoppers hold a place in line without standing in it. The right choice depends on what you want the wait to do. This guide sorts the options by need and gives you the points to check, with our own answers beside them.',
			'src'      => array( 'about' ),
			'image'    => array( 'id' => 10081, 'url' => SIGA_SITE . '/wp-content/uploads/2026/11/ph-blog-hero-6622.jpg', 'alt' => 'A shopper in a fashion store scans the QR code shown on an in-store screen with their phone' ),
			'answers'  => array( 'best-queue', 'choose' ),
			'check'    => array(
				'label'   => 'Four things to check in queue management software',
				'cols'    => array( 'What to check', 'Ask any vendor', 'In Personalisation Hub' ),
				'rows'    => array(
					array( 'How shoppers join', 'Can they join from their own phone, and can staff add someone who would rather not?', 'They scan a QR code on a display or the staff tablet, or staff add them. A display at the entrance can work as a join-the-queue kiosk. An SMS link lets them track their place.' ),
					array( 'What staff see', 'Do staff know why someone came before they meet them?', 'The reason for visit. For a visitor who joined from their own phone, also their most recent interaction in the store.' ),
					array( 'What the wait is used for', 'Can the store\'s screens respond to who is waiting?', 'A campaign can play when more than a set share of the people waiting have the same reason for visit.' ),
					array( 'Where the data sits', 'Whose account holds names and mobile numbers, and for how long?', 'Your own AWS account, in the Region you choose at installation. Records are kept for 90 days unless you change that.' ),
				),
				'row_src' => array( array( 'display', 'tablet', 'manual', 'kiosk', 'sms' ), array( 'manual', 'profile' ), array( 'campaigns' ), array( 'security', 'settings' ) ),
			),
			'sections' => array(
				array(
					'h2'    => 'The best type of queue software for each need',
					'table' => array(
						'label'   => 'Queue software by need',
						'cols'    => array( 'If you need', 'Look for', 'Is Personalisation Hub a fit?' ),
						'rows'    => array(
							array( 'Only a line in the right order', 'A dedicated queue tool.', 'Probably more than you need.' ),
							array( 'A queue and booked visits', 'One list of visit reasons and one screen for staff.', 'Yes. Staff run both from the Queueing & Appointments page on the staff tablet.' ),
							array( 'A wait that is part of the store visit', 'A queue that is joined to your screens, your shoppers\' phones and your staff.', 'Yes. This is what it is built for: one platform runs the queue, the displays, the mobile store site and the staff tablet.' ),
						),
						'row_src' => array( array( 'about' ), array( 'bookings' ), array( 'about' ) ),
					),
				),
				array(
					'h2' => 'When a queue specialist suits you better',
					'ul' => array(
						array( 'You want a queue and nothing else. Personalisation Hub\'s queue is one part of a wider platform.', array( 'about' ) ),
						array( 'You want the vendor to host it. Personalisation Hub runs in your own AWS account, so someone on your side looks after that account.', array( 'security', 'prereq' ) ),
						array( 'Your shoppers need queue updates by email. Ours go out by SMS only. Email is for appointments.', array( 'sms' ) ),
					),
				),
				array(
					'h2' => 'What setting up a queue takes in Personalisation Hub',
					'p'  => array( array( 'About 15 minutes for an HQ Admin user once the platform is installed, in four parts. SMS sending also has to be approved in your AWS account.', array( 'enable', 'sender' ) ) ),
					'ul' => array(
						array( 'Turn on queueing for the platform.', array( 'enable' ) ),
						array( 'Add your reasons for visit, each with its own time to serve. That time sets the estimated wait.', array( 'enable', 'reasons' ) ),
						array( 'Upload your store staff, or let them sign in with single sign-on.', array( 'enable' ) ),
						array( 'Turn on queueing for each store.', array( 'enable' ) ),
					),
				),
			),
			'help'     => array( 'enable', 'display', 'reasons', 'sms', 'stats', 'security' ),
			'more'     => array(
				array( 'Virtual queue management', '/retail-queue-management/' ),
				array( 'Best retail appointment scheduling software', '/' . QP_APPT_GUIDE . '/' ),
				array( 'How to reduce queues and wait times in a store', '/reduce-queues-and-wait-times-in-store/' ),
				array( 'Virtual queuing and retail sales', '/virtual-queuing-and-retail-sales/' ),
				array( 'Queues and personalisation in telco stores', '/industries/telco/' ),
			),
		),
		QP_APPT_GUIDE  => array(
			'h1'       => 'Best retail appointment scheduling software: how to choose',
			'title'    => 'Best Retail Appointment Scheduling Software | Personalisation Hub',
			'meta'     => 'Best retail appointment scheduling software, sorted by need: one store with a calendar, many stores with shared rules, or bookings in the store visit.',
			'targets'  => array( 'virtual-queue-appointments-05' ),
			'intro'    => 'Appointment scheduling software lets a customer choose a time to visit a store instead of waiting in line. What matters most is what happens once they arrive. This guide sorts the options by need and gives you the points to check, with our own answers beside them.',
			'src'      => array( 'bookings' ),
			'image'    => array( 'id' => 10075, 'url' => SIGA_SITE . '/wp-content/uploads/2026/11/ph-blog-hero-ai-personalisation-beyond-the-trend-lists.jpg', 'alt' => 'A store team member checks a tablet in a supermarket aisle' ),
			'answers'  => array( 'best-appt' ),
			'check'    => array(
				'label'   => 'What to check in appointment scheduling software',
				'cols'    => array( 'What to check', 'Ask any vendor', 'In Personalisation Hub' ),
				'rows'    => array(
					array( 'Who sets the rules', 'Can head office set the rules while each store sets how many bookings it takes?', 'Head office sets the length of a booking, the buffer after it and how far ahead customers can book. Each store sets its slots for each day.' ),
					array( 'Messages', 'Which messages are sent, and how?', 'A link to confirm, a confirmation and a reminder, by SMS and email. The reminder goes out 24 hours before unless you change it.' ),
					array( 'Changes', 'Can customers move or cancel a booking themselves?', 'Yes, up to a cut-off you set. It starts at 12 hours before the appointment.' ),
					array( 'Arrival', 'What happens when the customer walks in?', 'They check in, for example by scanning the store\'s QR code, and staff are notified.' ),
					array( 'Closed times', 'How do you stop bookings during a stocktake or a public holiday?', 'Block out a one-off or repeating period, or set a holiday to 0 slots.' ),
					array( 'Where the data sits', 'Whose account holds the bookings?', 'Your own AWS account, in the Region you choose at installation.' ),
				),
				'row_src' => array( array( 'template', 'slots' ), array( 'messages', 'template' ), array( 'template' ), array( 'template', 'visitor' ), array( 'blocks', 'slots' ), array( 'security' ) ),
			),
			'sections' => array(
				array(
					'h2'    => 'The best type of booking software for each need',
					'table' => array(
						'label'   => 'Appointment software by need',
						'cols'    => array( 'If you need', 'Look for', 'Is Personalisation Hub a fit?' ),
						'rows'    => array(
							array( 'A calendar for one store', 'A simple scheduler.', 'Probably more than you need.' ),
							array( 'Bookings across many stores', 'Shared rules, with slots each store can set.', 'Yes. One template can hold the rules for every store, and each store sets its own slots.' ),
							array( 'Bookings that are part of the store visit', 'Check-in on arrival, and staff who know why the customer came.', 'Yes. This is what it is built for: one platform runs bookings, the queue, the displays, the mobile store site and the staff tablet.' ),
						),
						'row_src' => array( array( 'about' ), array( 'template', 'slots' ), array( 'about', 'visitor' ) ),
					),
				),
				array(
					'h2' => 'When a simple scheduler suits you better',
					'ul' => array(
						array( 'You have one store, and a calendar is all you need.', array( 'about' ) ),
						array( 'You want the vendor to host it. Personalisation Hub runs in your own AWS account, so someone on your side looks after that account.', array( 'security', 'prereq' ) ),
						array( 'You do not need bookings to join up with a queue, screens or a staff tablet.', array( 'about' ) ),
					),
				),
				array(
					'h2' => 'What setting up bookings takes in Personalisation Hub',
					'p'  => array( array( 'About 10 minutes for an HQ Admin user once the platform is installed, in four short procedures. SMS sending also has to be approved in your AWS account.', array( 'bookings' ) ) ),
					'ul' => array(
						array( 'Turn on appointments for the platform.', array( 'bookings' ) ),
						array( 'Turn them on for each store, and choose its template.', array( 'bookings' ) ),
						array( 'Check your reasons for visit. Each one\'s time to serve sets how long the appointment is expected to take.', array( 'bookings' ) ),
						array( 'Decide how you will block out dates and public holidays.', array( 'bookings', 'blocks' ) ),
					),
				),
			),
			'help'     => array( 'bookings', 'template', 'messages', 'slots', 'blocks', 'security' ),
			'more'     => array(
				array( 'Retail appointment bookings', '/retail-appointment-bookings/' ),
				array( 'Best retail queue management software', '/' . QP_QUEUE_GUIDE . '/' ),
				array( 'How to reduce queues and wait times in a store', '/reduce-queues-and-wait-times-in-store/' ),
				array( 'Mobile store sites', '/store-sites/' ),
			),
		),
	);
}

/** What the two feature pages gain: the answer section (straight after the hero) and the line of links (after their questions). */
function qp_features() {
	$guides = array( array( 'best retail queue management software', '/' . QP_QUEUE_GUIDE . '/' ), array( 'best retail appointment scheduling software', '/' . QP_APPT_GUIDE . '/' ) );
	$reduce = array( 'how to reduce queues and wait times in a store', '/reduce-queues-and-wait-times-in-store/' );
	return array(
		2711 => array( 'slug' => 'retail-queue-management', 'answer' => 'queue', 'line' => array( 'Read more: ', $guides[0], ', ', $reduce, ' and ', array( 'virtual queuing and retail sales', '/virtual-queuing-and-retail-sales/' ), '.' ) ),
		3035 => array( 'slug' => 'retail-appointment-bookings', 'answer' => 'appt', 'line' => array( 'Read more: ', $guides[1], ' and ', $reduce, '.' ) ),
	);
}

/** Wrong copy on /retail-queue-management/ (Retail Admin has two roles): element => [ what it says, what it must say ]. */
function qp_corrections() {
	return array( 2711 => array( '9596cc0' => array( 'with Admin, Manager and Staff roles and a personal login', 'with Store Manager and Retail Staff roles and a personal login' ) ) );
}

/** The questions a page shows as sections, for the FAQ list to leave out. $data: the page's Elementor JSON; $slug: a guide's slug or ''. */
function qp_asked_in( $page_id, $slug, $data ) {
	$q    = qp_questions();
	$keys = array();
	if ( isset( qp_pages()[ $slug ] ) ) {
		$keys = qp_pages()[ $slug ]['answers'];
	} elseif ( isset( qp_features()[ (int) $page_id ] ) && false !== strpos( (string) $data, QP_ANSWER_ID ) ) {
		$keys = array( qp_features()[ (int) $page_id ]['answer'] );
	}
	return array_map( function ( $k ) use ( $q ) { return $q[ $k ][1]; }, $keys );
}

/* ------------------------------------------------------------------ Markdown twins and llms.txt */

function qp_help_links( $keys ) {
	$h = qp_help();
	return array_map( function ( $k ) use ( $h ) { return array( $h[ $k ][1], SIGA_SITE . '/support-centre/' . $h[ $k ][0] ); }, $keys );
}

/** A guide's twin (?format=md), in page order. $faq: [[question, answer markdown], ...], its published entries not shown as sections. */
function qp_twin( $slug, $updated = '', $faq = array() ) {
	$p   = qp_pages()[ $slug ];
	$cta = alt_labels()['cta'];
	$md  = '# ' . $p['h1'] . "\n\n> " . $p['meta'] . "\n\nSource: " . SIGA_SITE . "/$slug/\n\n" . $p['intro'] . "\n\n";
	$md .= '' !== trim( (string) $updated ) ? 'Last updated: ' . trim( (string) $updated ) . "\n\n" : '';
	$md .= '[' . $cta[0] . '](' . $cta[1] . ")\n\n";
	foreach ( $p['answers'] as $k ) {
		$md .= '## ' . qp_questions()[ $k ][1] . "\n\n" . qp_questions()[ $k ][2] . "\n\n";
	}
	$md .= siga_md_table( $p['check']['cols'], $p['check']['rows'] ) . "\n";
	foreach ( $p['sections'] as $s ) {
		$md .= '## ' . $s['h2'] . "\n\n";
		foreach ( $s['p'] ?? array() as $i ) {
			$md .= $i[0] . "\n\n";
		}
		$md .= isset( $s['ul'] ) ? '- ' . implode( "\n- ", array_column( $s['ul'], 0 ) ) . "\n\n" : '';
		$md .= isset( $s['table'] ) ? siga_md_table( $s['table']['cols'], $s['table']['rows'] ) . "\n" : '';
	}
	if ( $faq ) {
		$md .= "## Questions\n\n";
		foreach ( $faq as $qa ) {
			$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
		}
	}
	$md .= 'Help Centre: ' . siga_md_links( qp_help_links( $p['help'] ) ) . "\n\nRead more: " . siga_md_links( $p['more'] ) . "\n\n";
	return $md . 'Try it: [' . $cta[0] . '](' . $cta[1] . ")\n";
}

/** One line for each live guide in /llms.txt, straight after its feature page's line. Never twice; unchanged without that line. */
function qp_llms_filter( $text, $live ) {
	$text = (string) $text;
	foreach ( array( QP_QUEUE_GUIDE => 'retail-queue-management', QP_APPT_GUIDE => 'retail-appointment-bookings' ) as $slug => $after ) {
		$p    = qp_pages()[ $slug ];
		$line = '- [' . $p['h1'] . '](' . SIGA_SITE . "/$slug/?format=md): " . $p['meta'];
		if ( in_array( $slug, (array) $live, true ) && false === strpos( $text, $line ) ) {
			$text = (string) preg_replace_callback( '#^- \[[^\]]+\]\(' . preg_quote( SIGA_SITE . "/$after/", '#' ) . '(?:\?format=md)?\)[^\n]*\n#m', function ( $m ) use ( $line ) { return $m[0] . $line . "\n"; }, $text, 1 );
		}
	}
	return $text;
}

/* ------------------------------------------------------------------ WordPress glue (cmp_page() decides what is live) */

function qp_live_slugs() {
	return array_values( array_filter( array_keys( qp_pages() ), __NAMESPACE__ . '\\cmp_live' ) );
}

/** The questions the current page shows as sections (faq-answers.php). */
function qp_asked( $page_id ) {
	foreach ( array_keys( qp_pages() ) as $slug ) {
		$p = cmp_page( $slug );
		if ( $p && (int) $p->ID === (int) $page_id ) {
			return qp_asked_in( $page_id, $slug, '' );
		}
	}
	return isset( qp_features()[ (int) $page_id ] ) ? qp_asked_in( $page_id, '', get_post_meta( (int) $page_id, '_elementor_data', true ) ) : array();
}

function qp_live_twin( $slug ) {
	$p   = cmp_page( $slug );
	$faq = $p && function_exists( __NAMESPACE__ . '\\faq_entries_page_moved' ) && faq_entries_page_moved( (int) $p->ID ) ? faq_entries_qa_md( (int) $p->ID ) : array();
	$in  = qp_asked_in( 0, $slug, '' );
	return qp_twin( $slug, cmp_updated( $slug ), array_values( array_filter( $faq, function ( $qa ) use ( $in ) { return ! in_array( $qa[0], $in, true ); } ) ) );
}

function qp_current_slug() {
	foreach ( array_keys( qp_pages() ) as $slug ) {
		if ( cmp_is_page( $slug ) ) {
			return $slug;
		}
	}
	return null;
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_CMP_TEST' ) && ! function_exists( __NAMESPACE__ . '\\qp_hooked' ) ) {
	function qp_hooked() {
		return true;
	}
	add_action( 'wp_head', function () {
		$slug = qp_current_slug();
		if ( null !== $slug ) {
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( SIGA_SITE . '/' . $slug . '/?format=md' ) . '">' . "\n";
		}
	}, 21 );
	add_filter( 'ph_llms_txt', function ( $text ) {
		return qp_llms_filter( $text, qp_live_slugs() );
	}, 33 ); // after self-hosted-retail-media.php (32)
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		foreach ( qp_live_slugs() as $slug ) {
			$p     = qp_pages()[ $slug ];
			$pages = array_merge( (array) $pages, array( array( 'title' => $p['h1'], 'url' => SIGA_SITE . "/$slug/", 'summary' => $p['meta'], 'md' => qp_live_twin( $slug ) ) ) );
		}
		return $pages;
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		return array_values( array_unique( array_merge( (array) $paths, array_map( function ( $s ) { return '/' . $s . '/'; }, qp_live_slugs() ) ) ) );
	} );
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		$slug = qp_current_slug();
		if ( null === $slug ) {
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . SIGA_SITE . '/' . $slug . '/>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo qp_live_twin( $slug ); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
}
