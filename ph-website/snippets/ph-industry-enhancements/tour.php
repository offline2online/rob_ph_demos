<?php
/**
 * Interactive product tour (telco, pharmacy, retail media and fuel & convenience: one shared page, the path picks the industry).
 *
 * - GET /industries/telco/tour/, /industries/pharmacy/tour/, /industries/retail-media/tour/ and /industries/convenience/tour/ (with or without the trailing slash): the same tour page, served same-origin so the industry
 *   page can frame it (`?embed=1`). The HTML is tour-page.php (generated from tour/tour.html by tools/build-tour.mjs) when deployed; otherwise a sha256-pinned copy, see tour_page(). Answered at template_redirect
 *   priority 0 so redirect_canonical never sees it.
 * - GET /industries/retail-media/tour/assets/v1/{img|vo}/<file>: the retail media walkthrough's screenshots and voiceover, same-origin (no third-party request from a visitor). Allow-list TOUR_ASSETS
 *   (generated from tour-assets/retail-media/SHA256SUMS on tag tour-assets-retail-media-v1); served from a file cache in uploads, filled from the tag and checked by sha256; single byte ranges answer 206.
 * - GET /run-your-own-rmn/tour/ and /run-your-own-rmn/tour/assets/v4/{img|vo}/<file> (v4, 15 Nov 2026: clubs with 2 to 16 screens, each with its own mix of types; v1 to v3 still served): the Run Your Own RMN walkthrough
 *   (an operator, the Fairlinks Golf Network, sells the screens of its 100 golf clubs to a golf manufacturer, Corvane Golf; flow 3 is one club, Fernhollow Golf Club). Same page and route; its assets live in the repo as base64 text (tour-assets/rmn-golf/<dir>/<file>.b64),
 *   are fetched once, decoded and checked against TOUR_ASSETS_RMN_V4 (from tour-assets/rmn-golf/v4/SHA256SUMS, the decoded files) before they are cached in uploads.
 * - GET /industries/<industry>/tour/assets/<v>/vo/<file> (2 Dec 2026, telco first): the standard walkthroughs' voiceover, same scheme as the golf assets: base64 text in
 *   the repo (tour-assets/std-tour/<industry>/<v>/vo/<file>.b64), allow-list TOUR_ASSETS_STD (from each industry's SHA256SUMS, tools/std-tour-voiceover/allowlist.py).
 *   While the Run Your Own RMN page is hidden (OPERATOR_LIVE false) its tour is noindex like every tour and is left out of llms.txt and the twins (ai_tours()).
 * - POST ph-site/v1/tour-lead: the tour's gate form. Shaped like telco-model: honeypot, throttle, private ph_lead post, `ph_lead_captured`.
 *   No nonce: the page is edge-cached, so a stale wp_rest nonce would 403 anonymous callers (PH_TOUR.nonce is "").
 * - POST ph-site/v1/tour-brand: the visitor's company logos for the walkthrough, from the console (key stays on the server), see tour_brand_handle().
 * - GET /industries/tour/brand/<id>/<light|dark|icon>.<ext> (4 Dec 2026): those logos served from this site (opaque HMAC id issued by tour-brand,
 *   fetched once from an allow-listed source, cached in uploads/ph-tour/brand/, 30-day expiry by a daily WP-Cron event), see tour_brand_serve().
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const TOUR_SOURCE = 'interactive-product-tour';
const TOUR_FLOWS  = array( 'Campaign creation', 'Localisation & scheduling', 'Personalisation', 'Retailer setup', 'Advertiser creates by talking', 'Shopper journey & outcome', 'Fuel & convenience walkthrough', 'Venue setup', 'Network setup', 'Member journey & outcome' );
/** The three demos, as the tour's own gate lists them (GFLOWS in tour/tour.html): name and what it shows. Agent-facing text (twins, llms.txt) is generated from these. */
const TOUR_DEMOS_STD = array(
	array( 'Campaign creation', 'Talk a campaign into existence, in your brand.' ),
	array( 'Localisation & scheduling', 'Every store gets its own version.' ),
	array( 'Personalisation', 'The right offer the moment they check in.' ),
);
const TOUR_DEMOS_RM = array(
	array( 'Retailer setup', 'Open slots to brands and sell them through a deal.' ),
	array( 'Advertiser creates by talking', 'A whole campaign from a spoken brief.' ),
	array( 'Shopper journey & outcome', 'One shopper, four screens.' ),
);
const TOUR_DEMOS_RMN = array(
	array( 'Network setup', 'A golf network opens the screens at its 100 clubs to a brand through one deal.' ),
	array( 'Advertiser creates by talking', 'A whole campaign from a spoken brief, run across the network.' ),
	array( 'Member journey & outcome', 'One member at one club on the network, then the network\'s results.' ),
);
if ( file_exists( __DIR__ . '/releases.php' ) ) { // the per-industry release switch; without it nothing is held back.
	require_once __DIR__ . '/releases.php';
}

/** Industries the tour serves: key = the `industry` the tour sends; path = where the page is served; page = the industry page the lead came from; demos = the three demos. */
const TOUR_INDUSTRIES = array(
	'telco'    => array( 'name' => 'Telco', 'path' => '/industries/telco/tour', 'page' => '/industries/telco/', 'label' => 'Interactive product tour – Telco', 'demos' => TOUR_DEMOS_STD ),
	'pharmacy' => array( 'name' => 'Pharmacy', 'path' => '/industries/pharmacy/tour', 'page' => '/industries/pharmacy/', 'label' => 'Interactive product tour – Pharmacy', 'demos' => TOUR_DEMOS_STD ),
	'retail-media' => array( 'name' => 'Retail Media', 'path' => '/industries/retail-media/tour', 'page' => '/industries/retail-media/', 'label' => 'Interactive product tour – Retail Media', 'demos' => TOUR_DEMOS_RM ),
	'convenience' => array( 'name' => 'Fuel & Convenience', 'path' => '/industries/convenience/tour', 'page' => '/industries/convenience/', 'label' => 'Interactive product tour – Fuel & Convenience', 'demos' => TOUR_DEMOS_STD ),
	/* Dec 2026: the same three demos for five more industries. Each is hidden on its page, and left out of the agent surfaces and the floating CTA, until the industry is published (releases.php, release_live()). */
	'hospitality' => array( 'name' => 'Pubs & Hospitality', 'path' => '/industries/hospitality/tour', 'page' => '/industries/hospitality/', 'label' => 'Interactive product tour – Pubs & Hospitality', 'demos' => TOUR_DEMOS_STD ),
	'grocery' => array( 'name' => 'Grocery & Supermarkets', 'path' => '/industries/grocery/tour', 'page' => '/industries/grocery/', 'label' => 'Interactive product tour – Grocery & Supermarkets', 'demos' => TOUR_DEMOS_STD ),
	'fashion' => array( 'name' => 'Fashion & Department Stores', 'path' => '/industries/fashion/tour', 'page' => '/industries/fashion/', 'label' => 'Interactive product tour – Fashion & Department Stores', 'demos' => TOUR_DEMOS_STD ),
	'qsr' => array( 'name' => 'Quick Service Restaurants', 'path' => '/industries/qsr/tour', 'page' => '/industries/qsr/', 'label' => 'Interactive product tour – Quick Service Restaurants', 'demos' => TOUR_DEMOS_STD ),
	'banking' => array( 'name' => 'Banking', 'path' => '/industries/banking/tour', 'page' => '/industries/banking/', 'label' => 'Interactive product tour – Banking', 'demos' => TOUR_DEMOS_STD ),
	/* The Run Your Own RMN page's own tour (operator.php OPERATOR_TOUR_PATH). 'operator' => true: listed for agents only once that page is live (ai_tours()). */
	'rmn' => array( 'name' => 'Run Your Own RMN', 'path' => '/run-your-own-rmn/tour', 'page' => '/run-your-own-rmn/', 'label' => 'Interactive product tour – Run Your Own RMN', 'demos' => TOUR_DEMOS_RMN, 'operator' => true ),
);

/**
 * Pinned copy of the tour page, used when tour-page.php is not deployed (it is 200 KB, too big for the deploy MCP's inline file
 * writes). The URL follows main; the sha256 is the pin, so the content is guaranteed whatever the URL serves. To update the tour,
 * merge it, then change TOUR_PAGE_SHA256 to the new tour.html's sha256; a changed sha refetches by itself. GitHub's raw CDN can serve the
 * previous main for a few minutes after a merge: until the fetched copy matches, the last good cached copy is served.
 */
const TOUR_PAGE_OPTION  = 'ph_tour_page_html';
const TOUR_PAGE_BACKOFF = 'ph_tour_page_backoff';
const TOUR_PAGE_SHA256  = '8b9989849918a37cd0ae682d7bb5636067d6b25d6e64f2e7b59116aef431d282';
/** The tour page's policy (4 Dec 2026): framed only by this site; images only from this site, data: and blob: (the golf and voiceover loader), plus the
 *  two hosts a preview path still loads screenshots from (the retail media tag on raw.githubusercontent.com, a githack preview). No third-party logo can load. */
const TOUR_PAGE_CSP     = "frame-ancestors 'self'; img-src 'self' data: blob: https://raw.githubusercontent.com https://rawcdn.githack.com";
const TOUR_PAGE_URL     ='https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/ph-website/snippets/ph-industry-enhancements/tour/tour.html';

/**
 * The tour page HTML. Returns array( html|null, reason ). Order: tour-page.php next to this file; the cached option when its sha
 * matches TOUR_PAGE_SHA256; then the pinned URL (accepted only on a 200 whose sha256 matches; only then stored). When the fetch
 * fails or does not match, a 5-minute back-off transient stops further fetches, and an older cached copy (intact against its own sha)
 * is served with 200 and the reason returned for logging. With nothing cached the html is null and the route answers 503.
 */
function tour_page() {
	if ( file_exists( __DIR__ . '/tour-page.php' ) ) {
		return array( data( 'tour-page.php' ), '' );
	}
	$cached = get_option( TOUR_PAGE_OPTION );
	$intact = is_array( $cached ) && isset( $cached['sha'], $cached['html'] ) && is_string( $cached['html'] ) && '' !== $cached['html'] && hash( 'sha256', $cached['html'] ) === $cached['sha'];
	if ( $intact && TOUR_PAGE_SHA256 === $cached['sha'] ) {
		return array( $cached['html'], '' );
	}
	$why = '';
	if ( false !== get_transient( TOUR_PAGE_BACKOFF ) ) {
		$why = 'fetch skipped, backing off after an earlier failure';
	} else {
		$res = wp_remote_get( TOUR_PAGE_URL, array( 'timeout' => 10 ) );
		if ( is_wp_error( $res ) ) {
			$why = 'fetch failed: ' . $res->get_error_message();
		} elseif ( 200 !== (int) wp_remote_retrieve_response_code( $res ) ) {
			$why = 'fetch answered ' . (int) wp_remote_retrieve_response_code( $res );
		} else {
			$body = (string) wp_remote_retrieve_body( $res );
			if ( hash( 'sha256', $body ) === TOUR_PAGE_SHA256 ) {
				update_option( TOUR_PAGE_OPTION, array( 'sha' => TOUR_PAGE_SHA256, 'html' => $body ), false );
				return array( $body, '' );
			}
			$why = 'fetched copy does not match TOUR_PAGE_SHA256';
		}
		set_transient( TOUR_PAGE_BACKOFF, 1, 5 * MINUTE_IN_SECONDS );
	}
	if ( $intact ) {
		return array( $cached['html'], $why . '; serving the cached copy' );
	}
	return array( null, $why );
}

/**
 * Retail media walkthrough assets. Allow-list: name (dir/file) => array( sha256, bytes ), generated from tour-assets/retail-media/SHA256SUMS at the tag below.
 * The files are not in the snippet (6 MB, binary): they live on the tag, are fetched once into uploads/ph-tour/retail-media/v1/ and served from there. v1 is immutable; changed assets need a v2 tag, route and map.
 */
const TOUR_ASSET_PREFIX  = '/industries/retail-media/tour/assets/v1/';
const TOUR_ASSET_TAG_URL = 'https://raw.githubusercontent.com/offline2online/rob_ph_demos/tour-assets-retail-media-v1/ph-website/tour-assets/retail-media/';
const TOUR_ASSET_MIRROR_URL = 'https://cdn.jsdelivr.net/gh/offline2online/rob_ph_demos@tour-assets-retail-media-v1/ph-website/tour-assets/retail-media/';
const TOUR_ASSET_BACKOFF = 'ph_tour_asset_backoff_';
const TOUR_ASSETS = array(
	'img/01-advertiser.jpg' => array( 'c9f334655842f66229649d7667029a2a3e295ab79ee7554f21baf602b3a427e1', 142697 ),
	'img/03-users.jpg' => array( 'e6ec4b609a6cf1e54e2c4efe43fd6499e47581543767bea554bcbd85f168777b', 75553 ),
	'img/04-add-user.jpg' => array( '2240182ac0968e8c399eb5b87cef4ce68b18282396210a68acb110ed2fa9f45a', 81261 ),
	'img/05-deals.jpg' => array( '2b275a68513c638b7459a6c9d0ceeb5d51a0594395033156c2745233ca98f17b', 141249 ),
	'img/06-new-deal.jpg' => array( '81387047ed95f432894aab9a14fb20991c7ce96d955b5b70fdf8eb29567a80af', 138530 ),
	'img/07-assign-slot.jpg' => array( '3a1d890df31b8a1d3d2d0c84f5d4051e9e7453a1afb22bc244ef6f0a57583a5e', 146727 ),
	'img/07a-blank.jpg' => array( 'ac6e062f35d7bb398794a823cc6290d5f6fb125fb80b00aa37ae57a4901c1ee4', 146661 ),
	'img/07b-assigned-all.jpg' => array( 'd3d16e40f3326d0a8da34a26c1a71a20cf632aad6814bd39866743bbc4b6f5c6', 146757 ),
	'img/07c1.jpg' => array( '5f379d2e4984047ee2b1bd3e7ffa139171dad00bc2de7f91fb2f5bdaa671c992', 148022 ),
	'img/07c2.jpg' => array( 'e78fc489df950c48fb37d6b08686cc2cefc5b88e66e91a9ecaa509cf1148b33a', 147770 ),
	'img/07c3.jpg' => array( 'bc4b88d7bf47d4e95428391d32890f2242533c66def4f8c1e3d362b6a49bca0a', 147262 ),
	'img/07d2.jpg' => array( '9a6f7b5444c6c564edf3ca155cf34482bcea7fe86290f02a8088841e39f28952', 147275 ),
	'img/07d3.jpg' => array( '8b08acb48a3bdd7403c14e49e00bc4ccb5f771eb9ea22f78c681de6be3cde663', 148642 ),
	'img/07d4.jpg' => array( '23d5e876c8150aadb513e64b980570677085589d5e2db8a8c768ec029c6602ea', 149593 ),
	'img/08-deal-finalise.jpg' => array( '44883afd3f0fb5519b03c8b163a5abf11741b0fd0c8082182835936ee7047e32', 142621 ),
	'img/09-deal-live.jpg' => array( '3972e7507360bdf53e94dc605ec8c42d0d2abb9067004f3fe7228146401e1527', 144219 ),
	'img/14-approval-table.jpg' => array( '30bab1d992cf65f2a049431318f44342f7f84518f7d02ef22b14e7069391dcd1', 115936 ),
	'img/15-approve.jpg' => array( '1900d591621735cd575579fdc3a1bc59d36597401baa0e6d794e63bee5028168', 122869 ),
	'img/16-booking-schedule.jpg' => array( '6d19dee7378933d0ea4dcbbcd2f469408e41e95159ff6f48aec2016440d90e3f', 184210 ),
	'img/16b-booking-flight.jpg' => array( '29d39e7f63b2ba97c52e851d4c2354d190957eb12936d1d7e783ac055aefe25f', 159316 ),
	'img/22-booking-revenue.jpg' => array( '953677bd26f9771282ed6abe92dd0e04c9d008a8eda027c9e6680a859c21b216', 164136 ),
	'img/P1-display-types.jpg' => array( 'cb97510c837da637001a83d81a825cc7a87844a607e80f9abd4390e005394086', 104500 ),
	'img/P2-playlists.jpg' => array( '1edecad7ebf1acdf37cd2316e9523dc081cd051b1873855888801eed9f159b62', 90542 ),
	'img/P2b-expanded.jpg' => array( '2f18d6c8676d208081cf69d7b2367b88ee608b3cb759bf812c3a0d3fbe21a624', 117855 ),
	'img/P3-three-slots.jpg' => array( '363cbc1a19b9b242c1fd8ac49966c7c637ed292e5481dc7262979e8b791b5f49', 109122 ),
	'img/P4-owner.jpg' => array( '736a53443a1656490b37d0a7037a33d5588dbeb4a39768ea18a8266eb81559da', 129910 ),
	'img/P4a-slots.jpg' => array( '1a4564f72799fecbc81fa170c362378a60fa74fa69daf992e6d4d22e98277e78', 132068 ),
	'img/P5-forecourt.jpg' => array( 'e5e1362aefaa88f289c9cd6191bfbb93074f5650e9528bba89234c57e8cb7d3e', 131648 ),
	'img/P6-shopfront.jpg' => array( '4629fa37a93eb56376ed55b62eef734a987ee18705e5438ff03b40561a678ee6', 125447 ),
	'img/P7-coolers.jpg' => array( 'a523d5dab9d4c07310a2b3e73a13944e1e52975044a8ce3e3ab5b88a5f124c4d', 119518 ),
	'img/P8-pos.jpg' => array( 'fb27e32e04cd21b4af8e6968aca1d44a89b065662e3cba32c6d6f72b94f2dd48', 113885 ),
	'img/P9-saved.jpg' => array( 'fa81d3c410d4fb615cad73b5b1de96cbfce81eefb8f99c8ccfb673e4a5059337', 102969 ),
	'img/login-bg.jpg' => array( 'c2f822cd33039b3a27c1665c98fd8c87b8a90ff6f408bd5dfd754fe1d0282b0c', 11605 ),
	'vo/f1-01-1-4e6a1cf7d9.mp3' => array( 'df4279f5ff60ebe09e25338ad7bf9bdc7a5e2880d9f59aedd03e6482d3dc9b61', 33789 ),
	'vo/f1-02-1-019cfa9967.mp3' => array( '6bde1052332e38df9c9d5544a89f8c4c882556108223accd07a1d2bc640893b1', 10893 ),
	'vo/f1-02-2-e1a1e04b87.mp3' => array( '56fe348f2efb434f64aff8e69e88150bec08a9c5eb003b1198af855358359553', 29325 ),
	'vo/f1-02-3-88a9ceab86.mp3' => array( 'f1feb6d5ffcb95f9611a7e88f25a1b4331fb194f363e133b2eb55fa0189161e4', 24717 ),
	'vo/f1-02-4-41211815ee.mp3' => array( 'e679e95e4a1f4a76228cb9f3b1991e86e728bcf3365a391d3fb8c16c4da76f65', 18813 ),
	'vo/f1-02-5-9f9d0e125b.mp3' => array( 'fec1b2371fa215116728796a483e995e573a3da7e44d44bba0b8a5518a70ee67', 18669 ),
	'vo/f1-02-6-94ca378e3f.mp3' => array( 'c610a04fac4361627a086cd983ad289b99477021a13ed8576d875c7b637f1f5d', 34509 ),
	'vo/f1-03-1-d4761b039d.mp3' => array( '7b57b3ff338386260fede6fe6213553c057a41d1fd77fe47942da35e63aabde1', 28317 ),
	'vo/f1-03-2-e70fb76ac7.mp3' => array( '0645f7e058f761a77e74f83c3cd6a08a8bb8dde84570a0a00e984174745dd3c0', 20109 ),
	'vo/f1-03-3-b1b956b775.mp3' => array( '93b0921c35d60c4ea54c59385874c3cc8f5fa31a7a173acc4e76ca875d301ad2', 27453 ),
	'vo/f1-04-1-5d3ff27ede.mp3' => array( '12a95e2383f7fcb27642dce551b16cbe615d65f86c251d0e0984aade30b6031b', 42717 ),
	'vo/f1-05-1-815ef1fcf7.mp3' => array( 'bb152578ab24b6e2c4edef9607e637e2a6e0727c1e2fe876c903b90a20746aff', 30189 ),
	'vo/f1-05-2-a895affdb3.mp3' => array( '3e4f80a3f156b1300f2769d1b2a6312bd3219c307a82d58bd374301b7b2f82ad', 36813 ),
	'vo/f1-06-1-bb4dc242cd.mp3' => array( 'a30fdc6d0c7704043a8a3f70b8a5c2865b91d050d81a6ec991330958ed7f23bd', 27309 ),
	'vo/f1-06-2-b979dd0bac.mp3' => array( '10b4495c22660662025169302c9c8915538f5f92e00e0aa288d8123e633cf44c', 24429 ),
	'vo/f1-06-3-920ae8dfd8.mp3' => array( '0817ee46e454fdb86942cb2adab6d472bd81effa4c8eda5cf8b4b45f294ffba0', 24573 ),
	'vo/f1-06-4-70953acd20.mp3' => array( '4a7b2bde2c591b504bdf0025248db28fae824411e7efc2119d91e236f255acf0', 17085 ),
	'vo/f1-06-5-9d85756903.mp3' => array( '237cb953353adf60b542d380264a0c4e64d8140259b39a7597e9058f3e7fddd4', 31053 ),
	'vo/f1-06-6-0a6c6b9bc2.mp3' => array( 'dc9586c36a2051fec01290fd864d8f1f395121fe2007a287adb233028b365e43', 34221 ),
	'vo/f1-07-1-1007aa5f04.mp3' => array( 'af6f5fa33b4eb8b6e606e1d1f46b3bb5b4995eb0541aa57d766ccd03e2a85d0d', 31053 ),
	'vo/f1-07-2-810f46105a.mp3' => array( '8405c86b90828149a147d67828a1aad075e9196066a916ef7fd2277448de2e55', 33933 ),
	'vo/f1-07-3-5dc08dbfb1.mp3' => array( '6905ce3765f88b48c09cc80e5a647fcd1fe352ef25a0e8c798f3f483bed5dd3f', 24717 ),
	'vo/f1-08-1-59e0868c89.mp3' => array( '558a9dc8e2c72f0909f6a7390ec1527a85f9b5cee485ff6886c162f851746c7a', 34653 ),
	'vo/f1-08-2-37fde762a7.mp3' => array( 'd7625dc740d6611c8c058223b4f29f1c9348207a8744d30d3caa14e8b382ccd5', 29613 ),
	'vo/f1-08-3-6623a4af25.mp3' => array( '4cfa675fa06ae0feeb13e1a0dd26cdac65a1bb51380e57d30650f6a0f5fe8053', 26589 ),
	'vo/f2-01-1-15e22e5b99.mp3' => array( 'b7f9b1a1ebe9c7efb3d8abebe6d7875fe771b0ea39a462bf3095e5bace5a2d21', 52365 ),
	'vo/f2-01-2-b34e26f837.mp3' => array( '65bc97d7d67cad1827a108b69f2ae0cc7db392c969d283a24ac89287b73df027', 22557 ),
	'vo/f2-02-1-311f6763bd.mp3' => array( '5c9c6d31861260a922c6c33c3bb5eb160b1dedea71a070e256aa5a546dea7af4', 29181 ),
	'vo/f2-03-1-9af0217766.mp3' => array( '4db03b80847ce53a492751bf8576cc8a5046c16a240b8b0c026acfd1b8a06e33', 31341 ),
	'vo/f2-03-2-045001ee62.mp3' => array( 'c751bdb369af8f83bfb64ad21d281e721cc291930bf8036620b5d57633c6c200', 32925 ),
	'vo/f2-03-3-31c7a5a55a.mp3' => array( '416e464e10b80a2cd91b32a7940a40fb3c94e8f57c4cc9b20b8eb0cb948ba0bf', 20109 ),
	'vo/f2-04-1-f01e28545d.mp3' => array( '66e3336aaefa6a69eeaa9ecf865737297acfd06b6c06c11397538f070c1db233', 29037 ),
	'vo/f2-04-2-635ecc078c.mp3' => array( 'f71e5d76fb18fb6b97aabafc53e123e0a45d6056004bb83f71b1d998d8de0f11', 17805 ),
	'vo/f2-04-3-0335984f58.mp3' => array( '92aeb7b94d2f4e862267a694f17e47487917a19a7f487ed4093a4a42d6961962', 34509 ),
	'vo/f2-04-4-7ded1c15ea.mp3' => array( '72953af72009fe1c971b1c325e793edbc7ea4f8bcf50ee171f49f34d7a8b700c', 25869 ),
	'vo/f2-04-5-15b9d9f7aa.mp3' => array( 'ae06b40a9bb6ac9a8c2e08fe7c4878a30cb38aed80d7421c61754a8fd4cb24a4', 15501 ),
	'vo/f2-05-1-72ad9f5f21.mp3' => array( '24872bee68dd945488cf6c2fd5b7f7165a71a29a08a5692597552524d89d1eca', 50781 ),
	'vo/f2-05-2-67ab4ee24b.mp3' => array( 'cf074f63f3bfaaa4fbdc5c30f5dc5dbf8fbeccb769dcde2ae0bc872e0667f206', 18669 ),
	'vo/f2-06-1-247e067fe8.mp3' => array( 'ab086f8a7756dd25105002abc3e1f43be6f90f03ea4406702216c90e643a0f55', 32349 ),
	'vo/f2-06-2-a80f61db0a.mp3' => array( '311072f50f6f1f9c710ed1597dd576921984f044d8c9af88f7ff6ba2c2b441db', 34077 ),
	'vo/f2-06-3-66c9dde6be.mp3' => array( '085c8405d86659806940907aec8a8c33533c8adafe89db5e3b0466e42188d99b', 38685 ),
	'vo/f2-06-4-a4c96f7f72.mp3' => array( '0b2ab7084d60ed923668cec7bcfaf516b3786c9bd7e038760f448f3c66829f15', 15501 ),
	'vo/f2-07-1-b40b0f835d.mp3' => array( '3ef2a91bdb13785efe789525513c0514fd07409e9834aea7887d347bc7ac233d', 49197 ),
	'vo/f2-07-2-0cb584fce6.mp3' => array( 'd56db1c56592dfedcc05318483bf95bd9fca4de3c3d749cd3605c5e5ed676bda', 35517 ),
	'vo/f2-08-1-c4db39ce74.mp3' => array( '5c7756994f52e07f70128000f25649651b21c0df1d6b576bee0888159da23556', 23565 ),
	'vo/f2-08-2-dff38479d0.mp3' => array( 'ceccdd0917864e6863450056ed3e0b94d1003a94c18488e9f2a4204c0965e635', 29325 ),
	'vo/f2-08-3-1cdbf597cd.mp3' => array( 'bf1d2061c51576e71a8d6e9b1470d9878e16d1760f3a60d5fd5040ab0a6d4803', 22989 ),
	'vo/f2-08-4-290178c496.mp3' => array( '652a355aca4fc35e38e1f8568efc8ecdaae24fd4400657563ecc16072b4b80b6', 28173 ),
	'vo/f2-08-5-860c310ff2.mp3' => array( 'f7616368aa2d0ecff9e357b8eb7b30648801700d0d471d52b86969773d5af97a', 33933 ),
	'vo/f2-08-6-5524f565de.mp3' => array( '243a782a4588947834c58fea5b7187f2c1cc5b8f5a6588d04ffa40e739206804', 22845 ),
	'vo/f2-08-7-f3e248ff41.mp3' => array( '6b2d8a99485cb80d9c9665c386873abd983f7289863b59b1d6dbc68f854dd77f', 29325 ),
	'vo/f2-09-1-971fb8ad70.mp3' => array( 'b82e5a668ae0b05a64e668d1b8ee92fddc5552db7ce20257ae8e2884b414c301', 27165 ),
	'vo/f2-09-2-466469aa88.mp3' => array( '0d7cfa0cb05626508615d105e952fd98bc081e3d989c4d5837cddc213f8333ed', 21837 ),
	'vo/f2-09-3-236dd2d126.mp3' => array( '019a0125d6bd51486d3507a860e074374129179d3fe9bc22b7a61fa39850571b', 45165 ),
	'vo/f2-09-4-a1ce565bd2.mp3' => array( '325d03597c96d9c3dde3b3c07d57cb830a9a5701919208240fbef072802c6e81', 37101 ),
	'vo/f2-09-5-21b66dfcda.mp3' => array( '9a0f297e981a74a3a3bf4c28629dc4c322163dec518ed1f52e82e7bc6938be88', 36381 ),
	'vo/f2-09-6-25ad0a8b40.mp3' => array( '2040a27968930713a99f70fb786d735623da06c67279282ade225fce327a4855', 31629 ),
	'vo/f2-10-1-f1dabdfa14.mp3' => array( 'cb5e28d69bad92348a69f6cbd88fef4a41d5cdb3844b7f44876410e1e8ececcb', 42573 ),
	'vo/f2-10-2-81cd7ddf45.mp3' => array( '5ad2a5cb689dfcba7755b8812425b9542bb4bd046d693c98bfd4f915dceb0c48', 38541 ),
	'vo/f2-10-3-2dbaa4ce3a.mp3' => array( 'ebb4a51f7f1cb1cb12544062803eb54b6653b79448c587fd07388141b3b4cd07', 28461 ),
	'vo/f3-01-1-efdcdb2629.mp3' => array( 'd3037f974d2db1ccd1d0e7feca1845773fa452c7533147d469974bf033b36f61', 23853 ),
	'vo/f3-01-2-ca603efc83.mp3' => array( '291cd55e3b9df3949346f4deddc185a7cf22bfc51aa389964782c9121ab16cf2', 27309 ),
	'vo/f3-01-3-e90e3201e3.mp3' => array( 'faa916e687f0d41fd265e63ab1f0d6bcde0b2afe72a1aef2fb6c20bc9629d06d', 10461 ),
	'vo/f3-01-4-069ece1be1.mp3' => array( '67e8522e52c408ec3a3698967d939573742962bf40f754317361007ded422ed4', 16653 ),
	'vo/f3-02-1-4830a706b9.mp3' => array( 'ab3a5d129f89cfa4e7cc377c80c8b47c3dd78e581bf0927162738636dd1576fe', 30765 ),
	'vo/f3-02-2-ad4c89c794.mp3' => array( 'aa1763d8c4e6e22051e687cb81e0948d0ef86031cf8961f628eed6e67d6ddcb2', 19677 ),
	'vo/f3-03-1-97fe869e29.mp3' => array( '145cde375301bbe45a4cf5609014731f775914aef2a45dfec333dd6723767ad9', 31629 ),
	'vo/f3-03-2-c148af44ba.mp3' => array( 'fb0d04eb5a30c46ec4011d34c0c1347cb078fc367dbbef4c66c8c41bf7a900bd', 19389 ),
	'vo/f3-03-3-ece7bb359f.mp3' => array( 'bad8dd4d234d14fd0d2191c650eb4ab6c13b5551145157d14ba3adb0237e0893', 6285 ),
	'vo/f3-03-4-70568d93b3.mp3' => array( 'a19d7e7b09d84299fd149fa99e395ce61df95d9c41cda0447171487e0ec7da2a', 28893 ),
	'vo/f3-03-5-1592073a36.mp3' => array( 'a7c651c681fbb5fabbbb0f45b15dceb5576e3920f1895d4fe78c858c6d9bda0f', 28605 ),
	'vo/f3-03-6-21b34710c5.mp3' => array( 'c3d0e82ab7ac9ee09489cf070202cf8b41448fcbb9a2bb6f2e6c7f85e3d74ebb', 28173 ),
	'vo/f3-03-7-3874b1ce8d.mp3' => array( 'c92e372f8ac5998a11b71e5db2ad9811b51ae12deac392d9be3171a62837bfe4', 32205 ),
	'vo/f3-04-1-80ffd5f1b7.mp3' => array( 'b53b7757b5a8938a371975e820a9158a49895c7a08a08a17ea883879f389c225', 35085 ),
	'vo/f3-04-2-7d6c8730ed.mp3' => array( '882850b4d5c4e8aa73d7d83a8fb775bab3950cfab89b4ebcf2f523efe30dbbb1', 32637 ),
	'vo/f3-05-1-b9f1e531a3.mp3' => array( '72a8b75c41f2780f62e28ee270d9f56ad2748c820066339e9202a0b1ae66001d', 34221 ),
	'vo/f3-05-2-59b67e01b8.mp3' => array( '9870fb50bd1e811439af6cae3437d80056e4015af6d6d597b15817f2e138f9f2', 27021 ),
	'vo/manifest.json' => array( 'c631ca72c50018168df97b2b13bce418a01fdab83b2497cd57b1af7b5f939410', 16609 ),
);

/**
 * Run Your Own RMN walkthrough assets (golf). Allow-list: name (dir/file) => array( sha256, bytes ) of the DECODED file, generated from tour-assets/rmn-golf/SHA256SUMS
 * by tools/rmn-golf-tour/allowlist.py. The repo holds each file as base64 text (<dir>/<file>.b64, so the train can carry it); it is fetched once from main
 * (then the jsDelivr mirror of main), decoded, checked against this list and cached in uploads/ph-tour/rmn-golf/v1/. A changed asset needs a v2 route and map.
 */
