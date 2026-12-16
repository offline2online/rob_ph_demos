<?php
/**
 * PH Agent Endpoint: feature Q&A blocks. Pure helpers (no WordPress calls), so tests run offline.
 * One block per live feature page: visible HTML, FAQPage JSON-LD and markdown all come from the
 * same data (faq-data.php), so what a crawler reads is exactly what a visitor sees.
 */
namespace AngieSnippets\PhAgentEndpoint___ID__;

if ( ! defined( 'ABSPATH' ) && ! defined( 'PH_AE_TESTS' ) ) {
	return;
}
if ( ! defined( 'PH_AE_SITE' ) ) {
	define( 'PH_AE_SITE', 'https://personalisationhub.com' );
}

/** page id => [heading, questions]. */
function faq_pages() {
	static $d = null;
	if ( null === $d ) {
		$d = require __DIR__ . '/faq-data.php';
	}
	return is_array( $d ) ? $d : array();
}

/**
 * True when the page moved its FAQ to the question bank's loop (PH Industry Enhancements faq-entries.php, ticket he4yefXIPcFldnVaUng7):
 * an Elementor Loop Grid of its ph_faq entries, which print the page's one FAQPage too. False when that snippet is not loaded (tests).
 */
function faq_moved( $id ) {
	$f = '\\AngieSnippets\\PhIndustryEnhancements_10063\\faq_moved';
	return function_exists( $f ) && $f( (int) $id );
}

/** The block for one page id, or null (also once the page moved: no block, no FAQPage, no styles from here). */
function faq_for( $id ) {
	if ( faq_moved( $id ) ) {
		return null;
	}
	$all = faq_pages();
	return isset( $all[ (int) $id ] ) ? $all[ (int) $id ] : null;
}

function faq_page_url( $id ) {
	$list = allow_list();
	return isset( $list[ (int) $id ] ) ? PH_AE_SITE . $list[ (int) $id ][0] : '';
}

/** Plain-text answer used in JSON-LD: direct answer, detail, then the Help Centre links. */
function faq_answer_text( array $q ) {
	$t = $q['a'] . ' ' . $q['d'];
	if ( ! empty( $q['links'] ) ) {
		$parts = array();
		foreach ( $q['links'] as $l ) {
			$parts[] = $l[0] . ' (' . PH_AE_SITE . $l[1] . ')';
		}
		$t .= ' Help Centre: ' . implode( '; ', $parts ) . '.';
	}
	return $t;
}

/** FAQPage JSON-LD graph for a page, or null when it has no block. */
function faq_graph( $id ) {
	$f   = faq_for( $id );
	$url = faq_page_url( $id );
	if ( ! $f || '' === $url ) {
		return null;
	}
	$items = array();
	foreach ( $f['questions'] as $q ) {
		$items[] = array(
			'@type'          => 'Question',
			'name'           => $q['q'],
			'acceptedAnswer' => array(
				'@type' => 'Answer',
				'text'  => faq_answer_text( $q ),
			),
		);
	}
	return array(
		'@context'         => 'https://schema.org',
		'@type'            => 'FAQPage',
		'@id'              => $url . '#faq',
		'url'              => $url,
		'inLanguage'       => 'en',
		'isPartOf'         => array( '@id' => $url . '#webpage' ),
		'about'            => array( '@id' => PH_AE_SITE . '/#software' ),
		'mainEntityOfPage' => array( '@id' => $url . '#webpage' ),
		'mainEntity'       => $items,
	);
}

function faq_esc( $s ) {
	return htmlspecialchars( (string) $s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8' );
}

/**
 * Scoped stylesheet for the block, printed once in wp_head on pages that have one (never inside
 * the block, so the markdown twin stays clean). Overrides the theme's raw h2/h3/link styles.
 */
function faq_css() {
	return '.ph-faq{max-width:1140px;margin:64px auto;padding:0 24px;box-sizing:border-box;color:inherit}'
		. '.ph-faq .ph-faq-h{font-size:clamp(28px,3.2vw,40px);font-weight:700;line-height:1.2;letter-spacing:-.01em;text-transform:none;margin:0 0 32px}'
		. '.ph-faq .ph-faq-item{margin:0 0 32px;padding:0 0 32px;border-bottom:1px solid rgba(0,0,0,.1)}'
		. '.ph-faq .ph-faq-item:last-child{margin-bottom:0;padding-bottom:0;border-bottom:0}'
		. '.ph-faq .ph-faq-q{font-size:21px;font-weight:600;line-height:1.3;text-transform:none;margin:0 0 12px}'
		. '.ph-faq .ph-faq-item p{font-size:16px;line-height:1.6;margin:0 0 12px;text-transform:none}'
		. '.ph-faq .ph-faq-item p:last-child{margin-bottom:0}'
		. '.ph-faq .ph-faq-a{font-weight:600}'
		. '.ph-faq a{color:#169BC2;text-decoration:none}'
		. '.ph-faq a:hover,.ph-faq a:focus{color:#0F7A9A;text-decoration:underline}'
		. '@media (max-width:767px){.ph-faq{margin:40px auto;padding:0 16px}.ph-faq .ph-faq-h{margin-bottom:24px}.ph-faq .ph-faq-q{font-size:19px}.ph-faq .ph-faq-item{margin-bottom:24px;padding-bottom:24px}}';
}

/** The visible block. Inherits the site's fonts and colours; nothing is fixed-position. */
function faq_html( $id ) {
	$f = faq_for( $id );
	if ( ! $f ) {
		return '';
	}
	$h  = '<section class="ph-faq" id="questions" aria-labelledby="ph-faq-h">';
	$h .= '<h2 class="ph-faq-h" id="ph-faq-h">' . faq_esc( $f['heading'] ) . '</h2>';
	foreach ( $f['questions'] as $q ) {
		$h .= '<div class="ph-faq-item"><h3 class="ph-faq-q">' . faq_esc( $q['q'] ) . '</h3>';
		$h .= '<p class="ph-faq-a"><strong>' . faq_esc( $q['a'] ) . '</strong></p>';
		$h .= '<p>' . faq_esc( $q['d'] ) . '</p>';
		if ( ! empty( $q['links'] ) ) {
			$a = array();
			foreach ( $q['links'] as $l ) {
				$a[] = '<a href="' . faq_esc( PH_AE_SITE . $l[1] ) . '">' . faq_esc( $l[0] ) . '</a>';
			}
			$h .= '<p>Help Centre: ' . implode( ', ', $a ) . '</p>';
		}
		$h .= '</div>';
	}
	return $h . '</section>';
}
