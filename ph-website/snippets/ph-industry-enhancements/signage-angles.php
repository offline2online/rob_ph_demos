<?php
/**
 * Digital signage angle pages: the signage searches that plain signage tools cannot answer well (24 Dec 2026, ticket 3Ik60BYnBoph6BMBAjpJ).
 * See ph-website/README.md -> "Digital signage angle pages: loyalty and POS data, self-hosted, and ad sales".
 *
 *   /digital-signage-loyalty-pos-data/   what loyalty data and POS data each do on a screen (visibility question 12)
 *   /self-hosted-digital-signage/        self-hosted signage for retail chains (visibility question 14)
 *   /industries/retail-media/            the band #ph-rm-signage: signage software that sells advertising (visibility question 11). That page
 *                                        already answered this search, so it is improved and there is no page of its own.
 * Question 05 (personalised signage) stays with /digital-signage/, the page that ranks for it (signage-answers.php).
 *
 * The visible pages, the band and the lines that link to them are ELEMENTOR content built from this text by tools/signage-angle-pages.mjs.
 * This file never writes a post and prints nothing visible: once a page is published (cmp_page()) it adds its ?format=md twin, its /llms.txt
 * line, its PH Agent Endpoint page and its robots.txt allow line; once an industry page carries a line or the band, its twin does too.
 * Before that every hook is a no-op, so this file can deploy ahead of the pages.
 *
 * Questions live in the PH Agent Console's Answer Engine only (data/signage-angle-questions.json is the previews' copy).
 *
 * Sourcing (binding, from the ticket): every row and item names its Help Centre articles (siga_help() keys), or 'page:<path>' for one of our
 * own published pages. siga_proof() lists the sentences they rest on; tests/signage-angles.test.php fails when an article stops saying one.
 * No other vendor is named, no incident is cited, and the security wording is security-claim.php's.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

require_once __DIR__ . '/security-claim.php'; // the one wording of the security point

const SIGA_SITE    = 'https://personalisationhub.com';
const SIGA_LOYALTY = 'digital-signage-loyalty-pos-data';
const SIGA_SELF    = 'self-hosted-digital-signage';
/** CSS ids: the line of links on another page, and the band on /industries/retail-media/. */
const SIGA_LINE_ID = 'ph-siga-more';
const SIGA_BAND_ID = 'ph-rm-signage';

/** Help Centre articles the statements rest on, read on 24 December 2026: key => [ path under /support-centre/, title, article id ]. */
function siga_help() {
	return array(
		'about'     => array( 'getting-started/about-personalisation-hub/', 'About Personalisation Hub', 'faq-art-51000290830' ),
		'industry'  => array( 'getting-started/benefits-by-industry/', 'Benefits by industry', 'faq-art-benefits-by-industry' ),
		'uses'      => array( 'getting-started/use-cases-supported-by-personalisation-hub/', 'Use cases supported by Personalisation Hub', 'faq-art-51000495815' ),
		'security'  => array( 'getting-started/where-is-my-data-stored-and-how-is-the-platform-secured/', 'Where is my data stored and how is the platform secured?', 'faq-art-security-and-data' ),
		'trial'     => array( 'getting-started/is-there-a-free-trial/', 'Is there a free trial?', 'faq-art-free-trial' ),
		'support'   => array( 'getting-started/how-do-i-get-support/', 'How do I get support?', 'faq-art-get-support' ),
		'checklist' => array( 'getting-started/pre-installation-checklist/', 'Pre-installation checklist', 'faq-art-51000290582' ),
		'install'   => array( 'platform-installation/install-personalisation-hub-from-aws-marketplace/', 'Install Personalisation Hub from AWS Marketplace', 'faq-art-faq-install-overview' ),
		'prereq'    => array( 'platform-installation/aws-deployment-prerequisites/', 'AWS deployment: prerequisites', 'faq-art-51000496157' ),
		'aws'       => array( 'platform-installation/aws-deployment-resources-provisioned/', 'AWS deployment: resources provisioned', 'faq-art-51000496164' ),
		'lifecycle' => array( 'platform-installation/aws-deployment-lifecycle-management/', 'AWS deployment: lifecycle management', 'faq-art-51000496197' ),
		'ip'        => array( 'platform-installation/step-7-restrict-platform-access-by-ip-address/', 'Step 7: Restrict platform access by IP address', 'faq-art-51000463209' ),
		'saml'      => array( 'company-set-up-and-users/integrate-single-sign-on-saml-for-store-staff/', 'Integrate single sign-on (SAML) for store staff', 'faq-art-51000359801' ),
		'stores'    => array( 'stores-and-retail-data/add-a-store/', 'Add a store', 'faq-art-add-a-store' ),
		'segments'  => array( 'launching-campaigns/localise-campaigns-with-store-segments/', 'Localise campaigns with store segments', 'faq-art-51000360858' ),
		'target'    => array( 'launching-campaigns/target-a-campaign/', 'Target a campaign', 'faq-art-51000500901' ),
		'insights'  => array( 'launching-campaigns/review-campaign-performance-in-insights-analytics/', 'Review campaign performance in Insights / Analytics', 'faq-art-campaign-insights' ),
		'trigger'   => array( 'personalisation-and-ai/trigger-campaigns-from-customer-or-decisioning-data/', 'Trigger campaigns from customer or decisioning data', 'faq-art-51000361014' ),
		'visitor'   => array( 'personalisation-and-ai/use-customer-and-decisioning-data-to-personalise-the-store-visit/', 'Use customer and decisioning data to personalise the store visit', 'faq-art-51000361015' ),
		'api'       => array( 'personalisation-and-ai/connect-your-mobile-app-or-third-party-system-to-the-visitor-api/', 'Connect your mobile app or third-party system to the Visitor API', 'faq-art-51000361042' ),
		'triggered' => array( 'personalisation-and-ai/what-are-triggered-campaigns/', 'What are triggered campaigns?', 'faq-art-51000359022' ),
	);
}

