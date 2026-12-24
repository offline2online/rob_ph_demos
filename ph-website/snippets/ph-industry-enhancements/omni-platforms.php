<?php
/**
 * Omnichannel personalisation: one "alternatives for retail" page per vendor and the "best platforms" page (23 Dec 2026, ticket
 * 3P41p97Ib8sk3PFBzyfH). See ph-website/README.md -> "Omnichannel personalisation alternatives, the best platforms page and two how-tos".
 *
 *   /dynamic-yield-alternatives/               Dynamic Yield alternatives for retail
 *   /emarsys-alternatives/                     Emarsys alternatives for retail (now SAP Engagement Cloud)
 *   /moengage-alternatives/                    MoEngage alternatives for retail
 *   /salesforce-marketing-cloud-alternatives/  Salesforce Marketing Cloud alternatives for retail (now Agentforce Marketing)
 *   /best-omnichannel-personalisation-platforms/  the category by use: messaging, on-site merchandising, in-store
 *   /bloomreach-alternatives/                  Bloomreach alternatives for retail (24 Dec 2026, ticket answer-engine-fixes-2026-12-24)
 *   /braze-alternatives/                       Braze alternatives for retail (same ticket)
 *   /dynamic-yield-vs-salesforce-personalization/  the two side by side, Personalisation Hub as the third option for the store (same ticket)
 *
 * The pages are ELEMENTOR pages built from this text by tools/omni-platform-pages.mjs, the comparison pages' way (comparison.php). This
 * file never writes a post and prints nothing visible: once a page is published (cmp_page(): public, top-level, not noindex) it adds the
 * page's ?format=md twin, its line in /llms.txt's "## Comparisons", its PH Agent Endpoint page and its
 * robots.txt allow line. Before that every hook is a no-op, so this file can deploy ahead of the pages.
 *
 * Questions live in the PH Agent Console's question bank only (data/omni-questions.json is what the Deploy session proposes). A page shows
 * them, and prints its one FAQPage (faq-entries.php), once they are approved. Nothing here holds a question.
 *
 * Sourcing (binding, from the ticket): every statement about another vendor is in omni_vendors(), once, with the vendor's own page beside
 * it; the pages only pick rows. An alternatives page's own vendor is not in its table, so its row is the "About <vendor>" line straight under
 * that table, with the same source links ('own' in omni_get()). What could not be verified is left out or says "Not stated on the pages we
 * checked". "Best at" is our own summary of what those pages lead on; the note under every table says so and gives the date checked. The build session could not open the vendors' sites: each fact was
 * read on OMNI_CHECKED (or the page's own 'checked' date) from web search results limited to the vendor's own domain, and the page it came from is the one listed. The question
 * bank's fact check and the product owner's look confirm them before anything is published. Rules (tests/omni-platforms.test.php): no disparaging
 * wording, no rank, no figure, never "the only platform"; it says plainly which vendors also reach the store; "personalisation" with an S
 * (the one exception is a product's own name, Salesforce Personalization);
 * Personalisation Hub's own lines come from the Help Centre ('ph_src').
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const OMNI_SITE    = 'https://personalisationhub.com';
const OMNI_CHECKED = '22 December 2026';
const OMNI_GUIDE   = 'best-omnichannel-personalisation-platforms';
const OMNI_NS      = 'Not stated on the pages we checked.';
const OMNI_COLS    = array( 'Best at', 'What it covers', 'In the store', 'Source' );

/**
 * Every vendor a page may name: what it is best at (our summary), what it covers and what it does for the store (both from its own pages),
 * and the sources (label => URL). A rename or a change of owner is said in 'covers', with its source. Checked OMNI_CHECKED.
 */
