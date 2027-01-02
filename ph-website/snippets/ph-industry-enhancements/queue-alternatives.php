<?php
/**
 * One "alternatives for retail" page per queue and appointment vendor (2 Jan 2027, ticket tANfUEpExHQXUY7Hzv89).
 * See ph-website/README.md -> "Queue alternatives pages: Qminder, Qmatic and Waitwhile" and "... Booxi and Qudini (Verint)".
 *
 *   /qminder-alternatives/    visibility question virtual-queue-appointments-11
 *   /qmatic-alternatives/     visibility question -12
 *   /waitwhile-alternatives/  visibility question -13
 *   /booxi-alternatives/      visibility question -16 (ticket IKtjoQf8zgm4PE8ZfJ17; appointments first, linked from the appointment guide)
 *   /qudini-alternatives/     visibility question -17 (ticket IKtjoQf8zgm4PE8ZfJ17; sold by Verint)
 *
 * The pages are ELEMENTOR pages built from this text by tools/queue-alternatives-pages.mjs. This file never writes a post and prints nothing
 * visible: once a page is published (cmp_page()) it adds its ?format=md twin, its line in /llms.txt's "## Comparisons", its PH Agent Endpoint
 * page (so /llms-full.txt) and its robots.txt allow line, and its guide's twin gains its link. Before that every hook is a no-op.
 * A new vendor is one entry in qalt_pages().
 *
 * Questions live in the Answer Engine only; a page shows them, and prints its one FAQPage (faq-entries.php), once they are published.
 *
 * Rules (tests/queue-alternatives.test.php): a page names its own vendor and no other, and links no other alternatives page; the options are
 * types of product, never named. Every statement about the vendor is one sentence with its own source (qalt_claims()), shown as a link.
 * tools/queue-alternatives-pages.mjs refuses to publish until a fact check in another run has passed every one. Personalisation Hub holds no
 * SOC 2 or ISO 27001 certification: the one sentence that says so (QALT_NO_CERT) is the only place its name may stand beside either. Qmatic
 * also sells an on-premises product, so no page says Personalisation Hub is the only one that runs in the retailer's own environment.
 * Booxi's pages name no SOC 2 or ISO 27001 and do not say whether it can run in a customer's own cloud, and Verint's do not say which products its
 * certifications cover: the pages claim neither.
 * No sales, wait-time or no-show figure, no price, nothing disparaging.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

require_once __DIR__ . '/security-claim.php';    // the one wording of the security point
require_once __DIR__ . '/alternatives.php';      // alt_labels()
require_once __DIR__ . '/signage-platforms.php'; // sigp_src(), sigp_md_src(), sigp_md_links(), sigp_llms_add()
require_once __DIR__ . '/queue-pages.php';       // the guides, and the Help Centre articles behind Personalisation Hub's side

const QALT_NO_CERT = 'Personalisation Hub holds no SOC 2 or ISO 27001 certification.';
/** The five rows, in this order on every page. */
const QALT_ROWS = array( 'Where shopper data sits and who controls it', 'How security is assured', 'What the queue is part of', 'How shoppers join and are updated', 'Hosting and set-up effort' );

/** Personalisation Hub's side, one cell for each of QALT_ROWS: [ text, qp_help() keys ]. */
function qalt_ph_cells() {
	return array(
		array( 'In your own AWS account and private VPC, in the AWS Region you choose at installation. The platform is not multi-tenant. Data is encrypted at rest with your own KMS keys, and you set how long queue and appointment records are kept (90 days by default). Personalisation Hub holds nothing about your stores, campaigns or customers.', array( 'security' ) ),
		array( 'It runs under your own AWS security controls. ' . QALT_NO_CERT . ' If you want a queue service that the vendor hosts and an independent auditor has certified, a specialist is the better choice.', array( 'security' ) ),
		array( 'One way to check in to a connected visit. The same platform runs the displays, the mobile store site and the staff tablet. A campaign can play when enough waiting visitors share a reason for visit. Staff see a visitor\'s recent interactions, and your own CDP or CRM data through the Visitor API.', array( 'about', 'campaigns', 'profile', 'visitor' ) ),
		array( 'They scan a QR code on a display or the staff tablet, or staff add them. An SMS link lets them track their place, and an SMS tells them when it is their turn. Queue updates go by SMS only. Appointment messages go by SMS and email.', array( 'display', 'tablet', 'manual', 'sms', 'pickup', 'messages' ) ),
		array( 'Not hosted by us. It runs in your own AWS account, so someone on your side looks after that account. Once it is installed, turning on the queue takes about 15 minutes, and SMS sending has to be approved in AWS.', array( 'security', 'prereq', 'enable', 'sender' ) ),
	);
}