/** The Help Centre sentences the pages rest on (siga_help() key => plain text). The test fails when an article no longer says one. */
function siga_proof() {
	return array(
		'visitor'   => array( 'The platform does not hold your customer data.', 'looks the visitor up by an identifier the platform has captured', 'usually a hashed email address or hashed mobile number from a queue join, a QR Control scan or an appointment', 'age, gender, product type, plan type, plan value, purchase history, platform data and visitor segments', 'A matching triggered campaign plays on the display named in the feed, or on every display in the store.', 'The display plays the offer that matches their profile' ),
		'trigger'   => array( 'each campaign\'s targeting rules decide which campaign plays', 'product holdings, purchase history or purchase intent', 'provides an API to retrieve data for a store visitor' ),
		'triggered' => array( 'when the platform clears the interaction data so the display returns to its rotation' ),
		'insights'  => array( 'If you feed transaction data into the platform, performance can also be associated with revenue and transactions', '1 row per line item' ),
		'industry'  => array( 'compared with sales in the same store and hour', 'stops playing automatically when real-time stock runs out', 'Each store\'s current temperature switches cold drinks' ),
		'segments'  => array( 'a metro, regional or airport location', 'campaigns respond to each store\'s current temperature and real-time stock levels' ),
		'security'  => array( 'not a multi-tenant SaaS service', 'there is no shared database', 'up to 400 records', 'every IP address has access', 'nothing is pushed into your account automatically', 'in a single Availability Zone in the initial deployment', 'place the instance behind a CDN' ),
		'install'   => array( 'a little over an hour, of which roughly 7 minutes is hands-on', 'within 3 days of installation finishing', 'Add 2 CNAME records' ),
		'checklist' => array( 'Items marked Permanent cannot be changed after installation.', 'The Region the stack is created in. Permanent.', 'for example ph.yourdomain.com. Permanent.' ),
		'prereq'    => array( 'needs no AWS expertise', 'Ongoing operation assumes the following baseline knowledge.' ),
		'lifecycle' => array( 'Billed separately by AWS; not included in the licence fee', 'Automated backups on by default', 'Point-in-time restore', 'Backup policy is yours to set', 'keeps the environment scaled down over weekends', 'Service status is visible in the AWS Console' ),
		'ip'        => array( 'Up to 400 records can be defined.' ),
		'stores'    => array( 'You search Google Places for your brand', 'give it a unique store code' ),
		'support'   => array( 'Response and resolution targets by severity' ),
		'about'     => array( 'The player is a progressive web app (PWA) that runs on any digital signage hardware' ),
	);
}

