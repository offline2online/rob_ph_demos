<?php
/**
 * Simple business models: lead gate and download, one pair of routes for every industry in simple_specs() (simple-model.php).
 * The basic calculator is open; the workbook is released only after a lead (name, company, work email, consent) is captured.
 * The lead is stored as a private ph_lead post and handed to RevOps through the `ph_lead_captured` action, one lead per person
 * (an existing lead gets an activity row). No names or emails go to the dataLayer.
 *
 *   POST ph-site/v1/industry-model            { industry, inputs, name, company, email, consent, test, page } -> { ok, download }
 *   GET  ph-site/v1/industry-model/download   ?industry=…&<inputs>&exp=…&sig=…  (HMAC-signed with the industry, 24 hours)
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

require_once __DIR__ . '/simple-model.php';

function simple_sign( $key, $payload, $exp ) {
	return hash_hmac( 'sha256', 'model|' . $key . '|' . $exp . '|' . wp_json_encode( $payload ), wp_salt( 'auth' ) );
}

function simple_throttled() {
	$ip  = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : '';
	$key = 'ph_model_rl_' . md5( $ip );
	$n   = (int) get_transient( $key );
	if ( $n >= 6 ) {
		return true;
	}
	set_transient( $key, $n + 1, HOUR_IN_SECONDS );
	return false;
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'ph-site/v1', '/industry-model', array(
		'methods'             => 'POST',
		'permission_callback' => '__return_true',
		'callback'            => function ( \WP_REST_Request $req ) {
			$b = $req->get_json_params();
			$b = is_array( $b ) ? $b : array();
			if ( ! empty( $b['website'] ) ) { // honeypot: pretend success.
				return new \WP_REST_Response( array( 'ok' => true ), 200 );
			}
			if ( simple_throttled() ) {
				return new \WP_REST_Response( array( 'error' => 'Too many requests. Try again later.' ), 429 );
			}
			$key = isset( $b['industry'] ) && is_string( $b['industry'] ) ? $b['industry'] : '';
			$sp  = simple_spec( $key );
			if ( null === $sp ) {
				return new \WP_REST_Response( array( 'error' => 'Unknown industry.', 'field' => 'industry' ), 400 );
			}
			$lead = array();
			foreach ( array( 'name', 'company' ) as $k ) {
				$lead[ $k ] = isset( $b[ $k ] ) && is_string( $b[ $k ] ) ? trim( sanitize_text_field( $b[ $k ] ) ) : '';
				if ( '' === $lead[ $k ] || strlen( $lead[ $k ] ) > 120 ) {
					return new \WP_REST_Response( array( 'error' => 'Please complete every field.', 'field' => $k ), 400 );
				}
			}
			$lead['email'] = isset( $b['email'] ) && is_string( $b['email'] ) ? sanitize_email( $b['email'] ) : '';
			if ( ! is_email( $lead['email'] ) ) {
				return new \WP_REST_Response( array( 'error' => 'Please enter a valid email address.', 'field' => 'email' ), 400 );
			}
			if ( empty( $b['consent'] ) ) {
				return new \WP_REST_Response( array( 'error' => 'Please tick the box to continue.', 'field' => 'consent' ), 400 );
			}
			$test   = ! empty( $b['test'] ) && in_array( strtolower( (string) $b['test'] ), array( '1', 'true', 'yes', 'on' ), true );
			$vals   = simple_clean( $key, isset( $b['inputs'] ) ? $b['inputs'] : array() );
			$calc   = simple_calc( $key, $vals );
			$label  = $sp['name'] . ' business model download';
			$source = $key . '-business-model';
			$id     = lead_find_existing( $lead['email'], $test );
			if ( $id ) { // already a lead (for instance from the product tour): record this download as activity, not a second lead.
				lead_add_activity( $id, $label );
			} else {
				$id = wp_insert_post( array( 'post_type' => 'ph_lead', 'post_status' => 'private', 'post_title' => $lead['company'] . ' / ' . $lead['name'] ) );
			}
			if ( $id && ! is_wp_error( $id ) ) {
				if ( ! get_post_meta( $id, 'ph_lead_source', true ) ) {
					foreach ( $lead as $k => $v ) {
						update_post_meta( $id, 'ph_lead_' . $k, $v );
					}
					update_post_meta( $id, 'ph_lead_source', $source );
					update_post_meta( $id, 'ph_lead_industry', $key );
					if ( $test ) {
						update_post_meta( $id, 'ph_lead_test', '1' );
					}
					update_post_meta( $id, 'ph_lead_source_label', $label );
					update_post_meta( $id, 'ph_lead_consent', 1 );
					lead_add_activity( $id, $label );
				}
				update_post_meta( $id, 'ph_lead_inputs', wp_json_encode( $vals ) );
				update_post_meta( $id, 'ph_lead_estimate', round( $calc['total3'] ) );
			}
			do_action( 'ph_lead_captured', array_merge( $lead, array( 'source' => $source, 'source_label' => $label, 'consent' => true, 'industry' => $key, 'inputs' => $vals, 'estimate_3yr' => round( $calc['total3'] ), 'test' => $test, 'page' => isset( $b['page'] ) && is_string( $b['page'] ) ? esc_url_raw( $b['page'] ) : '', 'post_id' => (int) $id ) ) );
			if ( ! $test ) {
				wp_mail( get_option( 'admin_email' ), 'New ' . $sp['name'] . ' business model lead: ' . $lead['company'], "Name: {$lead['name']}\nCompany: {$lead['company']}\nEmail: {$lead['email']}\n3-year estimate: " . round( $calc['total3'] ) . "\nInputs: " . wp_json_encode( $vals ) );
			}
			$exp = time() + DAY_IN_SECONDS;
			$url = add_query_arg( array_merge( $vals, array( 'industry' => $key, 'exp' => $exp, 'sig' => simple_sign( $key, $vals, $exp ) ) ), rest_url( 'ph-site/v1/industry-model/download' ) );
			return new \WP_REST_Response( array( 'ok' => true, 'download' => $url ), 200 );
		},
	) );
	register_rest_route( 'ph-site/v1', '/industry-model/download', array(
		'methods'             => 'GET',
		'permission_callback' => '__return_true',
		'callback'            => function ( \WP_REST_Request $req ) {
			$key = (string) $req->get_param( 'industry' );
			$exp = (int) $req->get_param( 'exp' );
			$sig = (string) $req->get_param( 'sig' );
			if ( null === simple_spec( $key ) ) {
				return new \WP_REST_Response( array( 'error' => 'This download link has expired. Please request the model again.' ), 403 );
			}
			$vals = simple_clean( $key, $req->get_query_params() );
			if ( $exp < time() || ! hash_equals( simple_sign( $key, $vals, $exp ), $sig ) ) {
				return new \WP_REST_Response( array( 'error' => 'This download link has expired. Please request the model again.' ), 403 );
			}
			$bytes = simple_xlsx( $key, $vals );
			if ( '' === $bytes ) {
				return new \WP_REST_Response( array( 'error' => 'The model could not be generated.' ), 500 );
			}
			nocache_headers();
			header( 'Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' );
			header( 'Content-Disposition: attachment; filename="' . simple_filename( $key ) . '"' );
			header( 'Content-Length: ' . strlen( $bytes ) );
			echo $bytes; // phpcs:ignore WordPress.Security.EscapeOutput -- binary file.
			exit;
		},
	) );
} );