/** The options by need: types of product, never a named one. The page's own vendor is the last row ("Staying with ..."). */
function qalt_options() {
	return array(
		array( 'name' => 'Personalisation Hub', 'layer' => 'A wait that is part of the store visit', 'what' => 'Virtual queue and appointments on the same platform as your displays, mobile store site and staff tablet, run in your own AWS account.', 'choose' => sec_claim( SEC_QUEUE ) . ' ' . sec_mirror() ),
		array( 'name' => 'A queue and appointment specialist', 'layer' => 'A queue service the vendor runs', 'what' => 'A product made for queues, waitlists and bookings.', 'choose' => 'A queue or a calendar is all you need, and you want the vendor to look after it.' ),
		array( 'name' => 'A queue system on your own servers', 'layer' => 'On-premises', 'what' => 'Queue software that your IT team installs and runs on your own servers.', 'choose' => 'Your systems have to stay on servers you own.' ),
		array( 'name' => 'A simple appointment scheduler', 'layer' => 'Bookings only', 'what' => 'An online calendar where customers pick a time.', 'choose' => 'You have one store, and walk-ins do not need a queue.' ),
	);
}

/**
 * The pages, keyed by slug. 'what' / 'choose': the vendor's own row. 'side': the vendor's cell for each of QALT_ROWS, as statements
 * [ sentence, [ label => URL ] ], each with a source. 'suits' / 'ph_suits': this page's own list lines.
 * Optional, each with a default that leaves the first three pages as they were: 'search' (the name in the H1 and links, when shoppers search for
 * another one), 'guide' (the guide that links the page), 'rows' (labels that replace some of QALT_ROWS), 'staying', 'first' and 'last' (the
 * reader's lines), 'answer_src'.
 */