/**
 * The two pages. 'answer': 40 to 60 words, the question as buyers type it. 'check': "What to check". 'table': cols, rows (first cell the row
 * heading) and row_src. 'sections': h2, 'list' (ul, ol or p), items as [ text, sources ]. 'src': the answer's sources. 'help': the articles
 * linked at the end. 'more': our own pages linked at the end, label => path. 'image': from the Media Library, a screen with content on it.
 */
function siga_pages() {
	$cost = 'USD 99 per display per month, on top of the Base Platform Licence of USD 5,000 per instance per month, after a 30-day free trial.';
	$sell = '/industries/retail-media/#' . SIGA_BAND_ID;
	return array(
		SIGA_LOYALTY => array(
			'label'    => 'Digital signage that uses loyalty and POS data',
			'target'   => 'retail-digital-signage-12',
			'h1'       => 'Digital signage that uses loyalty and POS data',
			'title'    => 'Loyalty and POS Data Digital Signage | Personalisation Hub',
			'meta'     => 'Digital signage that changes content using loyalty and POS data: what each kind of data does on the screen, what to check, and what your systems send.',
			'answer'   => 'Digital signage can use loyalty data to change what a screen plays, and POS data to show what sold. With Personalisation Hub, a member checks in and the screen plays the offer that fits their profile or purchase history. Your sales data is then compared with what played, in the same store and hour.',
			'src'      => array( 'visitor', 'trigger', 'industry', 'insights' ),
			'image'    => array( 'id' => 10153, 'url' => SIGA_SITE . '/wp-content/uploads/2026/11/ph-blog-hero-measuring-in-store-retail-media-v2.jpg', 'alt' => 'A shopper pays with a phone at a supermarket checkout, under a screen that shows a fresh produce offer' ),
			'check'    => array(
				'Does POS data change the screen on the spot, or measure what a campaign sold?',
				'How does a loyalty member check in, so that the screen knows who is there?',
				'Can purchase history choose the offer, or only age and gender?',
				'What plays when nobody has checked in?',
				'How soon is a member\'s data cleared from a screen that other people can see?',
			),
			'table'    => array(
				'h2'      => 'What each kind of data does',
				'cols'    => array( 'Data', 'When it acts', 'What happens in Personalisation Hub' ),
				'rows'    => array(
					array( 'Loyalty profile', 'When a member checks in', 'The screen plays the campaign that matches the profile, such as age, plan type or customer segment.' ),
					array( 'Purchase history', 'When a member checks in', 'Your customer data platform sends it with the profile, so a campaign rule can use what the member has bought before.' ),
					array( 'POS transactions', 'After the sale', 'Sales lines are compared with what played in the same store and hour. A sale does not switch a screen by itself.' ),
					array( 'Stock', 'Live', 'A product campaign stops playing in a store when that store\'s stock runs out.' ),
					array( 'No customer data', 'At any time', 'The screen follows the store, its opening hours and its temperature, or a shopper scans the QR code and chooses what to play.' ),
				),
				'row_src' => array( array( 'visitor', 'trigger' ), array( 'visitor', 'trigger' ), array( 'industry', 'insights' ), array( 'industry', 'segments' ), array( 'segments', 'triggered' ) ),
			),
			'sections' => array(
				array( 'h2' => 'How loyalty data reaches the screen', 'list' => 'ol', 'items' => array(
					array( 'The member checks in: they join the queue, arrive for an appointment or scan the QR code on a screen. That gives an identifier, usually a hashed email address or mobile number.', array( 'visitor' ) ),
					array( 'Your customer data platform looks the member up and sends what it knows to the Visitor API: their segment, the products they hold or what they have bought.', array( 'visitor', 'api' ) ),
					array( 'Each campaign\'s targeting rules are checked against that data. The one that matches plays on the screen where the member is, or on every screen in the store.', array( 'visitor', 'trigger' ) ),
					array( 'The member\'s data is cleared from the screen after a period you set, and the screen goes back to its usual campaigns.', array( 'triggered' ) ),
				) ),
				array( 'h2' => 'How POS data is used', 'list' => 'ul', 'items' => array(
					array( 'You feed transaction data from your stores into the platform. The Transactions report holds one row for each item sold.', array( 'insights' ) ),
					array( 'What played is compared with what sold in the same store and hour, so a campaign is judged on sales as well as plays.', array( 'industry', 'insights' ) ),
					array( 'What a member bought earlier can still choose an offer. It arrives with their profile when they check in, not from the till.', array( 'visitor' ) ),
				) ),
				array( 'h2' => 'When it suits you', 'list' => 'ul', 'items' => array(
					array( 'You have a customer data platform or a loyalty system that can look a member up through an API.', array( 'trigger' ) ),
					array( 'Members have a reason to check in, such as a queue, an appointment or an offer.', array( 'visitor' ) ),
					array( 'You can start without either. Screens can already change by store, time of day, weather and stock, with no loyalty data at all.', array( 'segments', 'industry' ) ),
					array( 'If every screen should play the same schedule, a plain digital signage CMS is enough.', array( 'page:/fusion-signage-alternative/' ) ),
				) ),
				array( 'h2' => 'Where the loyalty and POS data stays', 'list' => 'p', 'items' => array(
					array( 'The platform runs in your own AWS account, and Personalisation Hub itself holds none of your store, campaign or customer data.', array( 'security', 'visitor' ) ),
					array( sec_claim() . ' ' . sec_mirror(), array( 'security' ) ),
				) ),
			),
			'help'     => array( 'trigger', 'visitor', 'api', 'triggered', 'insights' ),
			'more'     => array( 'Self-hosted digital signage for retail chains' => '/' . SIGA_SELF . '/', 'Digital signage software that sells advertising to brands' => $sell, 'Digital signage with Personalisation Hub' => '/digital-signage/', 'Omnichannel personalisation' => '/personalisation/' ),
		),
		SIGA_SELF    => array(
			'label'    => 'Self-hosted digital signage for retail chains',
			'target'   => 'retail-digital-signage-14',
			'h1'       => 'Self-hosted digital signage for retail chains',
			'title'    => 'Self-Hosted Digital Signage for Retail | Personalisation Hub',
			'meta'     => 'Self-hosted digital signage software for retail chains: what runs in your own AWS account, what your team takes on, and when vendor-hosted suits better.',
			'answer'   => 'Self-hosted digital signage software runs in an account or on servers the retail chain controls, not on the vendor\'s platform. Personalisation Hub runs in your own AWS account and private VPC, on the screens you already have. You decide who reaches it and when it is updated. In return, your team looks after the updates, backups and AWS bill.',
			'src'      => array( 'security', 'about', 'ip', 'lifecycle' ),
			'image'    => array( 'id' => 10074, 'url' => SIGA_SITE . '/wp-content/uploads/2026/11/ph-blog-hero-digital-signage-after-the-playlist.jpg', 'alt' => 'Shoppers walk past two screens at a store entrance, each showing a landscape campaign' ),
			'check'    => array(
				'Whose cloud account does it run in: yours or the vendor\'s?',
				'Which parts can be reached from the internet, and who restricts access?',
				'Who installs updates, and who decides when?',
				'Who looks after backups, monitoring and the cloud bill?',
				'Does it run on the screens and players already in your stores?',
			),
			'table'    => array(
				'h2'      => 'What self-hosting involves',
				'cols'    => array( 'Part', 'What you get', 'What your team does' ),
				'rows'    => array(
					array( SEC_ROW, sec_cell( 'your' ), 'Choose the AWS Region and the platform domain. Neither can be changed later.' ),
					array( 'Installation', 'A guided install from AWS Marketplace that takes a little over an hour, about 7 minutes of it hands-on.', 'Agree the set-up decisions with IT first, and add two DNS records within 3 days.' ),
					array( 'Access', 'An allow list of up to 400 address ranges, or your own CDN in front of the platform.', 'Add your ranges when you install. Until one is active, every IP address has access.' ),
					array( 'Updates', 'Releases are announced on AWS Marketplace with release notes. None is pushed into your account.', 'Decide when to install each release, then install it.' ),
					array( 'Backups', 'Automated database backups are on by default, with point-in-time restore.', 'Set the backup policy that fits your own rules.' ),
					array( 'Running cost', $cost, 'Pay AWS separately for the infrastructure. The cost depends on Region, size and usage.' ),
				),
				'row_src' => array( array( 'security', 'aws', 'ip', 'checklist' ), array( 'install', 'checklist' ), array( 'security', 'ip' ), array( 'security', 'lifecycle' ), array( 'lifecycle' ), array( 'page:/digital-signage/', 'trial', 'lifecycle' ) ),
			),
			'sections' => array(
				array( 'h2' => 'What it costs in effort', 'list' => 'ul', 'items' => array(
					array( 'Before you install: IT agrees the Region, the domain, the environment size and who manages DNS.', array( 'checklist' ) ),
					array( 'On the day: the installation is guided step by step and needs no AWS expertise.', array( 'prereq' ) ),
					array( 'After that: someone with basic AWS knowledge looks after permissions, networking, domains and certificates, and applies the updates.', array( 'prereq', 'lifecycle' ) ),
					array( 'Every month: two bills, the licence and the AWS infrastructure. A test environment can shut down overnight and at weekends to save cost.', array( 'lifecycle' ) ),
					array( 'When something goes wrong: your team sees the status in the AWS Console, and our support team answers by email, with response targets by severity.', array( 'lifecycle', 'support' ) ),
				) ),
				array( 'h2' => 'What a chain of stores needs to know', 'list' => 'ul', 'items' => array(
					array( 'Stores are added by searching Google Places for your brand name, and each one gets its own store code.', array( 'stores' ) ),
					array( 'Store staff can sign in through your own SAML single sign-on.', array( 'saml', 'security' ) ),
					array( 'One campaign can play a different version in a metro, regional or airport store.', array( 'segments' ) ),
					array( 'The player is a progressive web app that runs on any digital signage hardware.', array( 'about' ) ),
					array( 'The standard installation uses one AWS Availability Zone. If you need more than one, talk to us before you install.', array( 'security', 'aws' ) ),
				) ),
				array( 'h2' => 'When self-hosting suits you better', 'list' => 'ul', 'items' => array(
					array( sec_suits(), array( 'security' ) ),
					array( 'Your security team wants to decide which networks can open the platform.', array( 'security', 'ip' ) ),
					array( 'You want to choose when each update is installed.', array( 'security', 'lifecycle' ) ),
				) ),
				array( 'h2' => 'When a vendor-hosted platform suits you better', 'list' => 'ul', 'items' => array(
					array( sec_vendor_suits(), array( 'security' ) ),
					array( 'Nobody on your team can look after an AWS account, updates and backups.', array( 'prereq', 'lifecycle' ) ),
					array( 'You only need to schedule your own content on a few screens. Personalisation Hub charges a base platform licence as well as a price for each display.', array( 'page:/digital-signage/' ) ),
				) ),
				array( 'h2' => 'Which one is right for you?', 'list' => 'p', 'items' => array(
					array( sec_claim() . ' ' . sec_mirror(), array( 'security' ) ),
				) ),
			),
			'help'     => array( 'security', 'install', 'checklist', 'aws', 'lifecycle', 'ip' ),
			'more'     => array( 'Digital signage that uses loyalty and POS data' => '/' . SIGA_LOYALTY . '/', 'Digital signage software that sells advertising to brands' => $sell, 'Digital signage with Personalisation Hub' => '/digital-signage/', 'White label retail media platform' => '/white-label-retail-media-platform/' ),
		),
	);
}

