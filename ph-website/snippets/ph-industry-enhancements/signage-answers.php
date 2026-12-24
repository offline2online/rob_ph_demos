<?php
/**
 * Retail digital signage answers on /digital-signage/ (page 7020): one answer-first section per buyer question, with the source of
 * every statement (ticket T39NSNVCakiai4z6cL8I; ph-website/README.md -> "Retail digital signage answers").
 *
 * The visible sections live in Elementor: tools/signage-answers-pages.mjs builds them from sa_content() and inserts them into the
 * page's own data. Nothing here prints into the page. The only thing this file does on the site is add what the page now answers to
 * its own line in /llms.txt, once the page carries the sections. The ?format=md twin is made from the rendered page.
 *
 * Each section's question and answer are also a question bank entry (Support > Question bank), which puts them in the page's FAQ and
 * its FAQPage once approved. Change a question there first, then here (tests/signage-answers.test.php holds the text and its sources).
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

require_once __DIR__ . '/security-claim.php'; // the one wording of the security point

const SA_PAGE_ID = 7020;
const SA_URL     = 'https://personalisationhub.com/digital-signage/';
/** The CSS ids of the bands, in page order. */
const SA_BANDS = array( 'ph-ds-security', 'ph-ds-answers', 'ph-ds-ai', 'ph-ds-formats', 'ph-ds-compare' );

/** Help Centre articles the statements rest on, read on 22 December 2026: key => [ url, title ]. */
function sa_help() {
	$b = 'https://personalisationhub.com/support-centre/';
	return array(
		'about'    => array( $b . 'getting-started/about-personalisation-hub/', 'About Personalisation Hub' ),
		'industry' => array( $b . 'getting-started/benefits-by-industry/', 'Benefits by industry' ),
		'uses'     => array( $b . 'getting-started/use-cases-supported-by-personalisation-hub/', 'Use cases supported by Personalisation Hub' ),
		'segments' => array( $b . 'launching-campaigns/localise-campaigns-with-store-segments/', 'Localise campaigns with store segments' ),
		'target'   => array( $b . 'launching-campaigns/target-a-campaign/', 'Target a campaign' ),
		'tags'     => array( $b . 'launching-campaigns/target-campaigns-at-specific-displays-with-display-tags/', 'Target campaigns at specific displays with display tags' ),
		'schedule' => array( $b . 'launching-campaigns/schedule-a-campaign/', 'Schedule a campaign' ),
		'vision'   => array( $b . 'launching-campaigns/target-passers-by-using-computer-vision-at-the-edge/', 'Target passers-by using computer vision at the edge' ),
		'insights' => array( $b . 'launching-campaigns/review-campaign-performance-in-insights-analytics/', 'Review campaign performance in Insights / Analytics' ),
		'visitor'  => array( $b . 'personalisation-and-ai/use-customer-and-decisioning-data-to-personalise-the-store-visit/', 'Use customer and decisioning data to personalise the store visit' ),
		'enable'   => array( $b . 'digital-signage/enable-digital-signage/', 'Enable digital signage' ),
		'security' => array( $b . 'getting-started/where-is-my-data-stored-and-how-is-the-platform-secured/', 'Where is my data stored and how is the platform secured?' ),
		'aws'      => array( $b . 'platform-installation/aws-deployment-resources-provisioned/', 'AWS deployment: resources provisioned' ),
		'ip'       => array( $b . 'platform-installation/step-7-restrict-platform-access-by-ip-address/', 'Step 7: Restrict platform access by IP address' ),
		'saml'     => array( $b . 'company-set-up-and-users/integrate-single-sign-on-saml-for-store-staff/', 'Integrate single sign-on (SAML) for store staff' ),
		'trial'    => array( $b . 'getting-started/is-there-a-free-trial/', 'Is there a free trial?' ),
	);
}