function omni_vendors() {
	return array(
		'dynamicyield' => array(
			'name'   => 'Dynamic Yield',
			'full'   => 'Dynamic Yield by Mastercard',
			'best'   => 'Website personalisation, product recommendations and testing.',
			'covers' => 'Personalisation, search, recommendations, messaging, testing and analytics in one system, across web, app, email and SMS. Owned by Mastercard.',
			'store'  => 'Its Experience APIs can bring its personalisation to in-store kiosks.',
			'src'    => array(
				'Experience OS'   => 'https://www.mastercard.com/global/en/business/consumer-acquisition-and-engagement/personalization/how-it-works.html',
				'Experience APIs' => 'https://www.mastercard.com/us/en/business/consumer-acquisition-and-engagement/personalization/dynamic-yield/solutions/experience-apis.html',
			),
		),
		'emarsys'      => array(
			'name'   => 'SAP Engagement Cloud (formerly SAP Emarsys)',
			'full'   => 'SAP Engagement Cloud',
			'best'   => 'Omnichannel campaigns joined to CRM and service data.',
			'covers' => 'Campaigns across web, email, SMS, mobile apps and ads, with customer data from CRM, marketing and service. SAP renamed SAP Emarsys in February 2026.',
			'store'  => 'An in-store app shows store associates purchase history, preferences and loyalty data.',
			'src'    => array(
				'SAP Engagement Cloud' => 'https://www.sap.com/products/crm/engagement-cloud.html',
				'Rename'               => 'https://news.sap.com/2026/02/sap-engagement-cloud-advances-enterprise-engagement-strategy/',
				'In store'             => 'https://emarsys.com/cross-channel-marketing-automation/instore/',
			),
		),
		'moengage'     => array(
			'name'   => 'MoEngage',
			'full'   => 'MoEngage',
			'best'   => 'App, web and messaging campaigns run from one customer profile.',
			'covers' => 'Mobile and web push, email, SMS, WhatsApp, in-app and on-site messages.',
			'store'  => 'Combines in-store purchases and loyalty card use with online behaviour in one profile.',
			'src'    => array(
				'Platform'          => 'https://www.moengage.com/customer-engagement-platform/',
				'Channels'          => 'https://www.moengage.com/blog/what-is-moengage/',
				'Offline to online' => 'https://www.moengage.com/blog/offline-online-integration/',
			),
		),
		'salesforce'   => array(
			'name'   => 'Salesforce Marketing Cloud (now sold as Agentforce Marketing)',
			'full'   => 'Salesforce Marketing Cloud',
			'best'   => 'Cross-channel journeys for teams already on Salesforce.',
			'covers' => 'Email, SMS and push journeys. Its newer products are built on the Salesforce platform and customer data.',
			'store'  => 'Salesforce offers point of sale and clienteling in Retail Cloud.',
			'src'    => array(
				'Agentforce Marketing' => 'https://www.salesforce.com/marketing/agentforce-marketing-explained/',
				'Channels'             => 'https://www.salesforce.com/ap/marketing/engagement/',
				'Retail Cloud'         => 'https://investor.salesforce.com/news/news-details/2025/Salesforce-Unveils-Agentforce-for-Retail-to-Boost-Productivity-with-Digital-Labor-and-Retail-Cloud-to-Unite-In-Store-and-Digital-Shopping/default.aspx',
			),
		),
		'sfpersonalization' => array( // the product's own name keeps its Z
			'name'   => 'Salesforce Personalization',
			'full'   => 'Salesforce Personalization',
			'best'   => 'Real-time content and recommendations for teams whose customer data is in Salesforce.',
			'covers' => 'Personalised content, product recommendations and experiments across web, email and mobile app, using customer profiles from Salesforce Data 360, which it needs. A separate product from the older Marketing Cloud Personalization.',
			'store'  => 'Not stated on the Personalization pages we checked. Salesforce offers point of sale and clienteling in Retail Cloud.',
			'src'    => array(
				'Personalization' => 'https://www.salesforce.com/marketing/personalization/',
				'Features'        => 'https://www.salesforce.com/marketing/personalization/pricing/',
				'Retail Cloud'    => 'https://investor.salesforce.com/news/news-details/2025/Salesforce-Unveils-Agentforce-for-Retail-to-Boost-Productivity-with-Digital-Labor-and-Retail-Cloud-to-Unite-In-Store-and-Digital-Shopping/default.aspx',
			),
		),
		'bloomreach'   => array(
			'name'   => 'Bloomreach',
			'full'   => 'Bloomreach',
			'best'   => 'Site search and merchandising joined to email and SMS.',
			'covers' => 'Email, SMS, web personalisation, site search and product recommendations on one real-time customer view.',
			'store'  => 'Its Pathways framework can be used to build an in-store kiosk or a store associate app.',
			'src'    => array(
				'Platform' => 'https://www.bloomreach.com/en',
				'Pathways' => 'https://documentation.bloomreach.com/discovery/docs/pathways-and-recommendations',
			),
		),
		'braze'        => array(
			'name'   => 'Braze',
			'full'   => 'Braze',
			'best'   => 'Messages triggered by what a customer does, across channels.',
			'covers' => 'Email, SMS, push, in-app and WhatsApp journeys. Salesforce agreed to buy Braze in October 2026; the deal is expected to close in the financial year from February 2027.',
			'store'  => 'Turns events from a retailer\'s point of sale system into messages.',
			'src'    => array(
				'Journeys'      => 'https://www.braze.com/product/journey-orchestration',
				'Point of sale' => 'https://www.braze.com/resources/articles/omnichannel-commerce',
				'Salesforce'    => 'https://www.braze.com/press-releases/salesforce-signs-definitive-agreement-to-acquire-braze',
			),
		),
		'klaviyo'      => array(
			'name'   => 'Klaviyo',
			'full'   => 'Klaviyo',
			'best'   => 'Email and SMS for ecommerce brands.',
			'covers' => 'Email, text, WhatsApp, mobile push and reviews, run from a CRM made for consumer brands.',
			'store'  => 'Point of sale receipts join each customer\'s profile, and an in-store event can start a message.',
			'src'    => array(
				'Platform' => 'https://www.klaviyo.com/platform',
				'Retail'   => 'https://www.klaviyo.com/use-cases/retail',
			),
		),
		'insider'      => array(
			'name'   => 'Insider One',
			'full'   => 'Insider One',
			'best'   => 'A customer data platform and journey builder in one product.',
			'covers' => 'Journeys across web, app, email, SMS, WhatsApp and push from one customer profile. Named Insider until December 2025.',
			'store'  => 'Brings in-store point of sale data into the customer profile.',
			'src'    => array(
				'Platform' => 'https://insiderone.com/enterprise-cdp-comparison-insider-one-vs-competitors/',
				'Rename'   => 'https://insiderone.com/news/insider-becomes-insider-one/',
			),
		),
		'adobeajo'     => array(
			'name'   => 'Adobe Journey Optimizer',
			'full'   => 'Adobe Journey Optimizer',
			'best'   => 'Scheduled campaigns and one-to-one triggered journeys in one application.',
			'covers' => 'Email, SMS, push, in-app and web, built on Adobe Experience Platform.',
			'store'  => OMNI_NS,
			'src'    => array(
				'Journey Optimizer' => 'https://business.adobe.com/products/journey-optimizer',
				'Channels'          => 'https://business.adobe.com/products/journey-optimizer/channels',
			),
		),
		'adobetarget'  => array(
			'name'   => 'Adobe Target',
			'full'   => 'Adobe Target',
			'best'   => 'A/B testing and targeting content to an audience.',
			'covers' => 'Tests and personalised content on web and mobile sites, mobile apps and email.',
			'store'  => 'Its activities can run on internet-connected screens such as kiosks.',
			'src'    => array(
				'Adobe Target' => 'https://business.adobe.com/products/target',
				'Channels'     => 'https://experienceleague.adobe.com/en/docs/target/using/introduction/get-started/welcome/target-welcome-kit-2',
			),
		),
		'nosto'        => array(
			'name'   => 'Nosto',
			'full'   => 'Nosto',
			'best'   => 'Helping online shoppers find products.',
			'covers' => 'Personalised search, category merchandising, product recommendations and bundles for ecommerce sites.',
			'store'  => 'Can connect to point of sale systems as a source of data.',
			'src'    => array(
				'Product Experience Cloud' => 'https://www.nosto.com/commerce-experience-platform/product-experience-cloud/',
				'Data Engine'              => 'https://www.nosto.com/commerce-experience-platform/data-engine/',
			),
		),
		'clevertap'    => array(
			'name'   => 'CleverTap',
			'full'   => 'CleverTap',
			'best'   => 'Keeping customers coming back, with automated journeys.',
			'covers' => 'Push, in-app, email, SMS, WhatsApp and web messages, with journeys triggered by time or by what the customer does.',
			'store'  => OMNI_NS,
			'src'    => array(
				'Channels'  => 'https://docs.clevertap.com/docs/intro-to-campaigns',
				'Retention' => 'https://clevertap.com/omnichannel-engagement/customer-retention-management-platform/',
			),
		),
		'ph'           => array(
			'name'   => 'Personalisation Hub',
			'full'   => 'Personalisation Hub',
			'best'   => 'The physical store: what the screens show, who is in the queue and what staff know.',
			'covers' => 'In-store screens, mobile store sites, virtual queues, appointments and staff tablets, with the same campaign on your website and app. Runs in your own AWS account. ' . sec_claim() . ' ' . sec_mirror(),
			'store'  => 'This is its main job: a customer checks in, and the screens and staff tablet respond using the data you already hold.',
			'src'    => array(
				'About' => OMNI_SITE . '/support-centre/getting-started/about-personalisation-hub/',
				'Security' => OMNI_SITE . '/support-centre/getting-started/where-is-my-data-stored-and-how-is-the-platform-secured/',
				'In store' => OMNI_SITE . '/support-centre/personalisation-and-ai/use-customer-and-decisioning-data-to-personalise-the-store-visit/',
			),
		),
	);
}