/** The band on /industries/retail-media/ (question 11). Every row says what that page's own published answers say ('page:' sources). */
function siga_band() {
	$rm = 'page:/industries/retail-media/';
	return array(
		'id'       => SIGA_BAND_ID,
		'key'      => 'retail-media',
		'target'   => 'retail-digital-signage-11',
		'question' => 'Which digital signage software sells advertising to brands?',
		'answer'   => 'Look for signage software with ad sales built in: slots you keep or sell, brands that book their own campaigns, your approval before anything plays, and results in sales. Personalisation Hub does this on the screens you already have, through direct deals, programmatic guaranteed deals and open auction, in your own AWS account.',
		'src'      => array( $rm, 'uses', 'security' ),
		'check'    => array(
			'Can you choose, screen by screen, how many slots to keep and how many to sell?',
			'Can a brand book its own campaign, or must your team enter it?',
			'Can anything play before you approve it?',
			'What does a programmatic buyer learn about your shoppers?',
			'Can you show a brand its sales, or only its plays?',
		),
		'cols'     => array( 'Part of selling ads', 'In Personalisation Hub' ),
		'rows'     => array(
			array( 'Slots', 'Each screen\'s rotation is split into slots. You keep some for your own campaigns and sell the rest.' ),
			array( 'Direct deals', 'A brand buys slots by store, screen and daypart, at a price you set for an agreed period.' ),
			array( 'Programmatic guaranteed', 'A named buyer takes the slots in a deal, through its demand-side platform (DSP).' ),
			array( 'Open auction', 'DSPs bid on slots left unsold, above your floor price.' ),
			array( 'Approvals', 'Brands target only with the criteria you offer, and nothing plays until you approve it.' ),
			array( 'Shopper data', 'A bid request carries the slot, the screen\'s location and venue type, and the floor price. It never carries shopper or loyalty data.' ),
			array( 'Measurement', 'What played is matched to sales of the advertised products, store by store and screen by screen.' ),
		),
		'row_src'  => array( array( $rm ), array( $rm ), array( $rm ), array( $rm ), array( $rm, 'target' ), array( $rm ), array( $rm, 'insights' ) ),
		'help'     => array( 'uses', 'target', 'insights' ),
		'more'     => array( 'White label retail media platform' => '/white-label-retail-media-platform/', 'Retail digital signage' => '/digital-signage/' ),
	);
}