function qalt_pages() {
	$w = 'https://waitwhile.com';
	$m = 'https://www.qminder.com';
	$q = 'https://www.qmatic.com';
	$b = 'https://www.booxi.com';
	$v = 'https://www.verint.com';
	$both = array( 2 => 'What the booking or queue is part of', 3 => 'How shoppers book, join and are updated' ); // for a product that takes bookings and queues
	return array(
		'qminder-alternatives'   => array(
			'name'     => 'Qminder',
			'meta'     => 'Qminder alternatives for retail, by need: who holds shopper data, how security is assured, what the queue is part of, and when Qminder is the better fit.',
			'answer'   => 'The best Qminder alternative depends on what the queue is for. If you want a queue service the vendor hosts, compare the queue specialists, and Qminder may already be enough. If shopper data should stay in your own AWS account, and the wait should be part of a connected store visit, choose Personalisation Hub.',
			'what'     => array( array( 'A queue management system with a page for retail.', array( 'Retail' => "$m/industries/retail/" ) ) ),
			'side'     => array(
				array( array( 'Qminder\'s list of subprocessors places its hosting and storage in the USA.', array( 'Subprocessors' => "$m/security/subprocessors/" ) ) ),
				array(
					array( 'Qminder says it is attested for SOC 2 Type II, has TX-RAMP Level 2 certification, and aligns with GDPR.', array( 'Security' => "$m/security/" ) ),
					array( 'Businesses subject to HIPAA can process health information in it if they sign Qminder\'s Business Associate Agreement.', array( 'Security' => "$m/security/" ) ),
					array( 'Enterprise admins get single sign-on through SAML 2.0, SCIM and audit logs.', array( 'Security' => "$m/security/" ) ),
				),
				array(
					array( 'A queue and appointment product. Its Waiting Room TV shows live queue updates.', array( 'Retail' => "$m/industries/retail/" ) ),
					array( 'Its retail page says customer data captured at self-check-in is shown again at the point of need.', array( 'Retail' => "$m/industries/retail/" ) ),
					array( 'It also has an API and an MCP product.', array( 'Retail' => "$m/industries/retail/" ) ),
				),
				array( array( 'Visitors can join the waitlist or book an appointment on a visitor website, and get updates by SMS.', array( 'Retail' => "$m/industries/retail/" ) ) ),
				array(
					array( 'Qminder describes itself as a hosted service that runs on its own web servers (AWS).', array( 'Pricing' => "$m/pricing/" ) )
				),
			),
			'suits'    => array( array( 'You need a supplier that is attested for SOC 2 Type II, or that has a Business Associate Agreement for HIPAA.', array( 'Security' => "$m/security/" ) ) ),
			'ph_suits' => array(),
			'target'   => 'virtual-queue-appointments-11',
		),
		'qmatic-alternatives'    => array(
			'name'     => 'Qmatic',
			'meta'     => 'Qmatic alternatives for retail, by need: who holds shopper data, how security is assured, what the queue is part of, and when Qmatic is the better fit.',
			'answer'   => 'The best Qmatic alternative depends on what the queue is for. If you want a queue product in the vendor\'s cloud or on your own infrastructure, Qmatic offers both and may already be enough. If you want the queue on the same platform as your displays and mobile store site, in your own AWS account, choose Personalisation Hub.',
			'what'     => array( array( 'Customer journey management, including virtual queuing and appointment booking.', array( 'Customer journey management' => "$q/solutions/customer-journey-management" ) ) ),
			'side'     => array(
				array( array( 'Qmatic offers a SaaS cloud solution and an on-premises product, Qmatic Orchestra.', array( 'Security' => "$q/security", 'Qmatic Orchestra' => "$q/products/orchestra/" ) ), array( 'Its Orchestra page says Qmatic Cloud Solution is set up, hosted and maintained by Qmatic, on AWS.', array( 'Qmatic Orchestra' => "$q/products/orchestra/" ) ) ),
				array(
					array( 'Qmatic says it has full compliance with ISO 27001, ISO 9001 and GDPR, and that data is encrypted at rest and in motion.', array( 'Security' => "$q/security" ) ),
					array( 'It has renewed its ISO 9001:2015 and ISO/IEC 27001:2022 certifications.', array( 'ISO certifications' => "$q/qmatic-insights/qmatic-achieves-renewed-iso-certifications" ) ),
				),
				array(
					array( 'Customer journey management, with virtual queuing and appointment booking.', array( 'Customer journey management' => "$q/solutions/customer-journey-management" ) ),
					array( 'Its retail page also lists a staff application, digital signage with information based on customers\' need and profile, and personalising the journey through customer identification.', array( 'Retail' => "$q/industries/retail/" ) ),
				),
				array( array( 'With Mobile Ticket, customers join a virtual queue by SMS, QR code or web link, and get real-time updates on their mobile devices.', array( 'Mobile Ticket' => "$q/products/mobile-ticket" ) ), array( 'Its retail page lists check-in at a kiosk or by smartphone, and automated SMS and emails that include queue alerts.', array( 'Retail' => "$q/industries/retail/" ) ) ),
				array( array( 'You can choose the SaaS cloud solution or Qmatic Orchestra, which is on-premises.', array( 'Security' => "$q/security", 'Qmatic Orchestra' => "$q/products/orchestra/" ) ) ),
			),
			'suits'    => array(
				array( 'You want to run the queue on your own infrastructure: Qmatic Orchestra is an on-premises product.', array( 'Qmatic Orchestra' => "$q/products/orchestra/" ) ),
				array( 'You want virtual queuing, digital signage and a staff application from one queue vendor: Qmatic\'s retail page lists all three.', array( 'Retail' => "$q/industries/retail/" ) ),
				array( 'You need a supplier that is certified to ISO 27001.', array( 'ISO certifications' => "$q/qmatic-insights/qmatic-achieves-renewed-iso-certifications" ) ),
			),
			'ph_suits' => array( 'You want the queue in your own AWS account, rather than in a vendor\'s cloud or as on-premises software.' ),
			'target'   => 'virtual-queue-appointments-12',
		),
		'waitwhile-alternatives' => array(
			'name'     => 'Waitwhile',
			'meta'     => 'Waitwhile alternatives for retail, by need: who holds shopper data, how security is assured, what the queue is part of, and when Waitwhile fits better.',
			'answer'   => 'The best Waitwhile alternative depends on what the wait is for. If you want a waitlist service the vendor hosts, compare the queue specialists, and Waitwhile may already be enough. If shopper data should stay in your own AWS account, and the wait should be part of a connected store visit, choose Personalisation Hub.',
			'what'     => array( array( 'A queue management system for retail that handles virtual queues and appointments.', array( 'Retail' => "$w/industries/retail/" ) ) ),
			'side'     => array(
				array( array( 'Waitwhile uses Google Cloud and Google Firebase to store and serve its data and services.', array( 'Security' => "$w/security/" ) ), array( 'It says customers can have their customer data removed or anonymised automatically, based on their own rules.', array( 'SOC 2 Type 2' => "$w/blog/waitwhile-soc-2-type-2-certification/" ) ) ),
				array(
					array( 'Waitwhile says it has renewed its SOC 2 Type 2 certification.', array( 'SOC 2 Type 2' => "$w/blog/waitwhile-soc-2-type-2-certification/" ) ),
					array( 'It says it is ISO/IEC 27001:2022 certified.', array( 'ISO 27001' => "$w/blog/waitwhile-iso-27001-certification/" ) ),
					array( 'It offers single sign-on through SAML 2.0 and keeps audit logs.', array( 'Security' => "$w/security/" ) ),
					array( 'It says it is not subject to PCI obligations, and that Stripe processes payments.', array( 'Security' => "$w/security/" ) ),
				),
				array(
					array( 'A queue and appointment product. CRM integrations can identify known customers, and it also connects to POS systems.', array( 'Retail' => "$w/industries/retail/" ) ),
					array( 'It can show your waitlist live on a screen.', array( 'Pricing' => "$w/pricing/" ) ),
				),
				array( array( 'Shoppers check in by text or QR code. Messages can go by SMS, email, push or web chat.', array( 'Retail' => "$w/industries/retail/" ) ) ),
				array( array( 'It runs on Google Cloud and Google Firebase.', array( 'Security' => "$w/security/" ) ) ),
			),
			'suits'    => array(
				array( 'You need a supplier with SOC 2 Type 2.', array( 'SOC 2 Type 2' => "$w/blog/waitwhile-soc-2-type-2-certification/" ) ),
				array( 'You want to message waiting shoppers by email, push or web chat as well as SMS.', array( 'Retail' => "$w/industries/retail/" ) ),
			),
			'ph_suits' => array(),
			'target'   => 'virtual-queue-appointments-13',
		),
		'booxi-alternatives'     => array(
			'name'     => 'Booxi',
			'guide'    => QP_APPT_GUIDE,
			'meta'     => 'Booxi alternatives for retail, by need: who holds booking data, how security is assured, what the booking is part of, and when Booxi is the better fit.',
			'answer'   => 'The best Booxi alternative depends on what the booking is for. If you want appointments, walk-in queues and events in one hosted service, Booxi may already be enough. If booking records should stay in your own AWS account, and the appointment should be part of a connected store visit, choose Personalisation Hub.',
			'answer_src' => array( 'Pricing' => "$b/pricing" ),
			'rows'     => $both,
			'staying'  => 'It already does the job, and you do not need bookings to run in your own AWS account.',
			'what'     => array( array( 'Retail software for appointments, queue management and events.', array( 'Pricing' => "$b/pricing" ) ) ),
			'side'     => array(
				array(
					array( 'Booxi\'s security page says data can be stored and processed in the EU or the US.', array( 'Security and compliance' => "$b/solution/security-compliance" ) ),
					array( 'It lists automatic anonymisation of personal data, based on retention rules, and consent management.', array( 'Security and compliance' => "$b/solution/security-compliance" ) ),
				),
				array(
					array( 'Under compliance, Booxi\'s security page names GDPR, CCPA and FedRAMP.', array( 'Security and compliance' => "$b/solution/security-compliance" ) ),
					array( 'It lists regular third-party penetration tests, and 99.5% uptime with a guaranteed SLA.', array( 'Security and compliance' => "$b/solution/security-compliance" ) ),
					array( 'Access is protected with single sign-on, SAML 2.0 and multi-factor authentication, and roles can be set by store, country or team.', array( 'Security and compliance' => "$b/solution/security-compliance" ) ),
				),
				array(
					array( 'Appointments, walk-ins and events in one platform, with a staff mobile app.', array( 'Queue management' => "$b/solution/queue-management-solution" ) ),
					array( 'Customers give their reason for visiting when they join the queue, and the store associate sees it when their turn comes.', array( 'Queue management' => "$b/solution/queue-management-solution" ) ),
					array( 'It syncs with Salesforce, Shopify and other tools through webhooks and an API.', array( 'Queue management' => "$b/solution/queue-management-solution" ) ),
				),
				array(
					array( 'Customers book from the retailer\'s website, Google or a mobile app, and get email and SMS reminders.', array( 'Appointment scheduling' => "$b/solution/appointment-scheduling" ) ),
					array( 'Walk-ins can check in with a QR code in the store or the online booking widget, follow their place from a mobile device, and get an alert when their turn is near.', array( 'Queue management' => "$b/solution/queue-management-solution" ) ),
				),
				array(
					array( 'Booxi says data is hosted in the USA or Europe, and that it is built for retail networks of 10 stores and up.', array( 'Pricing' => "$b/pricing" ) ),
					array( 'It says a pilot can start in a few days, and that a larger rollout depends on your pace but can take under a month.', array( 'Appointment scheduling' => "$b/solution/appointment-scheduling" ) ),
				),
			),
			'first'    => array(),
			'suits'    => array(
				array( 'You want appointments, walk-ins and events in one platform.', array( 'Queue management' => "$b/solution/queue-management-solution" ) ),
				array( 'You want a hosted service with a guaranteed uptime SLA, and data kept in the EU or the US.', array( 'Security and compliance' => "$b/solution/security-compliance" ) ),
				array( 'You want the vendor to arrange outside security testing: Booxi lists regular third-party penetration tests.', array( 'Security and compliance' => "$b/solution/security-compliance" ) ),
			),
			'last'     => array( sec_vendor_suits() ), // no line about a certified service: Booxi's pages name no SOC 2 or ISO 27001
			'ph_suits' => array( 'You want booking records in your own AWS account, rather than hosted by the booking vendor.' ),
			'target'   => 'virtual-queue-appointments-16',
		),
		'qudini-alternatives'    => array(
			'name'     => 'Verint (Qudini)',
			'search'   => 'Qudini',
			'meta'     => 'Qudini alternatives for retail, by need: what Verint says about security, what the queue or booking is part of, and when Verint is the better choice.',
			'answer'   => 'The best alternative to Verint (Qudini) depends on what the queue or booking is for. If you want bookings, queues and staff scheduling from one vendor, it may already be enough. If shopper data should stay in your own AWS account, and the wait should be part of a connected store visit, choose Personalisation Hub.',
			'answer_src' => array( 'Appointments and queuing' => "$v/appointment-booking-and-queuing/", 'Queue management' => "$v/appointment-booking-and-queuing/queue-management/" ),
			'rows'     => $both,
			'staying'  => 'It already does the job, and you do not need bookings or the queue to run in your own AWS account.',
			'what'     => array(
				array( 'Verint Appointment Booking and Verint Queue Management.', array( 'Appointments and queuing' => "$v/appointment-booking-and-queuing/" ) ),
				array( 'Verint says they were called Qudini Appointment Booking and Walk-in Virtual Queuing before it acquired them.', array( 'Case study disclaimer' => "$v/case-studies/leading-travel-agency-drives-sales-by-improving-cx-with-vacation-consultation-appointments/" ) ),
			),
			'side'     => array(
				array( array( 'Verint\'s page for this product does not say where shopper data is stored.', array( 'Appointments and queuing' => "$v/appointment-booking-and-queuing/" ) ) ),
				array(
					array( 'Verint says its cybersecurity programme includes certifications or conformance for applicable products and services, including SOC 2, PCI-DSS, ISO 27001 and HIPAA.', array( 'Information security' => "$v/our-company/corporate-responsibility/information-security/" ) ),
					array( 'That page does not name the products, so ask Verint which ones cover this product.', array( 'Information security' => "$v/our-company/corporate-responsibility/information-security/" ) ),
				),
				array(
					array( 'Connected products for appointment booking, queue management and event management, which Verint says join digital and physical channels into one customer journey.', array( 'Appointments and queuing' => "$v/appointment-booking-and-queuing/" ) ),
					array( 'They integrate with Verint Workforce Management for staff availability, and staff can capture the reason for a visit and see who is waiting for what service.', array( 'Queue management' => "$v/appointment-booking-and-queuing/queue-management/" ) ),
				),
				array(
					array( 'Customers can book by web, mobile, in-store kiosk or virtual assistant, and get reminders by SMS and email.', array( 'Appointment booking' => "$v/appointment-booking-and-queuing/appointment-booking/" ) ),
					array( 'Walk-ins join through a host, a kiosk or tablet, a QR code or an SMS link, and are told their place in line and estimated wait.', array( 'Queue management' => "$v/appointment-booking-and-queuing/queue-management/" ) ),
				),
				array( array( 'Verint describes its appointment booking as an enterprise-grade, cloud-based solution.', array( 'Appointment booking' => "$v/appointment-booking-and-queuing/appointment-booking/" ) ) ),
			),
			'first'    => array(),
			'suits'    => array(
				array( 'You want bookings, queues, events and staff scheduling from one vendor.', array( 'Appointments and queuing' => "$v/appointment-booking-and-queuing/", 'Queue management' => "$v/appointment-booking-and-queuing/queue-management/" ) ),
				array( 'You want a cloud-based booking service, and do not want to look after an AWS account for it.', array( 'Appointment booking' => "$v/appointment-booking-and-queuing/appointment-booking/" ) ),
			),
			'last'     => array( 'You need the supplier to hold the security certification, and Verint confirms that one covers this product. ' . QALT_NO_CERT, sec_vendor_suits() ),
			'ph_suits' => array(),
			'target'   => 'virtual-queue-appointments-17',
		),
	);
}