/** What Personalisation Hub adds beside a vendor the retailer keeps: the same three points on every alternatives page. */
function omni_adds() {
	return array(
		array( 'text' => 'Screens: when a customer checks in, the display plays the offer that matches what you know about them.', 'ph_src' => 'faq/data/articles/faq-art-51000361015.json' ),
		array( 'text' => 'Queues and appointments: customers join from their phone or a store display, get SMS updates and browse while they wait.', 'ph_src' => 'faq/data/articles/faq-art-51000495815.json (Virtual queues and appointments)' ),
		array( 'text' => 'Staff tablets: whoever serves the customer sees their profile and recent interactions first.', 'ph_src' => 'faq/data/articles/faq-art-51000495815.json (Staff tablet)' ),
	);
}

/** The pages, keyed by slug: title, SEO fields, direct answer (40 to 60 words), tables of vendor keys and, per vendor, keep or replace. New pages go last: a page's place is part of its element ids (buildPage()). */
function omni_pages() {
	$cta  = array( 'Try Free with AWS', CMP_TRIAL );
	$data = 'Your customer data platform or decisioning system sends what it knows about the visitor to Personalisation Hub\'s Visitor API, so the store works from the same customer data.';
	$alt  = function ( $vendor, $h1, $seo, $meta, $answer, $rows, $keep, $replace, $ids ) use ( $cta, $data ) {
		return array(
			'kind'       => 'alternatives',
			'vendor'     => $vendor,
			'title'      => $h1,
			'h1'         => $h1,
			'seo_title'  => $seo,
			'meta'       => $meta,
			'answer'     => $answer,
			'tables'     => array( array( 'h2' => 'The alternatives, by what each is best at', 'rows' => array_merge( $rows, array( 'ph' ) ) ) ),
			'keep_h2'    => 'Keep it or replace it?',
			'keep'       => array( $keep, $replace ),
			'adds_label' => 'What Personalisation Hub adds in the store:',
			'adds'       => array_column( omni_adds(), 'text' ),
			'data'       => $data,
			'more'       => array( 'See the whole category by use', OMNI_GUIDE ),
			'cta'        => $cta,
			'visibility' => $ids,
		);
	};
	return array(
		'dynamic-yield-alternatives' => $alt(
			'dynamicyield',
			'Dynamic Yield alternatives for retail',
			'Dynamic Yield Alternatives for Retail | Personalisation Hub',
			'Dynamic Yield alternatives for retail compared by what each is best at, with sources, and when to keep it and add Personalisation Hub for the store.',
			'Dynamic Yield alternatives for retail include Bloomreach and Nosto for on-site search and merchandising, Insider One for journeys across channels, and Adobe Target for testing. If your website personalisation already works and the gap is the store, keep Dynamic Yield and add Personalisation Hub for screens, queues and staff tablets.',
			array( 'bloomreach', 'nosto', 'insider', 'adobetarget' ),
			'Keep Dynamic Yield if it already personalises your website and app well, and add Personalisation Hub for the physical store. Personalisation Hub does not replace on-site search, recommendations or testing.',
			'Replace Dynamic Yield if the website itself is the problem. Choose from the on-site and journey platforms above, by the job you need done.',
			array( 'omnichannel-personalisation-09' )
		),
		'emarsys-alternatives' => $alt(
			'emarsys',
			'Emarsys alternatives for retail',
			'Emarsys Alternatives for Retail | Personalisation Hub',
			'Emarsys alternatives for retail compared by what each is best at, with sources, and when to keep it and add Personalisation Hub for the physical store.',
			'Emarsys alternatives for retail include Braze, Klaviyo, Insider One, Bloomreach and Salesforce Marketing Cloud (now sold as Agentforce Marketing). Emarsys today is SAP Engagement Cloud (formerly SAP Emarsys). If its campaigns already work for you, keep it and add Personalisation Hub for what happens in the store: screens, queues and staff tablets.',
			array( 'braze', 'klaviyo', 'insider', 'bloomreach', 'salesforce' ),
			'Keep Emarsys if your email, SMS and app campaigns already run well on it. It has its own in-store app for associates, so check that first. Add Personalisation Hub when you also want store screens and queues to respond to the customer.',
			'Replace Emarsys if the campaigns themselves are the problem, or if you are not an SAP business and want a platform closer to your own stack. Choose from the messaging platforms above.',
			array( 'omnichannel-personalisation-10' )
		),
		'moengage-alternatives' => $alt(
			'moengage',
			'MoEngage alternatives for retail',
			'MoEngage Alternatives for Retail | Personalisation Hub',
			'MoEngage alternatives for retail compared by what each is best at, with sources, and when to keep it and add Personalisation Hub for the physical store.',
			'MoEngage alternatives for retail include CleverTap and Braze for app-led messaging, Klaviyo for ecommerce email and SMS, Insider One for journeys on a customer data platform, and Bloomreach for messaging joined to site search. If MoEngage already works for you, keep it and add Personalisation Hub for screens, queues and staff tablets.',
			array( 'clevertap', 'braze', 'klaviyo', 'insider', 'bloomreach' ),
			'Keep MoEngage if your push, email, SMS and WhatsApp campaigns already run well on it, and add Personalisation Hub for the physical store. Personalisation Hub does not replace a messaging platform.',
			'Replace MoEngage if the messages are the problem: a missing channel, a missing integration or a price that no longer fits. Choose from the messaging platforms above.',
			array( 'omnichannel-personalisation-11' )
		),
		'salesforce-marketing-cloud-alternatives' => $alt(
			'salesforce',
			'Salesforce Marketing Cloud alternatives for retail',
			'Salesforce Marketing Cloud Alternatives | Personalisation Hub',
			'Salesforce Marketing Cloud alternatives for retail by what each is best at, with sources, and when to keep it and add Personalisation Hub for stores.',
			'Salesforce Marketing Cloud alternatives for retail include Adobe Journey Optimizer, SAP Engagement Cloud (formerly SAP Emarsys), Bloomreach, Klaviyo and Braze, which Salesforce has agreed to buy. If your journeys already run well on Salesforce, keep it and add Personalisation Hub for what happens in the store: screens, queues and staff tablets.',
			array( 'adobeajo', 'emarsys', 'bloomreach', 'klaviyo', 'braze' ),
			'Keep Salesforce Marketing Cloud, now sold under the Agentforce Marketing name, if your sales and service teams already work on Salesforce and your journeys run well, and add Personalisation Hub for the physical store. Personalisation Hub does not replace a messaging platform.',
			'Replace it if the campaigns themselves are the problem, or if you do not use the rest of Salesforce. If you are looking at Braze, ask both companies what the purchase means for your contract.',
			array( 'omnichannel-personalisation-12' )
		),
		OMNI_GUIDE => array(
			'kind'       => 'guide',
			'title'      => 'Best omnichannel personalisation platforms for retailers',
			'h1'         => 'Best omnichannel personalisation platforms for retailers',
			'seo_title'  => 'Best Omnichannel Personalisation Platforms | Personalisation Hub',
			'meta'       => 'The best omnichannel personalisation platforms for retailers, listed by use: messaging, on-site merchandising and in-store, with a source for each one.',
			'answer'     => 'The best omnichannel personalisation platform for a retailer depends on the job. For messages, look at Braze, Klaviyo, MoEngage, SAP Engagement Cloud (formerly SAP Emarsys) and Salesforce Marketing Cloud. For the website, look at Dynamic Yield, Bloomreach and Nosto. For the physical store, look at Personalisation Hub. You may need more than one of the three.',
			'method_h2'  => 'How this list works',
			'method'     => 'We make Personalisation Hub, so read this list with that in mind. It is grouped by use and in alphabetical order inside each group, not ranked. Every vendor is described from its own website, and the source is beside it.',
			'tables'     => array(
				array( 'h2' => 'Messaging and customer engagement', 'intro' => 'Choose from these when the job is the right message on the right channel: email, SMS, push, in-app and WhatsApp.', 'rows' => array( 'adobeajo', 'braze', 'clevertap', 'insider', 'klaviyo', 'moengage', 'salesforce', 'emarsys' ) ),
				array( 'h2' => 'On-site personalisation and merchandising', 'intro' => 'Choose from these when the job is what each shopper sees on your website: search, category pages, recommendations and tests.', 'rows' => array( 'adobetarget', 'bloomreach', 'dynamicyield', 'nosto' ) ),
				array( 'h2' => 'In-store personalisation', 'intro' => 'Choose this when the job is the store visit itself: the screens, the queue and the conversation with staff. Several platforms above can also use store data or reach a kiosk, as their rows say.', 'rows' => array( 'ph' ) ),
			),
			'keep_h2'    => 'How the three fit together',
			'keep'       => array(
				'You do not have to choose between them. Keep the platform that sends your messages and the one that runs your website, and add Personalisation Hub for the store.',
			),
			'adds_label' => 'What Personalisation Hub adds in the store:',
			'adds'       => array_column( omni_adds(), 'text' ),
			'data'       => $data,
			'also_label' => 'Replacing one vendor, or choosing between two? See',
			'cta'        => $cta,
			'visibility' => array( 'omnichannel-personalisation-05', 'omnichannel-personalisation-08' ),
		),
		'bloomreach-alternatives' => $alt(
			'bloomreach',
			'Bloomreach alternatives for retail',
			'Bloomreach Alternatives for Retail | Personalisation Hub',
			'Bloomreach alternatives for retail compared by what each is best at, with sources, and when to keep it and add Personalisation Hub for the store.',
			'Bloomreach alternatives for retail include Nosto and Dynamic Yield for on-site search, merchandising and recommendations, Klaviyo and Braze for email, SMS and app messages, and Insider One for journeys across channels. If Bloomreach already works online and the gap is the store, keep it and add Personalisation Hub for screens, queues and staff tablets.',
			array( 'nosto', 'dynamicyield', 'klaviyo', 'braze', 'insider' ),
			'Keep Bloomreach if its site search, merchandising, email and SMS already work well for you. Its Pathways framework can also be used to build a kiosk or a store associate app, so check that first. Add Personalisation Hub when you also want store screens, queues and staff tablets to respond to the customer.',
			'Replace Bloomreach if the website or the messages are the problem. It joins the two jobs, so decide which one matters most: choose an on-site platform for search and merchandising, or a messaging platform for email and SMS, from the table above.',
			array( 'omnichannel-personalisation-15' )
		),
		'braze-alternatives' => $alt(
			'braze',
			'Braze alternatives for retail',
			'Braze Alternatives for Retail | Personalisation Hub',
			'Braze alternatives for retail compared by what each is best at, with sources, and when to keep it and add Personalisation Hub for the physical store.',
			'Braze alternatives for retail include Klaviyo for ecommerce email and SMS, MoEngage and CleverTap for app-led messaging, Insider One for journeys on a customer data platform, and Salesforce Marketing Cloud for teams already on Salesforce. If Braze already works for you, keep it and add Personalisation Hub for the store: screens, queues and staff tablets.',
			array( 'klaviyo', 'moengage', 'clevertap', 'insider', 'salesforce' ),
			'Keep Braze if your email, SMS, push and in-app messages already run well on it, and add Personalisation Hub for the physical store. Personalisation Hub does not replace a messaging platform.',
			'Replace Braze if the messages are the problem: a missing channel, a missing integration or a price that no longer fits. If the agreed sale to Salesforce is why you are looking, ask both companies what it means for your contract before you move.',
			array( 'omnichannel-personalisation-16' )
		),
		'dynamic-yield-vs-salesforce-personalization' => array(
			'kind'       => 'vs',
			'title'      => 'Dynamic Yield vs Salesforce Personalization for retail',
			'h1'         => 'Dynamic Yield vs Salesforce Personalization for retail',
			'seo_title'  => 'Dynamic Yield vs Salesforce Personalization | Personalisation Hub',
			'meta'       => 'Dynamic Yield vs Salesforce Personalization for retail, side by side with sources: what each covers, what each does in store, and how to choose.',
			'answer'     => 'Choose Dynamic Yield for website personalisation, product recommendations and testing in one system. Choose Salesforce Personalization if your customer data is already in Salesforce, because it works from Salesforce Data 360 profiles. The third option is for the physical store: add Personalisation Hub to either one for screens, virtual queues and staff tablets.',
			'checked'    => '24 December 2026',
			'tables'     => array( array( 'h2' => 'Side by side', 'rows' => array( 'dynamicyield', 'sfpersonalization', 'ph' ) ) ),
			'keep_h2'    => 'Which one suits you?',
			'keep'       => array(
				'Choose Dynamic Yield if you want personalisation, recommendations, messaging and testing in one system. Its Experience APIs can also reach in-store kiosks.',
				'Choose Salesforce Personalization if your teams already work on Salesforce and use Data 360, or plan to. It needs Data 360, so count that in when you compare the two.',
				'Add Personalisation Hub, whichever you choose, when the gap is the physical store. It does not replace website personalisation, recommendations or testing.',
			),
			'adds_label' => 'What Personalisation Hub adds in the store:',
			'adds'       => array_column( omni_adds(), 'text' ),
			'data'       => $data,
			'also_label' => 'See also',
			'also'       => array( 'dynamic-yield-alternatives', 'salesforce-marketing-cloud-alternatives', OMNI_GUIDE ),
			'cta'        => $cta,
			'visibility' => array( 'omnichannel-personalisation-13' ),
		),
	);
}