/** The line of links each other page carries: text and [ label, path ] parts in order. 'home', then industry page keys. */
function siga_lines() {
	$loyalty = array( 'digital signage that uses loyalty and POS data', '/' . SIGA_LOYALTY . '/' );
	$self    = array( 'self-hosted digital signage for retail chains', '/' . SIGA_SELF . '/' );
	return array(
		'home'         => array( 'More on digital signage: ', array( 'personalised in-store digital signage', '/digital-signage/' ), ', ', $loyalty, ', ', $self, ' and ', array( 'digital signage software that sells advertising to brands', '/industries/retail-media/#' . SIGA_BAND_ID ), '.' ),
		'grocery'      => array( 'Your loyalty data can choose what an aisle screen plays: see ', $loyalty, '. To run the screens from your own cloud account, see ', $self, '.' ),
		'convenience'  => array( 'Your app and loyalty data can choose what a screen plays: see ', $loyalty, '. To run every site\'s screens from your own cloud account, see ', $self, '.' ),
		'retail-media' => array( 'More on the screens themselves: ', $loyalty, ' and ', $self, '.' ),
	);
}

/** [ title, url ] for each siga_help() key. */
function siga_help_links( $keys ) {
	$h = siga_help();
	return array_map( function ( $k ) use ( $h ) { return array( $h[ $k ][1], SIGA_SITE . '/support-centre/' . $h[ $k ][0] ); }, $keys );
}