const TOUR_ASSET_PREFIX_RMN     = '/run-your-own-rmn/tour/assets/v1/';
const TOUR_ASSET_REPO_URL_RMN   = 'https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/ph-website/tour-assets/rmn-golf/';
const TOUR_ASSET_MIRROR_URL_RMN = 'https://cdn.jsdelivr.net/gh/offline2online/rob_ph_demos@main/ph-website/tour-assets/rmn-golf/';
// rmn-golf allow-list: start (generated by tools/rmn-golf-tour/allowlist.py)
const TOUR_ASSETS_RMN = array(
	'img/01-advertiser.jpg' => array( '71602d9090c3f8f6ea38c577f08bfd78f9817b8a1af9ccc7d785ef40034638bb', 150462 ),
	'img/03-users.jpg' => array( 'b96bb675e859ff27958725f9aea321004ea2c866dfb4e5f73e658ae2b9a615c8', 76313 ),
	'img/04-add-user.jpg' => array( 'ef057cbea665f9cccfdc67542b87410954b81350c860469ec35305104b2fcf7e', 78001 ),
	'img/05-deals.jpg' => array( 'd848c1e7e4c7b76eee53539c19eceff1926d7ee61fb86f802f0715711c5417d6', 148380 ),
	'img/06-new-deal.jpg' => array( '19395c3cb37eef78377b1d7cb02ee5f0da4a33438532357e0b6813fb080c5ca1', 143040 ),
	'img/07-assign-slot.jpg' => array( 'a6e64c3caa4f8cf609b4bcb6eadd23a77d6dce3913b75bc4408f1224701202e7', 152438 ),
	'img/07a-blank.jpg' => array( 'f150eafa6b21d67bbc32666c879b976544004166e48232c60b90256e6fa2c54e', 155315 ),
	'img/07b-assigned-all.jpg' => array( '78f8bebe3f8cfeb1c95c5223d6501f28941440bc37991922f1b25c1b298a1d76', 153516 ),
	'img/07c1.jpg' => array( '22cae75214dab892bef11a4b16b70cedf521ed5b28822bcce32ab3fa3569d3e6', 157158 ),
	'img/07c2.jpg' => array( '33e8ffe33fa46e96fbb5929199b79e61a99bca2530077a89b42b5a0eac849577', 156321 ),
	'img/07c3.jpg' => array( '0eb8014a76c2bb26be64f7c82291bb9b20d6491b4900a3b13334692bd1df2372', 155772 ),
	'img/07c4.jpg' => array( '8bfbc17ee9e41667fb9479be7d8d2bc0fcf02ac506ad71189adcdbef6fcaae1e', 154893 ),
	'img/07c5.jpg' => array( '511d831364abf751d8382d15dfd6a07f03d38aaf1486b030d4a30fde7d009699', 154454 ),
	'img/07d2.jpg' => array( '31b7660bdf2306633a710dc8647b63180c4c34ed76cee5731ac0e788e6345bf4', 154739 ),
	'img/07d3.jpg' => array( '65bbb7890de1b852d6e561d725c565552df7e4069f65fecb718bb858004b5a53', 156414 ),
	'img/07d4.jpg' => array( '23d6f64446a3c755e4e4f04550f6b2596ea0d7d8556df807a1a829a684edd852', 155734 ),
	'img/07d5.jpg' => array( '33f49fe01835c6512f814708ecd22df530d1253cfaf1bcc8f865b3df74b20d4f', 157455 ),
	'img/07d6.jpg' => array( '40fa5d97b8c4e5c9256525e52df97b2962745ef59690da701bbc59b01ae2046e', 153307 ),
	'img/08-deal-finalise.jpg' => array( '0c3b1ed2680c5d9a4571d3da1c42a7f4324efc70b95f414eba6626c93db61b78', 143867 ),
	'img/09-deal-live.jpg' => array( 'f9358766bad29861d45afa1b3c08f13a9d9fc76a25f4b4d550a6558446e5a811', 145640 ),
	'img/14-approval-table.jpg' => array( '82a8be1482175a59db857d71504262e6d84c462969ac996930be7ad9da01ef49', 113594 ),
	'img/15-approve.jpg' => array( '3cbeb0d88529264ecd03464e663b3c3db061d2aab2f4133976e0c9c6afd1898e', 120977 ),
	'img/16-booking-schedule.jpg' => array( '9e67873c22adb356242e85132eb5eab5c5b74982dde2ec4ea6715ee902b1b2e8', 202044 ),
	'img/16b-booking-flight.jpg' => array( 'f410ec21abdedf3b80585c271dbec9570edaff287195f897c458300c8e76b5aa', 174866 ),
	'img/22-booking-revenue.jpg' => array( 'cd61fa6df62e5bc0375e119dcbce3173f4a885174b11bd9e3a0d924a584c7221', 176168 ),
	'img/P1-display-types.jpg' => array( 'd769de7ee826acc54ca8e79af4a5c043160616298e83a6c1a086a876e0da491e', 102038 ),
	'img/P10-bar.jpg' => array( 'c32f408b571da5351f375852c139fe1bb710b2b6a2cc2b10193a67a79ebfe9d0', 108896 ),
	'img/P11-saved.jpg' => array( '22232c96b77adfb37ceab1d62fab5c4797a9b4224edc7327599252f40e57051b', 120715 ),
	'img/P2-playlists.jpg' => array( '110ee441580e3d6c57254915bb8a5ebe3b2de1b821398ae44fc2220345e61fb6', 98720 ),
	'img/P2b-expanded.jpg' => array( 'c67a0f07f17f5738f264995f56acb0a57e7862c47707b5db279996d09d8755b4', 126949 ),
	'img/P3-three-slots.jpg' => array( '2c26915354c700069ecd16ceb1ca92d8ae9656e783bbcc5dd61ec0bc3b7a2927', 108276 ),
	'img/P4-owner.jpg' => array( 'f633a727562a3d8c8496560a1d72a39913c8e24a958d7d39528f289da5e0e09c', 139674 ),
	'img/P4a-slots.jpg' => array( 'de32920a3129ccbad8555438c454d881e49aad9f9d34adaeac2e52b2ff8b1082', 140851 ),
	'img/P5-proshop.jpg' => array( '2f99fd3c4e052d2a08ccd2bdd43b3d6e5744a174b3ac808a982c89d0fe2fb5c5', 141096 ),
	'img/P6-range.jpg' => array( '7ebabafd5e7b34e59e2910c9bb10ac869c7834c4d501c9d29af38e03df4c0009', 135100 ),
	'img/P7-tee.jpg' => array( 'cb1829adaa78756e73ecf0b66b5a04b982258379aa1db8b637cbf5f0b4eb8403', 129128 ),
	'img/P8-halfway.jpg' => array( '66ce854d65d8d2d48f1c8d31dadca5e503e4847dec6650484589e33de8a8fa6c', 122310 ),
	'img/P9-locker.jpg' => array( '6fe969cb31b3064171f77a2e232acfc085b65f2955f278e6d765cbe1f084c5cf', 115424 ),
	'img/login-bg.jpg' => array( 'c2f822cd33039b3a27c1665c98fd8c87b8a90ff6f408bd5dfd754fe1d0282b0c', 11605 ),
	'vo/f1-01-1-0ca14d91e8.mp3' => array( 'ddf11dfe90a83d0c6645c27c6ff057cbf63067ef9825e6f9316d824227b5071c', 53229 ),
	'vo/f1-02-1-019cfa9967.mp3' => array( 'c6cc8614579805501509fff32a614467ba101e6c1e34cfe375dba131b98b6834', 10893 ),
	'vo/f1-02-2-6a04d41418.mp3' => array( 'cbd4a1ebc6708035bcb6c9725075a8bae31c8d78488c0663b7a667d70d581d07', 30477 ),
	'vo/f1-02-3-7b0d89f97e.mp3' => array( 'b35672a2f88dc95ddd3753e4c92917785c1a3e68146466c39a8f04b45811bff5', 22557 ),
	'vo/f1-02-4-3074c07335.mp3' => array( '8ab7365167a5709100febef4d2f43169581d7a5f64e97413d40a80fccaa712b7', 16797 ),
	'vo/f1-02-5-9f9d0e125b.mp3' => array( 'e79e38fee13f9596603f5490d391afa54740ba19afd12309121960d80c39a83e', 18669 ),
	'vo/f1-02-6-347b7770f4.mp3' => array( 'bf06dc769fa7dbf82e8bc66cc575b973e88cd8dc6e11ca45ec416fc617c13a02', 32637 ),
	'vo/f1-03-1-1e0d92d0f9.mp3' => array( '1da7e582d51e9807329e18acc1e4d0a51edbcc1d4af32b11db650ff0e3435806', 41133 ),
	'vo/f1-03-2-51556feb16.mp3' => array( '198042d9fdf9e0dc372bac8d9b44573808e19a92057f93af716ea8e97b9b54e2', 19965 ),
	'vo/f1-03-3-ab521c1d61.mp3' => array( '63d0de5701b6bc440635c80aa68114a0fe73ad358988c33eb624c27b7106d86f', 27165 ),
	'vo/f1-04-1-a88a9779d9.mp3' => array( '6baf0f913eb35e74ccbe9a8c56ca11cd98800469c0f085a814ffccf1277a1f8f', 40125 ),
	'vo/f1-05-1-815ef1fcf7.mp3' => array( 'd5f8b20c7edbaa1de03d3a6719d913104b4fa6679b6382e045aa898b8340c3b3', 30189 ),
	'vo/f1-05-2-2ff4f4c6b3.mp3' => array( 'f7f5903f31426e41be7f19f2168b6b760965523483fc5707737da055a53d8d09', 36813 ),
	'vo/f1-06-1-65160b6df7.mp3' => array( '3c8775380dafb48d255f1a5e59be01e17a49ee0791f456cc4de41e483fc512ae', 27453 ),
	'vo/f1-06-2-a2b377b099.mp3' => array( '46fece91c25d29f7e2d6de5ade329659ae72bac91b80ed66b1656b2d41ecca77', 23709 ),
	'vo/f1-06-3-920ae8dfd8.mp3' => array( '5116ad4fbd2d8a2ec71048f7a5923c215db0a6ec724fa75d2bf77519aa1f964a', 24573 ),
	'vo/f1-06-4-daa95efabb.mp3' => array( 'f054177a331ce335d26be25fd493487bdb8182fb0545387e82637443fb753b17', 14637 ),
	'vo/f1-06-5-9d85756903.mp3' => array( '46881e2ee1e2f0c13a738b2c946fea1e09c08e2aefcc2952df91644b9082a02b', 31053 ),
	'vo/f1-06-6-727fafb5dd.mp3' => array( '47b04c9306f0c8c2f03d807d0bf3b1f04326b816b3dbf9c4bb0bedc00807df8a', 34077 ),
	'vo/f1-07-1-1007aa5f04.mp3' => array( '33f5b75a2ddf4a15e1400903753049052fef509d2b0d7b79bec014bc57c52a0a', 31053 ),
	'vo/f1-07-2-810f46105a.mp3' => array( '15fbc324bb0be472c012f1fbdfff1b85fe75c36a3951e4a54fb272f85e309f9f', 33933 ),
	'vo/f1-07-3-1b34406dde.mp3' => array( '6c2587a04c11cf28f48c66ba36a4dc89614828fe71c2a51caf6e63b04f658a5e', 23853 ),
	'vo/f1-08-1-cfc10cbd0a.mp3' => array( '20cd80cd755caff80aea24c43f271603e37a564a2ec61ef80a68d21554790b83', 32925 ),
	'vo/f1-08-2-f1dd3ed422.mp3' => array( 'fa8eaa0c7edb3cda2b2cced96a1c5e4e4256c12f6df1b99f690611070d441864', 30045 ),
	'vo/f1-08-3-9bc2f258d9.mp3' => array( '031eb2d0f32856f54a6283d972838c5f465cbc69c4211b97fb6a3b2c43dcca57', 24573 ),
	'vo/f2-01-1-c32289aecd.mp3' => array( '4d6a921c9b8e8aca97d4c759ec7f86728ea27c7a95ad8064893be90b9eae9fdd', 47613 ),
	'vo/f2-01-2-c5591910fd.mp3' => array( '6786902396919eef2d749652b15957c42becc64dc4165e7a52f80ae5325dec47', 21981 ),
	'vo/f2-02-1-657e007c88.mp3' => array( 'ebc3edd587ba31fac9b8280f413da1b925bbdd940c34f04da797f261ea0f1f8a', 29757 ),
	'vo/f2-03-1-26a12d399b.mp3' => array( '2bb5d47aecffaf7935dea78381299f8a063a5fc872f6b8c6e288c0bf40da8e9c', 31629 ),
	'vo/f2-03-2-d18f886bef.mp3' => array( 'edcf08f1f7d1ea467d84e6ae088d3f5ca107b01099c7cb831f08bdf97de38316', 33357 ),
	'vo/f2-03-3-31c7a5a55a.mp3' => array( '481d62f3b21e90cb0eb334d0488bc57f60a9226664a05b3b84c3b6733b93ee75', 20109 ),
	'vo/f2-04-1-6c5f3cf27b.mp3' => array( 'd29cac81cab1252d6ad7cf6e1ac140941433a1d046a29ea975452351bb4dfeac', 29325 ),
	'vo/f2-04-2-635ecc078c.mp3' => array( '21ca3425e532c9660c3d82facd0ec702e0f8b003454d709af4d9a05d3abe1d27', 17805 ),
	'vo/f2-04-3-23d07dc5f3.mp3' => array( 'b139a035af7cf5e76e962ea380aebcf2d64e5e7f5003bb45241c7a2219aa3dc5', 33645 ),
	'vo/f2-04-4-7ded1c15ea.mp3' => array( 'dfb02faac4fa01ae02464dbe56da13a846b9052b2af3565877bdc9baacb40e6c', 25869 ),
	'vo/f2-04-5-3082a3daf1.mp3' => array( 'cb4168c0063e9baea3688b1caa66dc6d3a47d23a594ad1ee51f51daf63a874f4', 17085 ),
	'vo/f2-05-1-1cea3b8bb4.mp3' => array( '256aebc24254ccf955c4a52b8eca200fe6fbd44865592ebe3a5f7f2b3bf709da', 48333 ),
	'vo/f2-05-2-67ab4ee24b.mp3' => array( '8a9caf11dbed2829b2a31d1f1e9b2416a8d2804b373a8d0d69e2d62bfad416f5', 18669 ),
	'vo/f2-06-1-247e067fe8.mp3' => array( '451ddcb73d71564418ab147642903464470dca075581f1633f7b301e86b5f435', 32349 ),
	'vo/f2-06-2-a80f61db0a.mp3' => array( 'b64af2b22b18fda5a2474097ff7c97509c9bea22d3f921ab9783d9d5c18ce0d5', 34077 ),
	'vo/f2-06-3-c935bc221a.mp3' => array( '8feb18ed51a9ed601c38c8236500442b3d729d648299c278f76c2fd788070600', 37965 ),
	'vo/f2-06-4-a4c96f7f72.mp3' => array( 'f5cc1ae9ac92f5cfa4a7a698f250094ae5681ccbf7c1257de41e700e4318fd34', 15501 ),
	'vo/f2-07-1-8f51435a80.mp3' => array( '45f4f73291815a32ca1c2a69efbba0b9c6f61aef4a3ebd3716a34a665b350fca', 42141 ),
	'vo/f2-07-2-ff4de61fc3.mp3' => array( '13dec50ccdc9fa8e542ef719104a4bb29ab46bc4fc07a93e580c4918b2008e23', 35085 ),
	'vo/f2-08-1-f21a7b6059.mp3' => array( 'b31aeea181d2de8eda2b86cc7421b15e34cb41b1ef164936ee0175dc2017988b', 25869 ),
	'vo/f2-08-2-27180fa2ec.mp3' => array( '01134657587d67fd395914d9de290cde2404608a3dcce2921e6e385dd54d8a61', 27309 ),
	'vo/f2-08-3-69ba1260a8.mp3' => array( 'a659773162fb86f7253200736aa720a2830b11b2f5b09331839fc7fc88ce43cf', 25869 ),
	'vo/f2-08-4-290178c496.mp3' => array( '3ac14115597695297a8c9d53eabd1573a16677f583930039acd91f14c4fceb92', 28173 ),
	'vo/f2-08-5-97015211cb.mp3' => array( 'a15cec8f23d4b08bf76f0a8ddcf27a1edf1864e31030a8e40c023f2b1c40f1ee', 31629 ),
	'vo/f2-08-6-064787121c.mp3' => array( 'f2673e04bb47fd404419b49aa0a8ce3206ffce99e83b11d0163b6fe559682251', 20829 ),
	'vo/f2-08-7-125138750f.mp3' => array( '31284e37aec692eb7f67b42f0fa27b7aee48ad400d0d14d570096388faa4e9df', 26733 ),
	'vo/f2-09-1-eec78fda24.mp3' => array( 'ac2b15d9da6b3346efad3fbf67beee4b7f73f78bb778564dacf6d98ea82ea3e3', 27453 ),
	'vo/f2-09-2-911c941a99.mp3' => array( '6b3f1928aed86e3aa83dc03803fb9b3f18556928070cbd9e27248ac2d00afcc3', 21981 ),
	'vo/f2-09-3-0b5161a037.mp3' => array( 'ea91b023d2c866ab7914f84c7a6baf43ba158cbe5d155779d9d2976ec21b7a3c', 41421 ),
	'vo/f2-09-4-c1c7d2f99f.mp3' => array( 'c8546d78c818fdd0e17cc797c69d7159512187870c9e00c0f8c658389da46266', 41997 ),
	'vo/f2-09-5-b0bcf5eafb.mp3' => array( '6c802b1dcafe1a780ba4915c04bc182f5528a86edf1e97c7fe10061d61caa14d', 35085 ),
	'vo/f2-09-6-6b79b73760.mp3' => array( '7a897ee6f41e16dc9cd480ef46ef0072a65167ade5765da8d93bd6c6d02a6052', 29757 ),
	'vo/f2-10-1-2d827b6951.mp3' => array( 'c1f8e5916b8051a3eb1d01964bc4976f0af66497f5a5b4d609db15a02d4af6c8', 38973 ),
	'vo/f2-10-2-9c3ee06e5f.mp3' => array( '19b8fa860ce4825e6370ee83645b46cd6fd22ad600191641b26f25727f2d89c1', 38541 ),
	'vo/f2-10-3-2dbaa4ce3a.mp3' => array( 'b533e3f8a24cd3e8d8573129acdcedda9b10846f7790ea4611a905123d430475', 28461 ),
	'vo/f3-01-1-be9fd8aa3e.mp3' => array( 'bba98c5fd16de0f2a51f33ebece6a2ccc92e65267fcffe49bdbbf31099866f8d', 27597 ),
	'vo/f3-01-2-89f707e0f9.mp3' => array( 'f0984274c54abf66038cd47438b7a134edeef2056a0cb0604e794d43ba90d310', 21117 ),
	'vo/f3-01-3-d4c36ad55f.mp3' => array( '28787d39d0569258f56cabc3c0a69d775fe687ed403064b7f737bbeb623573b2', 14637 ),
	'vo/f3-01-4-29c7f09a80.mp3' => array( '230a1b373b8a905ac16c47a2df93eec321e80f0b3be81c3b44fc09b88be63d5e', 15501 ),
	'vo/f3-02-1-6e79fb386e.mp3' => array( '58789a0e0ee12e242b2b0883139aa149e66a14bd5672cbd4a204786ae9c6cce1', 33069 ),
	'vo/f3-02-2-a74e98a958.mp3' => array( '8abd2ab7811bea1754c8fa4843c4cd660b7d5fd78f29305db068cf6a33ebbf60', 18957 ),
	'vo/f3-03-1-1a62b7cd0e.mp3' => array( '9234384056287fae2b9a18a17c4cd6c1e363f13fa59297b6785115da14cda4b2', 29469 ),
	'vo/f3-03-10-211cac9584.mp3' => array( '0e630f766b9c9d76365d01d166377d8cfcdb41871a96ed35a17bcd94dad58d11', 42285 ),
	'vo/f3-03-2-c8e634bfda.mp3' => array( '5ec811bf637ea021e4dadab32d5ed8323b7a1541a1da0440cfbc2065e1f93a6e', 21117 ),
	'vo/f3-03-3-26cc7e0c86.mp3' => array( 'd869985eda5fb31a97f996b512e76ca43cbdebab159f3d409d2ca76e6ce3efa6', 6285 ),
	'vo/f3-03-4-88fe559cf1.mp3' => array( '0e92ca5e0c705c77a1dfe53d87dab9dd1325c6645249928aba6abde9852493e3', 29181 ),
	'vo/f3-03-5-3ccd70bab6.mp3' => array( '608c7b973e46aaef9500036f8fbed54db7e8571dc20eb4d6d9fbbe9929cdeaa7', 21981 ),
	'vo/f3-03-6-afe88797ff.mp3' => array( '5e17f38d75865757c7c14ab6305a4e4dd757f7683bba72b007179f9b6e3c2292', 23421 ),
	'vo/f3-03-7-a006a59c81.mp3' => array( '9c8d06ddef520cb6f8e3edd80d803caaaed93968827359d477e368364a968e64', 23853 ),
	'vo/f3-03-8-1ba22cb949.mp3' => array( '05692d1e0c7d6e3a1272c82b6a21f62f4b28c9cd70bb403027611cf7a62cff0a', 19821 ),
	'vo/f3-03-9-28f1d27795.mp3' => array( 'e6ff5146fb1bf1f7e162126c01548f8738322551a4e598a3d8c3c870e0e7653d', 19677 ),
	'vo/f3-04-1-ceb6f6569d.mp3' => array( 'bf64be90c42a470334753d7b8770fb1f30ef06fa9acb26e5a2693f26c896fb19', 33933 ),
	'vo/f3-04-2-172960959d.mp3' => array( 'c72a5c2db6a93b2b3fec48f376ce20e2c9c17e8137efb917c8beaca5c86650af', 33213 ),
	'vo/f3-05-1-27bc91091d.mp3' => array( 'bddbee5700739e8465930ae6792345fd90ebd0f4068bb564e4813a58b0a731fb', 33357 ),
	'vo/f3-05-2-74cb94aa5e.mp3' => array( '92e91cc604c1148f0f501a1849af1dde3eb9a54c48a873e32a42bd55bd9abe81', 26301 ),
);
// rmn-golf allow-list: end
/**
 * Run Your Own RMN walkthrough assets v2 (15 Nov 2026): the Fairlinks Golf Network (100 golf clubs) sells to Corvane Golf; flow 3 follows a member at
 * Fernhollow Golf Club, one club on the network. Same scheme as v1, from tour-assets/rmn-golf/v2/ (SHA256SUMS there), served at
 * /run-your-own-rmn/tour/assets/v2/ and cached in uploads/ph-tour/rmn-golf/v2/. tour.html loads v2; v1 stays immutable and can be retired once v2 is live.
 */
