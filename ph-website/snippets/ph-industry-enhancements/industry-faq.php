<?php
/**
 * Answer-first copy for the industry pages (12 Dec 2026): the one source for each page's visible definition sentence, its closing
 * FAQ, the FAQPage JSON-LD and the FAQ section of its markdown twin (industry-answers.php reads it; data( 'industry-faq.php' )).
 * Key => [ 'definition' => one sentence, 'faq' => [ [ question, answer ] or [ question, answer, [ link text, path ] ], ... ] ].
 * Every answer's first sentence answers the question and the whole answer is 40 to 80 words (tests/industry-answers.test.php).
 * Plain text only (no HTML); live features only; no client, prospect or vendor names; "personalisation" with an S. Only the
 * features page targets the white label retail media phrase as a keyword: these pages may answer the question and link there.
 * An industry without an entry keeps its Elementor FAQ and the static FAQPage in ld.php as they are.
 *
 * The three retail media pages (12 Dec 2026), one reader and one main question each, linking to each other with "If you are a ..."
 * pointers: 'retail-media' (retailers with their own stores), 'run-your-own-rmn' (operators running a network across venues they
 * don't own; its FAQ is operator_faq() in operator-content.php) and 'white-label-retail-media-platform' (buyers comparing platforms;
 * its FAQ is page 3266 in the PH Agent Endpoint snippet's faq-data.php, and its opening paragraph is its definition). 'howto' is the
 * main question, printed as an H2 with numbered steps near the top. Programmatic and DSP selling
 * is live since Release 5.0 (14 Dec 2026, ticket j8412XmF0hPmSjpKvtCI): it is never described as coming, DSPs are never named,
 * and only the Retail Media answers that ask about it (the DSP group in tests/industry-answers.test.php) mention it. See industry-answers.php for 'pointers', 'howto', 'path' and 'one_h1'.
 * The White Label page (14 Dec 2026, ticket caZ3r0V9DylWxr6e9Xn6) has one 'pointer_line' under its buttons in place of the pointers,
 * its 'Last updated' at the end of the page ('updated_end'), the HowTo JSON-LD of its steps ('howto_ld') and the Build / Join /
 * White label table ('compare'; generic descriptions, no vendor names, the White label column only claims the page already makes).
 * Run Your Own RMN, Retail Media, Fuel & Convenience and Grocery (14 Dec 2026, ticket 4CtWuldbFaHYH1KWJGXD) share the White Label
 * page's clean hero, built in Elementor: H1, subhead, ONE intro paragraph that opens with the definition ('intro', which the page shows
 * word for word), the buttons, and on the two retail media pages one small pointer line ('hero_pointer', typed in Elementor with CSS ID
 * ph-ind-pointer-line). The snippet prints nothing in these heroes (no definition block, no pointers, no date): 'intro' and
 * 'hero_pointer' feed the markdown twin and the SoftwareApplication description only, and 'updated_end' prints "Last updated" once
 * at the end of the main content. The page's target search is carried by its title, H1 and FAQ (tests/seo-targets.test.php).
 */
