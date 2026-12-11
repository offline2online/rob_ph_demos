<?php
// php ph-website/tests/ga4.test.php: the pure helpers of snippets/ph-ga4/main.php.
define( 'ABSPATH', __DIR__ );
$GLOBALS['__f'] = array();
function add_action() {} function add_filter() {}
function sanitize_key( $k ) { return preg_replace( '/[^a-z0-9_\-]/', '', strtolower( $k ) ); }
function wp_json_encode( $v ) { return json_encode( $v, JSON_UNESCAPED_SLASHES ); }
require __DIR__ . '/../snippets/ph-ga4/main.php';
use function AngieSnippets\PhGa4___ID__\{industry_of, content_type_of, ga_ids, lead_source_of, add_ids_to_body, head_script, industry_of_term, industries_of_terms, industry_of_campaign, content_group_of};
$fail = 0;
function eq( $got, $want, $what ) { global $fail; if ( $got !== $want ) { $fail++; echo "FAIL $what: got " . var_export( $got, true ) . "\n"; } else { echo "ok   $what\n"; } }
eq( industry_of( '/industries/telco/' ), 'telco', 'industry from page' );
eq( industry_of( '/industries/retail-media' ), 'retail-media', 'industry no slash' );
eq( industry_of( '/industries/telco/tour/' ), 'telco', 'industry from tour path' );
eq( industry_of( '/industries/' ), '', 'hub has no industry' );
eq( industry_of( '/blog/' ), '', 'blog no industry' );
eq( content_type_of( '/industries/pharmacy/' ), 'industry page', 'ct industry' );
eq( content_type_of( '/industries/pharmacy/tour/' ), 'product tour', 'ct tour' );
eq( content_type_of( '/some-post/', array( 'is_post' => true ) ), 'blog', 'ct post' );
eq( content_type_of( '/blog/' ), 'blog', 'ct blog index' );
eq( content_type_of( '/pricing/' ), 'pricing', 'ct pricing' );
eq( content_type_of( '/industries/' ), 'other', 'ct hub' );
eq( ga_ids( array( '_ga' => 'GA1.1.1234567890.1731100000', '_ga_LBEF15GKVQ' => 'GS1.1.1731105000.3.1.1731105100.0.0.0' ) ), array( 'client_id' => '1234567890.1731100000', 'session_id' => '1731105000' ), 'GS1 cookies' );
eq( ga_ids( array( '_ga' => 'GA1.1.99.1731100000', '_ga_LBEF15GKVQ' => 'GS2.1.s1731105000$o3$g1$t1731105100$j0$l0$h0' ) ), array( 'client_id' => '99.1731100000', 'session_id' => '1731105000' ), 'GS2 cookies' );
eq( ga_ids( array( '_ga' => '<script>' ) ), array( 'client_id' => '', 'session_id' => '' ), 'junk cookie rejected' );
eq( ga_ids( array() ), array( 'client_id' => '', 'session_id' => '' ), 'no consent, no cookie, no id' );
eq( lead_source_of( array( 'source' => 'interactive-product-tour' ) ), 'interactive-product-tour', 'lead source' );
eq( lead_source_of( array() ), 'website', 'lead source default' );
eq( add_ids_to_body( '{"company":"A"}', array( 'client_id' => '1.2', 'session_id' => '3', 'lead_source' => 'industry-telco' ) ), '{"company":"A","gaClientId":"1.2","gaSessionId":"3","leadSource":"industry-telco"}', 'ingest body' );
eq( add_ids_to_body( '{"company":"A"}', array( 'client_id' => '' ) ), '{"company":"A"}', 'ingest body without id unchanged' );
eq( false !== strpos( head_script( 'telco', 'industry page' ), '"industry_interest":"telco"' ), true, 'head sets industry_interest' );
eq( false !== strpos( head_script( '', 'blog' ), 'industry_interest' ), false, 'no industry_interest off industry pages' );
eq( false !== strpos( head_script( '', 'blog' ), '{"industry":"none","content_type":"blog","content_group":"blog"}' ), true, 'head sets none + content_type + content_group' );