/**
 * The sections. Each: band (CSS id), targets (the visibility question ids it aims at), question (the H2), answer (40 to 60 words),
 * check (the "What to check" list; the security section has points and risks (the cited incidents, each with its source, one paragraph each) instead of a checklist and a table), cols and rows (the table; the first cell is the row heading), src (sa_help() keys for the answer),
 * row_src (the same for each row; 'page:<path>' is one of our own published pages), and links (text => path), shown under the table.
 * The last section is the comparison: its rows also carry vs_src, the vendor's own pages behind the vendor cell.
 */
function sa_content() {
	return array(
		array(
			'band'     => 'ph-ds-security',
			'targets'  => array(),
			'question' => 'What is the most secure way to run digital signage?',
			'answer'   => 'It depends on who you want to control the infrastructure. ' . sec_claim() . ' ' . sec_mirror(),
			// Short points in place of a checklist and a table: [ lead, text, sa_help() keys ].
			'points'   => array(
				array( 'Your own account.', 'The platform runs in your own AWS account, in a private VPC. It is not multi-tenant and there is no shared database.', array( 'security' ) ),
				array( 'Private network.', 'The core services and databases run in private subnets, behind one load balancer. The load balancer and some campaign files are public by design.', array( 'security', 'aws' ) ),
				array( 'Encrypted.', 'The database, files and cache are encrypted at rest with customer-managed keys, and data in transit uses TLS.', array( 'security', 'aws' ) ),
				array( 'Access you control.', 'You can restrict access to approved IP ranges, or put the platform behind your own CDN. Switch this on when you install: until a restriction is active, every IP address has access.', array( 'security', 'ip' ) ),
				array( 'Your sign-in.', 'Store staff can sign in through your own SAML single sign-on.', array( 'saml' ) ),
				array( 'Your updates.', 'No update is pushed into your account automatically.', array( 'security' ) ),
				array( 'Your data.', 'Personalisation Hub itself holds none of your store, campaign or customer data. Campaign briefs, copy and brand guidelines go to the AI models you choose.', array( 'security' ) ),
			),
			// The risk is real; this is not a case for self-hosting, and says so. Two incidents: one on an installation the customer ran, one on
			// a vendor's own cloud (ticket 4K05gst1iXwOxwt6tQ3J). The second names no vendor and gives no count: its source confirms none.
			'risks'    => array( array(
				'text'  => 'The risk is real. In April 2025, attackers got into a Canadian digital signage network through phishing and changed the content on hundreds of screens. A user account was hacked, not the signage software, and the customer ran that installation itself. So where you host is one part of the answer: protect every account and restrict access too.',
				'label' => 'invidis, April 2025',
				'url'   => 'https://invidis.com/news/2025/04/canada-serious-digital-signage-hack/',
			), array(
				'text'  => 'In December 2026, attackers broke into the cloud platform of a major digital signage provider and pushed unauthorised software to customers\' players. Screens went blank, and customer contact details were accessed.',
				'label' => 'invidis, December 2026',
				'url'   => 'https://invidis.com/news/2026/12/cms-yodeck-recovers-after-serious-security-incident/',
			) ),
			'src'      => array( 'security', 'aws' ),
			'links'    => array( 'Self-hosted digital signage for retail chains' => '/self-hosted-digital-signage/', 'Where your data is stored and how the platform is secured' => '/support-centre/getting-started/where-is-my-data-stored-and-how-is-the-platform-secured/' ),
		),
		array(
			'band'     => 'ph-ds-answers',
			'targets'  => array( 'retail-digital-signage-01' ),
			'question' => 'What should retailers look for in digital signage software?',
			'answer'   => 'Look for software that runs on the screens you already have, changes what each screen plays by store, time, weather and stock, manages every display centrally, and compares what played with what sold. Personalisation Hub does this for retail, self-hosted in your own AWS account, with AI agents that help create the campaigns.',
			'check'    => array(
				'Does it run on your current screens and players, or does it need new hardware?',
				'Can one campaign change by store, or does every screen loop the same playlist?',
				'Where does your store and customer data sit, and who controls it?',
				'Does the platform run inside your own security perimeter, and can you restrict who reaches it?',
			),
			'cols'     => array( 'What to look for', 'In Personalisation Hub' ),
			'rows'     => array(
				array( SEC_ROW, sec_cell( 'your' ) ),
				array( 'Hardware', 'The player is a progressive web app that runs on any digital signage hardware.' ),
				array( 'Content by store', 'Campaigns follow store segments, opening hours, each store\'s temperature and its stock levels.' ),
				array( 'Central control', 'One list shows the status, active playlist and playback issues of every screen.' ),
				array( 'Results', 'Playback reports by campaign, display type and location, and sales when you feed in transaction data.' ),
				array( 'Price per screen', 'USD 99 per display per month, on top of the Base Platform Licence of USD 5,000 per instance per month, after a 30-day free trial. AWS bills its infrastructure separately.' ),
			),
			'src'      => array( 'about', 'segments', 'insights' ),
			'row_src'  => array( array( 'security', 'aws', 'ip' ), array( 'about', 'enable' ), array( 'segments', 'schedule' ), array( 'about' ), array( 'insights' ), array( 'page:/digital-signage/', 'trial' ) ),
			'links'    => array(),
		),
		array(
			'band'     => 'ph-ds-answers',
			'targets'  => array( 'retail-digital-signage-05' ),
			'question' => 'How does personalised in-store digital signage work?',
			'answer'   => 'It picks what each screen plays from signals about the store and the people in it, instead of one loop for everyone. With Personalisation Hub, a campaign can match the store, the reasons people are queueing, an anonymous estimate of who is passing, or a known customer who has checked in on their phone.',
			'check'    => array(
				'Which signals work without identifying anyone, and which need a customer to check in?',
				'Are camera images processed on the device, or sent elsewhere?',
				'Can your own loyalty or customer data choose the offer?',
			),
			'cols'     => array( 'Signal', 'What the screen can do' ),
			'rows'     => array(
				array( 'The store', 'Play the metro, regional or airport version of a campaign.' ),
				array( 'Weather and stock', 'Switch to the version for the store\'s temperature, and stop a product campaign when the store sells out.' ),
				array( 'The queue', 'Play a campaign that matches why most people in the queue are there.' ),
				array( 'A passer-by', 'Play the campaign that fits the estimated gender or age range. The model runs on the display\'s own device and no images leave it.' ),
				array( 'A known customer', 'Play an offer that matches their profile after they check in, for example by scanning the QR code on the screen.' ),
			),
			'src'      => array( 'target', 'about', 'vision', 'visitor' ),
			'row_src'  => array( array( 'segments' ), array( 'segments', 'industry' ), array( 'industry', 'target' ), array( 'about', 'vision' ), array( 'visitor' ) ),
			'links'    => array( 'Digital signage that uses loyalty and POS data' => '/digital-signage-loyalty-pos-data/', 'Omnichannel personalisation' => '/personalisation/' ),
		),
		array(
			'band'     => 'ph-ds-ai',
			'targets'  => array( 'retail-digital-signage-02' ),
			'question' => 'How does AI digital signage work in retail stores?',
			'answer'   => 'AI digital signage uses live store data, such as stock, weather, foot traffic and sales, to adapt what each screen plays instead of running a loop. With Personalisation Hub, campaigns respond to each store\'s temperature and stock, AI agents draft the creative, and results shape each campaign\'s next version, all in your own AWS account.',
			'check'    => array(
				'Which data sources change a screen live, and which only appear in a report?',
				'Does a promotion stop by itself when the product sells out?',
				'Can you choose the AI model, and does your data stay in your own cloud?',
			),
			'cols'     => array( 'Trigger', 'Example in Personalisation Hub' ),
			'rows'     => array(
				array( 'Live stock', 'A product campaign stops playing in a store when that store\'s stock runs out.' ),
				array( 'Weather', 'Each store\'s current temperature switches between cold drinks, hydration and cold-and-flu messages.' ),
				array( 'Foot traffic', 'A camera on the display detects a passer-by and the matching campaign cuts in. Reports then set campaign reach against local foot traffic, hour by hour.' ),
				array( 'POS data', 'Sales lines from the POS are compared with what played in the same store and hour. This measures a campaign, rather than switching a screen on the spot.' ),
			),
			'src'      => array( 'about', 'segments', 'insights' ),
			'row_src'  => array( array( 'industry', 'uses' ), array( 'industry', 'segments' ), array( 'vision', 'insights' ), array( 'industry', 'insights' ) ),
			'links'    => array( 'AI agents for retail personalisation' => '/ai-agents/' ),
		),
		array(
			'band'     => 'ph-ds-formats',
			'targets'  => array( 'retail-digital-signage-03' ),
			'question' => 'Which digital signage software suits supermarkets?',
			'answer'   => 'Software that lets each department run its own campaigns. Entrance, aisle, fridge and deli screens need different content that follows local stock and temperature. Personalisation Hub targets screens by display type and tag, lets shoppers join a counter queue from their phone, and compares what played with sales when you feed in transaction data.',
			'check'    => array(
				'Can you target one category bay without touching the rest of the store?',
				'Does it handle unusual screen shapes, such as the strip above a fridge?',
				'Can suppliers book screen time themselves?',
			),
			'cols'     => array( 'Supermarket screen', 'What it is for' ),
			'rows'     => array(
				array( 'Entrance', 'The day\'s offers for that store, before the shop begins.' ),
				array( 'Aisle and shelf edge', 'Category campaigns next to the product, targeted with display tags.' ),
				array( 'Above the fridge', 'Wide-format cold drinks campaigns that follow the store\'s temperature.' ),
				array( 'Deli counter', 'A QR code to join the queue, then offers that match what people are waiting for.' ),
			),
			'src'      => array( 'industry', 'tags', 'insights' ),
			'row_src'  => array( array( 'page:/industries/grocery/' ), array( 'industry', 'tags', 'page:/industries/grocery/' ), array( 'industry' ), array( 'page:/industries/grocery/' ) ),
			'links'    => array( 'Digital signage and retail media for grocery and supermarkets' => '/industries/grocery/' ),
		),
		array(
			'band'     => 'ph-ds-formats',
			'targets'  => array( 'retail-digital-signage-04' ),
			'question' => 'How do convenience stores use digital signage?',
			'answer'   => 'Convenience stores use screens at the pump, the shopfront and the counter to turn a short stop into a bigger basket. The offer should change with the time of day, the temperature and what is in stock at that site. Personalisation Hub manages those campaigns centrally for every site, on the screens you already have.',
			'check'    => array(
				'Can the same campaign change by site and time of day without rebuilding it?',
				'Will it run on your pump, window and counter screens?',
				'Can head office see which screens are offline at every site?',
			),
			'cols'     => array( 'Convenience screen', 'What it is for' ),
			'rows'     => array(
				array( 'Fuel pump', 'A reason to walk in while the tank fills, such as a coffee in the morning.' ),
				array( 'Shopfront', 'Offers for people passing by, with a QR code they can scan.' ),
				array( 'Counter', 'One more item at the till that suits the time of day and is in stock.' ),
			),
			'src'      => array( 'segments', 'schedule', 'about' ),
			'row_src'  => array( array( 'page:/industries/convenience/' ), array( 'uses', 'page:/industries/convenience/' ), array( 'page:/industries/convenience/', 'segments' ) ),
			'links'    => array( 'Digital signage and retail media for fuel and convenience' => '/industries/convenience/' ),
		),
		array(
			'band'     => 'ph-ds-compare',
			'targets'  => array( 'retail-digital-signage-01' ),
			'question' => 'When is a plain digital signage CMS enough?',
			'answer'   => 'A plain digital signage CMS is enough when you only need to schedule your own content across screens and have no advertising to sell. Choose a personalisation and retail media platform when screens should respond to live store and shopper data, when suppliers will book screen time, or when you want to compare playback with sales.',
			'check'    => array(
				'Will anyone outside your team pay for screen time?',
				'Should two stores, or two shoppers, ever see different content?',
				'Is your store and customer data allowed to leave your own cloud?',
			),
			'cols'     => array( 'Compare', 'Personalisation Hub: personalisation and retail media platform', 'Fusion Signage: digital signage CMS' ),
			'rows'     => array(
				array( SEC_ROW, sec_cell( 'your' ), 'Cloud-based: "access your account from anywhere, anytime". It lists SOC 2 Type II and ISO 27001.' ),
				array( 'Built for', 'Campaigns that change by store, conditions and shopper, and selling screen time to brands.', 'Designing, scheduling and managing content across screens.' ),
				array( 'Personalisation at the screen', 'The screen plays the version that fits the moment: the store, the local conditions, or a loyalty member who has checked in.', 'Scheduling and dayparting, which "updates content based on the time of day". Audience-based personalisation: Not stated on Fusion Signage\'s site.' ),
				array( 'Advertiser self-service', 'Brands and suppliers choose stores, screens and dates, upload their creative and book campaigns themselves.', 'Not stated on Fusion Signage\'s site.' ),
				array( 'Hardware', 'Runs on any digital signage hardware, including screens you already have.', 'Hardware-agnostic: "Use a screen you already have". Runs on common media players and smart screens.' ),
				array( 'Pricing', 'USD 99 per display per month, on top of the Base Platform Licence of USD 5,000 per instance per month.', 'Licences are "generally per screen or media player", with prices listed on its site.' ),
				array( 'Free trial', '30 days, on AWS Marketplace.', '21 days, with no credit card required.' ),
			),
			'src'      => array( 'about', 'uses', 'insights' ),
			'row_src'  => array( array( 'security', 'aws', 'ip' ), array( 'about', 'uses' ), array( 'segments', 'visitor' ), array( 'page:/industries/grocery/' ), array( 'about' ), array( 'page:/digital-signage/' ), array( 'trial' ) ),
			// Fusion Signage's own pages, as read for cmp_fusion_content() (comparison.php); the cells repeat what is recorded there.
			'vs_src'   => array( array( '/features', '/' ), array( '/features' ), array( '/features' ), array( '/', '/features', '/solutions/retail' ), array( '/features' ), array( '/' ), array( '/solutions/retail' ) ),
			'vs_show'  => array( 0 ), // rows whose vendor sources are visible links in the cell
			'vs_site'  => 'https://fusionsignage.com.au',
			'note'     => 'Fusion Signage facts checked 16 December 2026 on fusionsignage.com.au.',
			// The guide only: this page cites security incidents, so it never names the vendors of the signage alternatives pages (ticket e2bjXjHtFzeMNnhZG7Rd).
			'links'    => array( 'Personalisation Hub vs Fusion Signage in full' => '/fusion-signage-alternative/', 'Best digital signage software for retail' => '/best-digital-signage-software-for-retail/' ),
		),
	);
}