const TOUR_ASSET_PREFIX_RMN_V2     = '/run-your-own-rmn/tour/assets/v2/';
const TOUR_ASSET_REPO_URL_RMN_V2   = 'https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/ph-website/tour-assets/rmn-golf/v2/';
const TOUR_ASSET_MIRROR_URL_RMN_V2 = 'https://cdn.jsdelivr.net/gh/offline2online/rob_ph_demos@main/ph-website/tour-assets/rmn-golf/v2/';
// rmn-golf v2 allow-list: start (generated by tools/rmn-golf-tour/allowlist.py)
const TOUR_ASSETS_RMN_V2 = array(
	'img/01-advertiser.jpg' => array( '3a41e37dcbe58a87a4fc6ad51d824423bed2847f23f5e0bd373fafa7c25d9853', 150232 ),
	'img/03-users.jpg' => array( 'fc0149eb690c1d196c1b28552dec5661de88532d8c0f85f4ee0b34a348368e9d', 75257 ),
	'img/04-add-user.jpg' => array( 'e331588b4786ff46c9eecee04fcb8761fd536a667291c25e700584741cc6f54f', 77687 ),
	'img/05-deals.jpg' => array( '7a1a6b591e4b720829fd7ca76a43c97ae90e79465f7dcc0c13c013240cc3daab', 148147 ),
	'img/06-new-deal.jpg' => array( '2343dfe214c6c3facf65971ce8474a27d5f3620bef1c7c326d75f65d7071bf54', 143791 ),
	'img/07-assign-slot.jpg' => array( '6e7944319bbd52d83453113ef7bb5835bf3bb0cd5d852bc8bc111e0ab94d2a38', 152032 ),
	'img/07a-blank.jpg' => array( '264de6665872b5a007f6395ade2587b6424a6aa023469a4fc6072994b14b2fc5', 154966 ),
	'img/07b-assigned-all.jpg' => array( '939ad0de936dbfae243206520a7500d3b87030aedb46c302f92f5d98950f74ab', 153173 ),
	'img/07c1.jpg' => array( '0aef5e81c85c937d6f558cf3367fa3cbef10183927c237bd2b317ba98f77623a', 156739 ),
	'img/07c2.jpg' => array( 'f24ba87e5bf81fd5616e23e8a730cf7838274be58b5736b890571bcc254d428a', 155924 ),
	'img/07c3.jpg' => array( '881c4b54ccce2a50a2e40e0c64b0c38cefeb463e02e0562fc4edf9be57f53688', 155423 ),
	'img/07c4.jpg' => array( 'add20212d310f4adc3ace79b7d659bea70ed23fce3fa51740c6cc8d2d4fbb7a1', 154497 ),
	'img/07c5.jpg' => array( '494a6ec73fdac9bc935093872d33947c9127ac06b339ca6f838e3346131f22c9', 153899 ),
	'img/07d2.jpg' => array( '594712aacd7756f1e6edc6705b912ede0eb212d7ee0059448cd3afeb46161660', 154318 ),
	'img/07d3.jpg' => array( '663ce31f7f7ea50467086bc35fee39444738de1e5291ac5f5c0ea6bc43b58f71', 156055 ),
	'img/07d4.jpg' => array( '8f3152bdb1f9b89a5ef49e00cb50c7738309b7f0e6260ef30ef1089953e3301e', 155375 ),
	'img/07d5.jpg' => array( 'ac263e322b58a151c65296c92d37a5d4f337cce2cf5832410d37393df05d558a', 157138 ),
	'img/07d6.jpg' => array( '447232e47d28ad66a02ff359c4d0fe17aeb94bbfcd81c40bace49bc7a3234e5e', 152925 ),
	'img/08-deal-finalise.jpg' => array( '958323a74e542fd9660d635ec6a431e5c6a0b325aa08cbddc6f1e27d57594ea9', 144850 ),
	'img/09-deal-live.jpg' => array( '4da1e0bf45953140487a502a2dbc1938caa7bf59d8587bfe871a5217976aa26d', 145319 ),
	'img/14-approval-table.jpg' => array( '220013d8d913dbf7e290f118c567f074b89c930c20863109ce81364db842bfb7', 113555 ),
	'img/15-approve.jpg' => array( '974527bf61e2f05d1a5536c4b089e86e5acf560d55d28e3cedb2e2778088524d', 120972 ),
	'img/16-booking-schedule.jpg' => array( 'df67acacff7d0ad8a85c829b33d9e5aeef03cb3bac8a16e7ac17d3571d8af733', 207269 ),
	'img/16b-booking-flight.jpg' => array( '0d9f194a10134ec1dbfd70b14d9a212a63639474a6297bc0c85f70e4c3eeddd5', 177821 ),
	'img/22-booking-revenue.jpg' => array( '6fbca5c4fad737b5b291676ffa1b3c43dfb9a5fb10fc25a4a7ca6b4b3abc01df', 182911 ),
	'img/N0-stores.jpg' => array( '97f548e370a753746bfed1d891de6856ae2a8e7e6f269bf7fe58f2b737c3c395', 160788 ),
	'img/P1-display-types.jpg' => array( '1db9d6ddb91d2cb25f0eaa69076a488db74f195c715b54b69ce37a2a0ec9ae25', 102086 ),
	'img/P10-bar.jpg' => array( '18ef09aa74d27a9ab68aeb4f199b6f73d5127f4dd4208d975b0bb1cf8154fc58', 108879 ),
	'img/P11-saved.jpg' => array( '5e2c58f9b3e137e0fef3355d5ea348d423e3b82372c7a893a3dbe6b78a2f357b', 120665 ),
	'img/P2-playlists.jpg' => array( '8fb482ddfab8901314411006ba0b3a6c7976bdcdc8ad658707e80b394799552c', 98612 ),
	'img/P2b-expanded.jpg' => array( 'dad1e89bea28e4566affbb0101562e63a2fc8c704bf836fc7f029505f26e84de', 127048 ),
	'img/P3-three-slots.jpg' => array( '995431a1251fa663f40fde14b3383548e8c7bf5444b7007df0a0a90578aa5f66', 108261 ),
	'img/P4-owner.jpg' => array( '43aadf747d5891e1fafa540de992778f5549389f82f06572317d0c419091028e', 139598 ),
	'img/P4a-slots.jpg' => array( '85976953f83983d19e55e6b34203bcef44b887cf8c4cc0c5d9b002e7ffd7a0ec', 140874 ),
	'img/P5-proshop.jpg' => array( 'bbf12c3d27c2401952b794c6b258e656fdfa82b21ad8c992ee02551cd993950a', 141079 ),
	'img/P6-range.jpg' => array( '5330a48d70109e3cef349204be4b10210bd87db92c0bf12fcec98e11948743ef', 135080 ),
	'img/P7-tee.jpg' => array( '1a2ba20d1abfa61240843d4cc39d4fbc811dcf08d9b9b0dc7b75fe5ca4a22fbe', 129067 ),
	'img/P8-halfway.jpg' => array( '90d7bdb64a795b6fb0d6b527c2913ba8ce935f686bfbbff1ed4685b30659d037', 122287 ),
	'img/P9-locker.jpg' => array( 'ae1cebe4913fe3b7af6d21833becf99038a8d1d7b23013ddeed119ae75d9e577', 115408 ),
	'img/login-bg.jpg' => array( 'c2f822cd33039b3a27c1665c98fd8c87b8a90ff6f408bd5dfd754fe1d0282b0c', 11605 ),
	'vo/f1-01-1-e84cc60ed7.mp3' => array( '0c91e75d5c2ca8170f77e3b91965bc99fd9ab2709b0042630af14ca200ce3e53', 44301 ),
	'vo/f1-01-2-59dce8459f.mp3' => array( '0b40d73325543a7cba726463bde99f717878d6ee74b68779cfe2d4feb410dd26', 15213 ),
	'vo/f1-01-3-9eb568ebf6.mp3' => array( '7a3517f5eb52c031e7fb41f8abc234082808c744a5e9297c529feb452cf00c80', 19677 ),
	'vo/f1-02-1-019cfa9967.mp3' => array( 'c6cc8614579805501509fff32a614467ba101e6c1e34cfe375dba131b98b6834', 10893 ),
	'vo/f1-02-1-a690bb7e0c.mp3' => array( '113735371e0540c2f70959a8364417b73924288ad22684e3c3cfdd6c74c6836d', 48189 ),
	'vo/f1-02-2-6a04d41418.mp3' => array( 'cbd4a1ebc6708035bcb6c9725075a8bae31c8d78488c0663b7a667d70d581d07', 30477 ),
	'vo/f1-02-2-fab857ce43.mp3' => array( 'd129cb038af418d5a8712c78a9aeb03bd5ded14110e04cb3009bb2869ce52c18', 18957 ),
	'vo/f1-02-5-9f9d0e125b.mp3' => array( 'e79e38fee13f9596603f5490d391afa54740ba19afd12309121960d80c39a83e', 18669 ),
	'vo/f1-03-1-1e0d92d0f9.mp3' => array( '1da7e582d51e9807329e18acc1e4d0a51edbcc1d4af32b11db650ff0e3435806', 41133 ),
	'vo/f1-03-3-55882e5b2f.mp3' => array( '4fa6d8a683e831b7c566fe6a3ed6280921d4b22de4795b101b9b4550c1d37428', 23565 ),
	'vo/f1-03-4-da72026f43.mp3' => array( 'c8c34e672106078ecd65e90e40ab862f037400d3164999099cf00774d4289cb8', 18381 ),
	'vo/f1-03-6-cb8d8c67db.mp3' => array( '82ce5c05099e8aa9412d22108f9ca569ba1ffef9daf95b6a0b307cfccdd73f97', 33789 ),
	'vo/f1-04-1-a88a9779d9.mp3' => array( '6baf0f913eb35e74ccbe9a8c56ca11cd98800469c0f085a814ffccf1277a1f8f', 40125 ),
	'vo/f1-04-2-f9f36c2353.mp3' => array( '08eddf8319ef4ee6b38c86e864faf5d9c9c7dff2a5b0bbf223767f82bdf78707', 20685 ),
	'vo/f1-04-3-3a10ae0a9e.mp3' => array( 'fc67fe13a702f66e251ca33403ea4f78dcff2a82392f2992ca993ce8e462bb84', 40125 ),
	'vo/f1-05-1-815ef1fcf7.mp3' => array( 'd5f8b20c7edbaa1de03d3a6719d913104b4fa6679b6382e045aa898b8340c3b3', 30189 ),
	'vo/f1-06-1-65160b6df7.mp3' => array( '3c8775380dafb48d255f1a5e59be01e17a49ee0791f456cc4de41e483fc512ae', 27453 ),
	'vo/f1-06-2-a2b377b099.mp3' => array( '46fece91c25d29f7e2d6de5ade329659ae72bac91b80ed66b1656b2d41ecca77', 23709 ),
	'vo/f1-06-2-bf19e63694.mp3' => array( '5e0f52e1df1512d11df2bb4177597c6964c2e4cdd8e90163a7e9afd9f0deef44', 47325 ),
	'vo/f1-06-3-920ae8dfd8.mp3' => array( '5116ad4fbd2d8a2ec71048f7a5923c215db0a6ec724fa75d2bf77519aa1f964a', 24573 ),
	'vo/f1-06-5-9d85756903.mp3' => array( '46881e2ee1e2f0c13a738b2c946fea1e09c08e2aefcc2952df91644b9082a02b', 31053 ),
	'vo/f1-07-2-810f46105a.mp3' => array( '15fbc324bb0be472c012f1fbdfff1b85fe75c36a3951e4a54fb272f85e309f9f', 33933 ),
	'vo/f1-07-4-6c6cf701f0.mp3' => array( '916130b53bef9879777cc204f762d6c0107e47ae422470935fb53840b05e64b2', 15357 ),
	'vo/f1-07-6-6a1c6ced4a.mp3' => array( 'd9a3f3720f3af7d0a749238ba8cd56547015a38d29e255a749ef0eb963b149ec', 36669 ),
	'vo/f1-08-1-d1731e813f.mp3' => array( '0638ad6c1d45311a0039b99f53a55df5a5e0c949596875e7ea55091c915fe2b3', 42141 ),
	'vo/f1-08-2-f1dd3ed422.mp3' => array( 'fa8eaa0c7edb3cda2b2cced96a1c5e4e4256c12f6df1b99f690611070d441864', 30045 ),
	'vo/f1-08-3-2efc235f9c.mp3' => array( 'b7c2bcd4f43b097c82096e3648b65b9b6190095afdb1fe39aacfb3b5bddd5150', 34221 ),
	'vo/f1-09-1-e2fc038142.mp3' => array( '3c97818874f47e87eee255fabb6fa7c44024269549da6ec8934ac7d1f077304a', 40845 ),
	'vo/f1-09-3-4ac5fc723a.mp3' => array( '689d208b72bec75b6e65293b68a9051159dda88884dcbb4deaf324a7996e5050', 25437 ),
	'vo/f2-01-1-9176285344.mp3' => array( 'e4cef799465611f5e9a1712e05b026c380b6e5247852b52afcf731a05dd8d68e', 49485 ),
	'vo/f2-01-2-c5591910fd.mp3' => array( '6786902396919eef2d749652b15957c42becc64dc4165e7a52f80ae5325dec47', 21981 ),
	'vo/f2-02-1-657e007c88.mp3' => array( 'ebc3edd587ba31fac9b8280f413da1b925bbdd940c34f04da797f261ea0f1f8a', 29757 ),
	'vo/f2-03-1-26a12d399b.mp3' => array( '2bb5d47aecffaf7935dea78381299f8a063a5fc872f6b8c6e288c0bf40da8e9c', 31629 ),
	'vo/f2-03-2-d18f886bef.mp3' => array( 'edcf08f1f7d1ea467d84e6ae088d3f5ca107b01099c7cb831f08bdf97de38316', 33357 ),
	'vo/f2-03-3-31c7a5a55a.mp3' => array( '481d62f3b21e90cb0eb334d0488bc57f60a9226664a05b3b84c3b6733b93ee75', 20109 ),
	'vo/f2-04-1-6c5f3cf27b.mp3' => array( 'd29cac81cab1252d6ad7cf6e1ac140941433a1d046a29ea975452351bb4dfeac', 29325 ),
	'vo/f2-04-2-635ecc078c.mp3' => array( '21ca3425e532c9660c3d82facd0ec702e0f8b003454d709af4d9a05d3abe1d27', 17805 ),
	'vo/f2-04-3-23d07dc5f3.mp3' => array( 'b139a035af7cf5e76e962ea380aebcf2d64e5e7f5003bb45241c7a2219aa3dc5', 33645 ),
	'vo/f2-04-4-7ded1c15ea.mp3' => array( 'dfb02faac4fa01ae02464dbe56da13a846b9052b2af3565877bdc9baacb40e6c', 25869 ),
	'vo/f2-04-5-3082a3daf1.mp3' => array( 'cb4168c0063e9baea3688b1caa66dc6d3a47d23a594ad1ee51f51daf63a874f4', 17085 ),
	'vo/f2-05-1-425e0d1ec4.mp3' => array( '3cd37ee8e01867bd676ce78e627e197771e4586d2f185dcbe12d86dcbfe3d292', 48909 ),
	'vo/f2-05-2-67ab4ee24b.mp3' => array( '8a9caf11dbed2829b2a31d1f1e9b2416a8d2804b373a8d0d69e2d62bfad416f5', 18669 ),
	'vo/f2-06-1-247e067fe8.mp3' => array( '451ddcb73d71564418ab147642903464470dca075581f1633f7b301e86b5f435', 32349 ),
	'vo/f2-06-2-a80f61db0a.mp3' => array( 'b64af2b22b18fda5a2474097ff7c97509c9bea22d3f921ab9783d9d5c18ce0d5', 34077 ),
	'vo/f2-06-3-c935bc221a.mp3' => array( '8feb18ed51a9ed601c38c8236500442b3d729d648299c278f76c2fd788070600', 37965 ),
	'vo/f2-06-4-a4c96f7f72.mp3' => array( 'f5cc1ae9ac92f5cfa4a7a698f250094ae5681ccbf7c1257de41e700e4318fd34', 15501 ),
	'vo/f2-07-1-8f51435a80.mp3' => array( '45f4f73291815a32ca1c2a69efbba0b9c6f61aef4a3ebd3716a34a665b350fca', 42141 ),
	'vo/f2-07-2-ff4de61fc3.mp3' => array( '13dec50ccdc9fa8e542ef719104a4bb29ab46bc4fc07a93e580c4918b2008e23', 35085 ),
	'vo/f2-08-1-c8ecfc3996.mp3' => array( 'ec91ae1c0df2c4da397436a351e1eba8edb2f4f672b7d5ea987e1ebb093ae8d0', 37533 ),
	'vo/f2-08-2-dd506a76b8.mp3' => array( 'e5e0ee2545778ed2bbc54ebbd6c375b8156efc1b067025e258758e78c3862852', 28605 ),
	'vo/f2-08-3-69ba1260a8.mp3' => array( 'a659773162fb86f7253200736aa720a2830b11b2f5b09331839fc7fc88ce43cf', 25869 ),
	'vo/f2-08-4-290178c496.mp3' => array( '3ac14115597695297a8c9d53eabd1573a16677f583930039acd91f14c4fceb92', 28173 ),
	'vo/f2-08-5-56f51d1e32.mp3' => array( '98bc323c721d64d9b34152a37c687d597246dafb1e503cbb9378a382f6811b42', 33069 ),
	'vo/f2-08-6-b643da51b6.mp3' => array( 'df7056dd5f7f7e5fd148c64f9e3e414418cade0dae7a51180150bdbef66e49a8', 22701 ),
	'vo/f2-08-7-cc9307bc09.mp3' => array( '4bbee8c563d147c0e50d920cc1516f96247b2fcb95dd5cb36b0ceb75ea7b4906', 28029 ),
	'vo/f2-09-1-e5781bf6bb.mp3' => array( 'a61d9d89ca5a1d576f4f0d4076ff135c56820a15d4cac49ded125c47b67cbd71', 33933 ),
	'vo/f2-09-2-911c941a99.mp3' => array( '6b3f1928aed86e3aa83dc03803fb9b3f18556928070cbd9e27248ac2d00afcc3', 21981 ),
	'vo/f2-09-3-68ea53f31a.mp3' => array( 'de5e2983ea67453e13ce8093b856638cb4f89d50a2158a6595355d526945e0ff', 33789 ),
	'vo/f2-09-4-c1c7d2f99f.mp3' => array( 'c8546d78c818fdd0e17cc797c69d7159512187870c9e00c0f8c658389da46266', 41997 ),
	'vo/f2-09-5-6a8352b5c0.mp3' => array( '5679733f99e50abe40b74f02236e156fd959d8937a744265f64aee9add323e8f', 35949 ),
	'vo/f2-09-6-22794fbd27.mp3' => array( '7f915b0e4a66f4450fd0a7b2e8b30665d2c4d7f1ed56749e3d1975b9aa5b492e', 30909 ),
	'vo/f2-10-1-b814b1654a.mp3' => array( '8a303d59aaa8324e8765b14940eaf75f94740223eedf8d771fbcfa10fb1f9fe1', 44589 ),
	'vo/f2-10-2-9c3ee06e5f.mp3' => array( '19b8fa860ce4825e6370ee83645b46cd6fd22ad600191641b26f25727f2d89c1', 38541 ),
	'vo/f2-10-3-2dbaa4ce3a.mp3' => array( 'b533e3f8a24cd3e8d8573129acdcedda9b10846f7790ea4611a905123d430475', 28461 ),
	'vo/f3-01-1-37065610ec.mp3' => array( 'de2830aba0c1195353bf11253654db20d1bae4bdfb025db7409fd6d58841a8a9', 44013 ),
	'vo/f3-01-2-c8ac2db8d0.mp3' => array( '58b665d8f89de95be9b7eb9736691c599e6744200c2343ed9073defc40831474', 22557 ),
	'vo/f3-01-3-d4c36ad55f.mp3' => array( '28787d39d0569258f56cabc3c0a69d775fe687ed403064b7f737bbeb623573b2', 14637 ),
	'vo/f3-01-4-29c7f09a80.mp3' => array( '230a1b373b8a905ac16c47a2df93eec321e80f0b3be81c3b44fc09b88be63d5e', 15501 ),
	'vo/f3-02-1-6e79fb386e.mp3' => array( '58789a0e0ee12e242b2b0883139aa149e66a14bd5672cbd4a204786ae9c6cce1', 33069 ),
	'vo/f3-02-2-a74e98a958.mp3' => array( '8abd2ab7811bea1754c8fa4843c4cd660b7d5fd78f29305db068cf6a33ebbf60', 18957 ),
	'vo/f3-03-1-dd0f6353f2.mp3' => array( 'f3df2864ddd46b53768b390e71377b41d32f6fb00f895a289c53dde5f5cebbf7', 35517 ),
	'vo/f3-03-10-606602f200.mp3' => array( '13a0d63a79814c1122e34afeffd8a34a0819fa10c145fde1c8fae8441d6f26c5', 46461 ),
	'vo/f3-03-2-c8e634bfda.mp3' => array( '5ec811bf637ea021e4dadab32d5ed8323b7a1541a1da0440cfbc2065e1f93a6e', 21117 ),
	'vo/f3-03-3-26cc7e0c86.mp3' => array( 'd869985eda5fb31a97f996b512e76ca43cbdebab159f3d409d2ca76e6ce3efa6', 6285 ),
	'vo/f3-03-4-88fe559cf1.mp3' => array( '0e92ca5e0c705c77a1dfe53d87dab9dd1325c6645249928aba6abde9852493e3', 29181 ),
	'vo/f3-03-5-3ccd70bab6.mp3' => array( '608c7b973e46aaef9500036f8fbed54db7e8571dc20eb4d6d9fbbe9929cdeaa7', 21981 ),
	'vo/f3-03-6-afe88797ff.mp3' => array( '5e17f38d75865757c7c14ab6305a4e4dd757f7683bba72b007179f9b6e3c2292', 23421 ),
	'vo/f3-03-7-a006a59c81.mp3' => array( '9c8d06ddef520cb6f8e3edd80d803caaaed93968827359d477e368364a968e64', 23853 ),
	'vo/f3-03-8-1ba22cb949.mp3' => array( '05692d1e0c7d6e3a1272c82b6a21f62f4b28c9cd70bb403027611cf7a62cff0a', 19821 ),
	'vo/f3-03-9-28f1d27795.mp3' => array( 'e6ff5146fb1bf1f7e162126c01548f8738322551a4e598a3d8c3c870e0e7653d', 19677 ),
	'vo/f3-04-1-2be56ae48b.mp3' => array( 'a5cfdf1991de64861ddf59a1d6ab37181e5a5315ab2b550668323628a84c972b', 48477 ),
	'vo/f3-04-2-172960959d.mp3' => array( 'c72a5c2db6a93b2b3fec48f376ce20e2c9c17e8137efb917c8beaca5c86650af', 33213 ),
	'vo/f3-05-1-b8371cd8d9.mp3' => array( '29440993d1f7d5bf96de7ef85a3118f5c71050f92c41f450a2f8e3c27698fdf6', 47757 ),
	'vo/f3-05-2-4414f7c85a.mp3' => array( 'abf8ba50f2401024baac09d1c285c7899ff08db3cfc4fa0e2a7eb597ca53575f', 26589 ),
);
// rmn-golf v2 allow-list: end
/**
 * Run Your Own RMN walkthrough assets v3 (15 Nov 2026): the same network, but clubs differ in how many screens they have (1 to 12, from
 * tools/rmn-golf-tour/network.json) and inventory is sold by display type and the audience in front of it. Same scheme as v2, from
 * tour-assets/rmn-golf/v3/ (SHA256SUMS there), served at /run-your-own-rmn/tour/assets/v3/ and cached in uploads/ph-tour/rmn-golf/v3/.
 * v3 stays immutable (tour.html loads v4 since 15 Nov 2026); v1 to v3 can be retired once v4 is live.
 */
const TOUR_ASSET_PREFIX_RMN_V3     = '/run-your-own-rmn/tour/assets/v3/';
const TOUR_ASSET_REPO_URL_RMN_V3   = 'https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/ph-website/tour-assets/rmn-golf/v3/';
const TOUR_ASSET_MIRROR_URL_RMN_V3 = 'https://cdn.jsdelivr.net/gh/offline2online/rob_ph_demos@main/ph-website/tour-assets/rmn-golf/v3/';
// rmn-golf v3 allow-list: start (generated by tools/rmn-golf-tour/allowlist.py)
const TOUR_ASSETS_RMN_V3 = array(
	'img/01-advertiser.jpg' => array( '05b22255b81ad10df9a2a1803ca8aefbc01bd6d08092f7bbca043218947061b6', 150964 ),
	'img/03-users.jpg' => array( 'fc0149eb690c1d196c1b28552dec5661de88532d8c0f85f4ee0b34a348368e9d', 75257 ),
	'img/04-add-user.jpg' => array( 'e331588b4786ff46c9eecee04fcb8761fd536a667291c25e700584741cc6f54f', 77687 ),
	'img/05-deals.jpg' => array( '530482ded5d0cda17f28bd944c0120c1807c1906b761312e817a52552a0a1856', 148202 ),
	'img/06-new-deal.jpg' => array( 'f086dc3b003df593620c6a0d424e74a5eec4f3cffa529ee3ed2370e9edba6a03', 139132 ),
	'img/07-assign-slot.jpg' => array( 'aca0682368d2c3aa3ebf376bbf3d36167af1a3fe0a6b63d0113a59635e34ef4a', 155481 ),
	'img/07a-blank.jpg' => array( '8d1a8c9dcc71245aae59d3e3e6671399fb69408e83226e9731eb8f08c58cf06f', 155119 ),
	'img/07b-assigned-all.jpg' => array( '08801d6141d5aafd3aa136e25837f9b0bd00924e25e59e3dcb222e6411ce3580', 153196 ),
	'img/07c1.jpg' => array( '419d1d642b19055c68da2b0c6c05106b5d03bd6125773ba8b96efe05feee7ead', 156949 ),
	'img/07c2.jpg' => array( '91a949fbe805f96e2f70568558a195a9b9fa0eec2acf52f92bcc729be3926439', 156124 ),
	'img/07c3.jpg' => array( 'c6105919ae2d0279faf747dcc9691e05dc31d8e54fcc246f0510bf020f168538', 155513 ),
	'img/07c4.jpg' => array( '3076db833e7596d7a1c8da2406821e12c347ee9267ba5b33f08bff1314491741', 154632 ),
	'img/07c5.jpg' => array( '99cb9c2fcaa1c7f0bf5d228c278f0a484d4734cd21482ca096986f865dbcfabd', 154202 ),
	'img/07d2.jpg' => array( '3f4986d3c4b50316c092815411e68dc3b3bbb962a4ccb508dfadadefff3a94ad', 155897 ),
	'img/07d3.jpg' => array( 'd6dfca2c00ef2c63137530d058832a5cf53cfd429ae1b8d88b49b5dc7ee63056', 155390 ),
	'img/07d4.jpg' => array( 'efed876dc32eaa739f7d87cfb37ffeebf4b66d8cbcb7860d3053617c869f38a3', 154528 ),
	'img/07d5.jpg' => array( 'ab5cc56f4f3e715bf4ccb13775c34b3e9f891ff5b218ab403e80b5167adfbc8d', 155117 ),
	'img/07d6.jpg' => array( '8792e0028c69bff1be4d20da5ce066659c805dd5f672dfc50929d4bbe39b7b2e', 153784 ),
	'img/08-deal-finalise.jpg' => array( '6ebe80544f5d1b7512d35cabd7db1be97c7b5f3e222eae8228b54b7d235d52f9', 142139 ),
	'img/09-deal-live.jpg' => array( 'f5bc3fcc4e635348f09ec3c13b54891faf95c967bfa8b3056a9ee03514f7d519', 144719 ),
	'img/14-approval-table.jpg' => array( '44ba40bdb4e979ed5535209768defc07b18aa1d1ec9e36d5094f6505d07e1eb6', 75914 ),
	'img/15-approve.jpg' => array( 'feed38ed3377b280d896c86c86f26c9bc9bb18de33d14c749b0abcccdb694a0f', 84673 ),
	'img/16-booking-schedule.jpg' => array( '396fbf7dd213f8d9ff02cdd7abad52e37a15c6efd00b970f3045640e290f3c6c', 205187 ),
	'img/16b-booking-flight.jpg' => array( '7c69b2d8e19005e53ee31d17a0c066805241fd239d36ab99e508e9737ac5536d', 176529 ),
	'img/22-booking-revenue.jpg' => array( 'cd73d21b4da240cab7cbecd24b65a43186f6abbe9f9fc6ef9cc91e7f54f4c991', 180360 ),
	'img/N0-stores.jpg' => array( 'a62404f6ba4d5006e1866c751cdbc180788885ece7139a3fefb8da3171b6377d', 158850 ),
	'img/P1-display-types.jpg' => array( 'faa1e20ac49f6efdb6b04b7e3c05d6613292615fdc06613241536edbdf2d5330', 103888 ),
	'img/P10-bar.jpg' => array( 'c6a7579f22660908fda71d01dcaf11f5b71122cedc63476d3a958c9eec776f78', 108879 ),
	'img/P11-saved.jpg' => array( '5e2c58f9b3e137e0fef3355d5ea348d423e3b82372c7a893a3dbe6b78a2f357b', 120665 ),
	'img/P2-playlists.jpg' => array( '8fb482ddfab8901314411006ba0b3a6c7976bdcdc8ad658707e80b394799552c', 98612 ),
	'img/P2b-expanded.jpg' => array( 'dad1e89bea28e4566affbb0101562e63a2fc8c704bf836fc7f029505f26e84de', 127048 ),
	'img/P3-three-slots.jpg' => array( '995431a1251fa663f40fde14b3383548e8c7bf5444b7007df0a0a90578aa5f66', 108261 ),
	'img/P4-owner.jpg' => array( '43aadf747d5891e1fafa540de992778f5549389f82f06572317d0c419091028e', 139598 ),
	'img/P4a-slots.jpg' => array( '85976953f83983d19e55e6b34203bcef44b887cf8c4cc0c5d9b002e7ffd7a0ec', 140874 ),
	'img/P5-proshop.jpg' => array( 'bbf12c3d27c2401952b794c6b258e656fdfa82b21ad8c992ee02551cd993950a', 141079 ),
	'img/P6-range.jpg' => array( '5330a48d70109e3cef349204be4b10210bd87db92c0bf12fcec98e11948743ef', 135080 ),
	'img/P7-tee.jpg' => array( '1a2ba20d1abfa61240843d4cc39d4fbc811dcf08d9b9b0dc7b75fe5ca4a22fbe', 129067 ),
	'img/P8-halfway.jpg' => array( '90d7bdb64a795b6fb0d6b527c2913ba8ce935f686bfbbff1ed4685b30659d037', 122287 ),
	'img/P9-locker.jpg' => array( 'f7b6e083372071c156abd52daaff86c81716557863904c1118d0769eb22af1f7', 115345 ),
	'img/login-bg.jpg' => array( 'c2f822cd33039b3a27c1665c98fd8c87b8a90ff6f408bd5dfd754fe1d0282b0c', 11605 ),
	'vo/f1-01-1-e84cc60ed7.mp3' => array( '0c91e75d5c2ca8170f77e3b91965bc99fd9ab2709b0042630af14ca200ce3e53', 44301 ),
	'vo/f1-01-2-1ab9a4d38f.mp3' => array( 'bfda6e2152b78bdd67b0e88835cf95fc97338ae7a8d43dc310378dd4b6b5b87d', 23421 ),
	'vo/f1-01-3-9c383f6d9a.mp3' => array( 'f1e0ab7d0346e83534d36d85abd290251c7a2828a14ff5a092f990c385544422', 20685 ),
	'vo/f1-02-1-019cfa9967.mp3' => array( 'c6cc8614579805501509fff32a614467ba101e6c1e34cfe375dba131b98b6834', 10893 ),
	'vo/f1-02-1-221346bfd1.mp3' => array( 'f3ba2a6c1d1f43de69fb076673b0137ccb92dd8cee8640ad49cf38c21a0b5129', 49053 ),
	'vo/f1-02-2-180af5891f.mp3' => array( 'ef3257fa62fa33d8ecfb45f00f858b20acfdad8df483160598ab39623713d54f', 22845 ),
	'vo/f1-02-2-6a04d41418.mp3' => array( 'cbd4a1ebc6708035bcb6c9725075a8bae31c8d78488c0663b7a667d70d581d07', 30477 ),
	'vo/f1-02-5-9f9d0e125b.mp3' => array( 'e79e38fee13f9596603f5490d391afa54740ba19afd12309121960d80c39a83e', 18669 ),
	'vo/f1-03-1-1e0d92d0f9.mp3' => array( '1da7e582d51e9807329e18acc1e4d0a51edbcc1d4af32b11db650ff0e3435806', 41133 ),
	'vo/f1-03-3-55882e5b2f.mp3' => array( '4fa6d8a683e831b7c566fe6a3ed6280921d4b22de4795b101b9b4550c1d37428', 23565 ),
	'vo/f1-03-4-da72026f43.mp3' => array( 'c8c34e672106078ecd65e90e40ab862f037400d3164999099cf00774d4289cb8', 18381 ),
	'vo/f1-03-6-cb8d8c67db.mp3' => array( '82ce5c05099e8aa9412d22108f9ca569ba1ffef9daf95b6a0b307cfccdd73f97', 33789 ),
	'vo/f1-04-2-f9f36c2353.mp3' => array( '08eddf8319ef4ee6b38c86e864faf5d9c9c7dff2a5b0bbf223767f82bdf78707', 20685 ),
	'vo/f1-04-3-2663b2fc06.mp3' => array( 'f4ad8fd1f9e7dade31f4e2d9cf0ea646c98dc84e4054e8fe9f776ab98840d685', 45453 ),
	'vo/f1-05-1-30a14d7532.mp3' => array( '95842fe97d15051ab8485ac709be6c75aebffde323939f7330a85cb5083bc3c9', 31773 ),
	'vo/f1-05-1-815ef1fcf7.mp3' => array( 'd5f8b20c7edbaa1de03d3a6719d913104b4fa6679b6382e045aa898b8340c3b3', 30189 ),
	'vo/f1-06-1-65160b6df7.mp3' => array( '3c8775380dafb48d255f1a5e59be01e17a49ee0791f456cc4de41e483fc512ae', 27453 ),
	'vo/f1-06-2-640f60c26e.mp3' => array( 'c54e494d9dbc4abcdb5f3df15d93ad65b900db7e08780346c7ed9cd494a33ad2', 33357 ),
	'vo/f1-06-2-a2b377b099.mp3' => array( '46fece91c25d29f7e2d6de5ade329659ae72bac91b80ed66b1656b2d41ecca77', 23709 ),
	'vo/f1-07-3-2253be85b7.mp3' => array( '7064d0b7a165633d0d770d8455361cb9e61921bf7b227e0a8a0647fa9ddf5d89', 19677 ),
	'vo/f1-07-4-6c6cf701f0.mp3' => array( '916130b53bef9879777cc204f762d6c0107e47ae422470935fb53840b05e64b2', 15357 ),
	'vo/f1-07-6-c3e916080f.mp3' => array( '57d6e7e04600c7741d4d5addb245856ee2ab3cafe92a4508a2abf76173a8d068', 40413 ),
	'vo/f1-08-1-8992769528.mp3' => array( '018e1a6bd23afb157fdd289a5465416ef7944cf642eddefebec2b0b0ddbfd927', 40989 ),
	'vo/f1-08-2-3acee6a3d0.mp3' => array( 'a01d8477a4b498e1d535071942f306b703d5540b21b080012fc5fbcaa9ced9b8', 40413 ),
	'vo/f1-08-2-f1dd3ed422.mp3' => array( 'fa8eaa0c7edb3cda2b2cced96a1c5e4e4256c12f6df1b99f690611070d441864', 30045 ),
	'vo/f1-08-3-28d3a1cad3.mp3' => array( '1a32681f3cab988ef0ea7b1ce505dc464e1d42268cf3cc84ec979ec8f1ef500b', 33501 ),
	'vo/f1-09-1-e2fc038142.mp3' => array( '3c97818874f47e87eee255fabb6fa7c44024269549da6ec8934ac7d1f077304a', 40845 ),
	'vo/f1-09-3-4ac5fc723a.mp3' => array( '689d208b72bec75b6e65293b68a9051159dda88884dcbb4deaf324a7996e5050', 25437 ),
	'vo/f2-01-1-9176285344.mp3' => array( 'e4cef799465611f5e9a1712e05b026c380b6e5247852b52afcf731a05dd8d68e', 49485 ),
	'vo/f2-01-2-c5591910fd.mp3' => array( '6786902396919eef2d749652b15957c42becc64dc4165e7a52f80ae5325dec47', 21981 ),
	'vo/f2-02-1-657e007c88.mp3' => array( 'ebc3edd587ba31fac9b8280f413da1b925bbdd940c34f04da797f261ea0f1f8a', 29757 ),
	'vo/f2-03-1-26a12d399b.mp3' => array( '2bb5d47aecffaf7935dea78381299f8a063a5fc872f6b8c6e288c0bf40da8e9c', 31629 ),
	'vo/f2-03-2-d18f886bef.mp3' => array( 'edcf08f1f7d1ea467d84e6ae088d3f5ca107b01099c7cb831f08bdf97de38316', 33357 ),
	'vo/f2-03-3-31c7a5a55a.mp3' => array( '481d62f3b21e90cb0eb334d0488bc57f60a9226664a05b3b84c3b6733b93ee75', 20109 ),
	'vo/f2-04-1-6c5f3cf27b.mp3' => array( 'd29cac81cab1252d6ad7cf6e1ac140941433a1d046a29ea975452351bb4dfeac', 29325 ),
	'vo/f2-04-2-635ecc078c.mp3' => array( '21ca3425e532c9660c3d82facd0ec702e0f8b003454d709af4d9a05d3abe1d27', 17805 ),
	'vo/f2-04-3-23d07dc5f3.mp3' => array( 'b139a035af7cf5e76e962ea380aebcf2d64e5e7f5003bb45241c7a2219aa3dc5', 33645 ),
	'vo/f2-04-4-7ded1c15ea.mp3' => array( 'dfb02faac4fa01ae02464dbe56da13a846b9052b2af3565877bdc9baacb40e6c', 25869 ),
	'vo/f2-04-5-3fef2f564a.mp3' => array( '21ed395f91faacde2cac5d958be556eb61152d6efd36d91f715b01c5298d8d72', 27021 ),
	'vo/f2-05-1-425e0d1ec4.mp3' => array( '3cd37ee8e01867bd676ce78e627e197771e4586d2f185dcbe12d86dcbfe3d292', 48909 ),
	'vo/f2-05-2-67ab4ee24b.mp3' => array( '8a9caf11dbed2829b2a31d1f1e9b2416a8d2804b373a8d0d69e2d62bfad416f5', 18669 ),
	'vo/f2-06-1-247e067fe8.mp3' => array( '451ddcb73d71564418ab147642903464470dca075581f1633f7b301e86b5f435', 32349 ),
	'vo/f2-06-2-a80f61db0a.mp3' => array( 'b64af2b22b18fda5a2474097ff7c97509c9bea22d3f921ab9783d9d5c18ce0d5', 34077 ),
	'vo/f2-06-3-c935bc221a.mp3' => array( '8feb18ed51a9ed601c38c8236500442b3d729d648299c278f76c2fd788070600', 37965 ),
	'vo/f2-06-4-a4c96f7f72.mp3' => array( 'f5cc1ae9ac92f5cfa4a7a698f250094ae5681ccbf7c1257de41e700e4318fd34', 15501 ),
	'vo/f2-07-1-8f51435a80.mp3' => array( '45f4f73291815a32ca1c2a69efbba0b9c6f61aef4a3ebd3716a34a665b350fca', 42141 ),
	'vo/f2-07-2-ff4de61fc3.mp3' => array( '13dec50ccdc9fa8e542ef719104a4bb29ab46bc4fc07a93e580c4918b2008e23', 35085 ),
	'vo/f2-08-1-5f00d19707.mp3' => array( '3121a191dab8b6591d02664ea8f03fa43fd9d153d7f1380732699aa7e29902fc', 42573 ),
	'vo/f2-08-2-dd506a76b8.mp3' => array( 'e5e0ee2545778ed2bbc54ebbd6c375b8156efc1b067025e258758e78c3862852', 28605 ),
	'vo/f2-08-3-69ba1260a8.mp3' => array( 'a659773162fb86f7253200736aa720a2830b11b2f5b09331839fc7fc88ce43cf', 25869 ),
	'vo/f2-08-4-290178c496.mp3' => array( '3ac14115597695297a8c9d53eabd1573a16677f583930039acd91f14c4fceb92', 28173 ),
	'vo/f2-08-5-56f51d1e32.mp3' => array( '98bc323c721d64d9b34152a37c687d597246dafb1e503cbb9378a382f6811b42', 33069 ),
	'vo/f2-08-6-b643da51b6.mp3' => array( 'df7056dd5f7f7e5fd148c64f9e3e414418cade0dae7a51180150bdbef66e49a8', 22701 ),
	'vo/f2-08-7-cc9307bc09.mp3' => array( '4bbee8c563d147c0e50d920cc1516f96247b2fcb95dd5cb36b0ceb75ea7b4906', 28029 ),
	'vo/f2-09-1-e5781bf6bb.mp3' => array( 'a61d9d89ca5a1d576f4f0d4076ff135c56820a15d4cac49ded125c47b67cbd71', 33933 ),
	'vo/f2-09-2-911c941a99.mp3' => array( '6b3f1928aed86e3aa83dc03803fb9b3f18556928070cbd9e27248ac2d00afcc3', 21981 ),
	'vo/f2-09-3-68ea53f31a.mp3' => array( 'de5e2983ea67453e13ce8093b856638cb4f89d50a2158a6595355d526945e0ff', 33789 ),
	'vo/f2-09-4-c1c7d2f99f.mp3' => array( 'c8546d78c818fdd0e17cc797c69d7159512187870c9e00c0f8c658389da46266', 41997 ),
	'vo/f2-09-5-6a8352b5c0.mp3' => array( '5679733f99e50abe40b74f02236e156fd959d8937a744265f64aee9add323e8f', 35949 ),
	'vo/f2-09-6-22794fbd27.mp3' => array( '7f915b0e4a66f4450fd0a7b2e8b30665d2c4d7f1ed56749e3d1975b9aa5b492e', 30909 ),
	'vo/f2-10-1-b814b1654a.mp3' => array( '8a303d59aaa8324e8765b14940eaf75f94740223eedf8d771fbcfa10fb1f9fe1', 44589 ),
	'vo/f2-10-2-9c3ee06e5f.mp3' => array( '19b8fa860ce4825e6370ee83645b46cd6fd22ad600191641b26f25727f2d89c1', 38541 ),
	'vo/f2-10-3-2dbaa4ce3a.mp3' => array( 'b533e3f8a24cd3e8d8573129acdcedda9b10846f7790ea4611a905123d430475', 28461 ),
	'vo/f3-01-1-0d9073fe2a.mp3' => array( 'c414515ff43e64c4f2a71364eaf3fbfdbebf16e47f6a831a54c6a5dbde63dde3', 49485 ),
	'vo/f3-01-2-c8ac2db8d0.mp3' => array( '58b665d8f89de95be9b7eb9736691c599e6744200c2343ed9073defc40831474', 22557 ),
	'vo/f3-01-3-d4c36ad55f.mp3' => array( '28787d39d0569258f56cabc3c0a69d775fe687ed403064b7f737bbeb623573b2', 14637 ),
	'vo/f3-01-4-29c7f09a80.mp3' => array( '230a1b373b8a905ac16c47a2df93eec321e80f0b3be81c3b44fc09b88be63d5e', 15501 ),
	'vo/f3-02-1-6e79fb386e.mp3' => array( '58789a0e0ee12e242b2b0883139aa149e66a14bd5672cbd4a204786ae9c6cce1', 33069 ),
	'vo/f3-02-2-a74e98a958.mp3' => array( '8abd2ab7811bea1754c8fa4843c4cd660b7d5fd78f29305db068cf6a33ebbf60', 18957 ),
	'vo/f3-03-1-dd0f6353f2.mp3' => array( 'f3df2864ddd46b53768b390e71377b41d32f6fb00f895a289c53dde5f5cebbf7', 35517 ),
	'vo/f3-03-10-524f9be195.mp3' => array( 'fa004f4d386191d20074b2368a960b413150d9743b5560c1caa09727cd0dfb27', 49917 ),
	'vo/f3-03-2-c8e634bfda.mp3' => array( '5ec811bf637ea021e4dadab32d5ed8323b7a1541a1da0440cfbc2065e1f93a6e', 21117 ),
	'vo/f3-03-3-26cc7e0c86.mp3' => array( 'd869985eda5fb31a97f996b512e76ca43cbdebab159f3d409d2ca76e6ce3efa6', 6285 ),
	'vo/f3-03-4-88fe559cf1.mp3' => array( '0e92ca5e0c705c77a1dfe53d87dab9dd1325c6645249928aba6abde9852493e3', 29181 ),
	'vo/f3-03-5-3ccd70bab6.mp3' => array( '608c7b973e46aaef9500036f8fbed54db7e8571dc20eb4d6d9fbbe9929cdeaa7', 21981 ),
	'vo/f3-03-6-afe88797ff.mp3' => array( '5e17f38d75865757c7c14ab6305a4e4dd757f7683bba72b007179f9b6e3c2292', 23421 ),
	'vo/f3-03-7-a006a59c81.mp3' => array( '9c8d06ddef520cb6f8e3edd80d803caaaed93968827359d477e368364a968e64', 23853 ),
	'vo/f3-03-8-1ba22cb949.mp3' => array( '05692d1e0c7d6e3a1272c82b6a21f62f4b28c9cd70bb403027611cf7a62cff0a', 19821 ),
	'vo/f3-03-9-28f1d27795.mp3' => array( 'e6ff5146fb1bf1f7e162126c01548f8738322551a4e598a3d8c3c870e0e7653d', 19677 ),
	'vo/f3-04-1-4165dd272b.mp3' => array( '1d70833a240dcee5787721855730986bcba717102a4c3aae11410b9f5c21524c', 47757 ),
	'vo/f3-04-2-172960959d.mp3' => array( 'c72a5c2db6a93b2b3fec48f376ce20e2c9c17e8137efb917c8beaca5c86650af', 33213 ),
	'vo/f3-05-1-407ce7910e.mp3' => array( 'bd14645c8f659f5c32944352cb415d64665f919044fface4ed60e0e77dab89f7', 50781 ),
	'vo/f3-05-2-3f9c748bd4.mp3' => array( 'fe39d39e74d72db340273192fa263dd604b6553ff3bc87b1fda73d439eb7b30d', 27885 ),
);
// rmn-golf v3 allow-list: end
/**
 * Run Your Own RMN walkthrough assets v4 (15 Nov 2026): the same network, but every club has 2 to 16 screens and its own mix of the six
 * display types (tools/rmn-golf-tour/network.json), so Stores / Branches, Display Types, the deal's reach and the booking screens were
 * re-captured. Same scheme as v3, from tour-assets/rmn-golf/v4/ (SHA256SUMS there), served at /run-your-own-rmn/tour/assets/v4/ and
 * cached in uploads/ph-tour/rmn-golf/v4/. tour.html loads v4; v1 to v3 stay immutable and can be retired once v4 is live.
 */
