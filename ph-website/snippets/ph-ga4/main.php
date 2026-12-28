<?php
/**
 * PH GA4: industry audiences, key events and the GA4 client_id on every lead.
 *
 * The site has no Google Tag Manager. Site Kit prints the Google tag (GT-WPDXCSKF -> G-LBEF15GKVQ) at wp_head; PH Consent
 * prints the Consent Mode defaults at priority 1. This snippet adds, at priority 2 (so before Site Kit's `config`):
 *   gtag("set", {industry, content_type, content_group[, industry_all]})   every event on the page, page_view included
 *   gtag("set", "user_properties", {industry_interest})   on /industries/<slug>/ only: the last industry viewed
 * industry: the /industries/<slug>/ slug; else, on a blog post or help article, the first of its categories/tags (help:
 * categories, then ph_help_keywords) naming one of the nine industries (industry_all lists them all when there are
 * several); else the industry in this tab's utm_campaign (kept in sessionStorage for the session); else "none".
 * content_group (GA4's built-in): the industry's display name when the page itself has an industry, else content_type.
 * ga4.js (deferred) fires the key events: industry_page_engaged, product_tour_start, product_tour_complete,
 * demo_request (Calendly booked), private_offer_request (AWS private-offer link) and lead_created; and, on a blog post or
 * help article with an industry, after the same engaged rule, sets industry_interest and sends industry_content_engaged
 * (not a key event) to carry it.
 *
 * Lead forms: the ph-site/v1 lead routes (industry-lead, tour-lead, telco-model) read the visitor's GA4 client_id and
 * session_id from the _ga / _ga_LBEF15GKVQ cookies (the tour posts from a same-origin iframe, so cookies are the one source
 * every form shares), store them on the ph_lead post (ph_lead_ga_client_id, ph_lead_ga_session_id) and add them to the
 * console leadIngest body (gaClientId, gaSessionId, leadSource). The console's scheduled ACE job sends opportunity stage
 * changes to GA4 by Measurement Protocol keyed on that client_id. No consent, no _ga cookie, no client_id: nothing is
 * invented. Never in the browser: names, emails, company_name, the Measurement Protocol secret.
 */

namespace AngieSnippets\PhGa4___ID__;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VER          = '1.1.0';
const STREAM_SUFFIX = 'LBEF15GKVQ'; // G-LBEF15GKVQ: the session cookie is _ga_LBEF15GKVQ.
const LEAD_ROUTES  = array( '/ph-site/v1/industry-lead', '/ph-site/v1/tour-lead', '/ph-site/v1/telco-model' );
const INGEST_URL   = 'https://backlog-tracker-e4ed2.web.app/leadIngest/v1/submit';
const HELP_PT      = 'ph_help_article';  // PH Support Centre (10156) post type
const HELP_TAX     = 'ph_help_category'; // and its category taxonomy