/** One page's text with its derived parts: path, URL, the tables' rows and the page's own vendor from omni_vendors(), the note, the links. */
function omni_get( $slug ) {
	$pages = omni_pages();
	if ( ! isset( $pages[ $slug ] ) ) {
		return null;
	}
	$p         = $pages[ $slug ];
	$v         = omni_vendors();
	$p['slug'] = $slug;
	$p['path'] = '/' . $slug . '/';
	$p['url']  = OMNI_SITE . $p['path'];
	$p['cols'] = OMNI_COLS;
	foreach ( $p['tables'] as $i => $t ) {
		$p['tables'][ $i ]['rows'] = array_map( function ( $k ) use ( $v ) {
			return array( 'key' => $k ) + $v[ $k ];
		}, $t['rows'] );
	}
	$checked    = $p['checked'] ?? OMNI_CHECKED;
	$p['note']  = '"Best at" is our own summary. Vendor details are from each vendor\'s own website, checked ' . $checked . '.';
	$p['own']   = null;
	if ( isset( $p['vendor'] ) ) {
		$o        = $v[ $p['vendor'] ];
		$p['own'] = array(
			'label' => 'About ' . $o['name'] . ':',
			'text'  => $o['covers'] . ' In the store: ' . $o['store'],
			'src'   => $o['src'],
			'date'  => 'Checked ' . $checked . '.',
		);
	}
	$p['links'] = array();
	if ( 'guide' === $p['kind'] ) { // the guide links every other page
		$p['also'] = array_values( array_diff( array_keys( $pages ), array( $slug ) ) );
	}
	if ( isset( $p['also'] ) ) {
		foreach ( $p['also'] as $s ) {
			$p['links'][] = array( $pages[ $s ]['h1'], '/' . $s . '/' );
		}
	} else {
		$p['links'][] = array( $p['more'][0] . ': ' . lcfirst( $pages[ $p['more'][1] ]['h1'] ), '/' . $p['more'][1] . '/' );
	}
	return $p;
}