const TOUR_ASSET_PREFIX_RMN_V4     = '/run-your-own-rmn/tour/assets/v4/';
const TOUR_ASSET_REPO_URL_RMN_V4   = 'https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/ph-website/tour-assets/rmn-golf/v4/';
const TOUR_ASSET_MIRROR_URL_RMN_V4 = 'https://cdn.jsdelivr.net/gh/offline2online/rob_ph_demos@main/ph-website/tour-assets/rmn-golf/v4/';
// rmn-golf v4 allow-list: start (generated by tools/rmn-golf-tour/allowlist.py)
const TOUR_ASSETS_RMN_V4 = array(
	'img/01-advertiser.jpg' => array( 'c108fff5ead67ef9eee36e9e5923247aaf9e2ece7296169fde46055ca1720af2', 150894 ),
	'img/03-users.jpg' => array( 'fc0149eb690c1d196c1b28552dec5661de88532d8c0f85f4ee0b34a348368e9d', 75257 ),
	'img/04-add-user.jpg' => array( 'e331588b4786ff46c9eecee04fcb8761fd536a667291c25e700584741cc6f54f', 77687 ),
	'img/05-deals.jpg' => array( '1fde1590853a4fa59c4560e873d108ee42f9aace1cb2448e8e06861d831e27b3', 148059 ),
	'img/06-new-deal.jpg' => array( '47dd5c6bf7faee4264213d7047ce744bd3f59d50d2183d58f1e35cc61019910c', 139041 ),
	'img/07-assign-slot.jpg' => array( '1e276d52007cae28c1c88170afa3dbc0a1d1f0cff1abe82308422f799c8ad53f', 155444 ),
	'img/07a-blank.jpg' => array( 'b7eef93664575f68004076691417856879f585c6f688328acfbb61f871be5a03', 154969 ),
	'img/07b-assigned-all.jpg' => array( 'f0d13ed96910360a09821deeea0f40b416c9f06e17954d225417339bcf9225b4', 153047 ),
	'img/07c1.jpg' => array( 'cfaae8c44bf305149bb7c420eb943d6e1d47169636e3cf83984984af41a689b3', 156808 ),
	'img/07c2.jpg' => array( 'b7c90cc8783cf59aa1ae0e6f30d3162d697b73cc23f52bca2215164fb81f8553', 156015 ),
	'img/07c3.jpg' => array( 'e28f2362e0aa91802ec8e1fbcfbb77b25fd62ab8ba4bd111e205061b5caff9fa', 155322 ),
	'img/07c4.jpg' => array( 'b6520a303afb0e66d70b6d5d00f07791064b68f09504c9dc6329375fc4fcd185', 154413 ),
	'img/07c5.jpg' => array( '8f99a358371b9b187022d548f9fecd9d05e323902987edea07a425540a6527d4', 153989 ),
	'img/07d2.jpg' => array( 'b2a2445fac80ec6c3d1d45248dbc264ce77562d028ed9ebd4b4429fbdeca034b', 155698 ),
	'img/07d3.jpg' => array( '1f0464bb3e77b5347261bd7933181dc4f7cf06d94e6540d154f1bf3ec783292d', 155349 ),
	'img/07d4.jpg' => array( '6128a72f5e26607054d08a5182339ba40fa59040094fd932e79b3adbe8cdf6b1', 154428 ),
	'img/07d5.jpg' => array( '9987814e83168879e2fb2dba72bd3db278d694f5930a2b4636139f9d846ba728', 154871 ),
	'img/07d6.jpg' => array( 'f2cb754b91a34e0670f803ed8e147c108edd260b86a4b2f0ef7b0d1b711b8f89', 153627 ),
	'img/08-deal-finalise.jpg' => array( '882ac253fc92beae7c7ab0e9357b231995a0b5f22d0467c64f655eb4f178845a', 142197 ),
	'img/09-deal-live.jpg' => array( 'f43b8b82ee31cbeff35e2fc0787cc4cac1a7a6aabc6014bc2ff018843566f5da', 144548 ),
	'img/14-approval-table.jpg' => array( '44ba40bdb4e979ed5535209768defc07b18aa1d1ec9e36d5094f6505d07e1eb6', 75914 ),
	'img/15-approve.jpg' => array( 'feed38ed3377b280d896c86c86f26c9bc9bb18de33d14c749b0abcccdb694a0f', 84673 ),
	'img/16-booking-schedule.jpg' => array( 'a20f2ec0c11327d2adc527a53f711214641e75d6e58f267724bd0e9731af86ae', 206014 ),
	'img/16b-booking-flight.jpg' => array( '0dca7cc2c64e78fda52f05cdf80902bc705b4affa2376d0ecfa84311a8182324', 177168 ),
	'img/22-booking-revenue.jpg' => array( '8f334f862b5156bf28b9639ed795b4a1c79dc5f27ca0712a4083285004ba7905', 181667 ),
	'img/N0-stores.jpg' => array( '515093020f5cafe6f306c2fa88fbea89ab7747ab16ad1640d47deac2ce8c72f9', 159553 ),
	'img/P1-display-types.jpg' => array( 'faa1e20ac49f6efdb6b04b7e3c05d6613292615fdc06613241536edbdf2d5330', 103888 ),
	'img/P10-bar.jpg' => array( '9ea9b17e38899a0c774c198311270f12e020245caceac3cc72a32752bacc764d', 107469 ),
	'img/P11-saved.jpg' => array( '5e2c58f9b3e137e0fef3355d5ea348d423e3b82372c7a893a3dbe6b78a2f357b', 120665 ),
	'img/P2-playlists.jpg' => array( '8fb482ddfab8901314411006ba0b3a6c7976bdcdc8ad658707e80b394799552c', 98612 ),
	'img/P2b-expanded.jpg' => array( 'dad1e89bea28e4566affbb0101562e63a2fc8c704bf836fc7f029505f26e84de', 127048 ),
	'img/P3-three-slots.jpg' => array( '995431a1251fa663f40fde14b3383548e8c7bf5444b7007df0a0a90578aa5f66', 108261 ),
	'img/P4-owner.jpg' => array( '43aadf747d5891e1fafa540de992778f5549389f82f06572317d0c419091028e', 139598 ),
	'img/P4a-slots.jpg' => array( '85976953f83983d19e55e6b34203bcef44b887cf8c4cc0c5d9b002e7ffd7a0ec', 140874 ),
	'img/P5-proshop.jpg' => array( '0c82bb5e190387720e64bcf5efe99c1ff486378780e4dfaacd1cc09904a81ade', 139714 ),
	'img/P6-range.jpg' => array( '9ff6b895fafdd09af56a25bfd9096428c8430adef86deef9b8dfa8eb03777718', 133710 ),
	'img/P7-tee.jpg' => array( '7944fac2214f96dd1f85e6dd2eeb9eca85883031ba8cca049d6eb2b51da47a01', 127773 ),
	'img/P8-halfway.jpg' => array( '706b9560304c901c170c5c610177641fbac85f8db036457445d890244e50cd56', 120874 ),
	'img/P9-locker.jpg' => array( 'c1cd2d652a1bc64ecc8b6775769d87c01e0ed7b15590b5eaceb509bd015e4a28', 114032 ),
	'img/login-bg.jpg' => array( 'c2f822cd33039b3a27c1665c98fd8c87b8a90ff6f408bd5dfd754fe1d0282b0c', 11605 ),
	'vo/f1-01-1-e84cc60ed7.mp3' => array( '0c91e75d5c2ca8170f77e3b91965bc99fd9ab2709b0042630af14ca200ce3e53', 44301 ),
	'vo/f1-01-2-246dbb3133.mp3' => array( '6f3f439aaf11a3340ed86aa1d639c2cb2fa1ea3b172716018c06294645755312', 36957 ),
	'vo/f1-01-3-9c383f6d9a.mp3' => array( 'f1e0ab7d0346e83534d36d85abd290251c7a2828a14ff5a092f990c385544422', 20685 ),
	'vo/f1-02-1-019cfa9967.mp3' => array( 'c6cc8614579805501509fff32a614467ba101e6c1e34cfe375dba131b98b6834', 10893 ),
	'vo/f1-02-1-221346bfd1.mp3' => array( 'f3ba2a6c1d1f43de69fb076673b0137ccb92dd8cee8640ad49cf38c21a0b5129', 49053 ),
	'vo/f1-02-2-180af5891f.mp3' => array( 'ef3257fa62fa33d8ecfb45f00f858b20acfdad8df483160598ab39623713d54f', 22845 ),
	'vo/f1-02-2-6a04d41418.mp3' => array( 'cbd4a1ebc6708035bcb6c9725075a8bae31c8d78488c0663b7a667d70d581d07', 30477 ),
	'vo/f1-02-5-9f9d0e125b.mp3' => array( 'e79e38fee13f9596603f5490d391afa54740ba19afd12309121960d80c39a83e', 18669 ),
	'vo/f1-03-1-1e0d92d0f9.mp3' => array( '1da7e582d51e9807329e18acc1e4d0a51edbcc1d4af32b11db650ff0e3435806', 41133 ),
	'vo/f1-03-3-55882e5b2f.mp3' => array( '4fa6d8a683e831b7c566fe6a3ed6280921d4b22de4795b101b9b4550c1d37428', 23565 ),
	'vo/f1-03-4-da72026f43.mp3' => array( 'c8c34e672106078ecd65e90e40ab862f037400d3164999099cf00774d4289cb8', 18381 ),
	'vo/f1-03-6-cb8d8c67db.mp3' => array( '82ce5c05099e8aa9412d22108f9ca569ba1ffef9daf95b6a0b307cfccdd73f97', 33789 ),
	'vo/f1-04-2-f9f36c2353.mp3' => array( '08eddf8319ef4ee6b38c86e864faf5d9c9c7dff2a5b0bbf223767f82bdf78707', 20685 ),
	'vo/f1-04-3-2663b2fc06.mp3' => array( 'f4ad8fd1f9e7dade31f4e2d9cf0ea646c98dc84e4054e8fe9f776ab98840d685', 45453 ),
	'vo/f1-05-1-30a14d7532.mp3' => array( '95842fe97d15051ab8485ac709be6c75aebffde323939f7330a85cb5083bc3c9', 31773 ),
	'vo/f1-05-1-815ef1fcf7.mp3' => array( 'd5f8b20c7edbaa1de03d3a6719d913104b4fa6679b6382e045aa898b8340c3b3', 30189 ),
	'vo/f1-06-1-65160b6df7.mp3' => array( '3c8775380dafb48d255f1a5e59be01e17a49ee0791f456cc4de41e483fc512ae', 27453 ),
	'vo/f1-06-2-640f60c26e.mp3' => array( 'c54e494d9dbc4abcdb5f3df15d93ad65b900db7e08780346c7ed9cd494a33ad2', 33357 ),
	'vo/f1-06-2-a2b377b099.mp3' => array( '46fece91c25d29f7e2d6de5ade329659ae72bac91b80ed66b1656b2d41ecca77', 23709 ),
	'vo/f1-07-3-2253be85b7.mp3' => array( '7064d0b7a165633d0d770d8455361cb9e61921bf7b227e0a8a0647fa9ddf5d89', 19677 ),
	'vo/f1-07-4-6c6cf701f0.mp3' => array( '916130b53bef9879777cc204f762d6c0107e47ae422470935fb53840b05e64b2', 15357 ),
	'vo/f1-07-6-c3e916080f.mp3' => array( '57d6e7e04600c7741d4d5addb245856ee2ab3cafe92a4508a2abf76173a8d068', 40413 ),
	'vo/f1-08-1-8992769528.mp3' => array( '018e1a6bd23afb157fdd289a5465416ef7944cf642eddefebec2b0b0ddbfd927', 40989 ),
	'vo/f1-08-2-3acee6a3d0.mp3' => array( 'a01d8477a4b498e1d535071942f306b703d5540b21b080012fc5fbcaa9ced9b8', 40413 ),
	'vo/f1-08-2-f1dd3ed422.mp3' => array( 'fa8eaa0c7edb3cda2b2cced96a1c5e4e4256c12f6df1b99f690611070d441864', 30045 ),
	'vo/f1-08-3-28d3a1cad3.mp3' => array( '1a32681f3cab988ef0ea7b1ce505dc464e1d42268cf3cc84ec979ec8f1ef500b', 33501 ),
	'vo/f1-09-1-e2fc038142.mp3' => array( '3c97818874f47e87eee255fabb6fa7c44024269549da6ec8934ac7d1f077304a', 40845 ),
	'vo/f1-09-3-4ac5fc723a.mp3' => array( '689d208b72bec75b6e65293b68a9051159dda88884dcbb4deaf324a7996e5050', 25437 ),
	'vo/f2-01-1-9176285344.mp3' => array( 'e4cef799465611f5e9a1712e05b026c380b6e5247852b52afcf731a05dd8d68e', 49485 ),
	'vo/f2-01-2-c5591910fd.mp3' => array( '6786902396919eef2d749652b15957c42becc64dc4165e7a52f80ae5325dec47', 21981 ),
	'vo/f2-02-1-657e007c88.mp3' => array( 'ebc3edd587ba31fac9b8280f413da1b925bbdd940c34f04da797f261ea0f1f8a', 29757 ),
	'vo/f2-03-1-26a12d399b.mp3' => array( '2bb5d47aecffaf7935dea78381299f8a063a5fc872f6b8c6e288c0bf40da8e9c', 31629 ),
	'vo/f2-03-2-d18f886bef.mp3' => array( 'edcf08f1f7d1ea467d84e6ae088d3f5ca107b01099c7cb831f08bdf97de38316', 33357 ),
	'vo/f2-03-3-31c7a5a55a.mp3' => array( '481d62f3b21e90cb0eb334d0488bc57f60a9226664a05b3b84c3b6733b93ee75', 20109 ),
	'vo/f2-04-1-6c5f3cf27b.mp3' => array( 'd29cac81cab1252d6ad7cf6e1ac140941433a1d046a29ea975452351bb4dfeac', 29325 ),
	'vo/f2-04-2-635ecc078c.mp3' => array( '21ca3425e532c9660c3d82facd0ec702e0f8b003454d709af4d9a05d3abe1d27', 17805 ),
	'vo/f2-04-3-23d07dc5f3.mp3' => array( 'b139a035af7cf5e76e962ea380aebcf2d64e5e7f5003bb45241c7a2219aa3dc5', 33645 ),
	'vo/f2-04-4-7ded1c15ea.mp3' => array( 'dfb02faac4fa01ae02464dbe56da13a846b9052b2af3565877bdc9baacb40e6c', 25869 ),
	'vo/f2-04-5-3fef2f564a.mp3' => array( '21ed395f91faacde2cac5d958be556eb61152d6efd36d91f715b01c5298d8d72', 27021 ),
	'vo/f2-05-1-425e0d1ec4.mp3' => array( '3cd37ee8e01867bd676ce78e627e197771e4586d2f185dcbe12d86dcbfe3d292', 48909 ),
	'vo/f2-05-2-67ab4ee24b.mp3' => array( '8a9caf11dbed2829b2a31d1f1e9b2416a8d2804b373a8d0d69e2d62bfad416f5', 18669 ),
	'vo/f2-06-1-247e067fe8.mp3' => array( '451ddcb73d71564418ab147642903464470dca075581f1633f7b301e86b5f435', 32349 ),
	'vo/f2-06-2-a80f61db0a.mp3' => array( 'b64af2b22b18fda5a2474097ff7c97509c9bea22d3f921ab9783d9d5c18ce0d5', 34077 ),
	'vo/f2-06-3-c935bc221a.mp3' => array( '8feb18ed51a9ed601c38c8236500442b3d729d648299c278f76c2fd788070600', 37965 ),
	'vo/f2-06-4-a4c96f7f72.mp3' => array( 'f5cc1ae9ac92f5cfa4a7a698f250094ae5681ccbf7c1257de41e700e4318fd34', 15501 ),
	'vo/f2-07-1-8f51435a80.mp3' => array( '45f4f73291815a32ca1c2a69efbba0b9c6f61aef4a3ebd3716a34a665b350fca', 42141 ),
	'vo/f2-07-2-ff4de61fc3.mp3' => array( '13dec50ccdc9fa8e542ef719104a4bb29ab46bc4fc07a93e580c4918b2008e23', 35085 ),
	'vo/f2-08-1-5f00d19707.mp3' => array( '3121a191dab8b6591d02664ea8f03fa43fd9d153d7f1380732699aa7e29902fc', 42573 ),
	'vo/f2-08-2-dd506a76b8.mp3' => array( 'e5e0ee2545778ed2bbc54ebbd6c375b8156efc1b067025e258758e78c3862852', 28605 ),
	'vo/f2-08-3-69ba1260a8.mp3' => array( 'a659773162fb86f7253200736aa720a2830b11b2f5b09331839fc7fc88ce43cf', 25869 ),
	'vo/f2-08-4-290178c496.mp3' => array( '3ac14115597695297a8c9d53eabd1573a16677f583930039acd91f14c4fceb92', 28173 ),
	'vo/f2-08-5-56f51d1e32.mp3' => array( '98bc323c721d64d9b34152a37c687d597246dafb1e503cbb9378a382f6811b42', 33069 ),
	'vo/f2-08-6-b643da51b6.mp3' => array( 'df7056dd5f7f7e5fd148c64f9e3e414418cade0dae7a51180150bdbef66e49a8', 22701 ),
	'vo/f2-08-7-cc9307bc09.mp3' => array( '4bbee8c563d147c0e50d920cc1516f96247b2fcb95dd5cb36b0ceb75ea7b4906', 28029 ),
	'vo/f2-09-1-e5781bf6bb.mp3' => array( 'a61d9d89ca5a1d576f4f0d4076ff135c56820a15d4cac49ded125c47b67cbd71', 33933 ),
	'vo/f2-09-2-911c941a99.mp3' => array( '6b3f1928aed86e3aa83dc03803fb9b3f18556928070cbd9e27248ac2d00afcc3', 21981 ),
	'vo/f2-09-3-68ea53f31a.mp3' => array( 'de5e2983ea67453e13ce8093b856638cb4f89d50a2158a6595355d526945e0ff', 33789 ),
	'vo/f2-09-4-c1c7d2f99f.mp3' => array( 'c8546d78c818fdd0e17cc797c69d7159512187870c9e00c0f8c658389da46266', 41997 ),
	'vo/f2-09-5-6a8352b5c0.mp3' => array( '5679733f99e50abe40b74f02236e156fd959d8937a744265f64aee9add323e8f', 35949 ),
	'vo/f2-09-6-22794fbd27.mp3' => array( '7f915b0e4a66f4450fd0a7b2e8b30665d2c4d7f1ed56749e3d1975b9aa5b492e', 30909 ),
	'vo/f2-10-1-b814b1654a.mp3' => array( '8a303d59aaa8324e8765b14940eaf75f94740223eedf8d771fbcfa10fb1f9fe1', 44589 ),
	'vo/f2-10-2-9c3ee06e5f.mp3' => array( '19b8fa860ce4825e6370ee83645b46cd6fd22ad600191641b26f25727f2d89c1', 38541 ),
	'vo/f2-10-3-2dbaa4ce3a.mp3' => array( 'b533e3f8a24cd3e8d8573129acdcedda9b10846f7790ea4611a905123d430475', 28461 ),
	'vo/f3-01-1-1107b8367e.mp3' => array( '0a92da258eaedcd91c3c02bc182abaddb72ae6e89859ff372559d4d16824fffe', 49197 ),
	'vo/f3-01-2-c8ac2db8d0.mp3' => array( '58b665d8f89de95be9b7eb9736691c599e6744200c2343ed9073defc40831474', 22557 ),
	'vo/f3-01-3-d4c36ad55f.mp3' => array( '28787d39d0569258f56cabc3c0a69d775fe687ed403064b7f737bbeb623573b2', 14637 ),
	'vo/f3-01-4-29c7f09a80.mp3' => array( '230a1b373b8a905ac16c47a2df93eec321e80f0b3be81c3b44fc09b88be63d5e', 15501 ),
	'vo/f3-02-1-6e79fb386e.mp3' => array( '58789a0e0ee12e242b2b0883139aa149e66a14bd5672cbd4a204786ae9c6cce1', 33069 ),
	'vo/f3-02-2-a74e98a958.mp3' => array( '8abd2ab7811bea1754c8fa4843c4cd660b7d5fd78f29305db068cf6a33ebbf60', 18957 ),
	'vo/f3-03-1-dd0f6353f2.mp3' => array( 'f3df2864ddd46b53768b390e71377b41d32f6fb00f895a289c53dde5f5cebbf7', 35517 ),
	'vo/f3-03-10-524f9be195.mp3' => array( 'fa004f4d386191d20074b2368a960b413150d9743b5560c1caa09727cd0dfb27', 49917 ),
	'vo/f3-03-2-c8e634bfda.mp3' => array( '5ec811bf637ea021e4dadab32d5ed8323b7a1541a1da0440cfbc2065e1f93a6e', 21117 ),
	'vo/f3-03-3-26cc7e0c86.mp3' => array( 'd869985eda5fb31a97f996b512e76ca43cbdebab159f3d409d2ca76e6ce3efa6', 6285 ),
	'vo/f3-03-4-88fe559cf1.mp3' => array( '0e92ca5e0c705c77a1dfe53d87dab9dd1325c6645249928aba6abde9852493e3', 29181 ),
	'vo/f3-03-5-3ccd70bab6.mp3' => array( '608c7b973e46aaef9500036f8fbed54db7e8571dc20eb4d6d9fbbe9929cdeaa7', 21981 ),
	'vo/f3-03-6-afe88797ff.mp3' => array( '5e17f38d75865757c7c14ab6305a4e4dd757f7683bba72b007179f9b6e3c2292', 23421 ),
	'vo/f3-03-7-a006a59c81.mp3' => array( '9c8d06ddef520cb6f8e3edd80d803caaaed93968827359d477e368364a968e64', 23853 ),
	'vo/f3-03-8-1ba22cb949.mp3' => array( '05692d1e0c7d6e3a1272c82b6a21f62f4b28c9cd70bb403027611cf7a62cff0a', 19821 ),
	'vo/f3-03-9-28f1d27795.mp3' => array( 'e6ff5146fb1bf1f7e162126c01548f8738322551a4e598a3d8c3c870e0e7653d', 19677 ),
	'vo/f3-04-1-4165dd272b.mp3' => array( '1d70833a240dcee5787721855730986bcba717102a4c3aae11410b9f5c21524c', 47757 ),
	'vo/f3-04-2-172960959d.mp3' => array( 'c72a5c2db6a93b2b3fec48f376ce20e2c9c17e8137efb917c8beaca5c86650af', 33213 ),
	'vo/f3-05-1-407ce7910e.mp3' => array( 'bd14645c8f659f5c32944352cb415d64665f919044fface4ed60e0e77dab89f7', 50781 ),
	'vo/f3-05-2-35ad457186.mp3' => array( 'a0035a4312b5078f8223f60d786aea80604f74ca74fe32cf046681ec54195019', 26301 ),
);
// rmn-golf v4 allow-list: end
/**
 * Standard walkthrough voiceover (2 Dec 2026): the clips of the standard walkthroughs (telco first), keyed by industry. Each industry's clips live in the repo
 * as base64 text, tour-assets/std-tour/<industry>/<v>/vo/<file>.b64, with SHA256SUMS of the decoded files; served at /industries/<industry>/tour/assets/<v>/vo/<file>,
 * fetched once from main (then the jsDelivr mirror of main), decoded, checked against this list and cached in uploads/ph-tour/std-tour/<industry>/<v>/,
 * exactly like the Run Your Own RMN sets (same headers, ranges, cache and back-off; see tour_asset_sets()). A changed clip needs a new version folder.
 */
