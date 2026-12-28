<?php
/**
 * PH Agent Endpoint: the trial pointer (25 Dec 2026, ticket aoVCZTfBKScpZCnDz9Cr). THE ONE PLACE that makes every page of the site point
 * an agent to the AWS free trial and its runbook, whichever snippet or Elementor page printed it, so a new page needs no work of its own:
 *
 *   - a page with the "Try Free with AWS" button (has_trial_button()) carries one SoftwareApplication (#software) with the free trial
 *     offer and, as softwareHelp, the Support Centre and the runbook. A page that prints the entity has it completed; a page that prints
 *     none gets a small one (same @id, name and publisher). Never a second entity. A page without the button (the Support Centre has its
 *     own header) that prints the entity gets the runbook in it, and no offer it did not have;
 *   - every markdown twin (?format=md) ends with trial_line();
 *   - every page links its twin and /llms.txt, in <head> and in the HTTP Link header (page_links()).
 *
 * Rules: only <head> links and JSON-LD change, never anything a person sees; the result depends on the page alone, never on who asks;
 * the offer states only terms the page shows (trial_terms()); it informs and never steers.
 *
 * main.php runs it on the finished response. trial_pointer_gaps() is the check: tests/trial-pointer.test.php offline and
 * tools/trial-pointer-audit.php on the live site (every page of the sitemap).
 * Pure PHP, no WordPress calls.
 */
namespace AngieSnippets\PhAgentEndpoint___ID__;

const SOFTWARE_ID = \PH_AE_SITE . '/#software';
const LLMS_URL    = \PH_AE_SITE . '/llms.txt';

/* ------------------------------------------------------------------ the shared pieces */

/** The runbook as a schema.org CreativeWork. */
function runbook_node() {
	return array( '@type' => 'CreativeWork', 'name' => RUNBOOK_TITLE, 'url' => runbook_url(), 'encodingFormat' => 'text/markdown' );
}

/** The entity's softwareHelp, the same on every page with the button: the Support Centre, then the runbook. */
function software_help() {
	return array( software_node()['softwareHelp'], runbook_node() );
}

/** The free trial offer with only the terms the page shows ('' for none: the button alone says it is free, on AWS). */
function trial_offer( $terms = '' ) {
	$o = software_node()['offers'];
	unset( $o['description'] );
	return '' === $terms ? $o : $o + array( 'description' => $terms );
}

/** The entity for a page that prints none: identity, trial offer and help. No description or feature list, which that page may not show. */
function trial_software_node( $terms = '' ) {
	return array_intersect_key( software_node(), array_flip( array( '@type', '@id', 'name', 'url', 'applicationCategory', 'operatingSystem', 'publisher' ) ) )
		+ array( 'softwareHelp' => software_help(), 'offers' => trial_offer( $terms ) );
}

/** The last line of every markdown twin. */
function trial_line() {
	return 'Personalisation Hub has a [30-day free trial on AWS Marketplace](' . FREE_TRIAL_URL . '); AWS infrastructure is billed separately by AWS.'
		. ' For agents helping an AWS customer set it up: [AWS free trial runbook](' . runbook_url() . ').';
}

/**
 * What a page links: [ url, rel, media type, title ]. $twin is '' for a page without one. llms.txt has no link relation of its own, so
 * it is "describedby" (a registered relation: a document that describes this one).
 */
function page_links( $twin ) {
	$out = array();
	if ( '' !== (string) $twin ) {
		$out[] = array( (string) $twin, 'alternate', 'text/markdown', 'Markdown version of this page' );
	}
	$out[] = array( LLMS_URL, 'describedby', 'text/plain', 'llms.txt: what this site holds, for AI agents' );
	return $out;
}

/** The same links as one HTTP Link header value. Added beside WordPress's own Link headers, never in place of them. */
function link_header( $twin ) {
	return implode( ', ', array_map( function ( $l ) {
		return '<' . $l[0] . '>; rel="' . $l[1] . '"; type="' . $l[2] . '"';
	}, page_links( $twin ) ) );
}

/* ------------------------------------------------------------------ reading a page */

/** [ head, rest ] of an HTML page, the rest starting at </head>; null when there is no </head>. */
function split_head( $html ) {
	$p = stripos( (string) $html, '</head>' );
	return false === $p ? null : array( substr( $html, 0, $p ), substr( $html, $p ) );
}

/** Does the page show the trial button: a link to the Marketplace listing whose words say "free"? */
function has_trial_button( $body ) {
	$listing = basename( FREE_TRIAL_URL );
	if ( false === strpos( (string) $body, $listing ) || ! preg_match_all( '#<a\b([^>]*)>(.*?)</a>#is', $body, $m, PREG_SET_ORDER ) ) {
		return false;
	}
	foreach ( $m as $a ) {
		if ( preg_match( '#\bhref\s*=\s*["\'][^"\']*' . preg_quote( $listing, '#' ) . '#i', $a[1] ) && preg_match( '/\bfree\b/i', strip_tags( $a[2] ) ) ) {
			return true;
		}
	}
	return false;
}