/** Source links (label => URL) as markdown. */
function omni_md_src( $src ) {
	$out = array();
	foreach ( $src as $label => $url ) {
		$out[] = '[' . $label . '](' . $url . ')';
	}
	return implode( ', ', $out );
}

/** The markdown twin (?format=md), in page order. $faq: [[question, answer markdown], ...], the approved entries; $updated "j F Y"; $live: the
 *  live slugs, so a twin never links a page that is not published yet (null: every link, for the tools and tests). */
function omni_twin( $slug, $updated = '', $faq = array(), $live = null ) {
	$c   = omni_get( $slug );
	$md  = '# ' . $c['h1'] . "\n\n> " . $c['meta'] . "\n\nSource: " . $c['url'] . "\n\n" . $c['answer'] . "\n\n";
	$md .= '' !== trim( (string) $updated ) ? 'Last updated: ' . trim( (string) $updated ) . "\n\n" : '';
	foreach ( $c['tables'] as $t ) {
		$md .= '## ' . $t['h2'] . "\n\n" . ( isset( $t['intro'] ) ? $t['intro'] . "\n\n" : '' );
		$md .= '| | ' . implode( ' | ', $c['cols'] ) . " |\n|" . str_repeat( ' --- |', count( $c['cols'] ) + 1 ) . "\n";
		foreach ( $t['rows'] as $r ) {
			$md .= '| **' . cmp_md_cell( $r['name'] ) . '** | ' . cmp_md_cell( $r['best'] ) . ' | ' . cmp_md_cell( $r['covers'] ) . ' | ' . cmp_md_cell( $r['store'] ) . ' | ' . omni_md_src( $r['src'] ) . " |\n";
		}
		$md .= "\n" . $c['note'] . "\n\n";
	}
	$md .= $c['own'] ? '**' . $c['own']['label'] . '** ' . $c['own']['text'] . ' Sources: ' . omni_md_src( $c['own']['src'] ) . '. ' . $c['own']['date'] . "\n\n" : '';
	$md .= '[' . $c['cta'][0] . '](' . $c['cta'][1] . ")\n\n";
	$md .= isset( $c['method'] ) ? '## ' . $c['method_h2'] . "\n\n" . $c['method'] . "\n\n" : '';
	$md .= '## ' . $c['keep_h2'] . "\n\n" . implode( "\n\n", $c['keep'] ) . "\n\n" . $c['adds_label'] . "\n\n";
	foreach ( $c['adds'] as $a ) {
		$md .= '- ' . $a . "\n";
	}
	$md   .= "\n" . $c['data'] . "\n\n";
	$links = array();
	foreach ( $c['links'] as $l ) {
		if ( null !== $live && ! in_array( trim( $l[1], '/' ), $live, true ) ) {
			continue;
		}
		$links[] = '[' . $l[0] . '](' . OMNI_SITE . $l[1] . ')';
	}
	if ( $links ) {
		$md .= ( isset( $c['also_label'] ) ? $c['also_label'] . ' ' . cmp_join_and( $links ) . '.' : implode( '', $links ) ) . "\n\n";
	}
	if ( $faq ) {
		$md .= "## Questions\n\n";
		foreach ( $faq as $qa ) {
			$md .= '### ' . $qa[0] . "\n\n" . $qa[1] . "\n\n";
		}
	}
	return $md . 'Try it: [' . $c['cta'][0] . '](' . $c['cta'][1] . ")\n";
}