/** "When <vendor> is the better choice": the lines about the reader and Personalisation Hub, before and after the vendor's own. */
function qalt_reader_lines() {
	return array(
		array( 'You want a queue and nothing else. Personalisation Hub\'s queue is one part of a wider platform.' ),
		array( 'You want an independently certified service. ' . QALT_NO_CERT, sec_vendor_suits() ),
	);
}

/** "When Personalisation Hub suits better": the security point first, the same lines on every page. */
function qalt_ph_suits() {
	return array(
		sec_suits( SEC_QUEUE ),
		'You want the queue, appointments, displays, mobile store site and staff tablet on one platform.',
		'You want the campaigns on your displays to respond to why people are waiting.',
		'You want staff to see a visitor\'s recent interactions and your own customer data when they pick them up.',
	);
}

/** The page's five row labels: QALT_ROWS, with its own words for some of them. */
function qalt_rows( $slug ) {
	return array_replace( QALT_ROWS, qalt_pages()[ $slug ]['rows'] ?? array() );
}

/** The guide that links the page. */
function qalt_guide( $slug ) {
	return qalt_pages()[ $slug ]['guide'] ?? QP_QUEUE_GUIDE;
}

/** Statements as one text with their sources: [ 'text' => ..., 'src' => [[label, url], ...] ], each address once. */
function qalt_cell( $statements ) {
	$src = array();
	foreach ( $statements as $s ) {
		foreach ( sigp_src( $s[1] ) as $l ) {
			$src[ $l['url'] ] = $l;
		}
	}
	return array( 'text' => implode( ' ', array_column( $statements, 0 ) ), 'src' => array_values( $src ) );
}