/* 1.1.0: industry from a post's or help article's terms, content_group, campaign landings (ticket PPIcwFpr55VmWrqoN7K9). */
eq( industry_of_term( 'QSR' ), 'qsr', 'term name QSR' );
eq( industry_of_term( 'Quick Service Restaurants' ), 'qsr', 'term alias' );
eq( industry_of_term( 'Retail Media' ), 'retail-media', 'term display name' );
eq( industry_of_term( 'Retail' ), '', 'no substring match' );
eq( industry_of_term( 'Digital signage' ), '', 'unrelated term' );
eq( industries_of_terms( array( array( 'slug' => 'telco', 'name' => 'Telco' ), array( 'slug' => 'how-to', 'name' => 'How to' ), 'Banking', 'telecommunications' ) ), array( 'telco', 'banking' ), 'terms in order, once each' );
eq( content_type_of( '/support-centre/campaigns/x/', array( 'is_help' => true ) ), 'help article', 'ct help article' );
eq( content_group_of( 'qsr', 'blog' ), 'QSR', 'content_group industry name' );
eq( content_group_of( '', 'blog' ), 'blog', 'content_group content type' );
eq( industry_of_campaign( 'grocery-search-dec' ), 'grocery', 'campaign slug' );
eq( industry_of_campaign( 'PH_Retail_Media_Q1' ), 'retail-media', 'campaign two-word slug' );
eq( industry_of_campaign( 'brand-qsr-then-telco' ), 'qsr', 'campaign earliest wins' );
eq( industry_of_campaign( 'groceryshop-promo' ), '', 'campaign token boundary' );
eq( industry_of_campaign( 'brand-awareness' ), '', 'campaign without industry' );