/* ------------------------------------------------------------------ Markdown twins */

function siga_md_links( $links ) {
	return implode( ', ', array_map( function ( $l ) { return '[' . $l[0] . '](' . ( '/' === $l[1][0] ? SIGA_SITE : '' ) . $l[1] . ')'; }, $links ) );
}

function siga_md_table( $cols, $rows ) {
	$md = '| ' . implode( ' | ', $cols ) . " |\n|" . str_repeat( ' --- |', count( $cols ) ) . "\n";
	foreach ( $rows as $r ) {
		$r   = array_map( __NAMESPACE__ . '\\cmp_md_cell', $r );
		$md .= '| **' . array_shift( $r ) . '** | ' . implode( ' | ', $r ) . " |\n";
	}
	return $md;
}

/** "Read more" links as [ label, path ]; one of these two pages only while it is in $live. */
function siga_more( $more, $live ) {
	$out = array();
	foreach ( $more as $label => $path ) {
		$slug = trim( $path, '/' );
		if ( ! isset( siga_pages()[ $slug ] ) || in_array( $slug, (array) $live, true ) ) {
			$out[] = array( $label, $path );
		}
	}
	return $out;
}

/** A page's twin (?format=md), in page order. $faq: [[question, answer markdown], ...], the published entries; $updated "j F Y". */
function siga_twin( $slug, $updated = '', $faq = array(), $live = null ) {
	$p    = siga_pages()[ $slug ];
	$live = null === $live ? array_keys( siga_pages() ) : $live;
	$cta  = alt_labels()['cta'];
	$md   = '# ' . $p['h1'] . "\n\n> " . $p['meta'] . "\n\nSource: " . SIGA_SITE . "/$slug/\n\n" . $p['answer'] . "\n\n";
	$md  .= '' !== trim( (string) $updated ) ? 'Last updated: ' . trim( (string) $updated ) . "\n\n" : '';
	$md  .= '[' . $cta[0] . '](' . $cta[1] . ")\n\n## What to check\n\n- " . implode( "\n- ", $p['check'] ) . "\n\n";
	$md  .= '## ' . $p['table']['h2'] . "\n\n" . siga_md_table( $p['table']['cols'], $p['table']['rows'] ) . "\n";
	foreach ( $p['sections'] as $s ) {
		$md .= '## ' . $s['h2'] . "\n\n";
		foreach ( $s['items'] as $i => $it ) {
			$md .= 'p' === $s['list'] ? $it[0] . "\n\n" : ( 'ol' === $s['list'] ? ( $i + 1 ) . '. ' : '- ' ) . $it[0] . "\n";
		}
		$md .= 'p' === $s['list'] ? '' : "\n";
	}
	if ( $faq ) {
		$md .= "## Questions\n\n";
		foreach ( $faq as $qa ) {
			$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
		}
	}
	$md .= 'Help Centre: ' . siga_md_links( siga_help_links( $p['help'] ) ) . "\n\nRead more: " . siga_md_links( siga_more( $p['more'], $live ) ) . "\n\n";
	return $md . 'Try it: [' . $cta[0] . '](' . $cta[1] . ")\n";
}