/** llms.txt: a line per live page at the end of the "## Comparisons" section (made before "## Pricing and trial" when there is none). */
function omni_llms_filter( $text, $live_slugs ) {
	$text  = (string) $text;
	$lines = '';
	foreach ( array_merge( array( OMNI_GUIDE ), array_diff( array_keys( omni_pages() ), array( OMNI_GUIDE ) ) ) as $slug ) {
		$c = omni_get( $slug );
		if ( in_array( $slug, (array) $live_slugs, true ) && false === strpos( $text, $c['url'] . '?format=md' ) ) {
			$lines .= '- [' . $c['h1'] . '](' . $c['url'] . '?format=md): ' . $c['answer'] . "\n";
		}
	}
	if ( '' === $lines ) {
		return $text;
	}
	if ( preg_match( '/^## Comparisons\n\n((?:- [^\n]*\n)*)/m', $text, $m, PREG_OFFSET_CAPTURE ) ) {
		$at = $m[1][1] + strlen( $m[1][0] );
		return substr( $text, 0, $at ) . $lines . substr( $text, $at );
	}
	$sec = "## Comparisons\n\n" . $lines . "\n";
	$at  = strpos( $text, '## Pricing and trial' );
	return false === $at ? rtrim( $text ) . "\n\n" . rtrim( $sec ) . "\n" : substr( $text, 0, $at ) . $sec . substr( $text, $at );
}