/* Run the head script in node: what gtag("set") and PH_GA4 a page gets, with or without utm_campaign / a stored campaign. */
function run_head( $html, $search = '', $stored = null, $js_after = '' ) {
	$body = preg_replace( '#^<script id="ph-ga4-set">|</script>$#', '', $html );
	$h    = 'var store=' . json_encode( null === $stored ? new stdClass() : array( 'ph_ga4_cmp' => $stored ) ) . ';'
		. 'var window=globalThis;globalThis.location={search:' . json_encode( $search ) . '};'
		. 'globalThis.sessionStorage={getItem:function(k){return k in store?store[k]:null},setItem:function(k,v){store[k]=String(v)},removeItem:function(k){delete store[k]}};'
		. $body . $js_after
		. ';console.log(JSON.stringify({dl:dataLayer.map(function(a){return Array.prototype.slice.call(a)}),cfg:window.PH_GA4,store:store}))';
	$f = tempnam( sys_get_temp_dir(), 'ga4' ) . '.js';
	file_put_contents( $f, $h );
	$out = shell_exec( 'node ' . escapeshellarg( $f ) . ' 2>&1' );
	unlink( $f );
	$j = json_decode( (string) $out, true );
	if ( ! is_array( $j ) ) {
		echo "node output: $out\n";
	}
	return $j;
}
function set_of( $r ) {
	foreach ( (array) $r['dl'] as $a ) {
		if ( 'set' === $a[0] && is_array( $a[1] ) ) {
			return $a[1];
		}
	}
	return null;
}
function uprops( $r ) {
	$u = array();
	foreach ( (array) $r['dl'] as $a ) {
		if ( 'set' === $a[0] && 'user_properties' === $a[1] ) {
			$u[] = $a[2];
		}
	}
	return $u;
}
if ( null === shell_exec( 'node -v 2>/dev/null' ) ) {
	echo "FAIL node not found: the head-script and ga4.js checks need node\n";
	$fail++;
} else {
	/* Test step 1: a blog post in category QSR; an untagged post. */
	$r = run_head( head_script( '', 'blog', array( 'content' => industries_of_terms( array( array( 'slug' => 'qsr', 'name' => 'QSR' ) ) ) ) ) );
	eq( set_of( $r ), array( 'industry' => 'qsr', 'content_type' => 'blog', 'content_group' => 'QSR' ), 'QSR post: industry qsr, content_group QSR' );
	eq( uprops( $r ), array(), 'QSR post: no industry_interest before engagement' );
	eq( $r['cfg']['industrySource'], 'content', 'QSR post: source content' );
	$r = run_head( head_script( '', 'blog', array( 'content' => industries_of_terms( array( array( 'slug' => 'news', 'name' => 'News' ) ) ) ) ) );
	eq( set_of( $r ), array( 'industry' => 'none', 'content_type' => 'blog', 'content_group' => 'blog' ), 'untagged post: none / blog' );
	/* Test step 2: a help article tagged telco and banking. */
	$r = run_head( head_script( '', 'help article', array( 'content' => industries_of_terms( array( array( 'slug' => 'telco', 'name' => 'Telco' ), 'banking' ) ) ) ) );
	eq( set_of( $r ), array( 'industry' => 'telco', 'content_type' => 'help article', 'content_group' => 'Telco', 'industry_all' => 'telco,banking' ), 'help article telco+banking: industry_all' );
	/* Test step 3: ?utm_campaign=grocery-search-dec, then a later page in the same session, then a new campaign without one. */
	$r = run_head( head_script( '', 'other' ), '?utm_campaign=grocery-search-dec' );
	eq( set_of( $r ), array( 'industry' => 'grocery', 'content_type' => 'other', 'content_group' => 'other' ), 'campaign landing: industry grocery' );
	eq( $r['store'], array( 'ph_ga4_cmp' => 'grocery' ), 'campaign kept for the session' );
	eq( uprops( $r ), array(), 'campaign never sets industry_interest' );
	$r = run_head( head_script( '', 'pricing' ), '', 'grocery' );
	eq( set_of( $r )['industry'], 'grocery', 'later page in the session: grocery' );
	eq( $r['cfg']['campaignIndustry'], 'grocery', 'key events get the campaign industry' );
	$r = run_head( head_script( '', 'blog', array( 'content' => array( 'qsr' ) ) ), '', 'grocery' );
	eq( set_of( $r )['industry'], 'qsr', 'page industry beats campaign' );
	$r = run_head( head_script( '', 'other' ), '?utm_campaign=brand-awareness', 'grocery' );
	eq( array( set_of( $r )['industry'], $r['store'] ), array( 'none', array() ), 'new campaign without industry clears it' );
	$r = run_head( head_script( '', 'other' ), '', '"><script>' );
	eq( set_of( $r )['industry'], 'none', 'junk stored value ignored' );
	$r = run_head( head_script( '', 'other' ), '', 'banana' );
	eq( set_of( $r )['industry'], 'none', 'stored value outside the nine ignored' );
	/* Test step 5: /industries/telco/ as before (plus content_group). */
	$r = run_head( head_script( 'telco', 'industry page', array( 'content' => array( 'banking' ) ) ) );
	eq( set_of( $r ), array( 'industry' => 'telco', 'content_type' => 'industry page', 'content_group' => 'Telco' ), 'telco page set' );
	eq( uprops( $r ), array( array( 'industry_interest' => 'telco' ) ), 'telco page: industry_interest at once, as before' );
	eq( false !== strpos( head_script( 'telco', 'industry page' ), 'ph_ga4_cmp' ), true, 'head carries the campaign reader' );

	/* Test step 4: ga4.js on the QSR post: 30 s visible -> industry_interest qsr + industry_content_engaged; telco page keeps industry_page_engaged. */
	$ga4  = file_get_contents( __DIR__ . '/../snippets/ph-ga4/ga4.js' );
	$sim  = ';var timers=[];globalThis.setInterval=function(f){timers.push(f);return timers.length};globalThis.clearInterval=function(){};'
		. 'globalThis.localStorage={getItem:function(){return null},setItem:function(){}};'
		. 'globalThis.document={visibilityState:"visible",documentElement:{scrollHeight:0,scrollTop:0},addEventListener:function(){}};'
		. 'globalThis.addEventListener=function(){};globalThis.innerHeight=0;dataLayer.length=0;'
		. 'eval(' . json_encode( $ga4 ) . ');for(var t=0;t<31;t++)timers.forEach(function(f){f()});';
	$r    = run_head( head_script( '', 'blog', array( 'content' => array( 'qsr' ) ) ), '', null, $sim );
	$evs  = array();
	foreach ( (array) $r['dl'] as $a ) {
		if ( 'event' === $a[0] ) {
			$evs[] = $a[1] . ':' . $a[2]['industry'];
		}
	}
	eq( uprops( $r ), array( array( 'industry_interest' => 'qsr' ) ), 'QSR post engaged: industry_interest qsr' );
	eq( $evs, array( 'industry_content_engaged:qsr' ), 'QSR post engaged: one non-key event' );
	$r   = run_head( head_script( 'telco', 'industry page' ), '', null, $sim );
	$evs = array();
	foreach ( (array) $r['dl'] as $a ) {
		if ( 'event' === $a[0] ) {
			$evs[] = $a[1] . ':' . $a[2]['industry'];
		}
	}
	eq( $evs, array( 'industry_page_engaged:telco' ), 'telco page engaged: industry_page_engaged as before' );
	$r   = run_head( head_script( '', 'other' ), '?utm_campaign=grocery-x', null, $sim );
	eq( uprops( $r ), array(), 'campaign landing engaged: no industry_interest' );
}
exit( $fail ? 1 : 0 );