/** The band as a section of the Retail Media twin. */
function siga_band_md( $live = null ) {
	$b    = siga_band();
	$live = null === $live ? array_keys( siga_pages() ) : $live;
	return '## ' . $b['question'] . "\n\n" . $b['answer'] . "\n\nWhat to check:\n\n- " . implode( "\n- ", $b['check'] ) . "\n\n" . siga_md_table( $b['cols'], $b['rows'] )
		. "\nHelp Centre: " . siga_md_links( siga_help_links( $b['help'] ) ) . "\n\nRead more: " . siga_md_links( siga_more( $b['more'], $live ) ) . "\n\n";
}

function siga_line_md( $key ) {
	return implode( '', array_map( function ( $x ) { return is_array( $x ) ? siga_md_links( array( $x ) ) : $x; }, siga_lines()[ $key ] ) );
}

/** An industry page's twin with what the page itself now carries ($data, its Elementor JSON): the band straight before the connected section,
 *  and the line at the end of that section. Once each; unchanged for a page that carries neither. */
function siga_industry_twin( $md, $key, $data ) {
	$md   = (string) $md;
	$data = (string) $data;
	$h    = '## ' . IND_CONNECTED_H . "\n";
	$at   = strpos( $md, $h );
	if ( false === $at ) {
		return $md;
	}
	if ( isset( siga_lines()[ $key ] ) && false !== strpos( $data, '"' . SIGA_LINE_ID . '"' ) && false === strpos( $md, siga_line_md( $key ) ) ) {
		$end = strpos( $md, "\n## ", $at + strlen( $h ) );
		$end = false === $end ? strlen( $md ) : $end;
		$md  = rtrim( substr( $md, 0, $end ) ) . "\n\n" . siga_line_md( $key ) . "\n\n" . ltrim( substr( $md, $end ), "\n" );
	}
	if ( siga_band()['key'] === $key && false !== strpos( $data, '"' . SIGA_BAND_ID . '"' ) && false === strpos( $md, '## ' . siga_band()['question'] ) ) {
		$md = substr( $md, 0, $at ) . siga_band_md() . substr( $md, $at );
	}
	return $md;
}

/* ------------------------------------------------------------------ llms.txt */