return [
	'convenience' => [
		'definition'  => 'Personalisation Hub is in-store personalisation and retail media software for fuel and convenience networks, self-hosted in your own AWS account.',
		'intro'       => 'Personalisation Hub is in-store personalisation and retail media software for fuel and convenience networks, self-hosted in your own AWS account. It uses your app and loyalty data, the time and the weather to put the right offer on every screen from pump to counter, so more customers walk in and buy.',
		'updated_end' => true,
		'faq'         => [
			[
				'What software can a convenience store chain use to personalise offers in store?',
				'A convenience chain can use Personalisation Hub, in-store personalisation and retail media software that runs in its own AWS account. It combines live store context (time, weather and stock) with your own CDP, CRM and loyalty data, and picks the offer for each moment on the mobile app, fuel pump screen, shopfront screen and counter screen. Every result is measured from screen to sale.',
			],
			[
				'Can fuel pump and forecourt screens show personalised offers?',
				'Yes. Fuel pump and forecourt screens at a gas station can show offers chosen for the moment: app members are recognised at the pump and offered something inside that fits the time of day, the weather and what is in stock. Shopfront screens add audience-aware creative with a dynamic QR code for the offer, and the same campaign follows through to the counter screen.',
			],
			[
				'How do convenience retailers turn fuel-only customers into in-store shoppers?',
				'They give fuel-only customers a reason to walk in while they are still at the pump. Personalisation Hub recognises app members at the pump and offers something inside that fits the moment, such as a free coffee with today\'s fill, then repeats it on the shopfront and counter screens. Fuel-to-store conversion is measured, so you can see which offers bring people in.',
			],
			[
				'What is a retail media network for convenience stores, and how do suppliers pay for screen time?',
				'A retail media network for convenience stores sells your forecourt, counter and in-store screens to suppliers as advertising. Suppliers book screen time by site and by daypart, upload their creative and pay you a media fee, and they often fund the offer too, such as two frozen drinks for $4 on a hot afternoon. Suppliers book and manage campaigns themselves, so it needs no extra ad operations team.',
			],
			[
				'How can loyalty app data personalise offers on store screens?',
				'Loyalty app data tells Personalisation Hub who is at the pump or in the store and what they usually buy, so the screens can show an offer that fits. An app member who only buys fuel can be offered a coffee, and a lapsed member can get a win-back meal deal. The data stays in your own AWS account, and suppliers see results, never the raw data.',
			],
			[
				'What should a convenience chain look for in a digital signage platform?',
				'Look for a forecourt digital signage platform that works on the screens you already have, changes content by site, daypart, weather and stock, and uses your own loyalty data without sharing it. It should manage every store and screen centrally, let suppliers buy screen time, measure results against sales and run on infrastructure you control. Personalisation Hub does all of this in your own AWS account.',
			],
			[
				'Can we run our own in-store media network in our own AWS account?',
				'Yes. Personalisation Hub is self-hosted in your own AWS account (VPC) and on your own domain, so your in-store media network, its audiences and its sales results stay under your control. You sell forecourt, counter and in-store screens under your own brand, suppliers book their own campaigns, and the platform is billed through your AWS account.',
			],
			[
				'How is in-store media measured against sales?',
				'In-store media is measured by matching every exposure to sales. Personalisation Hub links each campaign and screen to the purchases that followed, so you and your suppliers see the incremental result, store by store, rather than a count of plays. The same closed loop optimises each campaign\'s next version, and suppliers who can see what sold are more likely to book again.',
			],
			[
				'How do you advertise on fuel pump screens?',
				'You book screen time on the pump screens of the gas stations you want, by daypart, through the retailer\'s self-service. With Personalisation Hub, suppliers and brands choose sites, screens and dates, upload their creative and book the campaign themselves, while the retailer decides which screens and dayparts can be sold. Ads can change with the time of day, weather and stock, and app members can be offered something to buy inside.',
			],
			[
				'Should a fuel retailer join a forecourt media network or run its own?',
				'Run its own if it wants to keep the media revenue, the loyalty data and the supplier relationships. Joining a forecourt media network is less work, but that network sells your screens, sets the prices and pays you a share. Running your own on a self-service platform means suppliers book the pump, shopfront and counter screens themselves, so a small team can sell and report campaigns across every site.',
			],
			[
				'Does pump and forecourt media drive in-store sales?',
				'Yes. Pump and forecourt screens drive in-store sales when they give drivers a reason to walk in, such as a coffee or meal deal that fits the time of day and the weather. Personalisation Hub follows the offer through to the shopfront and counter screens, matches every exposure to sales and measures fuel-to-store conversion, so you can see which offers bring drivers inside and which don\'t.',
			],
			[
				'How often should a convenience retailer message loyalty members?',
				'Message loyalty members when there is a reason to, not on a fixed schedule. The best moment is when they are on site, at the pump, the shopfront or the counter, where an offer that fits the time, weather and stock can be used straight away. Personalisation Hub picks those moments from your own loyalty data and measures what each offer sold, so you can drop the messages that don\'t sell.',
			],
			[
				'How do you stop pump screens annoying drivers?',
				'Mix useful content with the ads and make every message fit the moment. Pump screens can show today\'s offers, local information and products from inside the store alongside paid supplier ads, and you decide how many campaigns play in each rotation and how many slots suppliers can buy. Content changes by site, daypart, weather and stock, so drivers see fewer, more relevant messages during the fill.',
			],
			[
				'Do we need new screens?',
				'No. Personalisation Hub works with any digital signage device, alongside the check-in, app and data systems you already run. Its player runs on the signage hardware you have, so you can start with the pump, window and counter screens already in your stores and add screens only where you want more reach.',
			],
			[
				'Can we run it across thousands of stores?',
				'Yes. Content, localisation and device monitoring are managed centrally for every store and screen, on infrastructure that scales in your own AWS account. Head office sets a campaign once, and each site gets the version that fits its location, daypart, weather and stock, so a national network runs from one place.',
			],
			[
				'How do we get started?',
				'Start a 30-day free trial on AWS Marketplace and run it in one store. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. After the trial it\'s simply added to your AWS bill, and you can cancel any time, so you can prove results in one site before you roll out.',
			],
		],
	],
	'grocery'     => [
		'definition'  => 'Personalisation Hub is in-store personalisation and retail media software for supermarkets and grocers, self-hosted in your own AWS account.',
		'intro'       => 'Personalisation Hub is in-store personalisation and retail media software for supermarkets and grocers, self-hosted in your own AWS account. Your loyalty data already knows what each shopper buys, and Personalisation Hub brings it into the aisle, so screens, the app and the deli counter respond to who\'s shopping right now.',
		'updated_end' => true,
		'faq'         => [
			[
				'What is an in-store personalisation platform for supermarkets?',
				'An in-store personalisation platform decides what each screen, app and store site shows, moment by moment, for the shoppers in front of it. Personalisation Hub combines live store context (time, weather and stock) with your own CDP, CRM and loyalty data, and personalises entrance screens, smart shelves, your app and your website in real time, inside your own AWS account.',
			],
			[
				'How can supermarkets use loyalty data on in-store screens?',
				'Supermarkets use loyalty data to decide what plays at the door and on the shelf for the shoppers who are there. Loyalty check-in and the live audience mix choose the content, so a lapsed Gold member can see double points on barbecue lines on a sunny Saturday. Your loyalty data is activated inside your own AWS account and is never shared with anyone.',
			],
			[
				'What is an in-store retail media platform for grocery retailers?',
				'An in-store retail media platform lets a grocer sell its aisle, end-cap and entrance screens, app and website to suppliers as advertising. With Personalisation Hub, suppliers choose stores, screens and dates and upload creative themselves, audiences are built from your loyalty data inside your own cloud, and every sale is proven back to the supplier that paid for it.',
			],
			[
				'How do grocers prove in-store media drove sales (closed-loop measurement)?',
				'Grocers prove it with closed-loop measurement: every exposure is matched back to checkout and sales data. Personalisation Hub links each sale to the campaigns and screens that drove it, so suppliers see the incremental result rather than raw data, and you see which screens paid for themselves. The same loop optimises each campaign\'s next version.',
			],
			[
				'Can supermarket digital signage be personalised with AI?',
				'Yes. Personalisation Hub is AI-native digital signage: it picks the next best experience for each screen from live store context and your own customer data, and its closed loop learns from sales to optimise each campaign\'s next version. AI agents can also create campaigns for your team, and everything runs inside your own AWS account.',
			],
			[
				'Can a grocer run a white-label retail media network themselves?',
				'Yes. Personalisation Hub runs in your own AWS account and on your own domain, so the retail media network carries your brand, your audiences and sales data stay with you, and suppliers book campaigns through self-service. You can start in one store, prove the results and then roll out across the estate. The features page explains how the platform works.',
				[ 'How the retail media platform works', '/white-label-retail-media-platform/' ],
			],
			[
				'Can shoppers leave a deli or service counter queue and come back when called?',
				'Yes. Shoppers scan the QR code on the counter display, join the queue from their phone and pick what they are there to buy, such as sliced meats or cheese, then keep shopping until they are called back to the counter. Staff see each reason, and screens can play offers that match what the people in the queue want, so waiting time becomes shopping time.',
			],
			[
				'How much does supermarket digital signage cost, and how fast does it pay back?',
				'It depends on how many stores and screens you run, so use the calculator on this page to estimate the return for your own stores. Personalisation Hub runs on the screens you already have, which keeps the hardware cost down. Start with a 30-day free trial on AWS Marketplace; after the trial it is added to your AWS bill, so you can see it pay back in one store before you roll out.',
			],
			[
				'Where should screens go in a supermarket?',
				'Put screens where shoppers make decisions: at the entrance, at the end of aisles, on the shelf edge and at deli and service counters. Entrance screens set out the day\'s offers, aisle and shelf-edge screens reach shoppers next to the product, and counter screens turn waiting time into shopping time. Start with the screens you already have, then add more where suppliers want to book and where results show they sell.',
			],
			[
				'Can an independent or regional grocer run its own retail media network?',
				'Yes. A regional grocer can run its own network without an ad operations team, because Personalisation Hub works on the screens it already has and suppliers book campaigns through self-service. Start in one store on the 30-day free trial, prove the results to your first suppliers and roll out store by store. Independent grocers can also be brought together into one network by an operator.',
				[ 'Run your own retail media network', '/run-your-own-rmn/' ],
			],
			[
				'What happens to shoppers\' loyalty data?',
				'It stays in your own AWS account. Personalisation Hub is self-hosted, so audiences are built and activated inside your own cloud from your CDP, CRM and loyalty data, and the data is never shared. Suppliers and advertisers see reach and sales results, never the underlying shopper data, which keeps you in control of who can reach which audiences and protects the trust of your shoppers.',
			],
			[
				'Do we need new screens?',
				'No. Personalisation Hub works with any digital signage device, alongside the check-in, app and data systems you already run. Its player runs on the signage hardware you have, so your supermarket digital signage can start with the entrance, aisle and shelf-edge screens already in your stores and add screens only where you want more reach.',
			],
			[
				'How do we get started?',
				'Start a 30-day free trial on AWS Marketplace and run it in one store. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. After the trial it\'s simply added to your AWS bill, and you can cancel any time, so you can prove results in one store before you roll out.',
			],
		],
	],
	'retail-media' => [
		'definition'   => 'Personalisation Hub is in-store personalisation and retail media software for retailers launching their own retail media network, self-hosted in your own AWS account.',
		'intro'        => 'Personalisation Hub is in-store personalisation and retail media software for retailers launching their own retail media network, self-hosted in your own AWS account. Earn new revenue from the screens, app and website you already own: advertisers book campaigns themselves, and every sale is proven back to the advertiser that paid for it.',
		'hero_pointer' => [
			[ 'Building a network across venues you don\'t own? See', 'Run Your Own RMN', '/run-your-own-rmn/' ],
			[ 'Comparing platforms? See the', 'White Label Retail Media Platform', '/white-label-retail-media-platform/' ],
		],
		'updated_end'  => true,
		'howto'      => [
			'q'     => 'How does a retailer launch an in-store retail media network?',
			'steps' => [
				[ 'Install it in your own AWS account', 'Deploy Personalisation Hub from AWS Marketplace into your own AWS account and connect the screens, app and website you already run. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing.' ],
				[ 'Connect your first-party data', 'Connect your CDP, CRM and loyalty data, so audiences are built inside your own cloud and never shared.' ],
				[ 'Choose what you sell', 'Decide which stores, screens and dayparts brands and suppliers can book, alongside your own promotions.' ],
				[ 'Open advertiser self-service', 'Brands and suppliers choose stores, screens and dates, upload their creative and book campaigns themselves.' ],
				[ 'Prove it, then roll out', 'Closed-loop measurement matches every exposure to sales, so advertisers see the incremental result. Start in one store on the 30-day free trial, then roll out across your stores.' ],
			],
		],
		'faq'        => [
			[
				'What is an in-store retail media platform?',
				'An in-store retail media platform lets a retailer sell its store screens, app and website to brands and suppliers as advertising, and prove the sales that advertising drove. With Personalisation Hub it runs in your own AWS account: advertisers book campaigns themselves, audiences come from your own first-party data, and every exposure is matched to sales with closed-loop measurement.',
			],
			[
				'How does a retailer launch an in-store retail media network?',
				'A retailer launches one in five steps: install the platform, connect first-party data, choose what to sell, open advertiser self-service and measure against sales. With Personalisation Hub you start with the screens, app and website you already have, run it in one store on a 30-day free trial, prove the results to your first advertisers and then roll out across your stores.',
			],
			[
				'How do brands and suppliers buy screen time in our stores?',
				'Brands and suppliers buy screen time through self-service, in a direct deal with you: they choose stores, screens and dates, upload their creative and book the campaign themselves. You decide which audiences and screens they can reach, audiences are built from your own loyalty data, and campaigns keep optimising as results come in, so it needs no extra ad operations team.',
			],
			[
				'How is in-store retail media measured against sales (closed-loop measurement)?',
				'In-store retail media is measured with closed-loop measurement: every exposure is matched back to checkout and sales data. Personalisation Hub links each sale to the campaigns and screens that drove it, so advertisers see the incremental result rather than a count of plays or the raw data, and you see which screens pay for themselves. The same loop optimises each campaign\'s next version.',
			],
			[
				'Should a retailer build, buy or join a retail media network?',
				'Most retailers with their own stores should buy a platform and run the network themselves. Building the software in-house is a large engineering project, and joining a network or handing it to a media partner gives away control of the screens, inventory, shopper data and a share of the revenue. A self-hosted platform such as Personalisation Hub runs in your own AWS account, so you keep all four and advertisers book through self-service.',
			],
			[
				'How much should a retailer charge brands for in-store screen ads?',
				'Charge what your audience and its proven sales are worth to the brands that sell in your stores. In a direct deal, a brand buys slots in your screen rotation, by store, screen and daypart, at a fixed price over an agreed period, and you set the price of each deal. Closed-loop sales results are what support a higher price when the brand renews.',
			],
			[
				'How do you prove in-store media drove extra sales, not sales that would have happened anyway?',
				'You compare sales of the advertised products with what they would have been without the campaign, which is called incremental lift. That comparison needs a baseline, such as similar stores that did not run the campaign or the same stores in a period without it. Personalisation Hub supplies the data it is built on: every exposure matched to checkout and sales of the advertised products, store by store and screen by screen.',
			],
			/* 15 Dec 2026 (KmslnZNbO5nA4kXK3Ftp): media revenue stays the lead story; these three answer the bigger joint opportunity. */
			[
				'Is retail media only about selling ad space?',
				'No. Selling screen time to brands is the first revenue line, and for most retail media teams the main one, but it is not the whole prize. Personalised offers on your in-store screens, shown at the moment of decision, drive incremental sales for you and the brand together. Endemic brands, the brands you already stock, get more from every advertising dollar, and you earn media revenue plus the extra sales.',
			],
			[
				'How do personalised in-store offers increase sales for retailers and brands?',
				'Personalised in-store offers increase sales by showing each shopper an offer that fits them and the moment, on the screen in front of them while they decide. A brand funds the offer for a product you already stock, and the screen picks it using your loyalty data, the store, the time, the weather and stock. More shoppers buy, so you sell more and the brand gets measurable incremental sales from its spend.',
			],
			[
				'How do computer vision and edge AI improve in-store retail media results?',
				'Computer vision and edge AI let a screen react to who is in front of it right now. Optional computer vision runs on the display\'s own device at the edge, uses only anonymous audience attributes such as age and gender, and stores no images of shoppers. Combined with your loyalty data, the store, the time, the weather and stock, the screen picks the best version of each campaign, and every result improves the next.',
			],
			[
				'How much loyalty data or audience does a retailer need to start?',
				'You can start with no loyalty data at all, because screens can already change content by store, time of day, weather and stock. Connecting your loyalty, CRM and CDP data later adds audiences that advertisers can target and sales they can be measured against, all inside your own AWS account. Start in one store on the 30-day free trial and connect more data as the network grows.',
			],
			[
				'Who runs a retail media network day to day?',
				'A small team inside the retailer runs it: someone who sells to brands and suppliers, and someone who plans the screens and reports results. Personalisation Hub handles most of the rest. Advertisers choose stores, screens and dates, upload their creative and book campaigns themselves, campaigns keep optimising as results come in, and the AI campaign agent can build creative from a brief, so you need no extra ad operations team.',
			],
			[
				'Will in-store ads annoy shoppers?',
				'No. In-store ads don\'t annoy shoppers when they are relevant and mixed with useful content. You decide how many campaigns play in each screen rotation and how many of those slots brands can buy, so your own offers, services and store information keep their place. Content changes with the time of day, weather, stock and the shoppers in front of the screen, so people see fewer, better-matched messages instead of the same ad on repeat.',
			],
			[
				'Can in-store screens be sold programmatically through DSPs?',
				'Yes. You can sell slots to DSP buyers over standard OpenRTB: direct deals, programmatic guaranteed and open auction for unsold slots. It\'s an extra revenue stream on the inventory you already sell. DSPs bid on the slot. Your environment decides what plays. Your data and targeting rules are never sent to the buyer.',
			],
			[
				'Can DSPs see our shopper or loyalty data?',
				'No. A DSP\'s bid carries a price, the advertiser and a creative reference, and nothing about your shoppers. Your audiences and targeting rules stay inside your own AWS account, and the choice of which campaign plays is made on the screen.',
			],
			[
				'Can a programmatic campaign be personalised to the shopper at the screen?',
				'Yes. The advertiser sets up localised and personalised versions in your platform and you approve them. When the DSP\'s bid wins, the screen plays the version that fits the moment, including for a loyalty member who has checked in.',
			],
			[
				'How do retailers sell in-store screen advertising to brands?',
				'Each screen\'s rotation is split into slots. The retailer keeps some for its own campaigns and sells the rest: as a direct deal with a brand, as a programmatic guaranteed deal through a DSP, or in open auction for slots left unsold. Brands sign in, build their campaigns and target them with only the criteria the retailer offers, and nothing plays until the retailer approves it.',
			],
			[
				'How do in-store screens connect to DSPs?',
				'Over standard OpenRTB. Each screen\'s slots are offered as programmatic inventory, in open auction or as deals for named buyers. The bid request carries the slot, the screen\'s location and venue type, and the floor price, but never shopper or loyalty data. When a bid wins, the advertiser\'s approved creative plays in the slot.',
			],
			[
				'What\'s the difference between a retail media platform and digital signage software?',
				'Digital signage software schedules content on screens. A retail media platform also sells screen slots to advertisers, lets them target and book campaigns, gives the retailer approval over what plays, and measures results against sales. Personalisation Hub does both from one platform, self-hosted in the retailer\'s own AWS account.',
			],
			[
				'Do we need new screens?',
				'No. Personalisation Hub works with any digital signage device, alongside the check-in, app and data systems you already run. Its player runs on the signage hardware you have, so you can start with the entrance, aisle and counter screens already in your stores and add screens only where you want more reach.',
			],
			[
				'Do advertisers get access to our shopper data?',
				'No. Audiences are built and activated inside your own cloud, from your own CDP, CRM and loyalty data. Advertisers see reach and sales results, never the underlying shopper data, which keeps you in control of who can reach which audiences and protects the trust that makes your network worth buying.',
			],
			[
				'How do we get started?',
				'Start a 30-day free trial on AWS Marketplace and run it in one store. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. After the trial it\'s simply added to your AWS bill, and you can cancel any time, so you can prove results to your first advertisers before you roll out.',
			],
		],
	],
	'run-your-own-rmn' => [
		'path'         => '/run-your-own-rmn/',
		'definition'   => 'Personalisation Hub is a white label retail media and in-store personalisation platform, self-hosted in your own AWS account.',
		'intro'        => 'Personalisation Hub is a white label retail media and in-store personalisation platform, self-hosted in your own AWS account. Launch your own retail media network in an industry you love: sign up independent retailers and venues, sell screen time to brands, and help those venues convert more shoppers in store.',
		'hero_pointer' => [
			[ 'Launching media in your own stores? See', 'Retail Media For Retailers', '/industries/retail-media/' ],
			[ 'Comparing platforms? See the', 'White Label Retail Media Platform', '/white-label-retail-media-platform/' ],
		],
		'updated_end'  => true,
		'howto'      => [
			'q'     => 'How do I start my own retail media network?',
			'steps' => [
				[ 'Register your interest', 'Tell us the industry you want to run your network in and the relationships you have in it. We send an information pack and book a 20-minute call.' ],
				[ 'Get set up', 'We onboard you onto the white label platform in your own AWS account, with the playbooks, templates and sales framework you need to launch.' ],
				[ 'Sign up venues', 'Sign up venues of one kind, such as golf clubs, and put a media player on each screen. The platform runs on any signage player.' ],
				[ 'Win your first advertisers', 'Sell screen time to brands through direct deals, starting with the endemic brands your venues stock, with time to get up and running before you pay for the platform.' ],
				[ 'Grow on outcomes', 'Once you\'re live, our model is based on outcomes, so we only grow when you do, and you choose your own commercial model with venues. Report plays and views by screen and venue, match results to sales where venues share their sales data, and add venues and screens to grow your income.' ],
			],
		],
	],
	'white-label-retail-media-platform' => [
		'path'         => '/white-label-retail-media-platform/',
		'one_h1'       => true,
		'pointer_line' => [
			[ 'Launching media in your own stores? See', 'Retail Media For Retailers', '/industries/retail-media/' ],
			[ 'Building a network across venues you don\'t own? See', 'Run Your Own RMN', '/run-your-own-rmn/' ],
		],
		'updated_end'  => true,
		'howto_ld'     => true,
		'howto'        => [
			'q'     => 'How Do You Launch A Retail Media Network On A White Label Platform?',
			'steps' => [
				[ 'Install it in your own AWS account', 'Deploy Personalisation Hub from AWS Marketplace into your own AWS account (VPC). Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing.' ],
				[ 'Brand it as yours', 'Add your name, logo and domain, so advertisers and shoppers deal with your own retail media network.' ],
				[ 'Connect your screens and data', 'Register the screens and players already in your stores, and build audiences from your own customer data inside your environment.' ],
				[ 'Open advertiser self-service', 'Advertisers create their own ads and campaigns, targeted at the audiences and screens you allow, and the platform keeps optimising them.' ],
				[ 'Report the sales', 'Closed loop measurement connects ad exposure to in-store and online sales, so advertisers see the sales their campaigns drove.' ],
			],
		],
		'compare'      => [
			'h'    => 'Build, Join Or White Label: Which Retail Media Route Fits?',
			'cols' => [ 'Build in-house', 'Join a third-party network', 'White label platform' ],
			'rows' => [
				[ 'Time to launch', 'Usually a long project: the technology has to be designed, built and tested before the first campaign runs', 'Typically quick to start, on the network operator\'s timetable', 'Installs in your own AWS account in about 1 hour 15 minutes' ],
				[ 'Brand advertisers see', 'Your own brand', 'Typically the network operator\'s brand', 'Your own brand: your name, logo and domain' ],
				[ 'Who owns the data', 'You, in the systems you build and run', 'Typically shared with, or held by, the network operator', 'You: shopper and sales data stay in your own AWS account' ],
				[ 'Who owns advertiser relationships', 'You, through your own sales team', 'Typically the network operator, who sells to the brands', 'You: advertisers buy from your network and run their own campaigns through self-service' ],
				[ 'Upfront technology cost', 'The full cost of designing, building and running the technology', 'Typically little or none, in exchange for a share of media revenue', 'No build cost: a 30-day free trial, then billed through your AWS account' ],
			],
		],
	],
];