const TOUR_ASSET_REPO_URL_STD   = 'https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/ph-website/tour-assets/std-tour/';
const TOUR_ASSET_MIRROR_URL_STD = 'https://cdn.jsdelivr.net/gh/offline2online/rob_ph_demos@main/ph-website/tour-assets/std-tour/';
// std-tour allow-list: start (generated by tools/std-tour-voiceover/allowlist.py)
const TOUR_ASSETS_STD = array(
	'banking' => array(
		'v'      => 'v1',
		'assets' => array(
			'vo/f1-01-1-d009283725.mp3' => array( '2f4e8ed819b26ce64d29e13b0b84d5588b632fa923c01454a08fe97fbecebd26', 41709 ),
			'vo/f1-02-1-2fe92bc169.mp3' => array( '0484debe2c4745d66cdfe1510c140cdece4ee68e4dcc49e87467f1703bfb424f', 39837 ),
			'vo/f1-02-2-b785e4fb1a.mp3' => array( '56f43cf55513537ffa0ab12f5265a6ac1912e8eab34a1831889d41716dae3659', 32205 ),
			'vo/f1-03-1-3198a6c42c.mp3' => array( '82131ee3d2cca306f517000f9d698d98f70e007395ba7c21afacf33360fc4e30', 26589 ),
			'vo/f1-03-2-89c5b116b0.mp3' => array( '255d825572f6b280fe382a20eb8e539993e5eb44916a26107e9a689c85277977', 21549 ),
			'vo/f1-03-3-6f97b9750b.mp3' => array( 'd2a808f36ae1713bdbfa420d917a27727f6732e358c12b1ecd98475ad48c0ff9', 25869 ),
			'vo/f1-04-1-22d31af722.mp3' => array( '80c0b5cb7ad4e33245a7ea783f1ece63f23fa90ae54819b5ff31e10b8b28ce70', 34941 ),
			'vo/f1-04-2-482efe6097.mp3' => array( '3d38bbb9d3e37fe47eb7f55fef109bf703decb7e6a3dca961948881e39837d11', 37965 ),
			'vo/f1-05-1-5587ac4b94.mp3' => array( '9f66e8df8df9f607dd906a522c369ae8046573cef85abae27287459ec36cb5d7', 28173 ),
			'vo/f1-05-2-987c991ff1.mp3' => array( '3109edd7da2eb49db1c7fc0fa9e006b08f09f224297d10454c47da0161376c3f', 29181 ),
			'vo/f1-05-3-bb59b57af3.mp3' => array( 'd50c1f424f3d6d39a547fb90333334356e5af64adc952a3594de48c4641784a5', 33501 ),
			'vo/f1-05-4-a4c96f7f72.mp3' => array( 'f5cc1ae9ac92f5cfa4a7a698f250094ae5681ccbf7c1257de41e700e4318fd34', 15501 ),
			'vo/f1-06-1-6a74164679.mp3' => array( 'f62419249f44f37b7cb8a04f1beb7b04e02ac21568d30895c32a356992332470', 26013 ),
			'vo/f1-06-2-604cbc0334.mp3' => array( 'e0d0e7c6ae03ce81c79fd0d77ae3da06e58f74d22494093d5a5b1b9cf9bf89b1', 29469 ),
			'vo/f1-07-1-cddfdecea0.mp3' => array( '08c77b7ddf05c301e0c6cf5c8cce86c19a1a9c2fa1508206ee1a00334e7358c4', 32349 ),
			'vo/f1-08-1-22615b8bf7.mp3' => array( 'e59fb551c019f3494a85ae3e2b7906d45e54f6d0b471de5bdb4cc599e094e075', 26877 ),
			'vo/f1-08-2-a844c49969.mp3' => array( '7e6afa18bc6d231e856b0e0d3513a4c569d3957bb4cb93c2c26b5218e0fc6178', 22413 ),
			'vo/f1-08-3-d1c7a17231.mp3' => array( 'b7b5cd5c335602af0ce7b26aa657147c144ba8454c650123872aed9c95827fab', 27453 ),
			'vo/f2-01-1-11ef36ac5e.mp3' => array( '5d8ff7191a3222183a7e3a0930e4fbf49f46d185fccdb7f560b1b7e219d61e40', 32493 ),
			'vo/f2-02-1-199d209df7.mp3' => array( 'dcebc6173c514dd05e5513b191e4f3140edd4997a20122af2fb82a876616805e', 34941 ),
			'vo/f2-02-2-667cb651d8.mp3' => array( 'ee46c2c04ac524ce07ee32274c4052eadd9e96c11cef32cf396086b86710a7d3', 28461 ),
			'vo/f2-02-3-c547e89402.mp3' => array( '4556413c99e3fe288d74cd9d8cce1bcb9f1fe0d7bd3ffe3587b33cfc70cb2585', 18093 ),
			'vo/f2-02-4-0d7a0bc79b.mp3' => array( '00573f7817f7b2aec9acdf1faedaa5929d406c57c31bee4ff5c1e1504dc88b4a', 23277 ),
			'vo/f2-03-1-f131406893.mp3' => array( '253f63899580c3a4160dca56b778124d4e8c8c87e552678d8fbc88e68ffbb9d5', 33645 ),
			'vo/f2-03-2-3574df76a4.mp3' => array( '0ca83672bbe5b9aee0d4225623da063705413d28b0f14c030523fa697008fb9e', 33501 ),
			'vo/f2-04-1-68d0f76b48.mp3' => array( 'f6d69f991edcb7b80606e28bc4b2076275d8ee416dfe8422c3846c900c5b98f8', 28893 ),
			'vo/f2-04-2-dcab97f6d7.mp3' => array( '0c44cdccb63c184fe853c8943f596893373f65cb65c8c852d2415ac2c13189fb', 31197 ),
			'vo/f2-04-3-fdc451ee90.mp3' => array( '717a63aed99a3c45891e77537bf3a757cbbaef5e6d40ad8504d1660a424cf1dd', 31341 ),
			'vo/f2-04-4-84d8a04464.mp3' => array( 'ff3e3efa7b11d94f022d595672fa98a276cc3e58d8c8d257bc26e81e1e2f6b1b', 41997 ),
			'vo/f2-04-5-965c6e97da.mp3' => array( '95523f474cf5cff4287463d3f94df690627d0b0001ee86205c73041ae06fa2a1', 23853 ),
			'vo/f2-05-1-85a81b1a23.mp3' => array( '4a5dc91ca1378fbe84bc198b3cc618799bcbe783b2b9fea7ecf891caf4165593', 22269 ),
			'vo/f2-05-2-6613645ad2.mp3' => array( '1e8a0ae942cf772953e6857e33f2b395455511f66243f20df3907aed33bff780', 28173 ),
			'vo/f2-05-3-1883ab1595.mp3' => array( '5d6e8de549adbbf6763004c5ff8068106e4f934d61a2c5b38420a8df4b246f6f', 44877 ),
			'vo/f2-05-4-78609ef2d0.mp3' => array( 'b782f4cb3334e0164cf25623138f9c6ca2ab6aadfb144234113448e7e310fe23', 32637 ),
			'vo/f2-06-1-4f5c14650a.mp3' => array( 'ee2269af0b2f84d66377219bc98ae7d9b5c54b5f63d2ec5b21a480f590a27136', 31629 ),
			'vo/f2-06-2-cedc9e75d5.mp3' => array( 'dfdeb2fa0b07708c920bae9bce8651567805fada85f816035310f31f9e70c755', 22125 ),
			'vo/f2-07-1-6b445df7ff.mp3' => array( '9767e833eb06c748f5887d01be791873779d89d3417aaa07002a3ddf891acb64', 31917 ),
			'vo/f2-07-2-d6dd140af2.mp3' => array( '16f53c665238f1c5a9e826bb6f75626cd044f9532414b56594f8b554b42555e4', 32637 ),
			'vo/f2-07-3-0ab26bc22b.mp3' => array( '24267658e10d168d37d068749a37c5695613118d585675fdab610780a9c2ce9e', 27453 ),
			'vo/f2-08-1-13b8cab00b.mp3' => array( '379cc86c3005996243260d7a55740ae300c62e476ea65f529b92725e5fcd2999', 39549 ),
			'vo/f2-08-2-a805bdcbdb.mp3' => array( 'aad28ca174e058969843caf308bc96a15b4f7e1684cd2a92466454b1f3f6a87e', 36669 ),
			'vo/f2-09-1-b9c76f2269.mp3' => array( '6b0001169af1d76d43f668e678f9c5e157a06819accc7cd3868380f9280f3305', 37389 ),
			'vo/f2-09-2-146ae41fef.mp3' => array( 'bd4524b5146da0738285745c48d7b6c12f01438c2543cfacdacf9ea4cbe5b1ab', 34077 ),
			'vo/f2-09-3-b50c64fb65.mp3' => array( 'd916cf8b76017303c6a330b1229113e1b92d6055f7e4383c2552ed61effec982', 18093 ),
			'vo/f2-09-4-094e543e34.mp3' => array( '7167cbd8e4b68aebc47f8362c6d9b2c1dbacd0389daf5b318a73932ab19be6ec', 30477 ),
			'vo/f3-01-1-f0985940f3.mp3' => array( 'df77d176769ff3e6d5976fc69d98af3d39c9e20e6991621da194dd3205a7c166', 41853 ),
			'vo/f3-01-2-7ef0d70d88.mp3' => array( '0e5f6152e9609b1a14fe4daab02a4884a334ccb6c70604cdeda22ba8c53cb50a', 36237 ),
			'vo/f3-01-3-25edec124a.mp3' => array( 'c1cfe5903154288a4366e7071a2894a03fa28b4482012cf2c834143fa4ecf72d', 20541 ),
			'vo/f3-02-1-1d39fb9203.mp3' => array( '336660c88cf338f7cb0791cd428bbb6117bd429f8ca18d2852b1dc768e08e836', 36093 ),
			'vo/f3-02-2-8687682239.mp3' => array( 'c3d1c61092d626e3696f0ee3b03477e1c67551389597d4d1c9765783dc110ea4', 25581 ),
			'vo/f3-02-3-d264ba8687.mp3' => array( '0d860312423c88d0da4551fafc12b8090d2e626dc2b92ad1db2bda9784076d18', 17085 ),
			'vo/f3-02-4-3c4d2fe3ff.mp3' => array( 'fd725baccdd8e7441dabdc77a534017c159439c838165c77b75d33061a516e65', 28461 ),
			'vo/f3-02-5-fe1ce86c41.mp3' => array( 'd84e5c680f4440f5a8c67b9c7086011b64c4f6a54284ba6321af1cf3c99456b5', 14205 ),
			'vo/f3-03-1-195c3cf0c2.mp3' => array( '722b49e74665d2eb0b15588134ca2e871f933c43a3eabdc73650bdfafc146346', 38541 ),
			'vo/f3-03-2-aa64d433a0.mp3' => array( '54e86282f449a021947e761d96e156fda135083476369b7632be310ea1f4f824', 21549 ),
			'vo/f3-03-3-035190dbb6.mp3' => array( 'bc1ebfd587f1592322917c0a0fe28591c465f22565b611c83e77710f53fd3979', 23421 ),
			'vo/f3-03-4-f104defebc.mp3' => array( '5af96f8ddf3dd99bd2689ab0bf6442e96d71d032ec3ad2bc0065e0b90cd0f98c', 22989 ),
			'vo/f3-03-5-6e811f26d2.mp3' => array( 'd1531cc79b97b4c950423d868b563a68f9b12f71c1f3b981d7ed37d725036aa2', 16797 ),
			'vo/f3-03-6-cbaad0eb8f.mp3' => array( '9db4fcc058d6eecde704b7ece559b1e6ce771a5aceca77bb17bada424970712c', 24429 ),
			'vo/f3-04-1-c95c15b981.mp3' => array( '7e853fa3fcc197ea5b896a2d9842f2f0f665234e33af650e0f13318c30e3ebd8', 31629 ),
			'vo/f3-04-2-00fceecf85.mp3' => array( '8f1a1a30edbbef838f32488dc7d1bd048d486a62532629603f0afaf064fff403', 43005 ),
			'vo/f3-05-1-c4609f05ff.mp3' => array( '17a930ac405165b736538b11f2cca07b9ab831439384f88b01e1f45937a5097a', 36237 ),
			'vo/f3-05-2-64439c3590.mp3' => array( '41bf99523890d10011c5860e92afe43c966a166f74d0bef1c4a48d489cfbc5fe', 28461 ),
			'vo/f3-06-1-987eb1f326.mp3' => array( 'd9da5a8402ff5ffaecc38c375b26b68200689897095bb11ba49f7527709601e5', 22557 ),
			'vo/f3-06-2-363bf56f66.mp3' => array( 'ecba60c29780ba68a1f74371fe5b4ce14e10cef426e8fbc0ca9dae125325dda8', 37965 ),
			'vo/f3-06-3-130dd34ba0.mp3' => array( 'bc7811029219a53e367155f08c0bb6608b718eb6a40048206b41717b6a59d0fe', 27021 ),
			'vo/f3-06-4-8b55a449e8.mp3' => array( '3833ce601b0c6dc98590cd3ed6a0080873d1844a5aabe8035dddd896237727c8', 26733 ),
			'vo/f3-06-5-47b31c507d.mp3' => array( '95f4b04332afe2b6e8e85f15304dba6749080ad6aeb76376894c67897e1c5381', 34653 ),
		),
	),
	'convenience' => array(
		'v'      => 'v1',
		'assets' => array(
			'vo/f1-01-1-d009283725.mp3' => array( '8e2ad894601bd942e1364b8cfc9d9ef8adff63b8fb9cb745faab0e55a322571d', 41709 ),
			'vo/f1-02-1-c1efdec009.mp3' => array( '6ba8e9ac5dbca06a907a47ff6e0751dc4fe617cffdc7c287c1433b34178ae5b6', 33069 ),
			'vo/f1-02-2-a413d6dd03.mp3' => array( '28e429da65da489a249c8beca8528f43b761f9455d43d18cd007afa8c7e7d5b6', 28317 ),
			'vo/f1-02-3-b785e4fb1a.mp3' => array( 'bce70b978d2895bd04de042107b6126fcc40fdada6f27d4b05a1194165b90e9c', 32205 ),
			'vo/f1-03-1-3198a6c42c.mp3' => array( '9b3ea460eb6a86cc1f5bab472b65c4cafb66227df469bc676fc103660dd9fd53', 26589 ),
			'vo/f1-03-2-89c5b116b0.mp3' => array( '6223f1f303cd7e02c2fbd521ad8b256ad6ee56e7cbbf1d9b6f1e2bb47b3b0b04', 21549 ),
			'vo/f1-03-3-7cc7c24ecc.mp3' => array( '44a375299b9c7e7d8e3965978fa392c42d2ecda2e2093529b41909897306ce92', 30477 ),
			'vo/f1-04-1-22d31af722.mp3' => array( '100c039de9378ce71c9c961c06c650e5700178c0e380924963b5a8dca8c4c97b', 34941 ),
			'vo/f1-04-2-67ab4ee24b.mp3' => array( '4eb3d3c24427df90004895bbcdf5fd6c48c4ab49598c693312cfc683fa438727', 18669 ),
			'vo/f1-05-1-5587ac4b94.mp3' => array( '7c355cd834c51b2de39c3e4b391eb1cd16da7270ef45191ed7f11adccd3c53e8', 28173 ),
			'vo/f1-05-2-987c991ff1.mp3' => array( '7a89c517be629bcc5f9ecf21abd93735aec01a6776b60e6d1b6909b1ebce6cc3', 29181 ),
			'vo/f1-05-3-8ed7db2f06.mp3' => array( 'c7eb480af92a0df0cb669bdec397ff6766a24eb66e68dd107edd025d65983113', 20109 ),
			'vo/f1-05-4-d78bcc20b7.mp3' => array( '3b928a1f102b62ff233c75f323ff22c02247c4085c7cfe536734e116e9653b69', 17085 ),
			'vo/f1-05-5-a4c96f7f72.mp3' => array( '6a1fb1b0d6a043ba0cb3b64f13eafbc3b3d5c19fb04b3e8ed8f40481cbae6936', 15501 ),
			'vo/f1-06-1-9d226f85ea.mp3' => array( 'be126d27502e921d0f72ac6deaed6d867bab0f5bfaf1e174e05e7f7b458795b6', 26301 ),
			'vo/f1-06-2-b3533ea89d.mp3' => array( '60ea2312ee411255259c7a3ee25a4829591bb9c06ab89468fc5336ecb7c1fc76', 27453 ),
			'vo/f1-07-1-ac35a140c9.mp3' => array( '70fa14864676ac58da4a615aa40b866c22eccf534ba5bff9f575f10787b31474', 31341 ),
			'vo/f1-08-1-22615b8bf7.mp3' => array( '86686c4c658cc2a155143bcfd742e972ccf5896915392465d3cda2eabc01fb10', 26877 ),
			'vo/f1-08-2-a844c49969.mp3' => array( '77d76f015823037415d76ba9c7b0522a711442aefda7b3dd5309f0e088d412c7', 22413 ),
			'vo/f1-08-3-d1c7a17231.mp3' => array( 'd16b68ca2835ede3d48394c91ededac9d0e5ecb2eba73de6009370ea65833281', 27453 ),
			'vo/f2-01-1-97186b8f82.mp3' => array( '24a11ed14d31fd5ab01166cea737d455d0faf95dbd799841ad3d1f23b2c3919b', 38253 ),
			'vo/f2-02-1-c2c682455f.mp3' => array( 'aeeda72d4f364a582e117c378ee5699d78139d6fd1c34aa7f420aa413e58a55f', 37101 ),
			'vo/f2-02-2-9ed527e2e0.mp3' => array( '321e2123dbb6b63ca3deff12863dc0502103b325be2b8ea6d3107a7c4a5984c7', 27453 ),
			'vo/f2-02-3-d672cb4256.mp3' => array( '4cb4080aa452c859978389b82bea10160bc198bb91f2602a83e71d9ddd02434f', 14493 ),
			'vo/f2-02-4-6d1548df4d.mp3' => array( 'f264c39729f6bf4ae8afeb4de07d1f1f83e71953f1ed6a384d9d1062cdfa8e04', 24717 ),
			'vo/f2-03-1-7ecd3f455b.mp3' => array( '0a56b3ad2a1f9027909620b1d9110b263138ddf3c2ce3be511aa57e1a425c764', 33501 ),
			'vo/f2-03-2-0f2cf2b455.mp3' => array( '6d97d2666fa9d3a164efffda947b6a0942dccc8763dc2db8f9482ee8359f23e9', 32637 ),
			'vo/f2-04-1-aef1f2da10.mp3' => array( '365975ba881f76e5196a4fa4ef308b388afefd30ef3c138a75ff333e62037ca6', 28749 ),
			'vo/f2-04-2-e0647b4e5c.mp3' => array( '309ad4d9242b61bc3bec35f42b152fcba393e6ef6671a866710d8d58f1d517ec', 27309 ),
			'vo/f2-04-3-316628a0f7.mp3' => array( 'ba99b18ff6888033ca8acb74c1b1b8ebe34973c18a458611fea49d768311581c', 31341 ),
			'vo/f2-04-4-1d101cdc61.mp3' => array( '606f086e3787f7e33864931c024106b0858866375c1a6a54a123b0a6503ad61d', 40989 ),
			'vo/f2-04-5-5963b2273f.mp3' => array( '575136b5d14546f0f8abe49078b67b910b78df6d0a78d53f554c31c7cf592209', 22989 ),
			'vo/f2-05-1-0f7bc61110.mp3' => array( '596f3d30f7279f1106c0e80ad24cc956942046fd79d0ce8c751d7ef890c20e6b', 19677 ),
			'vo/f2-05-2-918f31f4fd.mp3' => array( 'd5de3dd5e873453b715450a417b063491ee09894a8a36ccfd47727f00d2d45b1', 25725 ),
			'vo/f2-05-3-5739385985.mp3' => array( 'ddc6524853d8bb31295b3e3a63e6949fc124bd188982a58aec076a179c53b5e9', 43869 ),
			'vo/f2-05-4-2087b61577.mp3' => array( 'e6a95b94a6dd2b92786d7e71f0566ec953dbcfd1d0626ea9d111dfa72507fa2d', 31485 ),
			'vo/f2-06-1-f1a8f1527f.mp3' => array( '443bee9f5c42ab6dc7c6786e710d38bb81a1a03e7bd92ca117cd057ff2134f6d', 40989 ),
			'vo/f2-06-2-55a7237edd.mp3' => array( '840e32ab7a0e5a2d460fecb0cb4628122a62fa9d72b04a049731ee85ef28af14', 27165 ),
			'vo/f2-07-1-1493e18b7d.mp3' => array( '8eabccc32c10e41dc4ec25b09dd985fb44dfb8b740d7eded459effd6f788b7de', 33933 ),
			'vo/f2-07-2-8bc74b9ba4.mp3' => array( 'af36e9ba3c0aa5570ec7fae98983ddba5fda947d5795fda7e3e93898e2b37493', 32925 ),
			'vo/f2-07-3-7ab773212c.mp3' => array( '235ea8236b1951b4d17f953026fc6e873f2c30add1848c1abe034dac64eda6ff', 33501 ),
			'vo/f2-08-1-dc77e9040d.mp3' => array( '5e9f86bd5dd3415b4deca4315cb760cebd91b6c52bb012770814811f06277842', 35373 ),
			'vo/f2-08-2-430328717e.mp3' => array( '8e177f667bc0e517c43877c5408341ac3325126bfeee7af3032e82ce9759287d', 29325 ),
			'vo/f2-09-1-b9c76f2269.mp3' => array( '88f8972c458f37881cafba8f55fe9629155f7acf13a7c859a0cdc15651d80770', 37389 ),
			'vo/f2-09-2-991cf504ca.mp3' => array( '35d38d99c7147f4daee2611eff4b61ad4c2faf825664cf75671e1ecda4de068c', 37821 ),
			'vo/f2-09-3-0bbfd7d498.mp3' => array( '7aae1a44dd75f419fe81a8a921cd720d5dbf8595a0f02030fc8a8225d1890e39', 18669 ),
			'vo/f2-09-4-1bd7c19fcc.mp3' => array( 'eec8cc3777c4793ea54af43de936bf66aee7fdb1644a814bcc2143d42e785a6a', 29037 ),
			'vo/f3-01-1-ea399df52d.mp3' => array( '601e2596ef8cd003f0052c92e282a27db570d5994c4d8ad0dff23742f03bc691', 34797 ),
			'vo/f3-01-2-1f5240fc7d.mp3' => array( '69070f7fbdb9ec7cc2c17d600763d41cb21cca941ecf46d4db12b9a2dd7bafaf', 35661 ),
			'vo/f3-01-3-5ea5f8fc5c.mp3' => array( '6678d762c4ad4ae1583003514b735122a0d8376c532c0249cacee75b82c192f9', 19389 ),
			'vo/f3-02-1-a72c1b769a.mp3' => array( 'bd6291bcf2395ea6daa8dda3dc6e36b9cb99c637f9011f93a27feae9c2dc1dcf', 32349 ),
			'vo/f3-02-2-72679d44ab.mp3' => array( 'c69d7f546d31f6d0c8a790aab3b5b76e8e44a52cbe3542e4467f2a76c2bd7214', 15933 ),
			'vo/f3-02-3-c45d573a13.mp3' => array( '776e7589c9e96508687a29f121ec757a113e198549c38c78c4e5a7b3526c1420', 25581 ),
			'vo/f3-02-4-afcb2f0f0b.mp3' => array( 'da77da34950c632f020c01d2546b6da56bd8bc663aeb7e89f35fb524909d8e93', 11613 ),
			'vo/f3-03-1-807275fc7b.mp3' => array( '10d13dd59ac52ca7325cb2450b270f25e2e6b12db815e6545403b2fa4a17b216', 36669 ),
			'vo/f3-03-2-dc4c97ca90.mp3' => array( 'b64de0ba37845d646b005928e9a2ef908f6b4f502d4e7ad9f54d3674fcfdd7dd', 18381 ),
			'vo/f3-03-3-634a1caa89.mp3' => array( '63579fbf2b98d84868b33de4286b91d883f0ca402bb52843fb7e392e07cecab3', 27021 ),
			'vo/f3-04-1-a4623ab7bd.mp3' => array( '0bd6315d949c76e22acae8351746268592a3c60e788361ac02c0e0cc9f3da238', 31341 ),
			'vo/f3-04-2-f0582fca80.mp3' => array( 'c7f1680ec53ad87b5458419c8e0683100f2857589d03ac84c6300d5febbdd89c', 36237 ),
			'vo/f3-05-1-2e755fecda.mp3' => array( '160c9645fa3065ceb06b9ae1f05337fced664c64504646b73654680ad4e4d667', 34797 ),
			'vo/f3-05-2-ba93ca3c5c.mp3' => array( '31c3478f688da92eca6285380aebfdaf00b4249655328a2f00542d75fe4952f7', 35517 ),
			'vo/f3-05-3-2564d1550b.mp3' => array( 'b9baa486eb16cc56d78758000ab6a41c78fc06e3e04c7134346e4a58f4fbe48e', 40845 ),
			'vo/f3-05-4-5bae66d7c9.mp3' => array( 'eefb5e9e2c2ef9ab1216ecbd4c4812ba12bdfd87d24b40f6c406480253c0ae72', 31773 ),
			'vo/f3-05-5-92c84ab0d7.mp3' => array( '3658eecd4d227cfa80a4665bd849555a36e93bf697d9e3669efd82927e1ab408', 30333 ),
			'vo/f3-05-6-5d00ed6710.mp3' => array( 'd494422e59784df898bad56357e66a6a47b3fcac285cb9d4a492fd46a37fc8b4', 24573 ),
			'vo/f3-05-7-c7dab68c2b.mp3' => array( '6c0d822f220e80b2f9cf8df8e72a0ed98c0875d10d766bcdb116194e766eb53f', 21405 ),
			'vo/f3-06-1-71d747d607.mp3' => array( '8a770f9a594113a251e1c75f1e5fa0432ca3b27a9cec904313e13cbfa28d564c', 21117 ),
			'vo/f3-06-2-192e6db040.mp3' => array( 'c798fe8de8aa9e19d9152ae9bd6ef6ba6f2996d331ff0fe2727423c1ebefb996', 29325 ),
			'vo/f3-06-3-d4bdbef457.mp3' => array( '8b7c8d1c02af393cfc88f44d33c48acb0bd9e62980189a2354a568dbc30e99d3', 34797 ),
			'vo/f3-06-4-56eeb9db2d.mp3' => array( 'b3db54376db12eca16c93d64e3edcd60b4b926986c5d937dda1f5917e3c42658', 25869 ),
			'vo/f3-06-5-291a5c687e.mp3' => array( '7aec82818e671423f2e1f72a5b7e5b8654a2c6358636c28ccd44400eaa384b85', 16221 ),
		),
	),
	'fashion' => array(
		'v'      => 'v1',
		'assets' => array(
			'vo/f1-01-1-d009283725.mp3' => array( '8e2ad894601bd942e1364b8cfc9d9ef8adff63b8fb9cb745faab0e55a322571d', 41709 ),
			'vo/f1-02-1-a95f7473a1.mp3' => array( 'c38c764b9affdb618900c4078fb9f7866a7486d83018e28ccee2b02abe76f0cd', 37389 ),
			'vo/f1-02-2-b785e4fb1a.mp3' => array( 'bce70b978d2895bd04de042107b6126fcc40fdada6f27d4b05a1194165b90e9c', 32205 ),
			'vo/f1-03-1-3198a6c42c.mp3' => array( '9b3ea460eb6a86cc1f5bab472b65c4cafb66227df469bc676fc103660dd9fd53', 26589 ),
			'vo/f1-03-2-89c5b116b0.mp3' => array( '6223f1f303cd7e02c2fbd521ad8b256ad6ee56e7cbbf1d9b6f1e2bb47b3b0b04', 21549 ),
			'vo/f1-03-3-791ba12d79.mp3' => array( '10240ee3c428670105f587b41a7b37fd0d38a8f9d70f488ac907f0874bd2424f', 25869 ),
			'vo/f1-04-1-22d31af722.mp3' => array( '100c039de9378ce71c9c961c06c650e5700178c0e380924963b5a8dca8c4c97b', 34941 ),
			'vo/f1-04-2-c19f8190b2.mp3' => array( '902a197f6a119f539c258db260a7d75c9210d0399d27b6c0808a174f35feb31e', 42861 ),
			'vo/f1-05-1-5587ac4b94.mp3' => array( '7c355cd834c51b2de39c3e4b391eb1cd16da7270ef45191ed7f11adccd3c53e8', 28173 ),
			'vo/f1-05-2-987c991ff1.mp3' => array( '7a89c517be629bcc5f9ecf21abd93735aec01a6776b60e6d1b6909b1ebce6cc3', 29181 ),
			'vo/f1-05-3-5ee38d2e7c.mp3' => array( '2f232d63bb6ea22ea53d91f88c0c8bc098ae14ecc14b50c72234ac7250e3891b', 32349 ),
			'vo/f1-05-4-a4c96f7f72.mp3' => array( '6a1fb1b0d6a043ba0cb3b64f13eafbc3b3d5c19fb04b3e8ed8f40481cbae6936', 15501 ),
			'vo/f1-06-1-6a74164679.mp3' => array( '31c8be0b7246e51febbea0f0ab49dc5a1e0bd0b9e39ff1569ec53bd0f9a6239d', 26013 ),
			'vo/f1-06-2-a39aa825fe.mp3' => array( '07fdf8864777ebf15c411ea2fcf09fc92280dc690914aa6792a2ca5cb32985fb', 29613 ),
			'vo/f1-07-1-a1f653fbe1.mp3' => array( '36e78142fe01bdc8283f2392b598bda4e316e0cb2076ba8e280b659ba73581b2', 29325 ),
			'vo/f1-08-1-22615b8bf7.mp3' => array( '86686c4c658cc2a155143bcfd742e972ccf5896915392465d3cda2eabc01fb10', 26877 ),
			'vo/f1-08-2-a844c49969.mp3' => array( '77d76f015823037415d76ba9c7b0522a711442aefda7b3dd5309f0e088d412c7', 22413 ),
			'vo/f1-08-3-d1c7a17231.mp3' => array( 'd16b68ca2835ede3d48394c91ededac9d0e5ecb2eba73de6009370ea65833281', 27453 ),
			'vo/f2-01-1-97186b8f82.mp3' => array( '24a11ed14d31fd5ab01166cea737d455d0faf95dbd799841ad3d1f23b2c3919b', 38253 ),
			'vo/f2-02-1-c2c682455f.mp3' => array( 'aeeda72d4f364a582e117c378ee5699d78139d6fd1c34aa7f420aa413e58a55f', 37101 ),
			'vo/f2-02-2-9ed527e2e0.mp3' => array( '321e2123dbb6b63ca3deff12863dc0502103b325be2b8ea6d3107a7c4a5984c7', 27453 ),
			'vo/f2-02-3-91a9bb8a6a.mp3' => array( '262d051b38e7beb42408e68b6720681237749be1f501d3dd21939c8c11008576', 17517 ),
			'vo/f2-02-4-1c7e3979bf.mp3' => array( '71bb7aaff6ae2b06646ad4c1c23f3d014baaae05de2668c3e452acd8d6587034', 23133 ),
			'vo/f2-03-1-7ecd3f455b.mp3' => array( '0a56b3ad2a1f9027909620b1d9110b263138ddf3c2ce3be511aa57e1a425c764', 33501 ),
			'vo/f2-03-2-0f2cf2b455.mp3' => array( '6d97d2666fa9d3a164efffda947b6a0942dccc8763dc2db8f9482ee8359f23e9', 32637 ),
			'vo/f2-04-1-aef1f2da10.mp3' => array( '365975ba881f76e5196a4fa4ef308b388afefd30ef3c138a75ff333e62037ca6', 28749 ),
			'vo/f2-04-2-85c7f10cd5.mp3' => array( 'c6e014230cd8a997918c8a3137ec04d22db3975c335f51725476aab5f883522e', 28605 ),
			'vo/f2-04-3-316628a0f7.mp3' => array( 'ba99b18ff6888033ca8acb74c1b1b8ebe34973c18a458611fea49d768311581c', 31341 ),
			'vo/f2-04-4-136ab71507.mp3' => array( '687fdbfa5cb6dc18c37b4bfe02c75b3e1eb1734ecf858f9c8fb7c6762fd20060', 43149 ),
			'vo/f2-04-5-5963b2273f.mp3' => array( '575136b5d14546f0f8abe49078b67b910b78df6d0a78d53f554c31c7cf592209', 22989 ),
			'vo/f2-05-1-daf7644fb7.mp3' => array( '82056904991e13946c9618850d77522cfb821b6a6ed70e7584d3c8dc1a5af2ec', 24429 ),
			'vo/f2-05-2-a006bb184f.mp3' => array( '626b6f0b4aa9833c096730a9b8656375b785f3ae2a96b22b6529a44832eb86e9', 31629 ),
			'vo/f2-05-3-27ffabd60d.mp3' => array( '75ae651dab8a6174808007835f022690e5af5c0c183f496f04f52f629a536ecb', 41997 ),
			'vo/f2-05-4-2087b61577.mp3' => array( 'e6a95b94a6dd2b92786d7e71f0566ec953dbcfd1d0626ea9d111dfa72507fa2d', 31485 ),
			'vo/f2-06-1-f1a8f1527f.mp3' => array( '443bee9f5c42ab6dc7c6786e710d38bb81a1a03e7bd92ca117cd057ff2134f6d', 40989 ),
			'vo/f2-06-2-f5bf97158a.mp3' => array( 'a031587ab20fd5206a0df4c0d84c9ced61a5346a766452f720ff562ce5560454', 23565 ),
			'vo/f2-07-1-1493e18b7d.mp3' => array( '8eabccc32c10e41dc4ec25b09dd985fb44dfb8b740d7eded459effd6f788b7de', 33933 ),
			'vo/f2-07-2-85e2ec7779.mp3' => array( '1b4131921f0f5ffc7d428c6eb9faf85af703ea288e888bf430f5b055ecebc3a1', 29325 ),
			'vo/f2-07-3-013168be84.mp3' => array( '549ad39c68442ef3b4869bbebe9cf967fa90a3e326846e3be3a8763c4091928a', 27021 ),
			'vo/f2-08-1-8b9d6ca3f3.mp3' => array( '95053ad8538121bec643a306a3e26821a8761f06a392df11f96daa2fbd0c99ef', 39693 ),
			'vo/f2-08-2-f889f5093a.mp3' => array( '8c7e3976f819bf6bbdcd57038a6dcf46cdcb32b92ba6ef6241f05df0f0934755', 32781 ),
			'vo/f2-09-1-b9c76f2269.mp3' => array( '88f8972c458f37881cafba8f55fe9629155f7acf13a7c859a0cdc15651d80770', 37389 ),
			'vo/f2-09-2-a72bd4c563.mp3' => array( '6c7619f41453f6576a7c5fd4c935e33ea99ab300ddde373f872aea4bddebd1c8', 29901 ),
			'vo/f2-09-3-b50c64fb65.mp3' => array( '8aa5cad3e70f93bb1ee9758b5da464bd7f7215d431d4aa9449224c944ea2a8f7', 18093 ),
			'vo/f2-09-4-1bd7c19fcc.mp3' => array( 'eec8cc3777c4793ea54af43de936bf66aee7fdb1644a814bcc2143d42e785a6a', 29037 ),
			'vo/f3-01-1-c84e9efc00.mp3' => array( '4e7a1595b117bb24283faa915c47219afd998e0d44f67487fb5566a9c267b31c', 38397 ),
			'vo/f3-01-2-7ef0d70d88.mp3' => array( 'a9db6ec2e054243cc7803a6e18ecc57f99823c77aeb30900960c5fc8ac3d6a9d', 36237 ),
			'vo/f3-01-3-76b9cefc46.mp3' => array( 'c2bf3e74c4903666396339c5062f3f155760b0f5cc41f76d3af16720800a112f', 16653 ),
			'vo/f3-02-1-e9064cb198.mp3' => array( '9bcc9cf24907363d8d2d4f36007c25ae47fefe00857e7f97474614ad40b61d2e', 37677 ),
			'vo/f3-02-2-8687682239.mp3' => array( '1f0440b2ff330f3e3d35c0d2b42a20ce8d8485c428d07ade629b56f04c9d61ce', 25581 ),
			'vo/f3-02-3-e8f1c74f60.mp3' => array( '40d47f949c73654757c81b33a204bbd639d1c464b810651568814644f62011bf', 17229 ),
			'vo/f3-02-4-66164e9763.mp3' => array( '7d9823429a599e4e7210337025b3db369e6a66b313d6ec37632035961585c6ad', 27021 ),
			'vo/f3-02-5-123b4fd2c4.mp3' => array( 'ad5a302f774fd3c719c199b44098165528a76c145e9d3c55ea8c019f16726db0', 13629 ),
			'vo/f3-03-1-b853395dcb.mp3' => array( '80a716ca205774e5cdf6380d8d607c1d1a2d64db5d474c20882ebed6613441e4', 36813 ),
			'vo/f3-03-2-3ec535d9ee.mp3' => array( '1d56cc205b6787084c19801bc6928ceadec02944a1cec89badc660b04833c941', 21549 ),
			'vo/f3-03-3-76db44a1bd.mp3' => array( 'aa9e22e8cdde2b0cb41c0f0e3afa07de5d965f4c42a4880de079a9fff968ab0b', 20253 ),
			'vo/f3-03-4-234db358d1.mp3' => array( 'e6f610dea9cf554818c91fe2dc7dcc9b48b16fe27fa45b68fd07b30c611c7a04', 23997 ),
			'vo/f3-03-5-7caaa31f02.mp3' => array( '0c677acd47a0b0cf12e1b2c5e3921e2a3edf9f564b5d7ef1fb970fcc574964a9', 18093 ),
			'vo/f3-03-6-cbaad0eb8f.mp3' => array( '906d257d346948c2735f0d0e2b0ec663c6c2899333df3bc6ee55225ead20de1b', 24429 ),
			'vo/f3-04-1-8e06b33508.mp3' => array( '16bc60026b86c658a411365f91d97d46ac44225710d3ecb7cbcf60d8e091a77a', 37389 ),
			'vo/f3-04-2-76a98046a0.mp3' => array( '4c14079611452f526b8afce757199e575f2813079b40d8101b4e7842d1e8da06', 41133 ),
			'vo/f3-05-1-706310e0dd.mp3' => array( '2abdb14cc89588e8ce7d15b153a61a538532dc7f1adfec249dba1e14d74a4aa6', 34797 ),
			'vo/f3-05-2-90affa01c5.mp3' => array( '9c1cd11cdcf80cad7789c13ff53ec639a4ab717d7941846ab7e660c305bd9741', 26445 ),
			'vo/f3-06-1-cb98ddac77.mp3' => array( '2578e09297f6bdb2833657b915ba967e2bdd7749efedaa6acf7bf68846217f58', 25149 ),
			'vo/f3-06-2-e34efa3124.mp3' => array( 'd6885b5ee5c95bcf3e8a8667275bde58bdc9142ed6f5d52c6ef03538173747cc', 32781 ),
			'vo/f3-06-3-2b5eef27e4.mp3' => array( 'bd24af9d5eb6357c176dab40eba972f0d91c56088af7b46503064dd5ac69ae60', 26877 ),
			'vo/f3-06-4-d61edbb4b6.mp3' => array( '375b66cc5a36964fd2d90566d3ec4a2e151b8f7e91daddbc9045360b2622ad26', 27309 ),
			'vo/f3-06-5-47b31c507d.mp3' => array( '1a13e3604b80e653e9af57bc06aeafc684ae4e9992ee6607e67b043d07630461', 34653 ),
		),
	),
	'grocery' => array(
		'v'      => 'v2',
		'assets' => array(
			'vo/f1-01-1-d009283725.mp3' => array( '8e2ad894601bd942e1364b8cfc9d9ef8adff63b8fb9cb745faab0e55a322571d', 41709 ),
			'vo/f1-02-1-2b423afb83.mp3' => array( 'faa7834d7724ae8d85945ecd5ecbc1ac78ecc4e6a2abc6c8e28da4da7e480d0b', 38541 ),
			'vo/f1-02-2-b785e4fb1a.mp3' => array( 'bce70b978d2895bd04de042107b6126fcc40fdada6f27d4b05a1194165b90e9c', 32205 ),
			'vo/f1-03-1-3198a6c42c.mp3' => array( '9b3ea460eb6a86cc1f5bab472b65c4cafb66227df469bc676fc103660dd9fd53', 26589 ),
			'vo/f1-03-2-89c5b116b0.mp3' => array( '6223f1f303cd7e02c2fbd521ad8b256ad6ee56e7cbbf1d9b6f1e2bb47b3b0b04', 21549 ),
			'vo/f1-03-3-791ba12d79.mp3' => array( '10240ee3c428670105f587b41a7b37fd0d38a8f9d70f488ac907f0874bd2424f', 25869 ),
			'vo/f1-04-1-22d31af722.mp3' => array( '100c039de9378ce71c9c961c06c650e5700178c0e380924963b5a8dca8c4c97b', 34941 ),
			'vo/f1-04-2-b3b22407d6.mp3' => array( 'c1eee541896b6f35ad4faeffac7d5da6b1245f9f99fba34876deebb527ea421f', 38685 ),
			'vo/f1-05-1-5587ac4b94.mp3' => array( '7c355cd834c51b2de39c3e4b391eb1cd16da7270ef45191ed7f11adccd3c53e8', 28173 ),
			'vo/f1-05-2-987c991ff1.mp3' => array( '7a89c517be629bcc5f9ecf21abd93735aec01a6776b60e6d1b6909b1ebce6cc3', 29181 ),
			'vo/f1-05-3-5ee38d2e7c.mp3' => array( '2f232d63bb6ea22ea53d91f88c0c8bc098ae14ecc14b50c72234ac7250e3891b', 32349 ),
			'vo/f1-05-4-a4c96f7f72.mp3' => array( '6a1fb1b0d6a043ba0cb3b64f13eafbc3b3d5c19fb04b3e8ed8f40481cbae6936', 15501 ),
			'vo/f1-06-1-6a74164679.mp3' => array( '31c8be0b7246e51febbea0f0ab49dc5a1e0bd0b9e39ff1569ec53bd0f9a6239d', 26013 ),
			'vo/f1-06-2-a39aa825fe.mp3' => array( '07fdf8864777ebf15c411ea2fcf09fc92280dc690914aa6792a2ca5cb32985fb', 29613 ),
			'vo/f1-07-1-6d536a5eba.mp3' => array( 'ebc4193a503e1b55caef96704c980aeb1914573a76caf263687fd35ede5bf313', 30477 ),
			'vo/f1-08-1-22615b8bf7.mp3' => array( '86686c4c658cc2a155143bcfd742e972ccf5896915392465d3cda2eabc01fb10', 26877 ),
			'vo/f1-08-2-a844c49969.mp3' => array( '77d76f015823037415d76ba9c7b0522a711442aefda7b3dd5309f0e088d412c7', 22413 ),
			'vo/f1-08-3-d1c7a17231.mp3' => array( 'd16b68ca2835ede3d48394c91ededac9d0e5ecb2eba73de6009370ea65833281', 27453 ),
			'vo/f2-01-1-97186b8f82.mp3' => array( '24a11ed14d31fd5ab01166cea737d455d0faf95dbd799841ad3d1f23b2c3919b', 38253 ),
			'vo/f2-02-1-c2c682455f.mp3' => array( 'aeeda72d4f364a582e117c378ee5699d78139d6fd1c34aa7f420aa413e58a55f', 37101 ),
			'vo/f2-02-2-9ed527e2e0.mp3' => array( '321e2123dbb6b63ca3deff12863dc0502103b325be2b8ea6d3107a7c4a5984c7', 27453 ),
			'vo/f2-02-3-a2fab718ef.mp3' => array( '991c26017658afaca62d8f98453317ae3a04cad98199fe64a309d8db8c1d5239', 17949 ),
			'vo/f2-02-4-1c7e3979bf.mp3' => array( '71bb7aaff6ae2b06646ad4c1c23f3d014baaae05de2668c3e452acd8d6587034', 23133 ),
			'vo/f2-03-1-7ecd3f455b.mp3' => array( '0a56b3ad2a1f9027909620b1d9110b263138ddf3c2ce3be511aa57e1a425c764', 33501 ),
			'vo/f2-03-2-0f2cf2b455.mp3' => array( '6d97d2666fa9d3a164efffda947b6a0942dccc8763dc2db8f9482ee8359f23e9', 32637 ),
			'vo/f2-04-1-aef1f2da10.mp3' => array( '365975ba881f76e5196a4fa4ef308b388afefd30ef3c138a75ff333e62037ca6', 28749 ),
			'vo/f2-04-2-22562be51e.mp3' => array( '4bc9e58d313276d61c229f7df47bbb971972fa78454540afafa64cc5c817912b', 32781 ),
			'vo/f2-04-3-316628a0f7.mp3' => array( 'ba99b18ff6888033ca8acb74c1b1b8ebe34973c18a458611fea49d768311581c', 31341 ),
			'vo/f2-04-4-00cf253baa.mp3' => array( '8176807ddcb064c6c1f9dfb06fe018ec463e354a2f983a0589ff94005672e26f', 41853 ),
			'vo/f2-04-5-5963b2273f.mp3' => array( '575136b5d14546f0f8abe49078b67b910b78df6d0a78d53f554c31c7cf592209', 22989 ),
			'vo/f2-05-1-63e0d8e360.mp3' => array( 'b82baac9bc6ad5e69e9fe83f8024e7779a8cf5a5da7e3e39188f84598803478d', 24717 ),
			'vo/f2-05-2-942cac8ad5.mp3' => array( 'db1c465ddc651da4a857702413898c40b72d45d4bff39a64f753a9fe65593754', 28173 ),
			'vo/f2-05-3-9e555ac9ac.mp3' => array( 'b087c0e6d8ca2a33a7c0bcfa4fe04274774ccb0d52bd11791140c70c71bc4e05', 43293 ),
			'vo/f2-05-4-2087b61577.mp3' => array( 'e6a95b94a6dd2b92786d7e71f0566ec953dbcfd1d0626ea9d111dfa72507fa2d', 31485 ),
			'vo/f2-06-1-f1a8f1527f.mp3' => array( '443bee9f5c42ab6dc7c6786e710d38bb81a1a03e7bd92ca117cd057ff2134f6d', 40989 ),
			'vo/f2-06-2-63a0c12f72.mp3' => array( '67930666cadbe873caa5af739656df83ec4b4141baf7392c26da22754756be21', 20973 ),
			'vo/f2-07-1-1493e18b7d.mp3' => array( '8eabccc32c10e41dc4ec25b09dd985fb44dfb8b740d7eded459effd6f788b7de', 33933 ),
			'vo/f2-07-2-863bfed291.mp3' => array( '6e1271a36189d6d1bc8fc04c8185943069ad28207dde66aade6112390fec0b38', 33789 ),
			'vo/f2-07-3-013168be84.mp3' => array( '549ad39c68442ef3b4869bbebe9cf967fa90a3e326846e3be3a8763c4091928a', 27021 ),
			'vo/f2-08-1-8b9d6ca3f3.mp3' => array( '95053ad8538121bec643a306a3e26821a8761f06a392df11f96daa2fbd0c99ef', 39693 ),
			'vo/f2-08-2-1de6ceb3e1.mp3' => array( '22c2832773705796b84c8746a8998bc0e5f5c38b7a5542b3a7e4a2ea9787cde6', 38109 ),
			'vo/f2-09-1-b9c76f2269.mp3' => array( '88f8972c458f37881cafba8f55fe9629155f7acf13a7c859a0cdc15651d80770', 37389 ),
			'vo/f2-09-2-a72bd4c563.mp3' => array( '6c7619f41453f6576a7c5fd4c935e33ea99ab300ddde373f872aea4bddebd1c8', 29901 ),
			'vo/f2-09-3-efd75ed961.mp3' => array( '5103158b971f1e6cb2bf848628b1d0d5494f02bec164d3675b45d1aefdca65f3', 25293 ),
			'vo/f2-09-4-1bd7c19fcc.mp3' => array( 'eec8cc3777c4793ea54af43de936bf66aee7fdb1644a814bcc2143d42e785a6a', 29037 ),
			'vo/f3-01-1-76a6e381f5.mp3' => array( '2833b21d683ca6824cb013a132eec16d01d7d97c3eb17df395b49483cc63fbbb', 49917 ),
			'vo/f3-01-2-4cf0303305.mp3' => array( 'ecf0cf7f47f0ecdc2cbb93c43666d92b050c92701c44a7fcdac53237bfed1ba3', 35805 ),
			'vo/f3-01-3-b8a9eec2bc.mp3' => array( '8043f34bee66ad4ab88c152c1c96ee1cee243512f56f94b0bbbae0d7fbf8ff9c', 25869 ),
			'vo/f3-02-1-de257aec5a.mp3' => array( '6b3e57b0fe71796369e49a1da35f2b9ddc9824b4add3f901742f3763d7b33dff', 37245 ),
			'vo/f3-02-2-8687682239.mp3' => array( '1f0440b2ff330f3e3d35c0d2b42a20ce8d8485c428d07ade629b56f04c9d61ce', 25581 ),
			'vo/f3-02-3-e8f1c74f60.mp3' => array( '40d47f949c73654757c81b33a204bbd639d1c464b810651568814644f62011bf', 17229 ),
			'vo/f3-02-4-66164e9763.mp3' => array( '7d9823429a599e4e7210337025b3db369e6a66b313d6ec37632035961585c6ad', 27021 ),
			'vo/f3-02-5-c5c4f36d72.mp3' => array( '99eb44672b708168f33f423c23108ce310769ace6b8799494bee28ee169fa3de', 13341 ),
			'vo/f3-03-1-405979ccaa.mp3' => array( 'ea24e82e8893d5bb673ffb3adddd823bce2ca44e91123d7b6eb66d977dbf5431', 40125 ),
			'vo/f3-03-2-93b7bd8770.mp3' => array( 'b479124df408b264c51c776798a7592a9c57fd50822d5d00e42255c4c75b5a00', 30045 ),
			'vo/f3-03-3-cae339c350.mp3' => array( '80b4ce165e40fb9a354c5d4b5f15e35b8f62382315699b1f7ddf09a3026617b3', 30765 ),
			'vo/f3-03-4-91f6e1e8fd.mp3' => array( 'ed26b23e43f485b306c792a17af27818a196168fcd43d20285a2f1777a4c8b95', 23133 ),
			'vo/f3-03-5-663e0d5f0f.mp3' => array( 'f39031333806b15913c3169a70ec94521f6da4018ad4e28f4c40a6451dac0995', 21549 ),
			'vo/f3-03-6-cbaad0eb8f.mp3' => array( '906d257d346948c2735f0d0e2b0ec663c6c2899333df3bc6ee55225ead20de1b', 24429 ),
			'vo/f3-04-1-8e06b33508.mp3' => array( '16bc60026b86c658a411365f91d97d46ac44225710d3ecb7cbcf60d8e091a77a', 37389 ),
			'vo/f3-04-2-739e780a99.mp3' => array( 'e485d42b7a32d79ebcf000c915e9058bf94b9362605fe0b58938f27ac450960a', 41133 ),
			'vo/f3-05-1-bc30d9a06b.mp3' => array( '3c59c2e99db53f9175cfe4ce87822fdedfcc2e624ffc32afe2c568ffe3196f45', 39981 ),
			'vo/f3-05-2-b0eb7c1f0f.mp3' => array( '5f470c6b0395b39f0c427f0ec932872c05726972edb80af99b267ae0d905dd4b', 32061 ),
			'vo/f3-06-1-2a3c8257ef.mp3' => array( 'f1de5d3bd6b00d835d5dabb48c030c2899b8f04b09ebed00cbcba77758c990d6', 23565 ),
			'vo/f3-06-2-912f8909bc.mp3' => array( '22d3e05f5ce56a37f0c4733a2b2c2bca449eed742b10583e3c569082306fd627', 37677 ),
			'vo/f3-06-3-2b5eef27e4.mp3' => array( 'bd24af9d5eb6357c176dab40eba972f0d91c56088af7b46503064dd5ac69ae60', 26877 ),
			'vo/f3-06-4-c31da18a20.mp3' => array( 'd83a938f023e70ace89d16941a04985cbccfe4e6852207b3cc8e664d22bd0909', 32493 ),
			'vo/f3-06-5-47b31c507d.mp3' => array( '1a13e3604b80e653e9af57bc06aeafc684ae4e9992ee6607e67b043d07630461', 34653 ),
		),
	),
	'hospitality' => array(
		'v'      => 'v1',
		'assets' => array(
			'vo/f1-01-1-d009283725.mp3' => array( '8e2ad894601bd942e1364b8cfc9d9ef8adff63b8fb9cb745faab0e55a322571d', 41709 ),
			'vo/f1-02-1-0aa5098bd8.mp3' => array( '319d675e74e61d39da9b4b49adeb05160584f450abd0ff554c52682bfdf11563', 38253 ),
			'vo/f1-02-2-b785e4fb1a.mp3' => array( 'bce70b978d2895bd04de042107b6126fcc40fdada6f27d4b05a1194165b90e9c', 32205 ),
			'vo/f1-03-1-3198a6c42c.mp3' => array( '9b3ea460eb6a86cc1f5bab472b65c4cafb66227df469bc676fc103660dd9fd53', 26589 ),
			'vo/f1-03-2-89c5b116b0.mp3' => array( '6223f1f303cd7e02c2fbd521ad8b256ad6ee56e7cbbf1d9b6f1e2bb47b3b0b04', 21549 ),
			'vo/f1-03-3-05d512a546.mp3' => array( 'b94c0a991d33605212b2213ae2a463bd7d62a30341f00215f9d02f5d0ce46e7f', 26013 ),
			'vo/f1-04-1-22d31af722.mp3' => array( '100c039de9378ce71c9c961c06c650e5700178c0e380924963b5a8dca8c4c97b', 34941 ),
			'vo/f1-04-2-6ce3e44bb1.mp3' => array( '4f5d1cd09ecd7233bcfabc6e89a2844f559be64d314f97f864b7644b61e0629c', 35085 ),
			'vo/f1-05-1-5587ac4b94.mp3' => array( '7c355cd834c51b2de39c3e4b391eb1cd16da7270ef45191ed7f11adccd3c53e8', 28173 ),
			'vo/f1-05-2-987c991ff1.mp3' => array( '7a89c517be629bcc5f9ecf21abd93735aec01a6776b60e6d1b6909b1ebce6cc3', 29181 ),
			'vo/f1-05-3-92e7d48b9e.mp3' => array( '75b4a4cde96c696af9f25324be6eaede9724eab8dda4c9fc9ab0d359371585ca', 32781 ),
			'vo/f1-05-4-a4c96f7f72.mp3' => array( '6a1fb1b0d6a043ba0cb3b64f13eafbc3b3d5c19fb04b3e8ed8f40481cbae6936', 15501 ),
			'vo/f1-06-1-6a74164679.mp3' => array( '31c8be0b7246e51febbea0f0ab49dc5a1e0bd0b9e39ff1569ec53bd0f9a6239d', 26013 ),
			'vo/f1-06-2-ca3ed56972.mp3' => array( '0ed06fe97bc4d5d3f77701e0e65e9d1c14354c4070a1cc15cb0ecfbe6cc55e68', 30045 ),
			'vo/f1-07-1-6455a9c1e5.mp3' => array( 'b6ecff76063994618eca6607facfc5b07c87b474bf4d30c1459d7cf81ba8286a', 30045 ),
			'vo/f1-08-1-22615b8bf7.mp3' => array( '86686c4c658cc2a155143bcfd742e972ccf5896915392465d3cda2eabc01fb10', 26877 ),
			'vo/f1-08-2-a844c49969.mp3' => array( '77d76f015823037415d76ba9c7b0522a711442aefda7b3dd5309f0e088d412c7', 22413 ),
			'vo/f1-08-3-d1c7a17231.mp3' => array( 'd16b68ca2835ede3d48394c91ededac9d0e5ecb2eba73de6009370ea65833281', 27453 ),
			'vo/f2-01-1-1ae1728dfe.mp3' => array( '26dcd92424090af42c329041955dc69ce5747e6861940501386042e2a35bc503', 31197 ),
			'vo/f2-02-1-cc24ae4a47.mp3' => array( 'c5366088cbac301c7ca0594559f6b74b9dd073d984bd24a2bdbc636076518996', 37677 ),
			'vo/f2-02-2-cd98fce6c5.mp3' => array( '21b32c55620e971340b825be63370c00665748ce3ad684ceeac32c1f8753be98', 25869 ),
			'vo/f2-02-3-9a7bf14baf.mp3' => array( '8de39be18410e9958508efa8329455c75c53829b22d7309e18ec9259f4d8afc4', 17949 ),
			'vo/f2-02-4-8d6856cf92.mp3' => array( 'b10437351543d3da080c78790f4ff66eb08bded7fb9b80ff936e511b54550054', 23565 ),
			'vo/f2-03-1-9518b18837.mp3' => array( '1b2bb3d11adeaaac872ae39199cedfd1ceee0eeb3a69438e8c49c004714a64fe', 33933 ),
			'vo/f2-03-2-3673fc3164.mp3' => array( '0783c5a237cb13bfa631788cd83f0af1a596980e4ee67b399dd924de8af480e6', 33933 ),
			'vo/f2-04-1-9e95218d4b.mp3' => array( '57b25f38200b33f47ee12a44b2b9426d3648e6d775ca334f32899078b7e438b8', 28173 ),
			'vo/f2-04-2-f40ad73b93.mp3' => array( '9d37c3b9eed93b2380bda76b652279ace188487b7bba0b29552bba085b4d5cf9', 27165 ),
			'vo/f2-04-3-633acab80b.mp3' => array( '804115256afa79d4364c93d0ced58bb80a6ac756dea275859ac29d4061b39cff', 32205 ),
			'vo/f2-04-4-3dcc63d721.mp3' => array( 'cac92d40062a71001c7db829f549127921f933c38c76a120aa787b0cf1ef0aa5', 43437 ),
			'vo/f2-04-5-924acae1b2.mp3' => array( 'cdf223f1eb2ba70fe184d5c39bf460a3b5dc6ce4c378da87270d4a6f931d3e28', 23277 ),
			'vo/f2-05-1-673aa144e5.mp3' => array( '4e7004a2e7dcc4bc1fd28e51bb495c765d44f2193c93ecbaf7c7c17bb57468ef', 22413 ),
			'vo/f2-05-2-0a94fbf7e3.mp3' => array( '08c59ac989607a01a1123d71db22d1f2a0db0ae518da86d07d1ffdf90e048ae6', 29181 ),
			'vo/f2-05-3-01069d0251.mp3' => array( '92df553e39cc11a1764f8d89ed960ea806fbb1d4ea439bf7abab4034d537eb68', 40269 ),
			'vo/f2-05-4-fa3183e06b.mp3' => array( '0f41397971d5bb5c7b3ffc57fcd2665b3bb921831355e9f89c1c2745aa12a864', 32925 ),
			'vo/f2-06-1-4f5c14650a.mp3' => array( '7a33c0c101933454402b859d90ed306e4c068d91c06445913f1727230dee936b', 31629 ),
			'vo/f2-06-2-e386df9a58.mp3' => array( 'cd1a9da3e73f0f0c815116844e5891f53fe19fa520e4d15b294dd787040eb6f2', 23133 ),
			'vo/f2-07-1-70270a7a74.mp3' => array( 'eefe5ef72f0dc3ecca7ed5e53d5e8766c7013dd5e20f3b6bb5c961237c94bd20', 32493 ),
			'vo/f2-07-2-005ed8b0e9.mp3' => array( '0710a495c71aba8347877ebefbacfb72681162612378205d698989360b00778d', 25869 ),
			'vo/f2-07-3-27f9b2d7f6.mp3' => array( '2df637764bce1a062bb1ead21ac1ce5db348b7923e9e7556e52e841019206be4', 27741 ),
			'vo/f2-08-1-e15da1505e.mp3' => array( '0bac50e160ad9442fba1254e3f95108a3c1d057383b6c7fc26aa81c54bd3b3c5', 39693 ),
			'vo/f2-08-2-b8054f2479.mp3' => array( '6bc4de68295e85eb53150106fed30eeac2fe888a9f5fd16b6e0b5c721d661591', 29469 ),
			'vo/f2-09-1-b9c76f2269.mp3' => array( '88f8972c458f37881cafba8f55fe9629155f7acf13a7c859a0cdc15651d80770', 37389 ),
			'vo/f2-09-2-e9a1088f70.mp3' => array( '8d88efbcd3b0598978f7b98c2661838ce9e835a39a11558214fc5e42f4dcee53', 35085 ),
			'vo/f2-09-3-b50c64fb65.mp3' => array( '8aa5cad3e70f93bb1ee9758b5da464bd7f7215d431d4aa9449224c944ea2a8f7', 18093 ),
			'vo/f2-09-4-7f29845647.mp3' => array( 'ef5811f8aa4bcd17bd2079f7eb5c270097b77b0a5c1e33d791146503e414bb50', 30045 ),
			'vo/f3-01-1-8424a2c4aa.mp3' => array( '1fb0bc36e2f5e27d8c3e2d36d24ca65b57fc0c3fe74284340cdf8a728be76732', 39261 ),
			'vo/f3-01-2-cd9309ca7e.mp3' => array( 'c67aa24386649f07aab541211e3231a82da5fe4a928239b36d093fd996767d29', 34221 ),
			'vo/f3-01-3-a853dae3bc.mp3' => array( 'ea346813e94b8097e8735368711262ba3a40b56e65cb273dfbb790ab196dfce5', 13485 ),
			'vo/f3-02-1-c1dee13147.mp3' => array( '43132fe2c7b27049a87f9ffe134455e4e066f2e093d7b3a572c6fa278b805992', 37245 ),
			'vo/f3-02-2-8687682239.mp3' => array( '1f0440b2ff330f3e3d35c0d2b42a20ce8d8485c428d07ade629b56f04c9d61ce', 25581 ),
			'vo/f3-02-3-5a4d79363b.mp3' => array( '7bc72427fb91affe011f76684814410f5fe0d34b3ffc28e665625560c748692d', 15501 ),
			'vo/f3-02-4-258c59b18e.mp3' => array( '2124f8cde3f08070057761411956ba2f54c2e2e611705db536e23250371aa37a', 26589 ),
			'vo/f3-02-5-07706699e6.mp3' => array( '4f164ea8dc1124d6480cb83a081609e1d63353c019a103210300f32045706121', 14637 ),
			'vo/f3-03-1-bc0056f198.mp3' => array( 'ead90c48c2ced7b48b6d76c8544e92988490423d15e9faeabc641a9696c02973', 37965 ),
			'vo/f3-03-2-388c5a9b14.mp3' => array( '6108854972a2257ded706eb30a20bdccefe48ddbda7e998f9774135a17480f4b', 22269 ),
			'vo/f3-03-3-646521d424.mp3' => array( '0aa70ae8f1e689f6cdd2c3915df6382dad5e9474351a34d32b4e1c1261b69fd4', 18957 ),
			'vo/f3-03-4-f104defebc.mp3' => array( '06ee0730602b0d7e45b6df56b5ecafcf839371045ed20adb9ef93c8b8b3d31be', 22989 ),
			'vo/f3-03-5-3b11c462b3.mp3' => array( 'b7914872f21ae25c62e305412ea908e7082765c9500cfa5e78e840783bcc8c4b', 16653 ),
			'vo/f3-03-6-cbaad0eb8f.mp3' => array( '906d257d346948c2735f0d0e2b0ec663c6c2899333df3bc6ee55225ead20de1b', 24429 ),
			'vo/f3-04-1-bb81479adc.mp3' => array( '6ea04bdeae826329665cae6fadd65ac6832c920cffc4e3a519d286da61981aa1', 35949 ),
			'vo/f3-04-2-0ebd2f2216.mp3' => array( '5755a1fce6ff03625ca2ab94dc1e676d1d9e9a0c56f0e37b0a65ec4f0157b370', 36381 ),
			'vo/f3-05-1-daffdc423f.mp3' => array( 'e0c17a21ee1191e2c0fb1ec5eb32c45dd89821ef7f5b5973dcec78ce408fdba5', 33357 ),
			'vo/f3-05-2-7d773fb0f0.mp3' => array( '06e0392dae3c78da7263aa097b64abc12a8d3c2e02939161417318cb4ff523ef', 25869 ),
			'vo/f3-06-1-e1587e37bf.mp3' => array( 'e48382deee64aaa4ea9d85cd2f434823d13373c2ce51153d9090f85053165feb', 25725 ),
			'vo/f3-06-2-a127d323d3.mp3' => array( 'ccaacb7ff28fe11910292bf5fa9f62cb7680a1a5336455cdb894e1f3e1367a49', 31773 ),
			'vo/f3-06-3-6e4da37fea.mp3' => array( 'bf80626e1b4f1c95c6ebb8d489a37bd80b022b4caf8bcb258b0bbc769f2df932', 25581 ),
			'vo/f3-06-4-aefa72f0c5.mp3' => array( '378d5e722c6335befcef7a9d41d42f3d402dee207ac70b5369a545cc75d0383a', 26589 ),
			'vo/f3-06-5-47b31c507d.mp3' => array( '1a13e3604b80e653e9af57bc06aeafc684ae4e9992ee6607e67b043d07630461', 34653 ),
		),
	),
	'pharmacy' => array(
		'v'      => 'v1',
		'assets' => array(
			'vo/f1-01-1-d009283725.mp3' => array( '2f4e8ed819b26ce64d29e13b0b84d5588b632fa923c01454a08fe97fbecebd26', 41709 ),
			'vo/f1-02-1-a0c99ca936.mp3' => array( '3d37180b83338bdb1e79aad799fe3678474412a45f80a5294c1e671c474f8491', 38541 ),
			'vo/f1-02-2-b785e4fb1a.mp3' => array( '56f43cf55513537ffa0ab12f5265a6ac1912e8eab34a1831889d41716dae3659', 32205 ),
			'vo/f1-03-1-3198a6c42c.mp3' => array( '82131ee3d2cca306f517000f9d698d98f70e007395ba7c21afacf33360fc4e30', 26589 ),
			'vo/f1-03-2-89c5b116b0.mp3' => array( '255d825572f6b280fe382a20eb8e539993e5eb44916a26107e9a689c85277977', 21549 ),
			'vo/f1-03-3-791ba12d79.mp3' => array( '7fd25a42babccc1e47fb0d40175b2ce31e2bef075e53269f5b5bb175009372b2', 25869 ),
			'vo/f1-04-1-22d31af722.mp3' => array( '80c0b5cb7ad4e33245a7ea783f1ece63f23fa90ae54819b5ff31e10b8b28ce70', 34941 ),
			'vo/f1-04-2-736237267e.mp3' => array( 'faf26a69f47b5ca8a80c33b87854ca1610c68d166c2b0e3964643b6ea6ff71c6', 39693 ),
			'vo/f1-05-1-5587ac4b94.mp3' => array( '9f66e8df8df9f607dd906a522c369ae8046573cef85abae27287459ec36cb5d7', 28173 ),
			'vo/f1-05-2-987c991ff1.mp3' => array( '3109edd7da2eb49db1c7fc0fa9e006b08f09f224297d10454c47da0161376c3f', 29181 ),
			'vo/f1-05-3-5ee38d2e7c.mp3' => array( '82a1b4ff4994c8e6cfcd511798b4fe3f35582c59ec048a82e182f0c0edff07b8', 32349 ),
			'vo/f1-05-4-a4c96f7f72.mp3' => array( 'f5cc1ae9ac92f5cfa4a7a698f250094ae5681ccbf7c1257de41e700e4318fd34', 15501 ),
			'vo/f1-06-1-6a74164679.mp3' => array( 'f62419249f44f37b7cb8a04f1beb7b04e02ac21568d30895c32a356992332470', 26013 ),
			'vo/f1-06-2-a39aa825fe.mp3' => array( '0c9c09d037017c716ee535ee16776ed3efd19251308d32c34b929c5d44b12450', 29613 ),
			'vo/f1-07-1-9e6063ebb9.mp3' => array( '0a8553298bb7165b8f4a428cbc6147ecf82e33201a194bb03678556187c32373', 28173 ),
			'vo/f1-08-1-22615b8bf7.mp3' => array( 'e59fb551c019f3494a85ae3e2b7906d45e54f6d0b471de5bdb4cc599e094e075', 26877 ),
			'vo/f1-08-2-a844c49969.mp3' => array( '7e6afa18bc6d231e856b0e0d3513a4c569d3957bb4cb93c2c26b5218e0fc6178', 22413 ),
			'vo/f1-08-3-d1c7a17231.mp3' => array( 'b7b5cd5c335602af0ce7b26aa657147c144ba8454c650123872aed9c95827fab', 27453 ),
			'vo/f2-01-1-e665a573a4.mp3' => array( 'fa688fcfa5a91bf1383bc9285dc72ffc5cf36cdbb0efd6c2c3f28382692593e6', 37965 ),
			'vo/f2-02-1-c2c682455f.mp3' => array( 'ef25da53b1a567bb2855b03ad8fd7dcfefbcb97a12942b37435a4366721929c9', 37101 ),
			'vo/f2-02-2-f68ae25d51.mp3' => array( '55e7e6e690bef561ba20d08775cf24785debdea3761ddbda7fb92785a92e7916', 27165 ),
			'vo/f2-02-3-a029375223.mp3' => array( '7c9f34a7c0803fb655471d4c31703f341b0ed8f5e6be975739fc73859c91bf90', 17373 ),
			'vo/f2-02-4-1c7e3979bf.mp3' => array( 'a7115cea6ab5932c916953415da6c5b3de18eb0f57e86c2e5d01421df9781140', 23133 ),
			'vo/f2-03-1-7ecd3f455b.mp3' => array( '91ab7f010f3e4ae9a5953734dd931a80e7d6e1ee5db6cc1fb5934641cc12b2da', 33501 ),
			'vo/f2-03-2-0f2cf2b455.mp3' => array( '4fed46eff734beff45b1bd3ca549805c063227dd461b9d3b7e43ec1f91b17858', 32637 ),
			'vo/f2-04-1-aef1f2da10.mp3' => array( '921877fbf7977846cb44a1af34b2b8c3539e3723fb9940d04a4347d3fd3bef02', 28749 ),
			'vo/f2-04-2-5a0e6fa8a4.mp3' => array( '3b21ce6629856aa1f84405e7efccbbc5056df6c74370b4f7ca939c6bcfd28cf4', 27597 ),
			'vo/f2-04-3-316628a0f7.mp3' => array( 'ba99b18ff6888033ca8acb74c1b1b8ebe34973c18a458611fea49d768311581c', 31341 ),
			'vo/f2-04-4-fd76406255.mp3' => array( '387ebf45fcbe7391e7aa732c80bb548e460aa7366c17d5e5a83acb0a19c9349f', 41565 ),
			'vo/f2-04-5-5963b2273f.mp3' => array( '5b116478c5d426ca8e3352e742aad8d710347fa9f4553c939397d9044bcc0c0f', 22989 ),
			'vo/f2-05-1-0f7bc61110.mp3' => array( '16da4c24dd081c5c7c093afa5a77a9d6b1fe70c6acd864e5e8c57917f02c5c63', 19677 ),
			'vo/f2-05-2-4bedc52daf.mp3' => array( 'b36cec5f5bbba145a747c89ab534f63dd206dea2950d0c6bd0ae37e5d3fc11a5', 25869 ),
			'vo/f2-05-3-2de980e964.mp3' => array( 'a0c7f379f9f9edc48d328bfbc58a40626333b82607ff3a1e94cb30b6ee2f3c33', 42717 ),
			'vo/f2-05-4-2087b61577.mp3' => array( '94968d527222735da88da4376aaec9dfb49d43a7af6b45d34db9dec6e85fef4c', 31485 ),
			'vo/f2-06-1-f1a8f1527f.mp3' => array( '591f56d76a95d8fc944081d3ba6a8c2d641563ae2c05fab9cd0c523c34d12f79', 40989 ),
			'vo/f2-06-2-27aad4de38.mp3' => array( '212987e56d813feff8911b80fb9f3c6bd16374e3adfe93a01769f7596c6b803f', 21261 ),
			'vo/f2-07-1-1493e18b7d.mp3' => array( '8eabccc32c10e41dc4ec25b09dd985fb44dfb8b740d7eded459effd6f788b7de', 33933 ),
			'vo/f2-07-2-73c1b7a86d.mp3' => array( 'b9bae7144b61053a6ae5a3daa0fbc4c5507c6adc1cb73e225861a16481b352eb', 23853 ),
			'vo/f2-07-3-013168be84.mp3' => array( '549ad39c68442ef3b4869bbebe9cf967fa90a3e326846e3be3a8763c4091928a', 27021 ),
			'vo/f2-08-1-8b9d6ca3f3.mp3' => array( '681e1c557e957e95e96acac296d54bfd2734639c1d50ad40e23e346e9eb17d49', 39693 ),
			'vo/f2-08-2-6639563289.mp3' => array( 'cdf3880a4952431bac6d134a920ff21a3168e97f2880ae1998dfbd45e730bcc2', 36237 ),
			'vo/f2-09-1-b9c76f2269.mp3' => array( '6b0001169af1d76d43f668e678f9c5e157a06819accc7cd3868380f9280f3305', 37389 ),
			'vo/f2-09-2-a72bd4c563.mp3' => array( '4473f10ea9e6eeb1642ca79e6bf9d084bc0965d7a825ab558e1299adc1a8d549', 29901 ),
			'vo/f2-09-3-efd75ed961.mp3' => array( 'ce719751590fbc6190caf2adf4187fd946c0c0306a5e1c69312087673972aaef', 25293 ),
			'vo/f2-09-4-1bd7c19fcc.mp3' => array( 'de4bbc270d8fcf301d5f021909e165bfbcb95e6a3786542172216bf8b7cd5db3', 29037 ),
			'vo/f3-01-1-b57f8e3fcf.mp3' => array( '15c5ae848d137e3d89b52edce87759885303102af20ad7b30de14a9cc1733963', 44301 ),
			'vo/f3-01-2-7ef0d70d88.mp3' => array( '0e5f6152e9609b1a14fe4daab02a4884a334ccb6c70604cdeda22ba8c53cb50a', 36237 ),
			'vo/f3-01-3-83b5f7076d.mp3' => array( 'b42c7854a0d4f0492fcb8cc65492203247f1ed430cf1b34ecc173f39815ee15e', 20973 ),
			'vo/f3-02-1-775e1afd4e.mp3' => array( 'ee714f05e581f86192addad15073107dd8569f9684ad17780905b7ede77099e8', 36669 ),
			'vo/f3-02-2-8687682239.mp3' => array( 'c3d1c61092d626e3696f0ee3b03477e1c67551389597d4d1c9765783dc110ea4', 25581 ),
			'vo/f3-02-3-e8f1c74f60.mp3' => array( '1896d92c061a38a8be4fc6cc7a79cecf8559a045ed897df65a5f4b9b0ae8fa6a', 17229 ),
			'vo/f3-02-4-66164e9763.mp3' => array( '6913bb24f8d124b2bc4876f0c6a4405d276e2401cd9bef186cced6b010e9136f', 27021 ),
			'vo/f3-02-5-38c838c910.mp3' => array( 'd858af08f713e2ddd15ddc529397afe4c72ae05fd17b3c2cc63e1bef7913bfac', 13485 ),
			'vo/f3-03-1-55118deaf3.mp3' => array( 'bcd9272af64696fb44141e2405f5e885d56fcae9a095a9b503a74d3c91e4614c', 38541 ),
			'vo/f3-03-2-3ec535d9ee.mp3' => array( 'de4f491fddaf9001af94f46549b5d822ccbbaaf78443ad1ecc3c9c838b479c0c', 21549 ),
			'vo/f3-03-3-914e168ba0.mp3' => array( '0ffdf661d6fc174215f9a50a4adc986f3c1ca9ff469a8383d625831bdfd6608b', 23997 ),
			'vo/f3-03-4-234db358d1.mp3' => array( 'b5e868a175940e03aa1dc4b02e30a04bf2e3950c86dd53a1f2b75aaf44de07ee', 23997 ),
			'vo/f3-03-5-d2a0d7a418.mp3' => array( '7bc538117119881acdbd8f021f8b3c64a5ca3c84dfb7264ba1a9af9c0f384c49', 22269 ),
			'vo/f3-03-6-cbaad0eb8f.mp3' => array( '9db4fcc058d6eecde704b7ece559b1e6ce771a5aceca77bb17bada424970712c', 24429 ),
			'vo/f3-04-1-9cf0eafed6.mp3' => array( 'fa113742beabda5cd89d6d9d7ffdc7845b31bf4ca49b3715c12a6cf96ec1a318', 32781 ),
			'vo/f3-04-2-240c3d660a.mp3' => array( 'bcbed63a4aa8f13c041132071c222558d9c2ae09e334e7c302162bc9d7c706e5', 43149 ),
			'vo/f3-05-1-6281fe1270.mp3' => array( '3c419d56324b1022e8287efe867a06c0b31226f7d5529ec6d176420eee9d09db', 31341 ),
			'vo/f3-05-2-159315de79.mp3' => array( '1988850325609194fc15b64787ac0508ad5cc298db9bd66396717dc91936a8e1', 28173 ),
			'vo/f3-06-1-24d99e56d0.mp3' => array( '3fc3617994bfa023a3e278328b4d2e0b17f6967efa7c624ecee193f15737f46b', 21549 ),
			'vo/f3-06-2-e2a84ed38a.mp3' => array( 'f6d0aa696b1044606c8b5540674c1974fed096dfc7e8c27946c8452996fad0c8', 31197 ),
			'vo/f3-06-3-2b7c03a1f8.mp3' => array( '6335826213d136f2182074621cf1bdf5a3e28ef9ca8f4423f5961a93961a4321', 26733 ),
			'vo/f3-06-4-56eeb9db2d.mp3' => array( 'a8ef15fe3f90a52396b81e43e2bb4bcb6f7a2edaeda2e896ac2f4f3ed02aeab3', 25869 ),
			'vo/f3-06-5-47b31c507d.mp3' => array( '95f4b04332afe2b6e8e85f15304dba6749080ad6aeb76376894c67897e1c5381', 34653 ),
		),
	),
	'qsr' => array(
		'v'      => 'v2',
		'assets' => array(
			'vo/f1-01-1-d009283725.mp3' => array( '8e2ad894601bd942e1364b8cfc9d9ef8adff63b8fb9cb745faab0e55a322571d', 41709 ),
			'vo/f1-02-1-6ca0b20aa6.mp3' => array( 'ca0df7cb08f3c00a31c28694b38a89fc7155e18eb2f664a1bac687b1a58e743e', 37821 ),
			'vo/f1-02-2-b785e4fb1a.mp3' => array( 'bce70b978d2895bd04de042107b6126fcc40fdada6f27d4b05a1194165b90e9c', 32205 ),
			'vo/f1-03-1-3198a6c42c.mp3' => array( '9b3ea460eb6a86cc1f5bab472b65c4cafb66227df469bc676fc103660dd9fd53', 26589 ),
			'vo/f1-03-2-89c5b116b0.mp3' => array( '6223f1f303cd7e02c2fbd521ad8b256ad6ee56e7cbbf1d9b6f1e2bb47b3b0b04', 21549 ),
			'vo/f1-03-3-4163782271.mp3' => array( '310362f8bede5e3a35edc0df4cd4383b5df8812b021db143e498916f18d0e2a1', 51789 ),
			'vo/f1-04-1-22d31af722.mp3' => array( '100c039de9378ce71c9c961c06c650e5700178c0e380924963b5a8dca8c4c97b', 34941 ),
			'vo/f1-04-2-11ef071df8.mp3' => array( '2d38d1d6acf5d7ce3f12f3fd60e3f1b6e4dcf78b0607db12b7e8c717fa414d32', 43725 ),
			'vo/f1-05-1-5587ac4b94.mp3' => array( '7c355cd834c51b2de39c3e4b391eb1cd16da7270ef45191ed7f11adccd3c53e8', 28173 ),
			'vo/f1-05-2-987c991ff1.mp3' => array( '7a89c517be629bcc5f9ecf21abd93735aec01a6776b60e6d1b6909b1ebce6cc3', 29181 ),
			'vo/f1-05-3-0c4228ce70.mp3' => array( 'ae71bc17bf7d1494f4ef3662f4fcc974e4edacf125689391799a7ef3a5dfd761', 33933 ),
			'vo/f1-05-4-a4c96f7f72.mp3' => array( '6a1fb1b0d6a043ba0cb3b64f13eafbc3b3d5c19fb04b3e8ed8f40481cbae6936', 15501 ),
			'vo/f1-06-1-6a74164679.mp3' => array( '31c8be0b7246e51febbea0f0ab49dc5a1e0bd0b9e39ff1569ec53bd0f9a6239d', 26013 ),
			'vo/f1-06-2-4bbd8ed686.mp3' => array( '03705765743eb6e87e445a9fdeb5e8ff03bccdd10c4097b862bd9ae9c72b22c1', 44877 ),
			'vo/f1-07-1-14c3f3afb9.mp3' => array( '48a45b5476696bd1bcf9a8a77738d71a55ec5352c4647237c1031f1d5656a82b', 31629 ),
			'vo/f1-08-1-22615b8bf7.mp3' => array( '86686c4c658cc2a155143bcfd742e972ccf5896915392465d3cda2eabc01fb10', 26877 ),
			'vo/f1-08-2-a844c49969.mp3' => array( '77d76f015823037415d76ba9c7b0522a711442aefda7b3dd5309f0e088d412c7', 22413 ),
			'vo/f1-08-3-d1c7a17231.mp3' => array( 'd16b68ca2835ede3d48394c91ededac9d0e5ecb2eba73de6009370ea65833281', 27453 ),
			'vo/f2-01-1-1c344c32f0.mp3' => array( 'cc640dbfac61939dec60274b356f9be472ab81c8a5f87421751e6fd82219bfa0', 33933 ),
			'vo/f2-02-1-e79f7e3ae6.mp3' => array( '5346b2eb5344927edb876690031da037415c5884d8bbe0cc63511ed16564e0f4', 39117 ),
			'vo/f2-02-2-c541271ce5.mp3' => array( 'ca3e4da9a3ee121fb8d6105143b336d43f568ae73a83dfb9594be77554eca3f5', 28173 ),
			'vo/f2-02-3-8d4f304b20.mp3' => array( '2c29a4dfa3ff855840d417d68ab1036394e5897c8f5492a97ed2549ff46b3b24', 17661 ),
			'vo/f2-02-4-8b0d3f5928.mp3' => array( 'befba968f0b1aacb1414de2aac8a7d810198e1d6cf315be5976b5db9870c83c7', 26013 ),
			'vo/f2-03-1-b7baba0a0b.mp3' => array( '912ae50ec1d031fe0698aef7307591da9a2e6c9a63e28cbc3edf07c9d4947ef8', 35085 ),
			'vo/f2-03-2-e97dd3c3fc.mp3' => array( 'd677298ae60d4b4b72bb0c9baa09bc19d1f94a53a6f7a2e09368d496ac05662c', 35085 ),
			'vo/f2-04-1-8893740aab.mp3' => array( '373699f7794ea306d77bc4eb77bd9a0055b33dcdcd29dd185f3da9489ceeeeb8', 30621 ),
			'vo/f2-04-2-ab16687650.mp3' => array( '1512fe5d0c5d6051c7bfc3f2ebf15e62ea0c7f58905f604663d629512b458a43', 28173 ),
			'vo/f2-04-3-9791e428dd.mp3' => array( '4bea7b85b42477d0359b8435d760d0a3ca505a8c2fcc5fb88cf0bde27271e611', 32781 ),
			'vo/f2-04-4-6eafd67d54.mp3' => array( '5267684d5e1af0c07b2cd4b1e74394cf601a1e1c0f87719e88104cfbb76854bf', 44877 ),
			'vo/f2-04-5-68a7facb72.mp3' => array( '280c96cbc9b61fcdce03af30be918d43709cbcd76daaffc9d2b9fd0205859a19', 24141 ),
			'vo/f2-05-1-1b097b6ebd.mp3' => array( '929001391f894fe08f850350dd261ddac24e4e26eb23d32d6a1332b06eda67ed', 23421 ),
			'vo/f2-05-2-b998ea1302.mp3' => array( 'deabdb485e6f11a1b546366df2ff76177d96a782eb3e0b095467c46665b4efe6', 29901 ),
			'vo/f2-05-3-7d27c9d077.mp3' => array( '845415a437009a4ae6f41f0a8a483a0292962e5325b9a435b81c65c689c61612', 40125 ),
			'vo/f2-05-4-e361af1778.mp3' => array( '6c4553b8f481d84a534b0d3ba27af61fc23bd2c5c3e255e2cbe2a743b3e0ffe4', 35373 ),
			'vo/f2-06-1-4f5c14650a.mp3' => array( '7a33c0c101933454402b859d90ed306e4c068d91c06445913f1727230dee936b', 31629 ),
			'vo/f2-06-2-ad9e130daa.mp3' => array( '96a9fd112dfbf975a927cdfb41ed8c601e728a8ec0aab5f880547d21a766dd87', 24141 ),
			'vo/f2-07-1-a52c772b45.mp3' => array( '1a25302c458fbfe1d57e606ddeab325406fefd7c2a65b40b38c3ad927eba8f21', 33501 ),
			'vo/f2-07-2-223642ac89.mp3' => array( '72b7165bb40b395bdb90cae75d80f08cb99a3e68d91a893ed4a512a6612db610', 33933 ),
			'vo/f2-07-3-5dba13d71e.mp3' => array( '2a964687ad24220ac170c20e15caeb8b3138056695731a25ae4f47961167bf30', 28893 ),
			'vo/f2-08-1-8e47959f04.mp3' => array( '0bd2cbb6e56eabbf5912b18fa5c033d9c8115730eeadfe5b01606c31226d8d60', 40845 ),
			'vo/f2-08-2-6ba5194aec.mp3' => array( '1b102e7dd050bc7d48520c4f20ec8cf100c9543bfdb92983538e17798e50b51f', 25005 ),
			'vo/f2-08-3-dc14ee69ab.mp3' => array( '5d376a7d44332017ae5009a217effcf868cf1f12d4f8789148637ffb912d18e3', 34941 ),
			'vo/f2-09-1-b9c76f2269.mp3' => array( '88f8972c458f37881cafba8f55fe9629155f7acf13a7c859a0cdc15651d80770', 37389 ),
			'vo/f2-09-2-592e04436c.mp3' => array( 'bf926cb66308c44784ae65f61148deb155b01db7c5eff8885b93b0be333cdb86', 36237 ),
			'vo/f2-09-3-b50c64fb65.mp3' => array( '8aa5cad3e70f93bb1ee9758b5da464bd7f7215d431d4aa9449224c944ea2a8f7', 18093 ),
			'vo/f2-09-4-a0b16b280f.mp3' => array( '0f2fafb003170fb9a2bd73c382a230a51355fc1f2a481a8d89511bf7a28cd724', 30765 ),
			'vo/f3-01-1-abfb117228.mp3' => array( '79d223eb27e09d4950c22bce0bedb96d98c8590246b83e92ee31d9c4ce3f163e', 45021 ),
			'vo/f3-01-2-c79ddc19ed.mp3' => array( '38792c812c55a4b8584e52dfc00569a13eb302ca82f1b82691e7adc28acbab18', 33357 ),
			'vo/f3-01-3-927142c74e.mp3' => array( '221cb20a105528b3fa49bb551eba5fdea469bb1b14023fbf9c0bca10053df00c', 17661 ),
			'vo/f3-02-1-9fb4396593.mp3' => array( 'c7eca5f4aa755d36026c5ff1a1b0617061fbb9d67f0f7896fb568eab890bbe2e', 39837 ),
			'vo/f3-02-2-8687682239.mp3' => array( '1f0440b2ff330f3e3d35c0d2b42a20ce8d8485c428d07ade629b56f04c9d61ce', 25581 ),
			'vo/f3-02-3-8d0e82bed7.mp3' => array( 'c1fb96c7fd43da890d9d6117a834dab589d2bb96fa45ef7a30970dabcd0be8b8', 17373 ),
			'vo/f3-02-4-3c4d2fe3ff.mp3' => array( '6421b20c02079df9358d1a4d3c28ff182701e46a787aa4763ec7f3f56d743051', 28461 ),
			'vo/f3-02-5-4333f08130.mp3' => array( '1b67a5bec7577c27f39dfd5bc206bc2a89582d524c8500964f46e457943e8781', 12477 ),
			'vo/f3-03-1-0e660b12a9.mp3' => array( '98ed677a0577aeb43de693f93902d69e4be17bd00523a54bf7c639f3d821cd95', 44589 ),
			'vo/f3-03-2-0dc0789d8e.mp3' => array( '693f133bd6e882d870ee8ba54b4220512a85eed345a6f47b2b0f77373ba79bfa', 22413 ),
			'vo/f3-03-3-3789c0989c.mp3' => array( '7823a8a1167a9c0717b3167fd2fabfa9ef02a672706632c5559f89610978f54c', 36669 ),
			'vo/f3-03-4-24b70cf200.mp3' => array( 'f2b325c36463ffd25fde432cccee108e2d72db4511de2f62ac4bf1b9a5ccbacc', 26589 ),
			'vo/f3-03-5-d958096a65.mp3' => array( 'c49985da5034d2c02ec6704eb9a55294d659b74346defcbb8ac5ddd2c4965eda', 21981 ),
			'vo/f3-04-1-4918d52013.mp3' => array( '23f7639b606d0ed3dfc82b329a07877de68a23bc6609a7c64cd779fe774b5e06', 31485 ),
			'vo/f3-04-2-7d30e9a04e.mp3' => array( 'ff56a6db7cbd4bda4e24d5f4af40bc62fcf8de47cd9a09455cff10c3c832f3ab', 39693 ),
			'vo/f3-05-1-11d568561c.mp3' => array( 'f4f02fcd8ca135154810941a5a634ce1baaa0cce0204c1b7dc36eeeab94ef861', 35661 ),
			'vo/f3-05-2-f80d039f4a.mp3' => array( '5d99d27a109856e25ed3b03a9cb91f11e471bd9c53fb9dc260c1fcc8b7cf1204', 29901 ),
			'vo/f3-05-3-4ca064d214.mp3' => array( '8da75e3249cea4f5d35474b2b93b472ea54bd94bc5b21d59f9b606b10f881bad', 27021 ),
			'vo/f3-06-1-b806f79271.mp3' => array( '12b2616d8d5853e61d3f15fbfb601ea959ea22c588b72a3597fd877dbdd07dd5', 30045 ),
			'vo/f3-06-2-8ceba3ad0f.mp3' => array( '5cdecb948b79907dd01dc449f7d7c70b96a182c845538aa415812e51dca37a69', 34941 ),
			'vo/f3-06-3-130dd34ba0.mp3' => array( '2d5f906c2c72c561d373bbb72adac58d3cd6c136d60131d96fac64273561aa30', 27021 ),
			'vo/f3-06-4-ada7d07cd0.mp3' => array( 'de82c67c664df9dab1eeeaee25e13ff375214d880798c86eec78a77565ceb216', 31917 ),
			'vo/f3-06-5-13f33f3163.mp3' => array( '37bc298c82cd8f50979b272293562e2e509606a32db457622b6b64cf9a6ef92e', 44301 ),
		),
	),
	'telco' => array(
		'v'      => 'v1',
		'assets' => array(
			'vo/f1-01-1-d009283725.mp3' => array( '2f4e8ed819b26ce64d29e13b0b84d5588b632fa923c01454a08fe97fbecebd26', 41709 ),
			'vo/f1-02-1-c1efdec009.mp3' => array( '485ab13f9fb471f9925427c4424a81ba9c9dc24e76993f670bb85571b015245b', 33069 ),
			'vo/f1-02-2-b785e4fb1a.mp3' => array( '56f43cf55513537ffa0ab12f5265a6ac1912e8eab34a1831889d41716dae3659', 32205 ),
			'vo/f1-03-1-3198a6c42c.mp3' => array( '82131ee3d2cca306f517000f9d698d98f70e007395ba7c21afacf33360fc4e30', 26589 ),
			'vo/f1-03-2-89c5b116b0.mp3' => array( '255d825572f6b280fe382a20eb8e539993e5eb44916a26107e9a689c85277977', 21549 ),
			'vo/f1-03-3-791ba12d79.mp3' => array( '7fd25a42babccc1e47fb0d40175b2ce31e2bef075e53269f5b5bb175009372b2', 25869 ),
			'vo/f1-04-1-22d31af722.mp3' => array( '80c0b5cb7ad4e33245a7ea783f1ece63f23fa90ae54819b5ff31e10b8b28ce70', 34941 ),
			'vo/f1-04-2-67ab4ee24b.mp3' => array( '8a9caf11dbed2829b2a31d1f1e9b2416a8d2804b373a8d0d69e2d62bfad416f5', 18669 ),
			'vo/f1-05-1-5587ac4b94.mp3' => array( '9f66e8df8df9f607dd906a522c369ae8046573cef85abae27287459ec36cb5d7', 28173 ),
			'vo/f1-05-2-987c991ff1.mp3' => array( '3109edd7da2eb49db1c7fc0fa9e006b08f09f224297d10454c47da0161376c3f', 29181 ),
			'vo/f1-05-3-8ed7db2f06.mp3' => array( '91f5393f414c067ca64254454e805cc19c2b35b9b74c4a29072d9496d0a076ab', 20109 ),
			'vo/f1-05-4-a4c96f7f72.mp3' => array( 'f5cc1ae9ac92f5cfa4a7a698f250094ae5681ccbf7c1257de41e700e4318fd34', 15501 ),
			'vo/f1-06-1-6a74164679.mp3' => array( 'f62419249f44f37b7cb8a04f1beb7b04e02ac21568d30895c32a356992332470', 26013 ),
			'vo/f1-06-2-a39aa825fe.mp3' => array( '0c9c09d037017c716ee535ee16776ed3efd19251308d32c34b929c5d44b12450', 29613 ),
			'vo/f1-07-1-5ee260450f.mp3' => array( '8ad08bebbad06a170116b7f712e3dbe12d15a96d80ca07fdefc53720c8d9fd01', 25005 ),
			'vo/f1-08-1-22615b8bf7.mp3' => array( 'e59fb551c019f3494a85ae3e2b7906d45e54f6d0b471de5bdb4cc599e094e075', 26877 ),
			'vo/f1-08-2-a844c49969.mp3' => array( '7e6afa18bc6d231e856b0e0d3513a4c569d3957bb4cb93c2c26b5218e0fc6178', 22413 ),
			'vo/f1-08-3-d1c7a17231.mp3' => array( 'b7b5cd5c335602af0ce7b26aa657147c144ba8454c650123872aed9c95827fab', 27453 ),
			'vo/f2-01-1-97186b8f82.mp3' => array( '89d71511f7c0189700d638be038ece2ec68dd94d0ee94ed0e9d1c5094fa6060e', 38253 ),
			'vo/f2-02-1-c2c682455f.mp3' => array( 'ef25da53b1a567bb2855b03ad8fd7dcfefbcb97a12942b37435a4366721929c9', 37101 ),
			'vo/f2-02-2-9ed527e2e0.mp3' => array( '32f6a419fd88d5a0b825b15c252fc3fa6880c0ca250ffedf3a37d946a6c1144b', 27453 ),
			'vo/f2-02-3-d672cb4256.mp3' => array( 'dcf830f6f102cb9be2605fbc72be43bb45184aa4ac4e8c56cb6f944a2d928833', 14493 ),
			'vo/f2-02-4-1c7e3979bf.mp3' => array( 'a7115cea6ab5932c916953415da6c5b3de18eb0f57e86c2e5d01421df9781140', 23133 ),
			'vo/f2-03-1-7ecd3f455b.mp3' => array( '91ab7f010f3e4ae9a5953734dd931a80e7d6e1ee5db6cc1fb5934641cc12b2da', 33501 ),
			'vo/f2-03-2-0f2cf2b455.mp3' => array( '4fed46eff734beff45b1bd3ca549805c063227dd461b9d3b7e43ec1f91b17858', 32637 ),
			'vo/f2-04-1-aef1f2da10.mp3' => array( '921877fbf7977846cb44a1af34b2b8c3539e3723fb9940d04a4347d3fd3bef02', 28749 ),
			'vo/f2-04-2-7502c504b3.mp3' => array( 'e314da2778e2981e115baf69f8fde1eaa5e69f16b38e1f2c60f5a3e46b580573', 26445 ),
			'vo/f2-04-3-316628a0f7.mp3' => array( 'ba99b18ff6888033ca8acb74c1b1b8ebe34973c18a458611fea49d768311581c', 31341 ),
			'vo/f2-04-4-969d9c8739.mp3' => array( '72617aab1b51107772b774229d497571fb24cca6319879a1b5a77fb856617188', 41133 ),
			'vo/f2-04-5-5963b2273f.mp3' => array( '5b116478c5d426ca8e3352e742aad8d710347fa9f4553c939397d9044bcc0c0f', 22989 ),
			'vo/f2-05-1-0f7bc61110.mp3' => array( '16da4c24dd081c5c7c093afa5a77a9d6b1fe70c6acd864e5e8c57917f02c5c63', 19677 ),
			'vo/f2-05-2-b0b63ad650.mp3' => array( '65903ffbe0cadd5c2fd75c9aeea34165cc50f876409afa42b8c1ba3d7d318619', 25581 ),
			'vo/f2-05-3-2de980e964.mp3' => array( 'a0c7f379f9f9edc48d328bfbc58a40626333b82607ff3a1e94cb30b6ee2f3c33', 42717 ),
			'vo/f2-05-4-2087b61577.mp3' => array( '94968d527222735da88da4376aaec9dfb49d43a7af6b45d34db9dec6e85fef4c', 31485 ),
			'vo/f2-06-1-f1a8f1527f.mp3' => array( '591f56d76a95d8fc944081d3ba6a8c2d641563ae2c05fab9cd0c523c34d12f79', 40989 ),
			'vo/f2-06-2-2c08f251cc.mp3' => array( '4f86ed5abff38f6621f173ab8ec07569d38cbb398aad32397428bd106924e9cc', 20109 ),
			'vo/f2-07-1-1493e18b7d.mp3' => array( '8eabccc32c10e41dc4ec25b09dd985fb44dfb8b740d7eded459effd6f788b7de', 33933 ),
			'vo/f2-07-2-2cb9e5567c.mp3' => array( 'b8866e1c166daacb549f3b3fe1ac4239a6156a96e628620105e8b5c539e2e033', 30477 ),
			'vo/f2-07-3-445c40eeb2.mp3' => array( 'ef5fa828fff2a45b1139bb4b974b0129d5b5a93ee85b884c41a345e2f75d272e', 31053 ),
			'vo/f2-08-1-8b9d6ca3f3.mp3' => array( '681e1c557e957e95e96acac296d54bfd2734639c1d50ad40e23e346e9eb17d49', 39693 ),
			'vo/f2-08-2-1624f6d967.mp3' => array( '12bf3fc61ec511213ce5fd36d501dc37f731b06393cb50f2c6931770fe863cc0', 19821 ),
			'vo/f2-09-1-b9c76f2269.mp3' => array( '6b0001169af1d76d43f668e678f9c5e157a06819accc7cd3868380f9280f3305', 37389 ),
			'vo/f2-09-2-a72bd4c563.mp3' => array( '4473f10ea9e6eeb1642ca79e6bf9d084bc0965d7a825ab558e1299adc1a8d549', 29901 ),
			'vo/f2-09-3-b50c64fb65.mp3' => array( 'd916cf8b76017303c6a330b1229113e1b92d6055f7e4383c2552ed61effec982', 18093 ),
			'vo/f2-09-4-1bd7c19fcc.mp3' => array( 'de4bbc270d8fcf301d5f021909e165bfbcb95e6a3786542172216bf8b7cd5db3', 29037 ),
			'vo/f3-01-1-ea399df52d.mp3' => array( 'f07f1af0c97b1eb24e9815be592a88a837a06b017c223f75ec851e68136b3d48', 34797 ),
			'vo/f3-01-2-7ef0d70d88.mp3' => array( '0e5f6152e9609b1a14fe4daab02a4884a334ccb6c70604cdeda22ba8c53cb50a', 36237 ),
			'vo/f3-01-3-3e707e9cf4.mp3' => array( '0104faf6a0f690d211cc33f6de204b98ced633c6dc5cf17bd6f6b660640c756e', 16365 ),
			'vo/f3-02-1-a0ea783c93.mp3' => array( 'edbb7954e6323e476f9477925bb0e299364cd86975b861562277d836631fe4fc', 37533 ),
			'vo/f3-02-2-8687682239.mp3' => array( 'c3d1c61092d626e3696f0ee3b03477e1c67551389597d4d1c9765783dc110ea4', 25581 ),
			'vo/f3-02-3-e8f1c74f60.mp3' => array( '1896d92c061a38a8be4fc6cc7a79cecf8559a045ed897df65a5f4b9b0ae8fa6a', 17229 ),
			'vo/f3-02-4-66164e9763.mp3' => array( '6913bb24f8d124b2bc4876f0c6a4405d276e2401cd9bef186cced6b010e9136f', 27021 ),
			'vo/f3-02-5-721164ced7.mp3' => array( 'ca1a716b7aa6b3b082158a0464eb43fdd8a8b96cb1efdb7bff9ce4642af78563', 13629 ),
			'vo/f3-03-1-b6c7be6b39.mp3' => array( '75078d8fb0d6b07044d6343b381f86ce24a57d750cae667f0301b12ed095d119', 33789 ),
			'vo/f3-03-2-3ec535d9ee.mp3' => array( 'de4f491fddaf9001af94f46549b5d822ccbbaaf78443ad1ecc3c9c838b479c0c', 21549 ),
			'vo/f3-03-3-d5a756c0bb.mp3' => array( '1cca643100a0d2d1d0112573cc9dde4023e4dc6eca18e70472da04044fdf9945', 19245 ),
			'vo/f3-03-4-234db358d1.mp3' => array( 'b5e868a175940e03aa1dc4b02e30a04bf2e3950c86dd53a1f2b75aaf44de07ee', 23997 ),
			'vo/f3-03-5-cbaad0eb8f.mp3' => array( '9db4fcc058d6eecde704b7ece559b1e6ce771a5aceca77bb17bada424970712c', 24429 ),
			'vo/f3-04-1-8e06b33508.mp3' => array( 'a104a1c268cb177e46b85c29bcdaea7ba3e527b0a540c91dd011064c67b26af4', 37389 ),
			'vo/f3-04-2-dad2e2eef3.mp3' => array( 'dfcc57b7d42ee8b6afabc6845ce722399d7b2b119d4ddd04900f6b7ca7d3a902', 29757 ),
			'vo/f3-05-1-3198d60a24.mp3' => array( '09df8c2230db6fb89fc46b6c43e04db02aafe3903cac305895a0ab4ba6107c33', 30045 ),
			'vo/f3-05-2-0cb67768e3.mp3' => array( '2b82eb0e603eea7a8c7a68521cf6dc26d44f1b3bc76843d8ced65e7da8e01f19', 26589 ),
			'vo/f3-06-1-6328f93327.mp3' => array( 'a959feb67d9980c6b922d8e271971186ec0e11d036e38bd8f18e39f7dc46145b', 21549 ),
			'vo/f3-06-2-e2a84ed38a.mp3' => array( 'f6d0aa696b1044606c8b5540674c1974fed096dfc7e8c27946c8452996fad0c8', 31197 ),
			'vo/f3-06-3-2b5eef27e4.mp3' => array( '35c4e198b0af2931ce50acef797d4fff7762bff163522a4cb7ea184b44e61bfe', 26877 ),
			'vo/f3-06-4-56eeb9db2d.mp3' => array( 'a8ef15fe3f90a52396b81e43e2bb4bcb6f7a2edaeda2e896ac2f4f3ed02aeab3', 25869 ),
			'vo/f3-06-5-47b31c507d.mp3' => array( '95f4b04332afe2b6e8e85f15304dba6749080ad6aeb76376894c67897e1c5381', 34653 ),
		),
	),
);
// std-tour allow-list: end
/** The asset sets: route prefix, cache folder, sources (name => base URL), whether the source holds base64 text, and the allow-list. */
const TOUR_ASSET_SETS = array(
	'retail-media' => array( 'prefix' => TOUR_ASSET_PREFIX, 'cache' => 'retail-media/v1', 'b64' => false, 'sources' => array( 'tag' => TOUR_ASSET_TAG_URL, 'mirror' => TOUR_ASSET_MIRROR_URL ), 'assets' => TOUR_ASSETS ),
	'rmn-golf'     => array( 'prefix' => TOUR_ASSET_PREFIX_RMN, 'cache' => 'rmn-golf/v1', 'b64' => true, 'sources' => array( 'repo' => TOUR_ASSET_REPO_URL_RMN, 'mirror' => TOUR_ASSET_MIRROR_URL_RMN ), 'assets' => TOUR_ASSETS_RMN ),
	'rmn-golf-v2'  => array( 'prefix' => TOUR_ASSET_PREFIX_RMN_V2, 'cache' => 'rmn-golf/v2', 'b64' => true, 'sources' => array( 'repo' => TOUR_ASSET_REPO_URL_RMN_V2, 'mirror' => TOUR_ASSET_MIRROR_URL_RMN_V2 ), 'assets' => TOUR_ASSETS_RMN_V2 ),
	'rmn-golf-v3'  => array( 'prefix' => TOUR_ASSET_PREFIX_RMN_V3, 'cache' => 'rmn-golf/v3', 'b64' => true, 'sources' => array( 'repo' => TOUR_ASSET_REPO_URL_RMN_V3, 'mirror' => TOUR_ASSET_MIRROR_URL_RMN_V3 ), 'assets' => TOUR_ASSETS_RMN_V3 ),
	'rmn-golf-v4'  => array( 'prefix' => TOUR_ASSET_PREFIX_RMN_V4, 'cache' => 'rmn-golf/v4', 'b64' => true, 'sources' => array( 'repo' => TOUR_ASSET_REPO_URL_RMN_V4, 'mirror' => TOUR_ASSET_MIRROR_URL_RMN_V4 ), 'assets' => TOUR_ASSETS_RMN_V4 ),
);

