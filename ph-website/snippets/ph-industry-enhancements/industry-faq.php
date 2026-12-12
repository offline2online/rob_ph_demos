<?php
/**
 * Answer-first copy for the industry pages (12 Dec 2026): the one source for each page's visible definition sentence, its closing
 * FAQ, the FAQPage JSON-LD and the FAQ section of its markdown twin (industry-answers.php reads it; data( 'industry-faq.php' )).
 * Key => [ 'definition' => one sentence, 'faq' => [ [ question, answer ] or [ question, answer, [ link text, path ] ], ... ] ].
 * Every answer's first sentence answers the question and the whole answer is 40 to 80 words (tests/industry-answers.test.php).
 * Plain text only (no HTML); live features only; no client, prospect or vendor names; "personalisation" with an S. Only the
 * features page targets the white label retail media phrase as a keyword: these pages may answer the question and link there.
 * An industry without an entry keeps its Elementor FAQ and the static FAQPage in ld.php as they are.
 */
return [
	'convenience' => [
		'definition' => 'Personalisation Hub is in-store personalisation and retail media software for fuel and convenience networks, self-hosted in your own AWS account.',
		'faq'        => [
			[
				'What software can a convenience store chain use to personalise offers in store?',
				'A convenience chain can use Personalisation Hub, in-store personalisation and retail media software that runs in its own AWS account. It combines live store context (time, weather and stock) with your own CDP, CRM and loyalty data, and picks the offer for each moment on the mobile app, fuel pump screen, shopfront screen and counter screen. Every result is measured from screen to sale.',
			],
			[
				'Can fuel pump and forecourt screens show personalised offers?',
				'Yes. Fuel pump and forecourt screens can show offers chosen for the moment: app members are recognised at the pump and offered something inside that fits the time of day, the weather and what is in stock. Shopfront screens add audience-aware creative with a dynamic QR code for the offer, and the same campaign follows through to the counter screen.',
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
				'Look for a platform that works on the screens you already have, changes content by site, daypart, weather and stock, and uses your own loyalty data without sharing it. It should manage every store and screen centrally, let suppliers buy screen time, measure results against sales and run on infrastructure you control. Personalisation Hub does all of this in your own AWS account.',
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
		'definition' => 'Personalisation Hub is in-store personalisation and retail media software for supermarkets and grocers, self-hosted in your own AWS account.',
		'faq'        => [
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
				'How do virtual queues work at deli and service counters?',
				'Shoppers scan the QR code on the counter display, join the queue from their phone and pick what they are there to buy, such as sliced meats or cheese, then keep shopping until they are called. Staff see each reason, and screens can play offers that match what the people in the queue want, so waiting time becomes shopping time.',
			],
			[
				'Do we need new screens?',
				'No. Personalisation Hub works with any digital signage device, alongside the check-in, app and data systems you already run. Its player runs on the signage hardware you have, so you can start with the entrance, aisle and shelf-edge screens already in your stores and add screens only where you want more reach.',
			],
			[
				'How do we get started?',
				'Start a 30-day free trial on AWS Marketplace and run it in one store. Typical installation takes about 1 hour 15 minutes, as stated on the AWS Marketplace listing. After the trial it\'s simply added to your AWS bill, and you can cancel any time, so you can prove results in one store before you roll out.',
			],
		],
	],
];