/** One page's text with its derived parts, in the shape tools/signage-platform-pages.mjs builds a page from. */
function qalt_get( $slug ) {
	$p = qalt_pages()[ $slug ] ?? null;
	if ( null === $p ) {
		return null;
	}
	$name  = $p['name'];
	$find  = $p['search'] ?? $name;
	$plain = function ( $t ) { return array( 'text' => $t, 'src' => array() ); };
	$types = qalt_options();
	if ( QP_APPT_GUIDE === qalt_guide( $slug ) ) { // a booking-first vendor: the scheduler straight after Personalisation Hub
		array_splice( $types, 1, 0, array_splice( $types, 3, 1 ) );
	}
	$rows  = array_map( function ( $o ) { return array( 'option' => $o['name'], 'src' => array(), 'path' => null ) + $o; }, $types );
	$own   = qalt_cell( $p['what'] );
	$rows[] = array( 'option' => 'Staying with ' . $name, 'name' => $name, 'layer' => 'The product you are comparing', 'what' => $own['text'], 'choose' => $p['staying'] ?? 'It already does the job, and you do not need the queue to run in your own AWS account.', 'src' => $own['src'], 'path' => null );
	$head   = array();
	foreach ( qalt_rows( $slug ) as $i => $topic ) {
		$head[] = array( 'topic' => $topic, 'cells' => array( qalt_cell( $p['side'][ $i ] ), $plain( qalt_ph_cells()[ $i ][0] ) ) );
	}
	list( $first, $last ) = qalt_reader_lines();
	$first  = $p['first'] ?? $first;
	$last   = $p['last'] ?? $last;
	$guides = array(
		QP_QUEUE_GUIDE => array( 'Best retail queue management software', '/' . QP_QUEUE_GUIDE . '/' ),
		QP_APPT_GUIDE  => array( 'Best retail appointment scheduling software', '/' . QP_APPT_GUIDE . '/' ),
	);
	$features = array( array( 'Virtual queue management', '/retail-queue-management/' ), array( 'Appointment bookings', '/retail-appointment-bookings/' ) );
	if ( QP_APPT_GUIDE === qalt_guide( $slug ) ) { // a booking-first vendor: appointments first
		$guides   = array_reverse( $guides );
		$features = array_reverse( $features );
	}
	return array(
		'slug'     => $slug,
		'path'     => "/$slug/",
		'url'      => SIGP_SITE . "/$slug/",
		'label'    => "$find alternatives",
		'h1'       => "$find alternatives for retail",
		'title'    => "$find Alternatives for Retail Stores | Personalisation Hub",
		'meta'     => $p['meta'],
		'answer'   => $p['answer'],
		'note'     => "Apart from Personalisation Hub and $name, the options are types of product, not named ones. Facts about $name come from the page linked in its row.",
		'cta'      => alt_labels()['cta'],
		'tables'   => array( array( 'h2' => "$find alternatives by need", 'rows' => $rows ) ),
		'head'     => array( 'h2' => "$name and Personalisation Hub side by side", 'cols' => array( $name, 'Personalisation Hub' ), 'rows' => $head, 'note' => "Facts about $name come from the pages linked in each row." ),
		'sections' => array(
			array( 'h2' => "When $name is the better choice", 'items' => array_merge( array_map( $plain, $first ), array_map( function ( $s ) { return qalt_cell( array( $s ) ); }, $p['suits'] ), array_map( $plain, $last ) ) ),
			array( 'h2' => alt_labels()['ph_h2'], 'items' => array_map( $plain, array_merge( qalt_ph_suits(), $p['ph_suits'] ) ) ),
		),
		'also'     => array(), // no page here links another vendor's page
		'more'     => array_merge( array_values( $guides ), $features, array( array( 'Where is my data stored and how is the platform secured?', '/support-centre/' . qp_help()['security'][0] ) ) ),
	);
}