/** TOUR_ASSET_SETS plus one set per standard walkthrough industry in TOUR_ASSETS_STD ('std-<industry>'), in the same shape. */
function tour_asset_sets() {
	static $sets = null;
	if ( null === $sets ) {
		$sets = TOUR_ASSET_SETS;
		foreach ( TOUR_ASSETS_STD as $ind => $std ) {
			$dir                   = $ind . '/' . $std['v'] . '/';
			$sets[ 'std-' . $ind ] = array( 'prefix' => '/industries/' . $ind . '/tour/assets/' . $std['v'] . '/','cache' => 'std-tour/' . $ind . '/' . $std['v'], 'b64' => true, 'sources' => array( 'repo' => TOUR_ASSET_REPO_URL_STD . $dir, 'mirror' => TOUR_ASSET_MIRROR_URL_STD . $dir ), 'assets' => $std['assets'] );
		}
	}
	return $sets;
}

/** Same list as FREE_MAIL in tour/tour.html. */
function tour_free_mail( $email ) {
	return (bool) preg_match( '/@(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|gmx|mail|zoho|yandex)\./i', (string) $email );
}

function tour_is_request( $path ) {
	$p = rtrim( (string) $path, '/' );
	foreach ( TOUR_INDUSTRIES as $i ) {
		if ( $i['path'] === $p ) {
			return true;
		}
	}
	return false;
}