/**
 * The rest of the page's security edit (ticket CxXjJCQ1xd1Wp6LxGYyW), applied by tools/signage-answers-pages.mjs. 'hero': the intro under the
 * H1 as it was and as it is now, which names the risk. 'merged': the two low sections the security section replaces, by element id and
 * heading. Their lines "Zero vendor access", "you're already compliant", "Your Data Never Leaves Your Building", "Unlike every SaaS digital
 * signage platform on the market" and "without that data ever crossing your security perimeter" had no source, or were not true as written
 * (campaign briefs go to the AI model providers the customer chooses), so they are not carried over. 'summaries' (ticket
 * 3Ik60BYnBoph6BMBAjpJ): three lower sections whose subject now has its own page or band (signage-angles.php): element id => the text as it was
 * (an edited one stops the tool), and the summary that replaces it, [ text, [ link label, path ], text ]. Heading and picture stay. "Full
 * attribution connects every screen impression to the transactions it influenced" and "the natural operating system" said more than the Help
 * Centre does, so they are gone.
 */
function sa_page_edit() {
	$def = 'AI-native digital signage is screen software that chooses what each in-store screen plays from live store data and the shopper in front of it, instead of looping one fixed playlist. ';
	return array(
		'hero'   => array(
			'id'  => '16ba2fa',
			'old' => $def . 'Personalisation Hub runs it for retail on the screens you already have, in your own AWS account, with AI agents that create the campaigns.',
			'new' => $def . 'Hacked screens are a real risk for retailers, so Personalisation Hub runs in your own AWS account, inside your own security perimeter, on the screens you already have, with AI agents that create the campaigns.',
		),
		'merged' => array( '91d1387' => 'Your Data Never Leaves Your Building', '5e33615' => 'Fully Contained in Your Own VPC' ),
		// With the first of them gone, the two sections above it swap sides so text and picture still alternate down the page (desktop only).
		'sides'  => array( '5b2e9ef' => 'row-reverse', '3c70cfd' => 'row' ),
		'summaries' => array(
			'b73c3a9' => array( // Proof of Play. Plus Proof of Purchase
				'old' => '<p><strong>Most platforms tell you what played. Personalisation Hub tells you what sold. </strong></p><p>Full attribution connects every screen impression to the transactions it influenced - giving you a single view of campaign performance across every channel and every store.</p>',
				'new' => array( 'What each screen played is compared with your point of sale data, in the same store and hour. See ', array( 'digital signage that uses loyalty and POS data', '/digital-signage-loyalty-pos-data/' ), '.' ),
			),
			'3991baa' => array( // Move Beyond Scheduling. Start Targeting
				'old' => '<p><strong>Standard digital signage gives you playlists, schedules and basic rules.</strong></p><p>Personalisation Hub gives you individual-level targeting - powered by your own first-party customer data, running entirely inside your own infrastructure.</p><p><strong>The same screens. Completely different conversations.</strong></p>',
				'new' => array( 'A schedule plays the same thing to everyone. When a loyalty member checks in, the screen can play the offer that fits their profile. See ', array( 'how loyalty data reaches the screen', '/digital-signage-loyalty-pos-data/' ), '.' ),
			),
			'55cf36c' => array( // Retail Media Network Ready
				'old' => '<p>Built-in campaign targeting, performance reporting and attribution make Personalisation Hub the natural operating system for retailers building a Retail Media Network.</p><p>Use your first-party and loyalty data to target advertiser campaigns on in-store screens, lift conversion on offers in the aisle and at the point of sale – and prove the ROI to every advertiser.</p>',
				'new' => array( 'Keep some ad slots for your own campaigns and sell the rest to brands: direct deals, programmatic guaranteed deals or open auction. Nothing plays until you approve it. See ', array( 'which digital signage software sells advertising to brands', '/industries/retail-media/#ph-rm-signage' ), '.' ),
			),
		),
	);
}