/** The column heads of the options table: "Layer" is a signage word. */
function qalt_labels() {
	return array( 'cols' => array( 'Need', 'What it is', 'Choose it when' ) ) + alt_labels();
}

/**
 * Every statement about the vendor that a fact check in another run must pass before a page is published, in the shape of sigp_verify():
 * one sentence and the pages that say it. The opening answer goes with the page that supports what it says of the vendor.
 */
function qalt_claims() {
	$out = array();
	foreach ( qalt_pages() as $slug => $p ) {
		$add = function ( $id, $what, $s ) use ( &$out, $p, $slug ) {
			$out[] = array( 'vendor' => "$slug:$id", 'name' => $p['name'] . ', ' . $what, 'statement' => $s[0], 'layer' => '', 'choose' => '', 'lines' => array(), 'urls' => array_values( $s[1] ) );
		};
		foreach ( $p['what'] as $i => $s ) {
			$add( "what:$i", 'what it is', $s );
		}
		foreach ( $p['side'] as $r => $cell ) {
			foreach ( $cell as $i => $s ) {
				$add( "side:$r:$i", qalt_rows( $slug )[ $r ], $s );
			}
		}
		foreach ( $p['suits'] as $i => $s ) {
			$add( "suits:$i", 'when it is the better choice', $s );
		}
		$add( 'answer', 'the opening answer', array( $p['answer'], $p['answer_src'] ?? ( 'qmatic-alternatives' === $slug ? $p['side'][0][0][1] : end( $p['side'] )[0][1] ) ) );
	}
	return $out;
}