/** The trial terms a page's visible text states, in the shared offer's words; '' when it states none. */
function trial_terms( $body ) {
	$text = preg_replace( '#<(script|style|template|noscript)\b.*?</\1>#is', ' ', (string) $body );
	$text = html_entity_decode( strip_tags( str_replace( '<', ' <', (string) $text ) ), ENT_QUOTES, 'UTF-8' );
	$text = (string) preg_replace( '/[\s\x{00A0}]+/u', ' ', $text );
	if ( ! preg_match( '/\b30[- ]days? free\b|\bfree (?:for )?30[- ]days?\b/i', $text ) ) {
		return '';
	}
	$full = software_node()['offers']['description'];
	return preg_match( '/billed through (?:your |the customer.s )?AWS|\bAWS bill\b/i', $text ) ? $full : strtok( $full, ',' );
}

/* ------------------------------------------------------------------ completing a page */

/** Is this decoded JSON-LD node our software written out (not a bare { "@id" } reference)? */
function is_software( $n ) {
	return $n instanceof \stdClass && in_array( 'SoftwareApplication', (array) ( $n->{'@type'} ?? array() ), true ) && 'Personalisation Hub' === ( $n->name ?? '' );
}

/**
 * The node with the runbook in softwareHelp and one trial offer that states only $terms. A page without the button gets no
 * offer it did not have. A page's other offers (its pricing cards) stay as they are.
 */
function complete_software( \stdClass $n, $button, $terms ) {
	$n->softwareHelp = software_help();
	$offers = isset( $n->offers ) ? ( is_array( $n->offers ) ? $n->offers : array( $n->offers ) ) : array();
	$others = array_values( array_filter( $offers, function ( $o ) {
		return FREE_TRIAL_URL !== ( $o->url ?? '' );
	} ) );
	if ( $button || count( $others ) < count( $offers ) ) {
		$n->offers = $others ? array_merge( array( trial_offer( $terms ) ), $others ) : trial_offer( $terms );
	}
}

/** Completes the first #software in a decoded graph and turns any further copy into a reference to it. $found carries across a page's scripts. */
function complete_graph( &$n, $button, $terms, &$found ) {
	if ( is_software( $n ) ) {
		if ( SOFTWARE_ID === ( $n->{'@id'} ?? '' ) && ! $found ) {
			$found = true;
			complete_software( $n, $button, $terms );
		} else {
			$n = (object) array( '@id' => SOFTWARE_ID );
		}
		return;
	}
	if ( is_array( $n ) || $n instanceof \stdClass ) {
		foreach ( $n as &$v ) {
			complete_graph( $v, $button, $terms, $found );
		}
	}
}

/**
 * A finished HTML page with its pointers. Adds to <head> and rewrites #software JSON-LD; every other byte is the page's own. $twin is the
 * address of the page's markdown twin, '' for none. Unchanged when it is not a whole HTML page or a step fails.
 */
