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

/** Industries the tour serves: key = the `industry` the tour sends; path = where the page is served; page = the industry page the lead came from; demos = the three demos. */
const TOUR_INDUSTRIES = array(
	'telco'    => array( 'name' => 'Telco', 'path' => '/industries/telco/tour', 'page' => '/industries/telco/', 'label' => 'Interactive product tour – Telco', 'demos' => TOUR_DEMOS_STD ),
	'pharmacy' => array( 'name' => 'Pharmacy', 'path' => '/industries/pharmacy/tour', 'page' => '/industries/pharmacy/', 'label' => 'Interactive product tour – Pharmacy', 'demos' => TOUR_DEMOS_STD ),
	'retail-media' => array( 'name' => 'Retail Media', 'path' => '/industries/retail-media/tour', 'page' => '/industries/retail-media/', 'label' => 'Interactive product tour – Retail Media', 'demos' => TOUR_DEMOS_RM ),
	'convenience' => array( 'name' => 'Fuel & Convenience', 'path' => '/industries/convenience/tour', 'page' => '/industries/convenience/', 'label' => 'Interactive product tour – Fuel & Convenience', 'demos' => TOUR_DEMOS_STD ),
	/* Dec 2026: the same three demos for five more industries, all public since 4 Dec 2026 (the per-industry release switch was removed). */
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
require_once __DIR__ . '/tour-assets-rmn.php'; // the generated golf allow-lists v1 to v4 (TOUR_ASSETS_RMN, _V2, _V3, _V4)
/**
 * Run Your Own RMN walkthrough assets v2 (15 Nov 2026): the Fairlinks Golf Network (100 golf clubs) sells to Corvane Golf; flow 3 follows a member at
 * Fernhollow Golf Club, one club on the network. Same scheme as v1, from tour-assets/rmn-golf/v2/ (SHA256SUMS there), served at
 * /run-your-own-rmn/tour/assets/v2/ and cached in uploads/ph-tour/rmn-golf/v2/. tour.html loads v2; v1 stays immutable and can be retired once v2 is live.
 */
const TOUR_ASSET_PREFIX_RMN_V2     = '/run-your-own-rmn/tour/assets/v2/';
const TOUR_ASSET_REPO_URL_RMN_V2   = 'https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/ph-website/tour-assets/rmn-golf/v2/';
const TOUR_ASSET_MIRROR_URL_RMN_V2 = 'https://cdn.jsdelivr.net/gh/offline2online/rob_ph_demos@main/ph-website/tour-assets/rmn-golf/v2/';
// rmn-golf v2 allow-list: in tour-assets-rmn.php
/**
 * Run Your Own RMN walkthrough assets v3 (15 Nov 2026): the same network, but clubs differ in how many screens they have (1 to 12, from
 * tools/rmn-golf-tour/network.json) and inventory is sold by display type and the audience in front of it. Same scheme as v2, from
 * tour-assets/rmn-golf/v3/ (SHA256SUMS there), served at /run-your-own-rmn/tour/assets/v3/ and cached in uploads/ph-tour/rmn-golf/v3/.
 * v3 stays immutable (tour.html loads v4 since 15 Nov 2026); v1 to v3 can be retired once v4 is live.
 */
const TOUR_ASSET_PREFIX_RMN_V3     = '/run-your-own-rmn/tour/assets/v3/';
const TOUR_ASSET_REPO_URL_RMN_V3   = 'https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/ph-website/tour-assets/rmn-golf/v3/';
const TOUR_ASSET_MIRROR_URL_RMN_V3 = 'https://cdn.jsdelivr.net/gh/offline2online/rob_ph_demos@main/ph-website/tour-assets/rmn-golf/v3/';
// rmn-golf v3 allow-list: in tour-assets-rmn.php
/**
 * Run Your Own RMN walkthrough assets v4 (15 Nov 2026): the same network, but every club has 2 to 16 screens and its own mix of the six
 * display types (tools/rmn-golf-tour/network.json), so Stores / Branches, Display Types, the deal's reach and the booking screens were
 * re-captured. Same scheme as v3, from tour-assets/rmn-golf/v4/ (SHA256SUMS there), served at /run-your-own-rmn/tour/assets/v4/ and
 * cached in uploads/ph-tour/rmn-golf/v4/. tour.html loads v4; v1 to v3 stay immutable and can be retired once v4 is live.
 */
const TOUR_ASSET_PREFIX_RMN_V4     = '/run-your-own-rmn/tour/assets/v4/';
const TOUR_ASSET_REPO_URL_RMN_V4   = 'https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/ph-website/tour-assets/rmn-golf/v4/';
const TOUR_ASSET_MIRROR_URL_RMN_V4 = 'https://cdn.jsdelivr.net/gh/offline2online/rob_ph_demos@main/ph-website/tour-assets/rmn-golf/v4/';
// rmn-golf v4 allow-list: in tour-assets-rmn.php
/**
 * Standard walkthrough voiceover (2 Dec 2026): the clips of the standard walkthroughs (telco first), keyed by industry. Each industry's clips live in the repo
 * as base64 text, tour-assets/std-tour/<industry>/<v>/vo/<file>.b64, with SHA256SUMS of the decoded files; served at /industries/<industry>/tour/assets/<v>/vo/<file>,
 * fetched once from main (then the jsDelivr mirror of main), decoded, checked against this list and cached in uploads/ph-tour/std-tour/<industry>/<v>/,
 * exactly like the Run Your Own RMN sets (same headers, ranges, cache and back-off; see tour_asset_sets()). A changed clip needs a new version folder.
 */
const TOUR_ASSET_REPO_URL_STD   = 'https://raw.githubusercontent.com/offline2online/rob_ph_demos/main/ph-website/tour-assets/std-tour/';
const TOUR_ASSET_MIRROR_URL_STD = 'https://cdn.jsdelivr.net/gh/offline2online/rob_ph_demos@main/ph-website/tour-assets/std-tour/';
require_once __DIR__ . '/tour-assets-std.php'; // the generated voiceover allow-list (TOUR_ASSETS_STD)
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