/** A line per live page straight after the Digital Signage line, and the band's question at the end of "## Retail media" once it is on the page. */
function siga_llms_filter( $text, $live, $band = false ) {
	$text  = (string) $text;
	$lines = '';
	foreach ( siga_pages() as $slug => $p ) {
		if ( in_array( $slug, (array) $live, true ) && false === strpos( $text, "/$slug/?format=md)" ) ) {
			$lines .= "\n- [" . $p['h1'] . '](' . SIGA_SITE . "/$slug/?format=md): " . $p['answer'];
		}
	}
	if ( '' !== $lines ) {
		$text = (string) preg_replace_callback( '#^- \[Digital Signage\]\(' . preg_quote( SIGA_SITE, '#' ) . '/digital-signage/(?:\?format=md)?\):[^\n]*#m', function ( $m ) use ( $lines ) {
			return $m[0] . $lines;
		}, $text, 1 );
	}
	$b    = siga_band();
	$line = '- [' . $b['question'] . '](' . SIGA_SITE . '/industries/retail-media/#' . SIGA_BAND_ID . '): ' . $b['answer'];
	if ( $band && false === strpos( $text, $line ) ) {
		$text = (string) preg_replace_callback( '/^## Retail media[ \t]*\n.*?(?=^## |\z)/ms', function ( $m ) use ( $line ) {
			return rtrim( $m[0] ) . "\n" . $line . "\n\n";
		}, $text, 1 );
	}
	return $text;
}

/* ------------------------------------------------------------------ WordPress glue (cmp_page() decides what is live) */

function siga_live_slugs() {
	return array_values( array_filter( array_keys( siga_pages() ), __NAMESPACE__ . '\\cmp_live' ) );
}

/** A live page's twin, with its published questions once it has any. */
function siga_live_twin( $slug ) {
	$p   = cmp_page( $slug );
	$faq = $p && function_exists( __NAMESPACE__ . '\\faq_entries_page_moved' ) && faq_entries_page_moved( (int) $p->ID ) ? faq_entries_qa_md( (int) $p->ID ) : array();
	return siga_twin( $slug, cmp_updated( $slug ), $faq, siga_live_slugs() );
}

function siga_current_slug() {
	foreach ( array_keys( siga_pages() ) as $slug ) {
		if ( cmp_is_page( $slug ) ) {
			return $slug;
		}
	}
	return null;
}

/** The Elementor data (JSON) of a published industry page, or ''. */
function siga_industry_data( $key ) {
	$p = function_exists( 'get_page_by_path' ) ? get_page_by_path( 'industries/' . $key ) : null;
	return $p && 'publish' === $p->post_status ? (string) get_post_meta( (int) $p->ID, '_elementor_data', true ) : '';
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_CMP_TEST' ) && ! function_exists( __NAMESPACE__ . '\\siga_hooked' ) ) {
	function siga_hooked() {
		return true;
	}
	add_action( 'wp_head', function () {
		$slug = siga_current_slug();
		if ( null !== $slug ) {
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( SIGA_SITE . '/' . $slug . '/?format=md' ) . '">' . "\n";
		}
	}, 21 );
	add_filter( 'ph_llms_txt', function ( $text ) {
		return siga_llms_filter( $text, siga_live_slugs(), false !== strpos( siga_industry_data( siga_band()['key'] ), '"' . SIGA_BAND_ID . '"' ) );
	}, 31 ); // after signage-answers.php (29) and faq-answers.php (30)
	add_filter( 'ph_industry_twin', function ( $md, $key ) {
		return isset( siga_lines()[ $key ] ) ? siga_industry_twin( $md, $key, siga_industry_data( $key ) ) : $md;
	}, 10, 2 );
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		foreach ( siga_live_slugs() as $slug ) {
			$p     = siga_pages()[ $slug ];
			$pages = array_merge( (array) $pages, array( array( 'title' => $p['h1'], 'url' => SIGA_SITE . "/$slug/", 'summary' => $p['meta'], 'md' => siga_live_twin( $slug ) ) ) );
		}
		return $pages;
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		return array_values( array_unique( array_merge( (array) $paths, array_map( function ( $s ) { return '/' . $s . '/'; }, siga_live_slugs() ) ) ) );
	} );
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		$slug = siga_current_slug();
		if ( null === $slug ) {
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . SIGA_SITE . '/' . $slug . '/>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo siga_live_twin( $slug ); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
}