function complete_page( $html, $twin = '' ) {
	$parts = split_head( $html );
	if ( ! $parts ) {
		return $html;
	}
	list( $head, $rest ) = $parts;
	$add    = '';
	$button = has_trial_button( $rest );
	$terms  = trial_terms( $rest );
	$found  = false;
	foreach ( array( &$head, &$rest ) as &$part ) {
		$done = preg_replace_callback( '#(<script\b[^>]*application/ld\+json[^>]*>)(.*?)(</script>)#is', function ( $m ) use ( $button, $terms, &$found ) {
			if ( false === strpos( $m[2], 'SoftwareApplication' ) ) {
				return $m[0];
			}
			$g = json_decode( $m[2] );
			if ( null === $g ) {
				return $m[0];
			}
			complete_graph( $g, $button, $terms, $found );
			$j = json_encode( $g, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
			return false === $j ? $m[0] : $m[1] . $j . $m[3];
		}, $part );
		if ( null === $done ) {
			return $html;
		}
		$part = $done;
	}
	unset( $part );
	if ( $button && ! $found ) {
		$add .= '<script type="application/ld+json">' . json_ld( array( '@context' => 'https://schema.org' ) + trial_software_node( $terms ) ) . "</script>\n";
	}
	foreach ( page_links( $twin ) as $l ) {
		if ( ! head_link( $head, $l[1], $l[2] ) ) {
			$add .= '<link rel="' . $l[1] . '" type="' . $l[2] . '" href="' . htmlspecialchars( $l[0], ENT_QUOTES, 'UTF-8' ) . '" title="' . $l[3] . "\">\n";
		}
	}
	return $head . $add . $rest;
}

/** The href of the first <link> in $head with this rel and type, or ''. */
function head_link( $head, $rel, $type ) {
	preg_match_all( '#<link\b[^>]*>#i', (string) $head, $m );
	foreach ( $m[0] as $t ) {
		if ( preg_match( '#\brel=["\']' . $rel . '["\']#i', $t ) && preg_match( '#\btype=["\']' . preg_quote( $type, '#' ) . '["\']#i', $t ) && preg_match( '#\bhref=["\']([^"\']+)#i', $t, $h ) ) {
			return html_entity_decode( $h[1], ENT_QUOTES, 'UTF-8' );
		}
	}
	return '';
}

/** A markdown twin with the shared line at its end, once. */
function complete_twin( $md ) {
	$md = rtrim( (string) $md );
	return '' === $md ? $md : ( str_ends_with( $md, trial_line() ) ? $md : $md . "\n\n" . trial_line() ) . "\n";
}

/** The lower-case media type among a response's header lines ("text/html"), '' when none is set. */
function media_type( array $headers ) {
	$type = '';
	foreach ( $headers as $h ) {
		if ( preg_match( '#^content-type:\s*([^;\s]+)#i', (string) $h, $m ) ) {
			$type = strtolower( $m[1] );
		}
	}
	return $type;
}

/** The finished response body: a twin gets the line, a page its pointers, anything else (and any answer but a 200) stays as it is. */
function complete_response( $body, $status, array $headers, $is_twin_request, $twin ) {
	if ( 200 !== (int) $status || ! is_string( $body ) || '' === $body ) {
		return $body;
	}
	$type = media_type( $headers );
	if ( 'text/markdown' === $type ) {
		return $is_twin_request ? complete_twin( $body ) : $body;
	}
	return in_array( $type, array( 'text/html', '' ), true ) ? complete_page( $body, $twin ) : $body;
}

/* ------------------------------------------------------------------ the check */

/** Every SoftwareApplication for the platform written out in a page's JSON-LD, as arrays. */
function software_nodes( $html ) {
	$out  = array();
	$walk = function ( $n ) use ( &$walk, &$out ) {
		if ( is_software( $n ) ) {
			$out[] = json_decode( json_encode( $n ), true );
		} elseif ( is_array( $n ) || $n instanceof \stdClass ) {
			foreach ( $n as $v ) {
				$walk( $v );
			}
		}
	};
	preg_match_all( '#<script\b[^>]*application/ld\+json[^>]*>(.*?)</script>#is', (string) $html, $m );
	foreach ( $m[1] as $j ) {
		$walk( json_decode( $j ) );
	}
	return $out;
}

/**
 * What a public page has: name of the check => true or false; array() when it is not an HTML page. $page: 'html', 'md' (its twin) and,
 * to check the Link header too, 'headers' (the response's header lines). 'button' is a fact, not a requirement: the first three
 * checks after it apply only to a page that has it.
 */
function trial_pointer_facts( array $page ) {
	$parts = split_head( $page['html'] );
	if ( ! $parts ) {
		return array();
	}
	$list  = function ( $v ) {
		return is_array( $v ) ? ( array_is_list( $v ) ? $v : array( $v ) ) : array();
	};
	$soft  = software_nodes( $page['html'] );
	$trial = array_values( array_filter( $list( $soft[0]['offers'] ?? null ), function ( $o ) {
		return FREE_TRIAL_URL === ( $o['url'] ?? '' );
	} ) );
	$twin  = head_link( $parts[0], 'alternate', 'text/markdown' );
	$facts = array(
		'button'              => has_trial_button( $parts[1] ),
		'SoftwareApplication' => 1 === count( $soft ) && SOFTWARE_ID === ( $soft[0]['@id'] ?? '' ),
		'trial offer'         => 1 === count( $trial ) && in_array( $trial[0]['description'] ?? '', array( '', trial_terms( $parts[1] ) ), true ),
		'runbook in help'     => in_array( runbook_url(), array_column( $list( $soft[0]['softwareHelp'] ?? null ), 'url' ), true ),
		'twin line'           => str_ends_with( rtrim( (string) ( $page['md'] ?? '' ) ), trial_line() ),
		'link to twin'        => '' !== $twin,
		'link to llms.txt'    => LLMS_URL === head_link( $parts[0], 'describedby', 'text/plain' ),
	);
	if ( isset( $page['headers'] ) ) {
		$sent = implode( "\n", preg_grep( '/^link:/i', $page['headers'] ) );
		$facts['Link header'] = '' !== $twin && false !== strpos( $sent, link_header( $twin ) );
	}
	return $facts;
}

/** The names of the checks a public page fails; array() when it lacks nothing. */
function trial_pointer_gaps( array $page ) {
	$facts = trial_pointer_facts( $page );
	if ( ! $facts ) {
		return array( 'not an HTML page' );
	}
	if ( ! $facts['button'] ) {
		$facts = array_diff_key( $facts, array_flip( array( 'SoftwareApplication', 'trial offer', 'runbook in help' ) ) );
	}
	unset( $facts['button'] );
	return array_keys( $facts, false, true );
}
