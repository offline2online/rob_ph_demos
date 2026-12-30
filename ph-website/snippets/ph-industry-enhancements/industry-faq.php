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
 * main question, printed as numbered step tiles near the top ('look': the section's eyebrow, accent and width). Programmatic and DSP selling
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
		'connected'   => [ 'Personalisation Hub brings omnichannel personalisation to fuel and convenience: the same first-party data decides what your app, your website and every screen from pump to counter show, so each customer gets one connected experience from an app offer to the till. See how ', [ 'omnichannel personalisation', '/personalisation/' ], ' carries an app offer onto the forecourt, how ', [ 'connected retail experiences', '/connected-retail-experiences/' ], ' let a customer drive a screen from their own phone, and how ', [ 'retail digital signage', '/digital-signage/' ], ' picks the right offer for every moment.' ],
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
		'connected'   => [ 'Personalisation Hub brings omnichannel personalisation to supermarkets: the same first-party data decides what your app, your website and every screen in the aisle show, so each shopper gets one connected experience from an online list to the checkout. See how ', [ 'omnichannel personalisation', '/personalisation/' ], ' carries an online shop into the store, how ', [ 'connected retail experiences', '/connected-retail-experiences/' ], ' let a shopper drive a screen from their own phone, and how ', [ 'retail digital signage', '/digital-signage/' ], ' picks the right offer for every aisle.' ],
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
		'connected'    => [ 'Retail media works best as part of omnichannel personalisation: the same first-party data decides what your app, your website and every store screen show, so shoppers get one connected experience and advertisers reach them across every channel you own. See how ', [ 'omnichannel personalisation', '/personalisation/' ], ' joins online and in-store, how ', [ 'connected retail experiences', '/connected-retail-experiences/' ], ' let a shopper drive a screen from their own phone, and how ', [ 'retail digital signage', '/digital-signage/' ], ' decides what each screen plays.' ],
		'howto'      => [
			'q'     => 'How does a retailer launch an in-store retail media network?',
			'look'  => [ 'eyebrow' => 'Launch plan', 'tone' => 'pink' ],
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
			'look'  => [ 'eyebrow' => 'Getting started', 'tone' => 'blue', 'width' => 1216 ],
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
			'look'  => [ 'eyebrow' => 'Launch steps', 'tone' => 'blue', 'width' => 1260 ],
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
	/*
	 * The six other industry pages (15 Dec 2026, ticket HUjKekXDdgYX69DEh6wy, "Search & AI: industry pages, signage and connected
	 * wording"): each page's closing FAQ, grown from three questions to eight or nine buyer questions for "<industry> digital signage"
	 * and "<industry> personalisation" searches, with at least one on digital signage, one on phone-to-screen or QR control and one on
	 * joining online and in-store. Same rules as above (answer-first, 40 to 80 words, live features only, no names). The page's
	 * three earlier questions are kept, their answers grown to the same rule. Their slogan H1s and heroes are unchanged, so these
	 * entries carry no 'definition' or 'intro'. Where a question touches retail media, media revenue leads and the joint incremental
	 * sales opportunity is the second layer (Rob, 15 Dec 2026). Each question's source is recorded on the ticket.
	 */
	'pharmacy' => [
		'llms_faq'  => true,
		'connected' => [ 'Personalisation Hub brings omnichannel personalisation to pharmacies: the same first-party data decides what your app, your website and every screen in the pharmacy show, so each customer gets one connected experience from an online order to the counter. See how ', [ 'omnichannel personalisation', '/personalisation/' ], ' carries an online visit into the pharmacy, how ', [ 'connected retail experiences', '/connected-retail-experiences/' ], ' let a customer drive a screen from their own phone, and how ', [ 'retail digital signage', '/digital-signage/' ], ' picks the right campaign for every moment.' ],
		'faq'       => [
			[
				'What is pharmacy digital signage?',
				'Pharmacy digital signage is the screens in a pharmacy window, aisles, waiting area and counter, managed centrally to show health, service and product messages. With Personalisation Hub each screen chooses what to play from the time, the weather, stock and who is waiting, so front-of-house promotions, service information and queue updates reach the right customer at the right moment, in every pharmacy.',
			],
			[
				'What should pharmacy screens show while customers wait for a prescription?',
				'Pharmacy screens should show the queue and wait time first, then helpful content that fits the moment: services such as vaccinations or health checks, seasonal health tips and front-of-house offers. Personalisation Hub joins the virtual queue and appointments to the screens, so a waiting customer sees when they will be served, and the campaign changes with the time of day, the weather and stock.',
			],
			[
				'How does personalisation work in a pharmacy?',
				'Personalisation in a pharmacy means each screen, the app and the website show what suits the customer and the moment. Personalisation Hub combines live store context (time, weather and stock) with your own CDP, CRM and loyalty data, then picks the campaign for each screen and hands the customer over to the pharmacist with the context they need, all inside your own AWS account.',
			],
			[
				'Can customers control a pharmacy screen from their phone?',
				'Yes. With QR Control a pharmacy screen shows a QR code that keeps changing; the customer scans it with their phone camera and the phone becomes the remote control, with nothing to download. They choose a product guide or a service on the phone and it plays on the screen, while the next step, such as joining the queue, appears on their phone.',
			],
			[
				'How do we connect our app and website with the pharmacy?',
				'You connect them by letting the app, the website and the pharmacy work from the same customer context. Your CDP, CRM or loyalty data reaches Personalisation Hub, and check-in by virtual queue, appointment, click and collect or a QR scan tells it who has arrived, so an online order or a booked service carries straight through to the screens and the counter.',
			],
			[
				'Is customer health information used for targeting?',
				'No. Targeting and advertising use aggregate or de-identified data only, and promotions apply to front-of-house products only, never to products that need pharmacist approval. The pharmacist view is for serving the customer, never for advertising. The platform runs in your own AWS account, so customer data stays under your control and suppliers see campaign results, never the data behind them.',
			],
			[
				'Can a pharmacy earn retail media revenue from its screens?',
				'Yes. Suppliers can book your pharmacy screens as a retail media channel: they choose pharmacies, screens and dates, upload their creative and pay you a media fee, and closed-loop measurement proves the sales each campaign drove. On top of that media revenue, personalised front-of-house offers are a joint opportunity: extra in-store sales shared between you and the brands that fund them.',
			],
			[
				'Do we need new screens?',
				'No. Personalisation Hub works with any digital signage device, alongside the check-in, app and data systems you already run. You register the screens and players already in your pharmacies, and the platform manages what each one plays centrally, so you can start with the hardware you have and add screens only where they earn their place.',
			],
			[
				'How do we get started?',
				'Start a 30-day free trial on AWS Marketplace and run it in one pharmacy. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. After the trial it\'s simply added to your AWS bill, and you can cancel any time, so you can prove results in one pharmacy before you roll out.',
			],
		],
	],
	'telco' => [
		'llms_faq'  => true,
		'connected' => [ 'Personalisation Hub brings omnichannel personalisation to telco retail: the same first-party data decides what your app, your website and every screen in the store show, so a customer who compares plans online gets one connected experience when they walk in. See how ', [ 'omnichannel personalisation', '/personalisation/' ], ' carries an online visit into the store, how ', [ 'connected retail experiences', '/connected-retail-experiences/' ], ' let a customer drive a screen from their own phone, and how ', [ 'retail digital signage', '/digital-signage/' ], ' picks the right campaign for every moment.' ],
		'faq'       => [
			[
				'What is telco retail digital signage?',
				'Telco retail digital signage is the window, wall, wait-area and counter screens in a mobile or broadband store, managed centrally to show plans, devices and offers. With Personalisation Hub each screen chooses what to play from the time, stock and who is in the store, so walk-in offers, queue updates and upgrade messages reach the right customer while they shop or wait.',
			],
			[
				'How does personalisation work in a telco store?',
				'Personalisation in a telco store means the screens, the app and the website show what suits each customer and the moment. Personalisation Hub combines live store context with your own CDP, CRM and loyalty data, so an existing customer due an upgrade and a first-time walk-in see different offers, and the store team sees the context before the conversation starts.',
			],
			[
				'How can digital signage reduce waiting in a telco store?',
				'Digital signage reduces waiting by showing customers where they are in the queue and putting the wait to use. Personalisation Hub joins the virtual queue and appointments to the screens: customers check in, see their place and expected wait, and browse plans and devices that fit them, so the conversation with the team starts from what they already looked at.',
			],
			[
				'Can customers control a store screen from their phone?',
				'Yes. With QR Control a store screen shows a QR code that keeps changing; the customer scans it with their phone camera and the phone becomes the remote control, with nothing to download. They compare plans or devices on the phone and the screen shows their choice, while the next step, such as joining the queue, appears on their phone.',
			],
			[
				'How do we join online and in-store for telco customers?',
				'You join them by letting the app, the website and the store work from the same customer context. Your CDP, CRM or loyalty data reaches Personalisation Hub, and check-in by virtual queue, appointment, click and collect or a QR scan tells it who has arrived, so a plan compared online or an order placed in the app carries through to the store screens and the team.',
			],
			[
				'Can we add our own check-in?',
				'Yes. Alongside the built-in virtual queue, appointments, click and collect, QR and proximity check-in, you can add your own through the Visitor API and edge models. Every check-in method feeds the same customer context, so the screens, the app and the store team respond the same way however the customer arrived, and your existing systems keep doing their job.',
			],
			[
				'Can telco stores earn retail media revenue from their screens?',
				'Yes. Device and accessory brands can book your store screens as a retail media channel: they choose stores, screens and dates, upload their creative and pay you a media fee, and closed-loop measurement proves the sales each campaign drove. On top of that media revenue, personalised in-store offers are a joint opportunity: extra sales shared between you and the brands that fund them.',
			],
			[
				'Do we need new screens?',
				'No. Personalisation Hub works with any digital signage device, alongside the check-in, app and data systems you already run. You register the screens and players already in your stores, and the platform manages what each one plays centrally, so you can start with the hardware you have and add screens only where they earn their place.',
			],
			[
				'How do we get started?',
				'Start a 30-day free trial on AWS Marketplace and run it in one store. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. After the trial it\'s simply added to your AWS bill, and you can cancel any time, so you can prove results in one store before you roll out.',
			],
		],
	],
	'hospitality' => [
		'llms_faq'  => true,
		'connected' => [ 'Personalisation Hub brings omnichannel personalisation to pubs and venues: the same first-party data decides what your app, your website, your bookings and every screen in the venue show, so each guest gets one connected experience from the booking to the bar. See how ', [ 'omnichannel personalisation', '/personalisation/' ], ' carries a booking into the venue, how ', [ 'connected retail experiences', '/connected-retail-experiences/' ], ' let a guest drive a screen from their own phone, and how ', [ 'retail digital signage', '/digital-signage/' ], ' picks the right content for every session.' ],
		'faq'       => [
			[
				'What is pub digital signage?',
				'Pub digital signage is the screens behind the bar, by the entrance, in dining areas and outside, managed centrally to show menus, events, sport and offers. With Personalisation Hub each screen chooses what to play from the time, the weather, stock and who is in the room, so a quiet afternoon, a busy match night and a Sunday lunch each get the right content.',
			],
			[
				'What should screens in a pub or venue show?',
				'Screens in a pub or venue should show what helps the guest right now: the menu and today\'s specials, upcoming events and fixtures, happy hour or set-menu offers, and booking or waitlist updates. Personalisation Hub changes them by daypart, weather and stock, and can follow the room, so the screens promote food at lunch and drinks and events in the evening.',
			],
			[
				'How does personalisation work in pubs and hospitality venues?',
				'Personalisation in a venue means the screens, the app and the website respond to each guest and the session. Personalisation Hub combines live venue context (time, weather and stock) with your own CRM and loyalty data, so a regular sees an offer that fits what they usually order, a new guest sees what the venue is known for, and quiet periods get their own offers.',
			],
			[
				'Can guests control a venue screen from their phone?',
				'Yes. With QR Control a venue screen shows a QR code that keeps changing; the guest scans it with their phone to check in, with nothing to download. On their phone they browse the mobile store site\'s menu, events or offers, and the screen stays in sync, adding content made for the big screen: tap today\'s specials and the screen can play a celebrity chef talking through them. The next step, such as joining the waitlist, appears on their phone.',
			],
			[
				'How do we connect bookings, our app and the venue?',
				'You connect them by letting bookings, the app, the website and the venue work from the same guest context. Your CRM or loyalty data reaches Personalisation Hub, and a booking, the waitlist or a QR scan tells it who has arrived, so what a guest booked or ordered online carries through to the screens and the team on the night.',
			],
			[
				'Does it work with our booking system?',
				'Yes. Use the built-in bookings and waitlist, or connect your existing booking system through APIs, so check-in and screens stay in sync. Either way a booking tells the platform who is coming and when, so the venue can greet the guest, show the right offers on the night and follow up afterwards, without the team switching between systems.',
			],
			[
				'Can a pub earn revenue from drinks brands on its screens?',
				'Yes. Drinks and food brands can book your venue screens as a media channel: they choose venues, screens and sessions, upload their creative and pay you a media fee, and closed-loop measurement proves the sales each campaign drove. On top of that media revenue, personalised offers are a joint opportunity: extra sales shared between you and the brands that fund them.',
			],
			[
				'Do we need new screens?',
				'No. Personalisation Hub works with any digital signage device, alongside the check-in, app and data systems you already run. You register the screens and players already in your venues, and the platform manages what each one plays centrally, so you can start with the hardware you have and add screens only where they earn their place.',
			],
			[
				'How do we get started?',
				'Start a 30-day free trial on AWS Marketplace and run it in one venue. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. After the trial it\'s simply added to your AWS bill, and you can cancel any time, so you can prove results in one venue before you roll out.',
			],
		],
	],
	'fashion' => [
		'llms_faq'  => true,
		'connected' => [ 'Personalisation Hub brings omnichannel personalisation to fashion and department stores: the same first-party data decides what your app, your website and every screen in the store show, so a shopper who saved a look online gets one connected experience from the window to the fitting room. See how ', [ 'omnichannel personalisation', '/personalisation/' ], ' carries online browsing into the store, how ', [ 'connected retail experiences', '/connected-retail-experiences/' ], ' let a shopper drive a screen from their own phone, and how ', [ 'retail digital signage', '/digital-signage/' ], ' picks the right campaign for every moment.' ],
		'faq'       => [
			[
				'What is digital signage for fashion retail?',
				'Digital signage for fashion retail is the window, entrance, floor, fitting-room and till screens in a fashion or department store, managed centrally to show collections, looks and offers. With Personalisation Hub each screen chooses what to play from the time, the weather, stock and who is in the store, so the window and the floor always show what will sell today.',
			],
			[
				'How does in-store personalisation work in fashion stores?',
				'In-store personalisation in fashion means the screens, the app and the website respond to each shopper and the moment. Personalisation Hub combines live store context (time, weather and stock) with your own CDP, CRM and loyalty data, so a shopper who browsed a collection online can see it in store, and the screens never promote a size or line that has sold out.',
			],
			[
				'Can shoppers browse a store screen from their phone?',
				'Yes. With QR Control a store screen shows a QR code that keeps changing; the shopper scans it with their phone camera and the phone becomes the remote control, with nothing to download. They browse looks or a product guide on the phone and the screen shows their choice, while the next step, such as booking a fitting room, appears on their phone.',
			],
			[
				'How do we join online browsing and the store?',
				'You join them by letting the app, the website and the store work from the same customer context. Your CDP, CRM or loyalty data reaches Personalisation Hub on your own domain, and check-in by appointment, click and collect or a QR scan tells it who has arrived, so what a shopper saved or ordered online carries through to the screens and the team.',
			],
			[
				'Does it rely on third-party cookies?',
				'No. Personalisation Hub runs on your own domain with first-party data, so it links online and in-store behaviour without third-party cookies. Your customer data stays in your own AWS account, and the website, the app and the store screens all read the same first-party context, so personalisation keeps working as browsers block third-party tracking.',
			],
			[
				'How can screens help in the fitting room?',
				'Screens help in the fitting room by keeping the queue moving and suggesting what goes with what the shopper is trying on. Personalisation Hub joins the fitting-room queue to the screens, so shoppers see their place and wait time, and the screen can show matching items that are in stock in this store, which staff can bring to the room.',
			],
			[
				'Can fashion stores sell screen time to brands?',
				'Yes. Brands and concessions can book your store screens as a retail media channel: they choose stores, screens and dates, upload their creative and pay you a media fee, and closed-loop measurement proves the sales each campaign drove. On top of that media revenue, personalised in-store offers are a joint opportunity: extra sales shared between you and the brands that fund them.',
			],
			[
				'Do we need new screens?',
				'No. Personalisation Hub works with any digital signage device, alongside the check-in, app and data systems you already run. You register the screens and players already in your stores, and the platform manages what each one plays centrally, so you can start with the hardware you have and add screens only where they earn their place.',
			],
			[
				'How do we get started?',
				'Start a 30-day free trial on AWS Marketplace and run it in one store. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. After the trial it\'s simply added to your AWS bill, and you can cancel any time, so you can prove results in one store before you roll out.',
			],
		],
	],
	'qsr' => [
		'llms_faq'  => true,
		'connected' => [ 'Personalisation Hub brings omnichannel personalisation to quick service restaurants: the same first-party data decides what your app, your website, your menu boards and order points show, so each customer gets one connected experience from an app order to the counter. See how ', [ 'omnichannel personalisation', '/personalisation/' ], ' carries an app order into the restaurant, how ', [ 'connected retail experiences', '/connected-retail-experiences/' ], ' let a customer drive a screen from their own phone, and how ', [ 'retail digital signage', '/digital-signage/' ], ' picks the right menu for every daypart.' ],
		'faq'       => [
			[
				'What is QSR digital signage?',
				'QSR digital signage is the digital menu boards, drive-thru screens, order points and promotional screens in a quick service restaurant, managed centrally. With Personalisation Hub each screen chooses what to play from the daypart, the weather, stock and who is ordering, so breakfast, lunch and late-night menus change by themselves and every restaurant shows offers it can actually serve.',
			],
			[
				'How do personalised digital menu boards work?',
				'Personalised digital menu boards change what they promote for the moment and the customer. Personalisation Hub switches the board by daypart, pushes items that suit the weather, drops items that are running low and, when a loyalty member is recognised at the order point or in the app, suggests an add-on that fits what they usually order, so order value rises without slowing service.',
			],
			[
				'Can we change menu board content centrally?',
				'Yes. Update a promotion once and it rolls out to every restaurant, adapted to local dayparts, weather and events. Restaurants can be grouped into segments, such as drive-thru sites or city centre sites, so each group gets the version that suits it, and every change is scheduled and tracked from one place instead of store by store.',
			],
			[
				'Can personalisation work at the drive-thru?',
				'Yes. Drive-thru screens are managed like every other screen in the restaurant, so they change by daypart, weather and stock, and they can follow the order: when an app member checks in or an order is placed, the screen can suggest an add-on that fits it. The same campaign carries through to the order point and the pick-up screen.',
			],
			[
				'Can customers control a restaurant screen from their phone?',
				'Yes. With QR Control a restaurant screen shows a QR code that keeps changing; the customer scans it with their phone camera and the phone becomes the remote control, with nothing to download. They browse the menu or a combo on the phone and the screen shows their choice, while the next step, such as ordering ahead, appears on their phone.',
			],
			[
				'How do we connect app orders and the restaurant?',
				'You connect them by letting the app, the website and the restaurant work from the same customer context. Your CRM or loyalty data reaches Personalisation Hub, and an app order, a queue check-in or a QR scan tells it who has arrived, so the order screen, the menu boards and the team see the same order and the right follow-up offer.',
			],
			[
				'Is our customer data shared outside our business?',
				'No. Personalisation Hub is self-hosted in your own AWS account, so customer, loyalty and order data stays inside your own cloud and never passes through us. Audiences are built inside your environment, and any brand funding a promotion sees campaign results, never the customer data behind them, so you keep control of your data and your customer relationships.',
			],
			[
				'Do we need new screens?',
				'No. Personalisation Hub works with any digital signage device, alongside the check-in, app and data systems you already run. You register the menu boards, order points and screens already in your restaurants, and the platform manages what each one plays centrally, so you can start with the hardware you have and add screens only where they earn their place.',
			],
			[
				'How do we get started?',
				'Start a 30-day free trial on AWS Marketplace and run it in one restaurant. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. After the trial it\'s simply added to your AWS bill, and you can cancel any time, so you can prove results in one restaurant before you roll out.',
			],
		],
	],
	'banking' => [
		'llms_faq'  => true,
		'connected' => [ 'Personalisation Hub brings omnichannel personalisation to bank branches: the same first-party data decides what your app, your website and every screen in the branch show, so a customer who starts a home loan enquiry online gets one connected experience when they walk in. See how ', [ 'omnichannel personalisation', '/personalisation/' ], ' carries an online journey into the branch, how ', [ 'connected retail experiences', '/connected-retail-experiences/' ], ' let a customer drive a screen from their own phone, and how ', [ 'retail digital signage', '/digital-signage/' ], ' picks the right message for every moment.' ],
		'faq'       => [
			[
				'What is bank branch digital signage?',
				'Bank branch digital signage is the window, wall, waiting-area and counter screens in a branch, managed centrally to show products, services and queue information. With Personalisation Hub each screen chooses what to play from the time, the branch and who is waiting, so home loan, savings and service messages reach the right customer while they wait, in every branch.',
			],
			[
				'How does personalisation work in a bank branch?',
				'Personalisation in a branch means the screens, the app and the website respond to each customer and the moment. Personalisation Hub combines live branch context with your own CRM data inside your own AWS account, so a customer who booked a home loan appointment sees relevant information while they wait, and the banker sees the context before the conversation starts.',
			],
			[
				'How can branch screens help customers waiting for an appointment?',
				'Branch screens help by showing customers their place in the queue and putting the wait to use. Personalisation Hub joins the virtual queue and appointments to the screens: customers check in, see when they will be served and browse general information about the products and services they came for, so the meeting with the banker starts from what they already looked at.',
			],
			[
				'Can customers use their phone with branch screens?',
				'Yes. With QR Control a branch screen shows a QR code that keeps changing; the customer scans it with their phone camera and the phone becomes the remote control, with nothing to download. They browse a product guide on the phone and the screen shows their choice, while the next step, such as booking an appointment, appears on their own phone.',
			],
			[
				'How do we join online banking journeys and the branch?',
				'You join them by letting the app, the website and the branch work from the same customer context. Your CRM data reaches Personalisation Hub inside your own cloud, and check-in by virtual queue, appointment or a QR scan tells it who has arrived, so an enquiry started online carries through to the branch screens and the banker.',
			],
			[
				'How does it fit our security requirements?',
				'It is self-hosted in your own AWS account, so it sits behind your existing security, privacy and compliance controls, and your customer data never passes through us. Your own team decides which data the platform may use, audiences are built inside your environment, and you keep the same access, audit and data-residency controls you apply to your other systems.',
			],
			[
				'Do we need new screens?',
				'No. Personalisation Hub works with any digital signage device, alongside the check-in, app and data systems you already run. You register the screens and players already in your branches, and the platform manages what each one plays centrally, so you can start with the hardware you have and add screens only where they earn their place.',
			],
			[
				'How do we get started?',
				'Start a 30-day free trial on AWS Marketplace and run it in one branch. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. After the trial it\'s simply added to your AWS bill, and you can cancel any time, so you can prove results in one branch before you roll out.',
			],
		],
	],
];
