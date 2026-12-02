<?php
/**
 * Per-industry release switch (Dec 2026). The business model download and the guided walkthrough that were added to the industry
 * pages which lacked one are deployed hidden, reviewed on the live page, and published one industry at a time.
 *
 * - RELEASE_PENDING : industry page key => the features awaiting sign-off there ('model' = the gated .xlsx download beneath the
 *                     calculator, 'tour' = the walkthrough band). enhance.js holds the same map (PENDING); tests/releases.test.php
 *                     keeps the two equal. An industry that is not listed is unaffected.
 * - Review          : open the industry page with ?ph_review=1. The pending features show there, marked "Review preview", and
 *                     every lead sent from that tab is a test lead (as with ?ph_test=1). Nothing is listed for agents or search.
 * - Publish         : Settings → General → "PH industry releases": tick the industry and Save changes. Stored in the option
 *                     `ph_ind_released` (a list of page keys). The page checks GET ph-site/v1/industry-releases (never cached), so
 *                     a tick takes effect on the next page view even while the page's HTML is still in the edge cache.
 *                     Untick to take it back. Filter: `ph_industry_releases`.
 * - Fails closed    : with no option, an unreadable option or a failed request, a pending feature stays hidden.
 *
 * Once every industry is published this file, the PENDING map in enhance.js and the option can be removed.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) && ! defined( 'PH_TELCO_MODEL_TEST' ) ) {
	exit;
}

const RELEASE_OPTION  = 'ph_ind_released';
const RELEASE_PENDING = array(
	'convenience'  => array( 'model' ),
	'retail-media' => array( 'model' ),
	'hospitality'  => array( 'tour' ),
	'grocery'      => array( 'model', 'tour' ),
	'fashion'      => array( 'model', 'tour' ),
	'qsr'          => array( 'model', 'tour' ),
	'banking'      => array( 'model', 'tour' ),
);
const RELEASE_NAMES = array(
	'convenience'  => 'Fuel & Convenience',
	'retail-media' => 'Retail Media',
	'hospitality'  => 'Pubs & Hospitality',
	'grocery'      => 'Grocery & Supermarkets',
	'fashion'      => 'Fashion & Department Stores',
	'qsr'          => 'Quick Service Restaurants',
	'banking'      => 'Banking',
);
const RELEASE_FEATURES = array( 'model' => 'business model download', 'tour' => 'guided walkthrough' );

/** A stored or submitted value as a clean list of pending industry keys, in RELEASE_PENDING order. */
function release_clean( $v ) {
	$v = is_array( $v ) ? $v : array();
	return array_values( array_filter( array_keys( RELEASE_PENDING ), function ( $k ) use ( $v ) {
		return in_array( $k, $v, true );
	} ) );
}

/** The industries published so far. */
function release_list() {
	$v = function_exists( 'get_option' ) ? get_option( RELEASE_OPTION, array() ) : array();
	if ( function_exists( 'apply_filters' ) ) {
		$v = apply_filters( 'ph_industry_releases', $v );
	}
	return release_clean( $v );
}

/** Is $feature ('model' | 'tour') public on industry page $key? True for anything that was never pending. */
function release_live( $key, $feature ) {
	if ( ! isset( RELEASE_PENDING[ $key ] ) || ! in_array( $feature, RELEASE_PENDING[ $key ], true ) ) {
		return true;
	}
	return in_array( $key, release_list(), true );
}

/** What enhance.js needs on an industry page: null when nothing is pending there. */
function release_page_config( $key ) {
	if ( ! isset( RELEASE_PENDING[ $key ] ) ) {
		return null;
	}
	return array( 'pending' => RELEASE_PENDING[ $key ], 'released' => in_array( $key, release_list(), true ) );
}

if ( function_exists( 'add_action' ) ) {
	add_action( 'wp_enqueue_scripts', function () {
		$cfg = release_page_config( page_key() );
		if ( null !== $cfg ) {
			wp_add_inline_script( 'ph-ind-enhance-10063', 'window.PH_IND_RELEASE = ' . wp_json_encode( $cfg ) . ';', 'before' );
		}
	}, 11 );

	add_action( 'rest_api_init', function () {
		register_rest_route( 'ph-site/v1', '/industry-releases', array(
			'methods'             => 'GET',
			'permission_callback' => '__return_true',
			'callback'            => function () {
				$res = new \WP_REST_Response( array( 'released' => release_list() ), 200 );
				$res->header( 'Cache-Control', 'no-store, max-age=0' );
				return $res;
			},
		) );
	} );

	add_action( 'admin_init', function () {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		register_setting( 'general', RELEASE_OPTION, array( 'type' => 'array', 'sanitize_callback' => __NAMESPACE__ . '\\release_clean', 'default' => array(), 'show_in_rest' => false ) );
		add_settings_field( RELEASE_OPTION, 'PH industry releases', function () {
			$live = release_list();
			echo '<fieldset><input type="hidden" name="' . esc_attr( RELEASE_OPTION ) . '[]" value="" />';
			foreach ( RELEASE_PENDING as $key => $features ) {
				$what = implode( ' and ', array_map( function ( $f ) {
					return RELEASE_FEATURES[ $f ];
				}, $features ) );
				$url  = add_query_arg( 'ph_review', '1', home_url( '/industries/' . $key . '/' ) );
				echo '<label style="display:block;margin:0 0 6px"><input type="checkbox" name="' . esc_attr( RELEASE_OPTION ) . '[]" value="' . esc_attr( $key ) . '"' . checked( in_array( $key, $live, true ), true, false ) . ' /> '
					. '<strong>' . esc_html( RELEASE_NAMES[ $key ] ) . '</strong>: ' . esc_html( $what ) . ' (<a href="' . esc_url( $url ) . '" target="_blank" rel="noopener">review</a>)</label>';
			}
			echo '<p class="description">Tick an industry and save to publish what was added to its page. Unticked, it shows only on the review link. Leads sent from a review link are test leads.</p></fieldset>';
		}, 'general' );
	} );
}