/** Full pages only (same rule as PH Consent). */
function should_load() {
	if ( is_admin() || wp_doing_ajax() || is_feed() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) || isset( $_GET['format'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification
		return false;
	}
	return ! preg_match( '#/(llms\.txt|wp-json)(/|$)#', isset( $_SERVER['REQUEST_URI'] ) ? (string) $_SERVER['REQUEST_URI'] : '' );
}

/** The nine site industries: slug => display name (content_group). */
const INDUSTRIES = array(
	'banking'      => 'Banking',
	'convenience'  => 'Convenience',
	'fashion'      => 'Fashion',
	'grocery'      => 'Grocery',
	'hospitality'  => 'Hospitality',
	'pharmacy'     => 'Pharmacy',
	'qsr'          => 'QSR',
	'retail-media' => 'Retail Media',
	'telco'        => 'Telco',
);

/** Other exact names a category, tag, keyword or campaign token may use for an industry (normalised). Never substrings. */
const ALIASES = array(
	'quick-service-restaurants' => 'qsr',
	'quick-service-restaurant'  => 'qsr',
	'quick-service'             => 'qsr',
	'telecommunications'        => 'telco',
	'telecoms'                  => 'telco',
	'telecom'                   => 'telco',
	'pharmacies'                => 'pharmacy',
	'convenience-stores'        => 'convenience',
	'supermarkets'              => 'grocery',
	'retail-media-networks'     => 'retail-media',
	'retailmedia'               => 'retail-media',
);

/** Lowercase, entities decoded, every run of other characters one "-". Pure. */
function norm( $s ) {
	$s = strtolower( html_entity_decode( (string) $s, ENT_QUOTES, 'UTF-8' ) );
	return trim( (string) preg_replace( '/[^a-z0-9]+/', '-', str_replace( '&', '-', $s ) ), '-' );
}

/** The industry slug a term (slug or name) names exactly, or "". Pure. */
function industry_of_term( $term ) {
	$n = norm( $term );
	if ( '' === $n ) {
		return '';
	}
	if ( isset( INDUSTRIES[ $n ] ) ) {
		return $n;
	}
	foreach ( INDUSTRIES as $slug => $name ) {
		if ( norm( $name ) === $n ) {
			return $slug;
		}
	}
	return isset( ALIASES[ $n ] ) ? ALIASES[ $n ] : '';
}

/** Industries named by a list of terms (each a string, or array('slug'=>..,'name'=>..)), in the terms' order, once each. Pure. */
function industries_of_terms( array $terms ) {
	$out = array();
	foreach ( $terms as $t ) {
		$cands = is_array( $t ) ? array( isset( $t['slug'] ) ? $t['slug'] : '', isset( $t['name'] ) ? $t['name'] : '' ) : array( $t );
		foreach ( $cands as $c ) {
			$i = is_scalar( $c ) ? industry_of_term( $c ) : '';
			if ( '' !== $i ) {
				if ( ! in_array( $i, $out, true ) ) {
					$out[] = $i;
				}
				break;
			}
		}
	}
	return $out;
}

/** Campaign tokens: [normalised token, industry] for every slug and alias, longest first (retail-media before shorter ones). */
function campaign_tokens() {
	$t = array();
	foreach ( INDUSTRIES as $slug => $name ) {
		$t[ $slug ] = $slug;
	}
	foreach ( ALIASES as $a => $slug ) {
		$t[ $a ] = $slug;
	}
	$out = array();
	foreach ( $t as $tok => $slug ) {
		$out[] = array( $tok, $slug );
	}
	usort( $out, function ( $a, $b ) {
		return strlen( $b[0] ) - strlen( $a[0] );
	} );
	return $out;
}

/**
 * The industry in a campaign name (utm_campaign), or "": a slug or alias between "-" boundaries after normalising
 * ("grocery-search-dec", "PH_QSR_Brand", "retail media | Q1"). Earliest in the name wins. Pure; head_script's JS mirrors it.
 */
function industry_of_campaign( $campaign ) {
	$n = '-' . norm( $campaign ) . '-';
	$best = '';
	$pos  = PHP_INT_MAX;
	foreach ( campaign_tokens() as $tk ) {
		$p = strpos( $n, '-' . $tk[0] . '-' );
		if ( false !== $p && $p < $pos ) {
			$pos  = $p;
			$best = $tk[1];
		}
	}
	return $best;
}

/** The industry slug for a path, or "". Pure, so it is unit-tested. */
function industry_of( $path ) {
	return preg_match( '#^/industries/([a-z0-9-]{2,40})(?:/|$)#', (string) $path, $m ) ? $m[1] : '';
}

/** industry page | blog | help article | product tour | pricing | other. $ctx: is_post, is_blog_index, is_help. Pure. */
function content_type_of( $path, array $ctx = array() ) {
	$p = (string) $path;
	if ( preg_match( '#^/industries/[a-z0-9-]+/tour/?$#', $p ) ) {
		return 'product tour';
	}
	if ( '' !== industry_of( $p ) ) {
		return 'industry page';
	}
	if ( ! empty( $ctx['is_post'] ) || ! empty( $ctx['is_blog_index'] ) || preg_match( '#^/blog(/|$)#', $p ) ) {
		return 'blog';
	}
	if ( ! empty( $ctx['is_help'] ) ) {
		return 'help article';
	}
	if ( preg_match( '#(^|/)pricing(/|$)#', $p ) ) {
		return 'pricing';
	}
	return 'other';
}

function request_path() {
	$uri = isset( $_SERVER['REQUEST_URI'] ) ? (string) wp_unslash( $_SERVER['REQUEST_URI'] ) : '/';
	return (string) wp_parse_url( $uri, PHP_URL_PATH );
}

/** GA4's content_group: the industry's display name when the page has an industry, else the content type. Pure. */
function content_group_of( $industry, $content_type ) {
	return isset( INDUSTRIES[ $industry ] ) ? INDUSTRIES[ $industry ] : (string) $content_type;
}

/**
 * The head call: runs before Site Kit's gtag("config"), so the automatic page_view carries the parameters.
 * $industry is the path's industry (/industries/<slug>/: sets industry_interest at once, as before 1.1.0);
 * $opts['content'] lists the industries a blog post's or help article's terms name (first = industry, all = industry_all;
 * ga4.js sets industry_interest after an engaged view). A page with neither takes the session's campaign industry, in JS.
 */
function head_script( $industry, $content_type, array $opts = array() ) {
	$content = isset( $opts['content'] ) && is_array( $opts['content'] ) ? array_values( array_filter( $opts['content'], function ( $i ) {
		return isset( INDUSTRIES[ $i ] );
	} ) ) : array();
	$source = '';
	if ( '' !== $industry ) {
		$source = 'path';
	} elseif ( $content ) {
		$industry = $content[0];
		$source   = 'content';
	}
	$set = array(
		'industry'      => '' !== $industry ? $industry : 'none',
		'content_type'  => $content_type,
		'content_group' => content_group_of( $industry, $content_type ),
	);
	if ( 'content' === $source && count( $content ) > 1 ) {
		$set['industry_all'] = implode( ',', $content );
	}
	$cfg = array( 'industry' => $industry, 'contentType' => $content_type, 'industrySource' => $source );
	/* utm_campaign -> sessionStorage ph_ga4_cmp (a new utm_campaign replaces it); used only when the page has no industry. */
	$js = 'window.dataLayer=window.dataLayer||[];window.gtag=window.gtag||function(){dataLayer.push(arguments)};'
		. '(function(s,c,T){var k="ph_ga4_cmp",m="";try{var q=new URLSearchParams(location.search).get("utm_campaign");'
		. 'if(q!==null){var n="-"+q.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")+"-",p=1/0;'
		. 'for(var i=0;i<T.length;i++){var x=n.indexOf("-"+T[i][0]+"-");if(x>-1&&x<p){p=x;m=T[i][1]}}'
		. 'if(m)sessionStorage.setItem(k,m);else sessionStorage.removeItem(k)}else m=sessionStorage.getItem(k)||""}catch(e){}'
		. 'for(var j=0,v=0;j<T.length;j++)if(T[j][1]===m)v=1;if(!v)m="";c.campaignIndustry=m;if(s.industry==="none"&&m)s.industry=m;'
		. 'gtag("set",s);window.PH_GA4=c})(' . wp_json_encode( $set ) . ',' . wp_json_encode( $cfg ) . ',' . wp_json_encode( campaign_tokens() ) . ');';
	if ( 'path' === $source ) {
		$js .= 'gtag("set","user_properties",' . wp_json_encode( array( 'industry_interest' => $industry ) ) . ');';
	}
	return '<script id="ph-ga4-set">' . $js . '</script>';
}

/** Category/tag (post) or help category/keyword (help article) terms of the current singular page, in order. */
function page_terms() {
	$out = array();
	if ( is_singular( 'post' ) ) {
		$id = get_queried_object_id();
		foreach ( array( 'category', 'post_tag' ) as $tax ) {
			$terms = get_the_terms( $id, $tax );
			foreach ( is_array( $terms ) ? $terms : array() as $t ) {
				$out[] = array( 'slug' => $t->slug, 'name' => $t->name );
			}
		}
	} elseif ( is_singular( HELP_PT ) ) {
		$id    = get_queried_object_id();
		$terms = get_the_terms( $id, HELP_TAX );
		foreach ( is_array( $terms ) ? $terms : array() as $t ) {
			$out[] = array( 'slug' => $t->slug, 'name' => $t->name );
		}
		$kw = get_post_meta( $id, 'ph_help_keywords', true );
		foreach ( is_array( $kw ) ? $kw : explode( ',', (string) $kw ) as $k ) {
			if ( is_scalar( $k ) && '' !== trim( (string) $k ) ) {
				$out[] = trim( (string) $k );
			}
		}
	}
	return $out;
}

add_action( 'wp_head', function () {
	if ( ! should_load() ) {
		return;
	}
	$path = request_path();
	$ct   = content_type_of( $path, array( 'is_post' => is_singular( 'post' ), 'is_blog_index' => is_home(), 'is_help' => is_singular( HELP_PT ) ) );
	echo head_script( industry_of( $path ), $ct, array( 'content' => industries_of_terms( page_terms() ) ) ); // phpcs:ignore WordPress.Security.EscapeOutput
}, 2 );

add_action( 'wp_enqueue_scripts', function () {
	if ( should_load() ) {
		wp_enqueue_script( 'ph-ga4-__ID__', angie_cs_get_snippet_asset_url( __FILE__, 'ga4.js' ), array(), VER, array( 'in_footer' => true, 'strategy' => 'defer' ) );
	}
} );

/* ---------- client_id on leads ---------- */

/**
 * GA4 ids from the cookies. _ga = GA1.1.<random>.<timestamp> -> client_id "<random>.<timestamp>".
 * _ga_<stream> = GS1.1.<session_id>.<n>... or GS2.1.s<session_id>$o<n>... -> session_id. Pure.
 */
function ga_ids( array $cookies ) {
	$out = array( 'client_id' => '', 'session_id' => '' );
	$ga  = isset( $cookies['_ga'] ) ? (string) $cookies['_ga'] : '';
	if ( preg_match( '/^GA\d\.\d+\.(\d{1,20}\.\d{9,11})$/', $ga, $m ) ) {
		$out['client_id'] = $m[1];
	}
	$gs = isset( $cookies[ '_ga_' . STREAM_SUFFIX ] ) ? (string) $cookies[ '_ga_' . STREAM_SUFFIX ] : '';
	if ( preg_match( '/^GS1\.\d+\.(\d{9,11})\./', $gs, $m ) || preg_match( '/^GS2\.\d+\.s(\d{9,11})\b/', $gs, $m ) ) {
		$out['session_id'] = $m[1];
	}
	return $out;
}

/** Source label for GA4's lead_source, from the ph_lead_captured payload. Pure. */
function lead_source_of( array $lead ) {
	$s = isset( $lead['source'] ) && is_scalar( $lead['source'] ) ? (string) $lead['source'] : '';
	return '' !== $s ? substr( sanitize_key( $s ), 0, 60 ) : 'website';
}

/** Ids for the lead request being handled (set only on the three lead routes). */
function current_ids( $set = null ) {
	static $ids = null;
	if ( null !== $set ) {
		$ids = $set;
	}
	return $ids;
}

add_filter( 'rest_request_before_callbacks', function ( $response, $handler, $request ) {
	if ( $request instanceof \WP_REST_Request && in_array( $request->get_route(), LEAD_ROUTES, true ) ) {
		current_ids( ga_ids( $_COOKIE ) ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput -- regex-validated in ga_ids().
	}
	return $response;
}, 10, 3 );

/** Before leads.php forwards it (priority 20): keep the ids on the ph_lead. */
add_action( 'ph_lead_captured', function ( $lead ) {
	$ids = current_ids();
	if ( ! is_array( $lead ) || ! $ids || empty( $lead['post_id'] ) ) {
		return;
	}
	if ( '' !== $ids['client_id'] ) {
		update_post_meta( (int) $lead['post_id'], 'ph_lead_ga_client_id', $ids['client_id'] );
	}
	if ( '' !== $ids['session_id'] ) {
		update_post_meta( (int) $lead['post_id'], 'ph_lead_ga_session_id', $ids['session_id'] );
	}
	update_post_meta( (int) $lead['post_id'], 'ph_lead_ga_source', lead_source_of( $lead ) );
	current_ids( array_merge( $ids, array( 'lead_source' => lead_source_of( $lead ) ) ) );
}, 5 );

/** Adds gaClientId / gaSessionId / leadSource to the console ingest body leads.php sends. Pure on its inputs. */
function add_ids_to_body( $body, array $ids ) {
	$j = json_decode( (string) $body, true );
	if ( ! is_array( $j ) ) {
		return $body;
	}
	if ( ! empty( $ids['client_id'] ) ) {
		$j['gaClientId'] = $ids['client_id'];
	}
	if ( ! empty( $ids['session_id'] ) ) {
		$j['gaSessionId'] = $ids['session_id'];
	}
	if ( ! empty( $ids['lead_source'] ) ) {
		$j['leadSource'] = $ids['lead_source'];
	}
	return wp_json_encode( $j );
}

add_filter( 'http_request_args', function ( $args, $url ) {
	$ids = current_ids();
	if ( INGEST_URL !== $url || ! $ids || empty( $args['body'] ) || ! is_string( $args['body'] ) ) {
		return $args;
	}
	$args['body'] = add_ids_to_body( $args['body'], $ids );
	return $args;
}, 10, 2 );