/** The asset set (a TOUR_ASSET_SETS key) whose route prefix a request path is under, or null. */
function tour_asset_set( $path ) {
	foreach ( tour_asset_sets() as $name => $set ) {
		if ( 0 === strpos( (string) $path, $set['prefix'] ) ) {
			return $name;
		}
	}
	return null;
}

/** The allow-list key (dir/file) for a request path under an asset set's prefix, or null. */
function tour_asset_key( $path ) {
	$path = (string) $path;
	$name = tour_asset_set( $path );
	if ( null === $name ) {
		return null;
	}
	$set = tour_asset_sets()[ $name ];
	$key = substr( $path, strlen( $set['prefix'] ) );
	return ( 1 === preg_match( '#^(img|vo)/[A-Za-z0-9._-]+$#', $key ) && isset( $set['assets'][ $key ] ) ) ? $key : null;
}

function tour_asset_is_request( $path ) {
	return null !== tour_asset_set( $path );
}

function tour_asset_mime( $key ) {
	$ext = strtolower( pathinfo( $key, PATHINFO_EXTENSION ) );
	return array( 'jpg' => 'image/jpeg', 'mp3' => 'audio/mpeg', 'json' => 'application/json' )[ $ext ] ?? 'application/octet-stream';
}

/**
 * The bytes of one allow-listed asset. Returns array( bytes|null, reason, code ). Order: the file cache when its sha256 matches; then the set's sources in order
 * (retail media: the tag, then the jsDelivr mirror of the same tag; golf and the standard walkthroughs' voiceover: the repo's main, then its jsDelivr mirror,
 * each holding base64 text that is decoded first),
 * each accepted only on a 200 whose decoded bytes match the allow-list's sha256 and size; only then stored. The 60 s back-off is set only when every source fails,
 * so a broken upstream is not hammered. code is '' on success, else fetch-failed | sha-mismatch | backoff (the short X-PH-Tour-Reason on the 503; never a URL or error text).
 */