/* ------------------------------------------------------------------ Markdown twin, the guide's links and llms.txt */

/** The twin (?format=md), in page order. $faq: [[question, answer markdown], ...], the published entries; $updated "j F Y". */
function qalt_twin( $slug, $updated = '', $faq = array() ) {
	$c    = qalt_get( $slug );
	$cell = function ( $x ) { return cmp_md_cell( $x['text'] ) . ( $x['src'] ? sigp_md_src( $x['src'] ) . '.' : '' ); };
	$md   = '# ' . $c['h1'] . "\n\n> " . $c['meta'] . "\n\nSource: " . $c['url'] . "\n\n" . $c['answer'] . "\n\n";
	$md  .= '' !== trim( (string) $updated ) ? 'Last updated: ' . trim( (string) $updated ) . "\n\n" : '';
	$md  .= '[' . $c['cta'][0] . '](' . $c['cta'][1] . ")\n\n";
	foreach ( $c['tables'] as $t ) {
		$md .= '## ' . $t['h2'] . "\n\n| Option | " . implode( ' | ', qalt_labels()['cols'] ) . " |\n| --- | --- | --- | --- |\n";
		foreach ( $t['rows'] as $r ) {
			$md .= '| **' . cmp_md_cell( $r['option'] ) . '** | ' . $r['layer'] . ' | ' . $cell( array( 'text' => $r['what'], 'src' => $r['src'] ) ) . ' | ' . cmp_md_cell( $r['choose'] ) . " |\n";
		}
		$md .= "\n" . $c['note'] . "\n\n";
	}
	$h   = $c['head'];
	$md .= '## ' . $h['h2'] . "\n\n| | " . implode( ' | ', $h['cols'] ) . " |\n| --- | --- | --- |\n";
	foreach ( $h['rows'] as $r ) {
		$md .= '| **' . $r['topic'] . '** | ' . implode( ' | ', array_map( $cell, $r['cells'] ) ) . " |\n";
	}
	$md .= "\n" . $h['note'] . "\n\n";
	foreach ( $c['sections'] as $s ) {
		$md .= '## ' . $s['h2'] . "\n\n";
		foreach ( $s['items'] as $i ) {
			$md .= '- ' . $i['text'] . ( $i['src'] ? sigp_md_src( $i['src'] ) . '.' : '' ) . "\n";
		}
		$md .= "\n";
	}
	if ( $faq ) {
		$md .= "## Questions\n\n";
		foreach ( $faq as $qa ) {
			$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
		}
	}
	return $md . 'Read more: ' . sigp_md_links( $c['more'] ) . "\n\nTry it: [" . $c['cta'][0] . '](' . $c['cta'][1] . ")\n";
}