/** What the page's /llms.txt line gains: the questions it answers. */
function sa_llms_text() {
	return ' Questions answered: ' . implode( ' ', array_column( sa_content(), 'question' ) );
}

/** /llms.txt: the questions added to the end of the page's own line, once, and only when the page carries the sections. */
function sa_llms_filter( $text, $live ) {
	$text = (string) $text;
	$add  = sa_llms_text();
	if ( ! $live || false !== strpos( $text, $add ) ) {
		return $text;
	}
	$re = '/^- \[Digital Signage\]\(' . preg_quote( SA_URL, '/' ) . '(?:\?format=md)?\):[^\n]*/m';
	return (string) preg_replace_callback( $re, function ( $m ) use ( $add ) {
		return rtrim( $m[0] ) . $add;
	}, $text, 1 );
}

/** True when the published page's Elementor data (a JSON string) holds every band. */
function sa_has_bands( $data ) {
	foreach ( SA_BANDS as $id ) {
		if ( ! is_string( $data ) || false === strpos( $data, '"_element_id":"' . $id . '"' ) ) {
			return false;
		}
	}
	return true;
}

function sa_live() {
	return 'publish' === get_post_status( SA_PAGE_ID ) && sa_has_bands( get_post_meta( SA_PAGE_ID, '_elementor_data', true ) );
}

if ( function_exists( 'add_filter' ) && ! defined( 'PH_SA_TEST' ) ) {
	add_filter( 'ph_llms_txt', function ( $text ) {
		return sa_llms_filter( $text, sa_live() );
	}, 29 );
}