function tour_asset_bytes( $key, $set_name = 'retail-media' ) {
	$set = tour_asset_sets()[ $set_name ];
	list( $sha, $size ) = $set['assets'][ $key ];
	$up   = wp_upload_dir();
	$file = rtrim( (string) $up['basedir'], '/' ) . '/ph-tour/' . $set['cache'] . '/' . $key;
	$off  = TOUR_ASSET_BACKOFF . md5( 'retail-media' === $set_name ? $key : $set_name . '/' . $key );
	if ( is_file( $file ) ) {
		$have = (string) file_get_contents( $file );
		if ( strlen( $have ) === $size && hash( 'sha256', $have ) === $sha ) {
			return array( $have, '', '' );
		}
	}
	if ( false !== get_transient( $off ) ) {
		return array( null, 'asset ' . $key . ': fetch skipped, backing off after an earlier failure', 'backoff' );
	}
	$whys     = array();
	$mismatch = false;
	foreach ( $set['sources'] as $name => $base ) {
		$res = wp_remote_get( $base . $key . ( $set['b64'] ? '.b64' : '' ), array( 'timeout' => 15 ) );
		if ( is_wp_error( $res ) ) {
			$whys[] = $name . ' fetch failed: ' . $res->get_error_message();
		} elseif ( 200 !== (int) wp_remote_retrieve_response_code( $res ) ) {
			$whys[] = $name . ' fetch answered ' . (int) wp_remote_retrieve_response_code( $res );
		} else {
			$body = (string) wp_remote_retrieve_body( $res );
			if ( $set['b64'] ) { // base64 text in the repo: decode strictly; anything that is not base64 fails the sha check below.
				$dec  = base64_decode( (string) preg_replace( '/\s+/', '', $body ), true );
				$body = false === $dec ? $body : $dec;
			}
			if ( hash( 'sha256', $body ) === $sha && strlen( $body ) === $size ) {
				wp_mkdir_p( dirname( $file ) );
				file_put_contents( $file, $body ); // phpcs:ignore WordPress.WP.AlternativeFunctions -- a sha256-checked cache file.
				return array( $body, '', '' );
			}
			$mismatch = true;
			$whys[]   = $name . ' copy does not match its sha256 (received ' . strlen( $body ) . ' bytes, first 16 as hex ' . bin2hex( substr( $body, 0, 16 ) ) . ')';
		}
	}
	set_transient( $off, 1, MINUTE_IN_SECONDS );
	return array( null, 'asset ' . $key . ': ' . implode( '; ', $whys ), $mismatch ? 'sha-mismatch' : 'fetch-failed' );
}

/** Parses a Range header for a body of $size bytes. Returns null (no usable single range: send everything), 'bad' (unsatisfiable: 416) or array( start, end ). */
function tour_asset_range( $header, $size ) {
	if ( ! is_string( $header ) || 1 !== preg_match( '/^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i', $header, $m ) || ( '' === $m[1] && '' === $m[2] ) ) {
		return null; // absent, malformed or multiple ranges.
	}
	if ( '' === $m[1] ) { // suffix: the last N bytes.
		$n = (int) $m[2];
		return $n < 1 ? 'bad' : array( max( 0, $size - $n ), $size - 1 );
	}
	$a = (int) $m[1];
	$b = '' === $m[2] ? $size - 1 : min( (int) $m[2], $size - 1 );
	return ( $a >= $size || $b < $a ) ? 'bad' : array( $a, $b );
}

/** Answers one asset request, then exits. */
function tour_asset_serve( $path, $method, $range ) {
	$key = tour_asset_key( $path );
	if ( null === $key ) {
		status_header( 404 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: no-store' );
		echo 'Not found';
		exit;
	}
	list( $bytes, $why, $code ) = tour_asset_bytes( $key, tour_asset_set( $path ) );
	if ( '' !== $why ) {
		error_log( 'ph tour: ' . $why );
	}
	if ( null === $bytes ) {
		status_header( 503 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: no-store' );
		header( 'Retry-After: 60' );
		header( 'X-PH-Tour-Reason: ' . $code );
		echo 'Temporarily unavailable';
		exit;
	}
	$size = strlen( $bytes );
	header( 'Content-Type: ' . tour_asset_mime( $key ) );
	header( 'Cache-Control: public, max-age=31536000, immutable' );
	header( 'X-Robots-Tag: noindex' );
	header( 'X-Content-Type-Options: nosniff' );
	header( 'Accept-Ranges: bytes' );
	$r = tour_asset_range( $range, $size );
	if ( 'bad' === $r ) {
		status_header( 416 );
		header( 'Content-Range: bytes */' . $size );
		exit;
	}
	// WordPress adds Pragma: no-cache and Expires: 1984 for logged-in users; Chromium then revalidates despite max-age.
	header_remove( 'Pragma' );
	header_remove( 'Expires' );
	if ( is_array( $r ) ) {
		status_header( 206 );
		header( 'Content-Range: bytes ' . $r[0] . '-' . $r[1] . '/' . $size );
		$bytes = substr( $bytes, $r[0], $r[1] - $r[0] + 1 );
	} else {
		status_header( 200 );
	}
	header( 'Content-Length: ' . strlen( $bytes ) );
	if ( 'HEAD' !== $method ) {
		echo $bytes; // phpcs:ignore WordPress.Security.EscapeOutput -- a sha256-checked binary file.
	}
	exit;
}

function tour_throttled() {
	$ip  = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : '';
	$key = 'ph_tour_rl_' . md5( $ip );
	$n   = (int) get_transient( $key );
	if ( $n >= 10 ) {
		return true;
	}
	set_transient( $key, $n + 1, HOUR_IN_SECONDS );
	return false;
}

/** Validates and stores a tour lead. Returns array( status, body ). Pure of HTTP, so it is unit-tested. */
function tour_handle( array $b ) {
	if ( ! empty( $b['website'] ) ) { // honeypot: pretend success.
		return array( 200, array( 'ok' => true ) );
	}
	if ( tour_throttled() ) {
		return array( 429, array( 'error' => 'Too many requests. Try again later.' ) );
	}
	$key = isset( $b['industry'] ) && is_string( $b['industry'] ) ? $b['industry'] : '';
	if ( ! isset( TOUR_INDUSTRIES[ $key ] ) ) {
		return array( 400, array( 'error' => 'Unknown industry.', 'field' => 'industry' ) );
	}
	$ind   = TOUR_INDUSTRIES[ $key ];
	$label = $ind['label'];
	$lead = array();
	foreach ( array( 'name', 'company' ) as $k ) {
		$lead[ $k ] = isset( $b[ $k ] ) && is_string( $b[ $k ] ) ? trim( sanitize_text_field( $b[ $k ] ) ) : '';
		if ( '' === $lead[ $k ] || strlen( $lead[ $k ] ) > 120 ) {
			return array( 400, array( 'error' => 'Please complete every field.', 'field' => $k ) );
		}
	}
	$lead['email'] = isset( $b['email'] ) && is_string( $b['email'] ) ? sanitize_email( $b['email'] ) : '';
	if ( ! is_email( $lead['email'] ) ) {
		return array( 400, array( 'error' => 'Please enter a valid email address.', 'field' => 'email' ) );
	}
	if ( tour_free_mail( $lead['email'] ) ) {
		return array( 400, array( 'error' => 'Please use your work email.', 'field' => 'email' ) );
	}
	if ( empty( $b['consent'] ) ) {
		return array( 400, array( 'error' => 'Please tick the box to continue.', 'field' => 'consent' ) );
	}
	$flow = isset( $b['flow'] ) && is_string( $b['flow'] ) ? trim( sanitize_text_field( $b['flow'] ) ) : '';
	$flow = in_array( $flow, TOUR_FLOWS, true ) ? $flow : '';
	$test = lead_is_test( isset( $b['test'] ) ? $b['test'] : false );
	$page = $ind['page'];
	$id   = lead_find_existing( $lead['email'], $test );
	if ( $id ) { // already a lead (for instance from the calculator download): record the tour as activity, not a second lead.
		lead_add_activity( $id, $label, $flow );
	} else {
		$id = wp_insert_post( array( 'post_type' => 'ph_lead', 'post_status' => 'private', 'post_title' => $lead['company'] . ' / ' . $lead['name'] ) );
		if ( $id && ! is_wp_error( $id ) ) {
			foreach ( $lead as $k => $v ) {
				update_post_meta( $id, 'ph_lead_' . $k, $v );
			}
			update_post_meta( $id, 'ph_lead_source', TOUR_SOURCE );
			update_post_meta( $id, 'ph_lead_source_label', $label );
			update_post_meta( $id, 'ph_lead_consent', 1 );
			update_post_meta( $id, 'ph_lead_page', $page );
			if ( $test ) {
				update_post_meta( $id, 'ph_lead_test', '1' );
			}
			lead_add_activity( $id, $label, $flow );
		}
	}
	if ( $id && ! is_wp_error( $id ) ) {
		update_post_meta( $id, 'ph_lead_tour_flow', $flow );
	}
	do_action( 'ph_lead_captured', array_merge( $lead, array( 'source' => TOUR_SOURCE, 'source_label' => $label, 'source_detail' => $flow, 'consent' => true, 'industry' => $key, 'flow' => $flow, 'test' => $test, 'page' => $page, 'post_id' => (int) $id ) ) );
	if ( ! $test ) {
		wp_mail( get_option( 'admin_email' ), 'New ' . $ind['name'] . ' product tour lead: ' . $lead['company'], "Name: {$lead['name']}\nCompany: {$lead['company']}\nEmail: {$lead['email']}\nDemo: $flow\nPage: $page" );
	}
	return array( 200, array( 'ok' => true ) );
}

/**
 * Visitor brand for the walkthrough (12 Nov 2026): POST ph-site/v1/tour-brand {company, email} answers the company's logos from the
 * console's brand lookup (POST /leadIngest/v1/brand, server to server with the lead key, which never reaches the browser), or {found:false}.
 * It answers only for a company and work email this site captured as a real lead (the grant set on ph_lead_captured, or an existing
 * ph_lead with that email and company), so it cannot be used to list which companies the console knows. Throttled per address like
 * tour-lead. Any failure (no key, timeout, error, not found) answers {found:false}, and the tour keeps the initials.
 */
const TOUR_BRAND_URL     = 'https://backlog-tracker-e4ed2.web.app/leadIngest/v1/brand';
const TOUR_BRAND_GRANT   = 'ph_tour_brand_ok_';
const TOUR_BRAND_TIMEOUT = 3;

function tour_brand_grant_key( $email, $company ) {
	return TOUR_BRAND_GRANT . md5( strtolower( trim( (string) $email ) ) . '|' . strtolower( trim( (string) $company ) ) );
}

/** ph_lead_captured (every form on the site): a real, not test, lead may ask for its own company's logos for 30 days. */
function tour_brand_grant( $lead ) {
	if ( ! is_array( $lead ) || ! empty( $lead['test'] ) || empty( $lead['email'] ) || empty( $lead['company'] ) ) {
		return;
	}
	set_transient( tour_brand_grant_key( $lead['email'], $lead['company'] ), 1, 30 * 24 * HOUR_IN_SECONDS );
}

add_action( 'ph_lead_captured', __NAMESPACE__ . '\\tour_brand_grant', 5 );

function tour_brand_allowed( $email, $company ) {
	if ( false !== get_transient( tour_brand_grant_key( $email, $company ) ) ) {
		return true;
	}
	$id = lead_find_existing( $email, false );
	return $id && 0 === strcasecmp( trim( (string) get_post_meta( $id, 'ph_lead_company', true ) ), trim( (string) $company ) );
}

function tour_brand_throttled() {
	$ip  = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : '';
	$key = 'ph_tour_brand_rl_' . md5( $ip );
	$n   = (int) get_transient( $key );
	if ( $n >= 10 ) {
		return true;
	}
	set_transient( $key, $n + 1, HOUR_IN_SECONDS );
	return false;
}

/** An https image address from the console, else ''. */
function tour_brand_url( $v ) {
	$v = is_string( $v ) ? trim( $v ) : '';
	return ( strlen( $v ) <= 2048 && 1 === preg_match( '#^https://[^\s"\'<>\\\\]+$#i', $v ) ) ? $v : '';
}

/**
 * Visitor logo, served from this site (4 Dec 2026): tour-brand no longer passes the console's addresses to the browser (they carry a storage
 * access token, or point at a third party such as Wikimedia). For each logo it issues a same-origin address,
 * TOUR_BRAND_PREFIX<id>/<slot>.<ext>, where <id> is an HMAC (wp_salt) of the source address: opaque, not guessable, no company name. The id's
 * source, type and time are kept in one option (TOUR_BRAND_MAP, autoload off), written only when tour-brand answers, so the public route never
 * takes an address from the browser and never fetches for an id this site did not issue. The route serves a cached copy, or fetches the source
 * once (https, allow-listed host and path, no redirects, 5 s, at most 512 KB, PNG, WebP or SVG by header and by bytes) and caches it as base64
 * text under a second, secret HMAC name in uploads/ph-tour/brand/, so the copy on disk is never served by the web server as an image.
 * A failed fetch sets a 5-minute back-off for that id. Copies and mappings older than 30 days are removed by a daily WP-Cron event
 * (TOUR_BRAND_CRON) and the route refetches a copy older than that on the next visit. No WordPress media item and no list of companies.
 */
const TOUR_BRAND_PREFIX  = '/industries/tour/brand/';
const TOUR_BRAND_MAP     = 'ph_tour_brand_map';
const TOUR_BRAND_BACKOFF = 'ph_tour_brand_backoff_';
const TOUR_BRAND_CRON    = 'ph_tour_brand_cleanup';
const TOUR_BRAND_MAX     = 524288;  // bytes
const TOUR_BRAND_FETCH   = 5;       // seconds
const TOUR_BRAND_TTL     = 2592000; // 30 days, for copies and mappings
const TOUR_BRAND_KEEP    = 2000;    // most mappings kept (newest first)
/** Where a logo may be fetched from: host => path prefix (https only). */
const TOUR_BRAND_SOURCES = array(
	'firebasestorage.googleapis.com' => '/v0/b/backlog-tracker-e4ed2.firebasestorage.app/o/', // the console's own storage
	// Only while the console still returns Wikimedia addresses: remove once the console's logo standard ("Prospect and lead logos: a required standard") has landed.
	'upload.wikimedia.org'           => '/',
);
const TOUR_BRAND_TYPES = array( 'svg' => 'image/svg+xml', 'png' => 'image/png', 'webp' => 'image/webp' );

/** True when an address is one this site may fetch a logo from: https, an allow-listed host and path, no port, credentials or dot segments. */
function tour_brand_source_ok( $src ) {
	if ( '' === tour_brand_url( $src ) ) {
		return false;
	}
	$p = parse_url( $src );
	if ( ! is_array( $p ) || 'https' !== strtolower( $p['scheme'] ?? '' ) || isset( $p['port'] ) || isset( $p['user'] ) || isset( $p['pass'] ) || isset( $p['fragment'] ) ) {
		return false;
	}
	$host = strtolower( (string) ( $p['host'] ?? '' ) );
	$path = (string) ( $p['path'] ?? '' );
	if ( ! isset( TOUR_BRAND_SOURCES[ $host ] ) || 0 !== strpos( $path, TOUR_BRAND_SOURCES[ $host ] ) ) {
		return false;
	}
	return 1 !== preg_match( '#(^|/)\.\.?(/|$)|%2e%2e|\\\\#i', $path );
}

/** The public id of a source address: 32 hex characters of an HMAC with the site's salt. */
function tour_brand_id( $src ) {
	return substr( hash_hmac( 'sha256', 'tour-brand|' . $src, wp_salt( 'auth' ) ), 0, 32 );
}

/** svg, png or webp from the source's file name (a console storage name is URL-encoded), else img. Only the address; the bytes decide the type served. */
function tour_brand_ext( $src ) {
	$ext = strtolower( pathinfo( rawurldecode( (string) parse_url( $src, PHP_URL_PATH ) ), PATHINFO_EXTENSION ) );
	return isset( TOUR_BRAND_TYPES[ $ext ] ) ? $ext : 'img';
}

/** The image type the bytes really are (image/png, image/webp, image/svg+xml) or ''. An SVG may not declare entities. */
function tour_brand_sniff( $bytes ) {
	$bytes = (string) $bytes;
	if ( 0 === strncmp( $bytes, "\x89PNG\r\n\x1a\n", 8 ) ) {
		return 'image/png';
	}
	if ( strlen( $bytes ) >= 16 && 'RIFF' === substr( $bytes, 0, 4 ) && 'WEBP' === substr( $bytes, 8, 4 ) ) {
		return 'image/webp';
	}
	$head = (string) preg_replace( '/^\xEF\xBB\xBF/', '', substr( $bytes, 0, 8192 ) );
	$head = (string) preg_replace( '/^(?:\s+|<\?xml[^>]*\?>|<!--.*?-->|<!DOCTYPE\s+svg[^>\[]*>)*/is', '', $head );
	return ( 1 === preg_match( '/^<svg[\s>]/i', $head ) && false === stripos( $bytes, '<!ENTITY' ) ) ? 'image/svg+xml' : '';
}

/** The id => {src, ext, type, at} mappings younger than 30 days. */
function tour_brand_map() {
	$map = get_option( TOUR_BRAND_MAP, array() );
	$old = time() - TOUR_BRAND_TTL;
	return is_array( $map ) ? array_filter( $map, function ( $e ) use ( $old ) { return is_array( $e ) && isset( $e['src'], $e['ext'], $e['at'] ) && (int) $e['at'] > $old; } ) : array();
}

function tour_brand_map_save( array $map ) {
	if ( count( $map ) > TOUR_BRAND_KEEP ) {
		uasort( $map, function ( $a, $b ) { return (int) $b['at'] - (int) $a['at']; } );
		$map = array_slice( $map, 0, TOUR_BRAND_KEEP, true );
	}
	update_option( TOUR_BRAND_MAP, $map, false );
}

/** The cache folder, and one id's file in it: named by a second HMAC, never published, so knowing a logo address does not give its file. */
function tour_brand_dir() {
	$up = wp_upload_dir();
	return rtrim( (string) $up['basedir'], '/' ) . '/ph-tour/brand';
}

function tour_brand_file( $id ) {
	return tour_brand_dir() . '/' . hash_hmac( 'sha256', 'tour-brand-file|' . $id, wp_salt( 'auth' ) ) . '.b64';
}

/**
 * The bytes of one issued logo, or null (unknown or expired id, source off the allow-list, back-off, failed or refused fetch). Order: the
 * cached copy when it is younger than 30 days and still a valid image; then one fetch of the source. Never fetches for an id not in the map.
 */
function tour_brand_bytes( $id ) {
	$map = tour_brand_map();
	$e   = $map[ $id ] ?? null;
	if ( ! $e ) {
		return null;
	}
	$file = tour_brand_file( $id );
	if ( is_file( $file ) && (int) filemtime( $file ) > time() - TOUR_BRAND_TTL ) {
		$have = base64_decode( (string) file_get_contents( $file ), true );
		if ( false !== $have && strlen( $have ) <= TOUR_BRAND_MAX && '' !== tour_brand_sniff( $have ) ) {
			return $have;
		}
	}
	if ( ! tour_brand_source_ok( $e['src'] ) || false !== get_transient( TOUR_BRAND_BACKOFF . $id ) ) {
		return null;
	}
	$res  = wp_safe_remote_get( $e['src'], array(
		'timeout'             => TOUR_BRAND_FETCH,
		'redirection'         => 0,
		'limit_response_size' => TOUR_BRAND_MAX + 1,
		'headers'             => array( 'Accept' => 'image/svg+xml, image/png, image/webp' ),
	) );
	$why  = '';
	$body = '';
	if ( is_wp_error( $res ) ) {
		$why = 'fetch failed';
	} elseif ( 200 !== (int) wp_remote_retrieve_response_code( $res ) ) {
		$why = 'fetch answered ' . (int) wp_remote_retrieve_response_code( $res ); // a redirect too: none is followed
	} else {
		$body = (string) wp_remote_retrieve_body( $res );
		$ct   = strtolower( trim( explode( ';', (string) wp_remote_retrieve_header( $res, 'content-type' ) )[0] ) );
		if ( '' === $body || strlen( $body ) > TOUR_BRAND_MAX ) {
			$why = 'size ' . strlen( $body );
		} elseif ( ! in_array( $ct, TOUR_BRAND_TYPES, true ) || tour_brand_sniff( $body ) !== $ct ) {
			$why = 'type refused';
		}
	}
	if ( '' !== $why ) {
		set_transient( TOUR_BRAND_BACKOFF . $id, 1, 5 * MINUTE_IN_SECONDS );
		error_log( 'ph tour brand ' . $id . ': ' . $why ); // the id only: no address, no company
		return null;
	}
	wp_mkdir_p( tour_brand_dir() );
	file_put_contents( $file, base64_encode( $body ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions -- a checked image, stored as base64 text.
	$map[ $id ]['type'] = $ct;
	tour_brand_map_save( $map );
	return $body;
}

/** GET or HEAD TOUR_BRAND_PREFIX<id>/<slot>.<ext>: the logo with image headers, or a 404 with no detail. Then exits. */
function tour_brand_serve( $path, $method ) {
	$bytes = null;
	if ( 1 === preg_match( '#^' . preg_quote( TOUR_BRAND_PREFIX, '#' ) . '([0-9a-f]{32})/(light|dark|icon)\.(svg|png|webp|img)$#', (string) $path, $m ) ) {
		$e = tour_brand_map()[ $m[1] ] ?? null;
		if ( $e && $e['ext'] === $m[3] ) {
			$bytes = tour_brand_bytes( $m[1] );
		}
	}
	$type = null === $bytes ? '' : tour_brand_sniff( $bytes );
	header_remove( 'Set-Cookie' );
	header( 'X-Robots-Tag: noindex' );
	header( 'X-Content-Type-Options: nosniff' );
	if ( '' === $type ) {
		status_header( 404 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		header( 'Cache-Control: no-store' );
		echo 'Not found';
		exit;
	}
	header_remove( 'Pragma' );
	header_remove( 'Expires' );
	status_header( 200 );
	header( 'Content-Type: ' . $type );
	header( 'Cache-Control: public, max-age=' . TOUR_BRAND_TTL );
	header( "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox" );
	header( 'Cross-Origin-Resource-Policy: same-origin' );
	header( 'Content-Length: ' . strlen( $bytes ) );
	if ( 'HEAD' !== $method ) {
		echo $bytes; // phpcs:ignore WordPress.Security.EscapeOutput -- a checked image, served with nosniff and a sandbox CSP.
	}
	exit;
}

/** Daily: drops mappings and cached copies older than 30 days, and any copy whose id is no longer mapped. */
function tour_brand_cleanup() {
	$all  = get_option( TOUR_BRAND_MAP, array() );
	$map  = tour_brand_map();
	if ( ! is_array( $all ) || count( $all ) !== count( $map ) ) {
		update_option( TOUR_BRAND_MAP, $map, false );
	}
	$keep = array();
	foreach ( array_keys( $map ) as $id ) {
		$keep[ tour_brand_file( $id ) ] = true;
	}
	foreach ( (array) glob( tour_brand_dir() . '/*.b64' ) as $f ) {
		if ( is_string( $f ) && ( empty( $keep[ $f ] ) || (int) filemtime( $f ) <= time() - TOUR_BRAND_TTL ) ) {
			unlink( $f ); // phpcs:ignore WordPress.WP.AlternativeFunctions
		}
	}
}

add_action( TOUR_BRAND_CRON, __NAMESPACE__ . '\\tour_brand_cleanup' );
add_action( 'init', function () {
	if ( function_exists( 'wp_next_scheduled' ) && ! wp_next_scheduled( TOUR_BRAND_CRON ) ) {
		wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', TOUR_BRAND_CRON );
	}
} );

/** Returns array( status, body ): only found, logos {light, dark, icon} (same-origin addresses) and darkFromLight. Pure of routing, so it is unit-tested. */
function tour_brand_handle( array $b ) {
	$none = array( 'found' => false );
	if ( tour_brand_throttled() ) {
		return array( 429, array( 'error' => 'Too many requests. Try again later.' ) );
	}
	$company = isset( $b['company'] ) && is_string( $b['company'] ) ? trim( sanitize_text_field( $b['company'] ) ) : '';
	$email   = isset( $b['email'] ) && is_string( $b['email'] ) ? sanitize_email( $b['email'] ) : '';
	if ( '' === $company || strlen( $company ) > 120 || ! is_email( $email ) ) {
		return array( 400, array( 'error' => 'Company and work email are required.' ) );
	}
	if ( ! tour_brand_allowed( $email, $company ) ) {
		return array( 200, $none );
	}
	$key = defined( 'PH_LEAD_INGEST_KEY' ) ? PH_LEAD_INGEST_KEY : (string) get_option( 'ph_lead_ingest_key', '' );
	if ( '' === $key ) {
		return array( 200, $none );
	}
	$res = wp_remote_post( TOUR_BRAND_URL, array(
		'timeout' => TOUR_BRAND_TIMEOUT,
		'headers' => array( 'Content-Type' => 'application/json', 'X-Lead-Key' => $key ),
		'body'    => wp_json_encode( array( 'company' => $company, 'email' => $email ) ),
	) );
	if ( is_wp_error( $res ) || 200 !== (int) wp_remote_retrieve_response_code( $res ) ) {
		return array( 200, $none );
	}
	$j = json_decode( (string) wp_remote_retrieve_body( $res ), true );
	if ( ! is_array( $j ) || true !== ( $j['found'] ?? null ) || ! is_array( $j['logos'] ?? null ) ) {
		return array( 200, $none );
	}
	$logos  = array();
	$issued = array();
	foreach ( array( 'light', 'dark', 'icon' ) as $k ) {
		$src         = tour_brand_url( $j['logos'][ $k ] ?? '' );
		$logos[ $k ] = '';
		if ( '' !== $src && tour_brand_source_ok( $src ) ) { // a source off the allow-list is left out, as if the console had none
			$id            = tour_brand_id( $src );
			$ext           = tour_brand_ext( $src );
			$issued[ $id ] = array( 'src' => $src, 'ext' => $ext, 'type' => TOUR_BRAND_TYPES[ $ext ] ?? '', 'at' => time() );
			$logos[ $k ]   = TOUR_BRAND_PREFIX . $id . '/' . $k . '.' . $ext;
		}
	}
	if ( ! $issued ) {
		return array( 200, $none );
	}
	tour_brand_map_save( $issued + tour_brand_map() );
	return array( 200, array( 'found' => true, 'logos' => $logos, 'darkFromLight' => true === ( $j['darkFromLight'] ?? false ) && '' === $logos['dark'] && '' !== $logos['light'] ) );
}

add_action( 'template_redirect', function () {
	$method = isset( $_SERVER['REQUEST_METHOD'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REQUEST_METHOD'] ) ) : 'GET';
	$uri    = isset( $_SERVER['REQUEST_URI'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REQUEST_URI'] ) ) : '';
	$upath  = wp_parse_url( $uri, PHP_URL_PATH );
	if ( ( 'GET' === $method || 'HEAD' === $method ) && 0 === strpos( (string) $upath, TOUR_BRAND_PREFIX ) ) {
		tour_brand_serve( $upath, $method );
		return;
	}
	if ( ( 'GET' === $method || 'HEAD' === $method ) && tour_asset_is_request( $upath ) ) {
		$range = isset( $_SERVER['HTTP_RANGE'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_RANGE'] ) ) : '';
		tour_asset_serve( $upath, $method, $range );
		return;
	}
	if ( 'GET' !== $method || ! tour_is_request( $upath ) ) {
		return;
	}
	list( $html, $why ) = tour_page();
	if ( '' !== $why ) {
		error_log( 'ph tour: ' . $why );
	}
	if ( null === $html ) {
		status_header( 503 );
		header( 'Content-Type: text/html; charset=utf-8' );
		header( 'X-Robots-Tag: noindex' );
		header( 'Cache-Control: no-store' );
		header( 'Retry-After: 60' );
		echo '<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Product tour unavailable</title><p>The product tour is unavailable right now. Please try again shortly.</p>';
		exit;
	}
	status_header( 200 );
	header( 'Content-Type: text/html; charset=utf-8' );
	header( 'X-Robots-Tag: noindex' );
	header( 'X-Frame-Options: SAMEORIGIN' );
	header( 'Content-Security-Policy: ' . TOUR_PAGE_CSP );
	header( 'Cache-Control: public, max-age=3600' );
	echo $html; // phpcs:ignore WordPress.Security.EscapeOutput -- a fixed page, sha256-pinned when fetched.
	exit;
}, 0 );

add_action( 'rest_api_init', function () {
	register_rest_route( 'ph-site/v1', '/tour-lead', array(
		'methods'             => 'POST',
		'permission_callback' => '__return_true',
		'callback'            => function ( \WP_REST_Request $req ) {
			$b = $req->get_json_params();
			list( $status, $out ) = tour_handle( is_array( $b ) ? $b : array() );
			return new \WP_REST_Response( $out, $status );
		},
	) );
	register_rest_route( 'ph-site/v1', '/tour-brand', array(
		'methods'             => 'POST',
		'permission_callback' => '__return_true',
		'callback'            => function ( \WP_REST_Request $req ) {
			$b = $req->get_json_params();
			list( $status, $out ) = tour_brand_handle( is_array( $b ) ? $b : array() );
			return new \WP_REST_Response( $out, $status );
		},
	) );
} );