/** robots.txt: each live page's path in the AI agents' allow group. */
function omni_robots_allow( $paths, $live_slugs ) {
	return array_values( array_unique( array_merge( (array) $paths, array_map( function ( $s ) { return '/' . $s . '/'; }, (array) $live_slugs ) ) ) );
}

/* ------------------------------------------------------------------ WordPress glue (cmp_page() decides what is live) */

/** The slugs of these pages that are live. */
function omni_live_slugs() {
	return array_values( array_filter( array_keys( omni_pages() ), __NAMESPACE__ . '\\cmp_live' ) );
}

/** A live page's twin, with its approved questions once it has any. */
function omni_live_twin( $slug ) {
	$p   = cmp_page( $slug );
	$faq = $p && function_exists( __NAMESPACE__ . '\\faq_entries_page_moved' ) && faq_entries_page_moved( (int) $p->ID ) ? faq_entries_qa_md( (int) $p->ID ) : array();
	return omni_twin( $slug, cmp_updated( $slug ), $faq, omni_live_slugs() );
}

/** The page being viewed, or null. */
function omni_current_slug() {
	foreach ( array_keys( omni_pages() ) as $slug ) {
		if ( cmp_is_page( $slug ) ) {
			return $slug;
		}
	}
	return null;
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_CMP_TEST' ) && ! function_exists( __NAMESPACE__ . '\\omni_hooked' ) ) {
	function omni_hooked() {
		return true;
	}
	add_action( 'wp_head', function () {
		$slug = omni_current_slug();
		if ( null !== $slug ) {
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( OMNI_SITE . '/' . $slug . '/?format=md' ) . '">' . "\n";
		}
	}, 21 );
	add_filter( 'ph_llms_txt', function ( $text ) {
		return omni_llms_filter( $text, omni_live_slugs() );
	}, 29 );
	add_filter( 'ph_agent_extra_pages', function ( $pages ) {
		foreach ( omni_live_slugs() as $slug ) {
			$c     = omni_get( $slug );
			$pages = array_merge( (array) $pages, array( array( 'title' => $c['h1'], 'url' => $c['url'], 'summary' => $c['meta'], 'md' => omni_live_twin( $slug ) ) ) );
		}
		return $pages;
	} );
	add_filter( 'ph_ai_robots_allow', function ( $paths ) {
		return omni_robots_allow( $paths, omni_live_slugs() );
	} );
	add_action( 'template_redirect', function () {
		if ( ! isset( $_GET['format'] ) || 'md' !== sanitize_key( wp_unslash( $_GET['format'] ) ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		$slug = omni_current_slug();
		if ( null === $slug ) {
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/markdown; charset=utf-8' );
		header( 'Link: <' . OMNI_SITE . '/' . $slug . '/>; rel="canonical"' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: public, max-age=300' );
		echo omni_live_twin( $slug ); // phpcs:ignore WordPress.Security.EscapeOutput -- plain-text markdown.
		exit;
	}, -1 );
}