/** What a guide's "Read more" line gains: [label, path] for each live page that guide links. The only links to these pages on the site. */
function qalt_guide_links( $live, $guide = QP_QUEUE_GUIDE ) {
	$out = array();
	foreach ( array_keys( qalt_pages() ) as $slug ) {
		if ( qalt_guide( $slug ) === $guide && in_array( $slug, (array) $live, true ) ) {
			$out[] = array( qalt_get( $slug )['label'], "/$slug/" );
		}
	}
	return $out;
}

function qalt_llms_filter( $text, $live ) {
	return sigp_llms_add( $text, array_map( __NAMESPACE__ . '\\qalt_get', array_values( array_intersect( array_keys( qalt_pages() ), (array) $live ) ) ) );
}

/* ------------------------------------------------------------------ WordPress glue (cmp_page() decides what is live) */

function qalt_live_slugs() {
	return array_values( array_filter( array_keys( qalt_pages() ), __NAMESPACE__ . '\\cmp_live' ) );
}

/** A live page's twin, with its published questions once it has any. */
function qalt_live_twin( $slug ) {
	$p   = cmp_page( $slug );
	$faq = $p && function_exists( __NAMESPACE__ . '\\faq_entries_page_moved' ) && faq_entries_page_moved( (int) $p->ID ) ? faq_entries_qa_md( (int) $p->ID ) : array();
	return qalt_twin( $slug, cmp_updated( $slug ), $faq );
}

function qalt_current_slug() {
	foreach ( array_keys( qalt_pages() ) as $slug ) {
		if ( cmp_is_page( $slug ) ) {
			return $slug;
		}
	}
	return null;
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_CMP_TEST' ) && ! function_exists( __NAMESPACE__ . '\\qalt_hooked' ) ) {
	function qalt_hooked() {
		return true;
	}
	add_action( 'wp_head', function () {
		$slug = qalt_current_slug();
		if ( null !== $slug ) {
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( SIGP_SITE . '/' . $slug . '/?format=md' ) . '">' . "\n";
		}
	}, 21 );
	add_filter( 'ph_llms_txt', function ( $text ) {
		return qalt_llms_filter( $text, qalt_live_slugs() );
	}, 34 ); // after queue-pages.php (33)
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		foreach ( qalt_live_slugs() as $slug ) {
			$c     = qalt_get( $slug );
			$pages = array_merge( (array) $pages, array( array( 'title' => $c['h1'], 'url' => $c['url'], 'summary' => $c['meta'], 'md' => qalt_live_twin( $slug ) ) ) );
		}
		return $pages;
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		return array_values( array_unique( array_merge( (array) $paths, array_map( function ( $s ) { return '/' . $s . '/'; }, qalt_live_slugs() ) ) ) );
	} );
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		$slug = qalt_current_slug();
		if ( null === $slug ) {
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . SIGP_SITE . '/' . $slug . '/>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo qalt_live_twin( $slug ); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
}
