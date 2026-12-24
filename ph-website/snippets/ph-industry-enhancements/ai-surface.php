<?php
/**
 * What AI agents and AI search read: robots.txt, the calculator and product tour text in the markdown twins and llms.txt.
 *
 * Nothing here is hand-written per industry. The calculator text is generated from calculators() (calculators.php) and the tour
 * text from TOUR_INDUSTRIES (tour.php), so a twin can never drift from the live calculator or tour. An industry with no entry keeps
 * the text in md.php. Pure PHP apart from the WordPress glue at the bottom, so tests run offline.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) && ! defined( 'PH_TELCO_MODEL_TEST' ) ) {
	exit;
}

require_once __DIR__ . '/calculators.php';

/** The one Sitemap line in robots.txt (13 Dec 2026, retail media plan week 1: the ticket's exact URL; it was /sitemaps.xml). */
const PH_AI_SITEMAP = 'https://personalisationhub.com/sitemap_index.xml';
/** Crawlers and agents named in robots.txt: search and retrieval bots, user-triggered fetchers and training opt-in tokens. */
const PH_AI_AGENTS = array( 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'Bingbot' );

/**
 * The tours, from TOUR_INDUSTRIES (tour.php): key => entry. Empty when tour.php is not loaded. An entry marked 'operator' (the Run Your Own RMN
 * page's tour) is left out until that page is live (operator_is_live()), so a hidden page's tour never reaches llms.txt or a twin.
 */
function ai_tours() {
	$all = defined( __NAMESPACE__ . '\TOUR_INDUSTRIES' ) ? constant( __NAMESPACE__ . '\TOUR_INDUSTRIES' ) : array();
	$live = function_exists( __NAMESPACE__ . '\operator_is_live' ) && operator_is_live();
	return array_filter( $all, function ( $t ) use ( $live ) {
		return empty( $t['operator'] ) || $live;
	} );
}

/* ------------------------------------------------------------------ robots.txt */

/**
 * "Allow: /" added inside the "*" group, straight after its last rule (14 Dec 2026): appended at the end it followed SEOPress's Sitemap
 * line, outside the group for a strict parser. No "*" group: one is opened at the top.
 */
function robots_star_allow( $out ) {
	if ( '' === $out ) {
		return "User-agent: *\nAllow: /";
	}
	$lines = explode( "\n", $out );
	$star  = null;
	foreach ( $lines as $i => $l ) {
		if ( preg_match( '/^\s*User-agent:\s*\*\s*$/i', $l ) ) {
			$star = $i;
			break;
		}
	}
	if ( null === $star ) {
		return "User-agent: *\nAllow: /\n\n" . $out;
	}
	$at = $star + 1;
	while ( $at < count( $lines ) && preg_match( '/^\s*(User-agent|Allow|Disallow|Crawl-delay)\s*:/i', $lines[ $at ] ) ) {
		$at++;
	}
	array_splice( $lines, $at, 0, array( 'Allow: /' ) );
	return implode( "\n", $lines );
}

/**
 * WordPress's robots.txt output, kept as it is, plus the sitemap and one explicit allow group for the named agents.
 * A crawler that matches a named group ignores the "*" group, so the group repeats the "*" group's Disallow lines.
 * $allow: extra paths named in that group with their own "Allow:" line (the ph_ai_robots_allow filter, e.g. a page that has just
 * launched); empty by default.
 */
function robots_txt_text( $output, $public = true, array $allow = array() ) {
	$out = rtrim( (string) $output );
	if ( ! $public ) {
		return $out . "\n"; // "Discourage search engines" is on: say nothing more.
	}
	// One Sitemap line (14 Dec 2026): SEOPress adds "Sitemap: <site>/sitemaps.xml", which /sitemap_index.xml redirects to, so that
	// line and our own are dropped here and ours is written once, last. Any other Sitemap line (another host, another file) is kept.
	$out = preg_replace( '#^[ \t]*Sitemap:[ \t]*https?://(?:www\.)?personalisationhub\.com/(?:sitemaps|sitemap_index)\.xml[ \t]*(?:\r?\n|$)#mi', '', $out );
	$out = rtrim( preg_replace( "/\n{3,}/", "\n\n", $out ) );
	if ( ! preg_match( '/^\s*Allow:\s*\/\s*$/mi', $out ) ) {
		$out = robots_star_allow( $out );
	}
	$dis = array();
	if ( preg_match_all( '/^\s*Disallow:\s*(\S.*?)\s*$/mi', $out, $m ) ) {
		foreach ( $m[1] as $d ) {
			$dis[] = 'Disallow: ' . $d;
		}
	}
	if ( ! preg_match( '/^\s*User-agent:\s*GPTBot\s*$/mi', $out ) ) {
		$out .= "\n\n# AI search and assistants: welcome. Markdown versions of every page are at ?format=md; see /llms.txt.\n";
		foreach ( PH_AI_AGENTS as $a ) {
			$out .= 'User-agent: ' . $a . "\n";
		}
		$out .= "Allow: /\n";
		foreach ( $allow as $p ) {
			if ( is_string( $p ) && preg_match( '#^/[a-z0-9/_-]*$#i', $p ) && '/' !== $p ) {
				$out .= 'Allow: ' . $p . "\n";
			}
		}
		$out .= $dis ? implode( "\n", $dis ) . "\n" : '';
	}
	return rtrim( $out ) . "\n\nSitemap: " . PH_AI_SITEMAP . "\n";
}

/* ------------------------------------------------------------------ twins */

/** Replace the "## <heading>" section (up to the next "## " or the end) in $md; null when the section is absent. */
function ai_replace_section( $md, $heading, $new ) {
	$re = '/^## ' . preg_quote( $heading, '/' ) . '[ \t]*\n.*?(?=^## |\z)/ms';
	if ( ! preg_match( $re, $md ) ) {
		return null;
	}
	return preg_replace_callback( $re, function () use ( $new ) {
		return rtrim( $new ) . "\n\n";
	}, $md, 1 );
}

/** The "## Benefits calculator" section for an industry that has a calculators() entry, or ''. */
function ai_calc_section( $key, ?array $cals = null ) {
	$cals = null === $cals ? calculators() : $cals;
	if ( ! isset( $cals[ $key ] ) ) {
		return '';
	}
	$e      = $cals[ $key ];
	$labels = array();
	foreach ( calc_inputs( $e ) as $i ) {
		$labels[] = $i['label'];
	}
	$d  = calc_describe( $key, $e );
	$md = "## Benefits calculator\n" . $e['summary'] . "\n\n"
		. 'Inputs: ' . implode( '; ', $labels ) . ".\n"
		. 'Outcome: ' . $e['outcome'] . "\n";
	if ( $d['downloadFormat'] ) {
		$md .= 'Workbook: ' . $d['downloadNote'] . "\n";
	}
	return $md . 'Open the calculator: ' . calc_link( $e ) . "\n";
}

/** The "## Interactive product tour" section for an industry in TOUR_INDUSTRIES, or ''. */
function ai_tour_section( $key, ?array $tours = null ) {
	$tours = null === $tours ? ai_tours() : $tours;
	if ( ! isset( $tours[ $key ] ) ) {
		return '';
	}
	$t  = $tours[ $key ];
	$md = "## Interactive product tour\nAn interactive product tour for " . $t['name'] . ": three short demos of Personalisation Hub that run in the visitor's own brand, because the tour asks for their company name first.\n\n";
	foreach ( (array) ( $t['demos'] ?? array() ) as $demo ) {
		$md .= '- **' . $demo[0] . ':** ' . $demo[1] . "\n";
	}
	return $md . "\nThe tour is on the page " . PH_CALC_SITE . $t['page'] . ' (section "Interactive product tour"). It asks for the visitor\'s name, company and work email before the three demos play.' . "\n";
}

/** A twin with its calculator section generated and its tour section added. Industries without an entry keep $md as it is. */
function ai_enrich_twin( $key, $md, ?array $cals = null, ?array $tours = null ) {
	$md   = (string) $md;
	$calc = ai_calc_section( $key, $cals );
	if ( '' !== $calc ) {
		$swapped = ai_replace_section( $md, 'Benefits calculator', $calc );
		if ( null !== $swapped ) {
			$md = $swapped;
		} elseif ( preg_match( '/^## FAQ[ \t]*$/m', $md ) ) {
			$md = preg_replace( '/^## FAQ[ \t]*$/m', rtrim( $calc ) . "\n\n## FAQ", $md, 1 );
		}
	}
	$tour = ai_tour_section( $key, $tours );
	if ( '' !== $tour && false === strpos( $md, '## Interactive product tour' ) ) {
		if ( preg_match( '/^## FAQ[ \t]*$/m', $md ) ) {
			$md = preg_replace( '/^## FAQ[ \t]*$/m', rtrim( $tour ) . "\n\n## FAQ", $md, 1 );
		} else {
			$md = rtrim( $md ) . "\n\n" . $tour;
		}
	}
	return $md;
}

/**
 * The twin's "## FAQ" generated from the FAQPage node the page's head JSON-LD prints until the generated FAQ is mounted (ld.php), so
 * before the mount the twin and the JSON-LD are one list; null when that page's JSON-LD has no FAQPage (the hub).
 */
function ai_ld_faq_md( $key, ?array $ld = null ) {
	$ld = null === $ld ? data( 'ld.php' ) : $ld;
	$g  = isset( $ld[ $key ] ) ? json_decode( (string) $ld[ $key ], true ) : null;
	foreach ( (array) ( is_array( $g ) && isset( $g['@graph'] ) ? $g['@graph'] : array() ) as $n ) {
		if ( is_array( $n ) && 'FAQPage' === ( $n['@type'] ?? '' ) && ! empty( $n['mainEntity'] ) ) {
			$md = "## FAQ\n";
			foreach ( (array) $n['mainEntity'] as $q ) {
				$md .= '**' . $q['name'] . "**\n" . $q['acceptedAnswer']['text'] . "\n\n";
			}
			return $md;
		}
	}
	return null;
}

/** A twin with its "## FAQ" section (up to the next "## " heading or the closing "Try it:" line) replaced by $faq; appended when absent. */
function ai_twin_set_faq( $md, $faq ) {
	$md = (string) $md;
	$re = '/^## FAQ[ \t]*\n.*?(?=^## |^Try it:|\z)/ms';
	if ( 1 === preg_match( $re, $md ) ) {
		return preg_replace_callback( $re, function () use ( $faq ) {
			return rtrim( $faq ) . "\n\n\n";
		}, $md, 1 );
	}
	return rtrim( $md ) . "\n\n" . $faq;
}

/**
 * A twin with a "Last updated: <date>" line (the page's modified date, as the page shows it at the end of its main content) before its first "## "
 * section, after the definition and pointers where the twin has them. Unchanged when there is no date or the twin already has the line.
 */
function ai_twin_with_updated( $md, $date ) {
	$md   = (string) $md;
	$date = trim( (string) $date );
	if ( '' === $date || 1 === preg_match( '/^Last updated: /m', $md ) ) {
		return $md;
	}
	$line = 'Last updated: ' . $date . "\n\n";
	$at   = strpos( $md, "\n## " );
	return false === $at ? rtrim( $md ) . "\n\n" . $line : substr( $md, 0, $at + 1 ) . $line . substr( $md, $at + 1 );
}

/** A post's modified date as the pages print it ("12 December 2026"), or '' without a post. */
function ai_post_modified_date( $post ) {
	if ( ! is_object( $post ) ) {
		return '';
	}
	if ( function_exists( 'get_the_modified_date' ) && $post instanceof \WP_Post ) {
		return (string) get_the_modified_date( 'j F Y', $post );
	}
	$m = (string) ( $post->post_modified_gmt ?? ( $post->post_modified ?? '' ) );
	$t = '' !== $m ? strtotime( $m ) : false;
	return false === $t ? '' : gmdate( 'j F Y', $t );
}

/** The industry page's (or the hub's) modified date, or '' when the page is not found. */
function ai_industry_modified_date( $key ) {
	if ( ! function_exists( 'get_page_by_path' ) ) {
		return '';
	}
	return ai_post_modified_date( get_page_by_path( 'industries' === $key ? 'industries' : 'industries/' . $key ) );
}

/**
 * The markdown twin of an industry page (hub or one of the nine): md.php, enriched from calculators() and TOUR_INDUSTRIES. Its "## FAQ"
 * is generated from the same list the page's closing FAQ and FAQPage JSON-LD print: industry-faq.php once the page shows the generated
 * FAQ (industry-answers.php, ind_faq_live()), until then the FAQPage in ld.php. A page whose entry has a main question or pointers
 * (Retail Media) also gets the definition, the pointers and the main question with its numbered steps before its first section
 * (ind_twin_with_answers()), the same words the page shows in its Elementor hero and ph-ind-howto container, and every twin carries "Last updated: <date>", the page's modified
 * date ($updated; null reads it from the page).
 */
function industry_twin( $key, $updated = null ) {
	$all = data( 'md.php' );
	if ( ! isset( $all[ $key ] ) ) {
		return null;
	}
	$md = ai_enrich_twin( $key, $all[ $key ] );
	$md = function_exists( __NAMESPACE__ . '\\ind_twin_with_answers' ) ? ind_twin_with_answers( $md, $key ) : $md;
	$moved = function_exists( __NAMESPACE__ . '\\ind_page_moved' ) && ind_page_moved( $key ) ? ind_answers_post( $key ) : null;
	if ( $moved ) { // FAQ migration (ticket he4yefXIPcFldnVaUng7): the moved page's questions, from its ph_faq entries (faq-entries.php).
		$md = ai_twin_set_faq( $md, faq_twin_md( 'FAQ', faq_entries_qa_md( (int) $moved->ID ) ) );
	} elseif ( function_exists( __NAMESPACE__ . '\\ind_faq_live' ) && ind_faq_live( $key ) ) {
		$md = ind_twin_with_faq( $md, $key );
	} else {
		$faq = ai_ld_faq_md( $key );
		$md  = null === $faq ? $md : ai_twin_set_faq( $md, $faq );
	}
	/* "Connected across app, web and store" (ticket HUjKekXDdgYX69DEh6wy): the band every industry page shows, before the FAQ. */
	$md = function_exists( __NAMESPACE__ . '\\ind_twin_with_connected' ) ? ind_twin_with_connected( $md, $key ) : $md;
	/* What another file adds to the page itself (signage-angles.php, ticket 3Ik60BYnBoph6BMBAjpJ): each adds it here once the page shows it. */
	$md = function_exists( 'apply_filters' ) ? (string) apply_filters( 'ph_industry_twin', $md, $key ) : $md;
	return ai_twin_with_updated( $md, null === $updated ? ai_industry_modified_date( $key ) : $updated );
}

/* ------------------------------------------------------------------ llms.txt */

/** "## Interactive product tours": one line per TOUR_INDUSTRIES entry. */
function ai_tours_llms_md( ?array $tours = null ) {
	$tours = null === $tours ? ai_tours() : $tours;
	if ( ! $tours ) {
		return '';
	}
	$md = "## Interactive product tours\n\n";
	foreach ( $tours as $key => $t ) {
		$names = array();
		foreach ( (array) ( $t['demos'] ?? array() ) as $demo ) {
			$names[] = $demo[0];
		}
		$md .= '- [' . $t['name'] . '](' . PH_CALC_SITE . $t['page'] . '?format=md): an interactive product tour in the visitor\'s own brand, with three demos: ' . implode( ', ', $names ) . ".\n";
	}
	return $md . "\n";
}

function ai_tours_llms_filter( $text, ?array $tours = null ) {
	$sec = ai_tours_llms_md( $tours );
	if ( '' === $sec || false !== strpos( (string) $text, '## Interactive product tours' ) ) {
		return $text;
	}
	$at = strpos( (string) $text, '## Pricing and trial' );
	return false === $at ? rtrim( (string) $text ) . "\n\n" . rtrim( $sec ) . "\n" : substr( $text, 0, $at ) . $sec . substr( $text, $at );
}

/**
 * llms.txt: the main question each answer-first page answers (industry-faq.php 'howto'), added to that page's own line, so llms.txt
 * says what the page answers in the words the page uses. Lines in the tours and calculator sections are left alone; a line already
 * carrying its question is unchanged (running the filter twice changes nothing).
 */
function ai_answers_llms_filter( $text, ?array $all = null ) {
	$text = (string) $text;
	if ( ! function_exists( __NAMESPACE__ . '\\ind_answers_all' ) ) {
		return $text;
	}
	$parts = preg_split( '/(?=^## )/m', $text );
	foreach ( ind_answers_all( $all ) as $key => $e ) {
		/* 'howto': the page's main question; 'llms_faq' (the six industry pages, ticket HUjKekXDdgYX69DEh6wy): the questions its FAQ answers. */
		$add = ! is_array( $e ) ? '' : ( ! empty( $e['howto']['q'] ) ? ' Main question answered: ' . $e['howto']['q'] : ind_llms_questions( (string) $key, $all ) );
		if ( '' === $add ) {
			continue;
		}
		$url = preg_quote( ind_answers_url( (string) $key, $all ), '/' );
		foreach ( $parts as $i => $part ) {
			if ( 0 === strpos( $part, '## Interactive product tours' ) || 0 === strpos( $part, '## Business model calculator' ) ) {
				continue;
			}
			$re = '/^(- \[[^\]]+\]\(' . $url . '(?:\?format=md)?\): .*)$/m';
			if ( 1 === preg_match( $re, $part, $m ) ) {
				if ( false === strpos( $m[1], $add ) ) {
					$parts[ $i ] = preg_replace_callback( $re, function ( $mm ) use ( $add ) {
						return rtrim( $mm[1] ) . $add;
					}, $part, 1 );
				}
				break;
			}
		}
	}
	return implode( '', $parts );
}

/* ------------------------------------------------------------------ robots.txt as a static file */

/**
 * A physical robots.txt in the web root is served by the host before WordPress runs (14 Dec 2026: personalisationhub.com answered
 * /robots.txt from a 2023 file, "User-agent: * / Allow: /", ec-source static), so the robots_txt filter above never reached the live
 * file. robots_static_retire() moves such a file aside (renamed, never deleted) so WordPress serves robots.txt itself, but only when
 * every rule in it is already in WordPress's filtered output, so nothing in it is lost. Status: absent | renamed | mismatch | failed.
 */
const PH_ROBOTS_STATIC_OPTION = 'ph_robots_static_file';
const PH_ROBOTS_STATIC_SUFFIX = '.ph-static-bak';

/** The non-empty, non-comment lines of a robots.txt, whitespace collapsed and lower-cased, for comparing two versions. */
function robots_rule_lines( $text ) {
	$out = array();
	foreach ( preg_split( '/\r\n|\r|\n/', (string) $text ) as $l ) {
		$l = strtolower( trim( preg_replace( '/\s+/', ' ', preg_replace( '/#.*$/', '', $l ) ) ) );
		$l = preg_replace( '/\s*:\s*/', ': ', $l, 1 );
		if ( '' !== $l ) {
			$out[] = $l;
		}
	}
	return $out;
}

/** True when every rule line of the static file is in the dynamic output. */
function robots_static_covered( $static, $dynamic ) {
	$have = array_flip( robots_rule_lines( $dynamic ) );
	foreach ( robots_rule_lines( $static ) as $l ) {
		if ( ! isset( $have[ $l ] ) ) {
			return false;
		}
	}
	return true;
}

/** Move the static file at $path aside when $dynamic (WordPress's filtered robots.txt) covers it. Returns array( status, backup ). */
function robots_static_retire( $path, $dynamic ) {
	if ( ! is_file( $path ) ) {
		return array( 'absent', '' );
	}
	$static = @file_get_contents( $path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
	if ( false === $static ) {
		return array( 'failed', '' );
	}
	if ( ! robots_static_covered( $static, $dynamic ) ) {
		return array( 'mismatch', '' );
	}
	$bak = $path . PH_ROBOTS_STATIC_SUFFIX;
	if ( file_exists( $bak ) ) {
		$bak .= '-' . gmdate( 'YmdHis' );
	}
	return @rename( $path, $bak ) ? array( 'renamed', $bak ) : array( 'failed', '' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
}

/** WordPress's own robots.txt for this site, as do_robots() prints it: its default rules through the robots_txt filters. */
function robots_wp_output() {
	$public = (bool) get_option( 'blog_public' );
	$out    = "User-agent: *\n";
	if ( $public ) {
		$path = (string) wp_parse_url( site_url(), PHP_URL_PATH );
		$out .= "Disallow: $path/wp-admin/\nAllow: $path/wp-admin/admin-ajax.php\n";
	} else {
		$out .= "Disallow: /\n";
	}
	return (string) apply_filters( 'robots_txt', $out, $public );
}

/* ------------------------------------------------------------------ WordPress glue */

if ( function_exists( 'add_filter' ) ) {
	// Priority 9999 (14 Dec 2026, was 20): after SEOPress and any other robots_txt filter, so the one Sitemap line is really the last.
	add_filter( 'robots_txt', function ( $output, $public = true ) {
		return robots_txt_text( $output, (bool) $public, (array) apply_filters( 'ph_ai_robots_allow', array() ) );
	}, 9999, 2 );

	// A static robots.txt in the web root hides the filter above: check at most hourly, move it aside when nothing in it would be lost,
	// and record the outcome in the ph_robots_static_file option (status, backup, at) for the deploy check.
	add_action( 'init', function () {
		if ( get_transient( 'ph_robots_static_checked' ) ) {
			return;
		}
		set_transient( 'ph_robots_static_checked', 1, HOUR_IN_SECONDS );
		list( $status, $bak ) = robots_static_retire( ABSPATH . 'robots.txt', robots_wp_output() );
		$prev = get_option( PH_ROBOTS_STATIC_OPTION );
		if ( 'absent' === $status && is_array( $prev ) && 'renamed' === ( $prev['status'] ?? '' ) ) {
			return; // keep the record of the rename
		}
		update_option( PH_ROBOTS_STATIC_OPTION, array( 'status' => $status, 'backup' => $bak ? basename( $bak ) : '', 'at' => gmdate( 'c' ) ), false );
	}, 99 );

	add_filter( 'ph_llms_txt', function ( $text ) {
		return ai_tours_llms_filter( $text );
	}, 26 );

	// After the RMN section (operator.php, 27) and the platform links (PH Agent Endpoint, 20), so every answer-first page's line is there.
	add_filter( 'ph_llms_txt', function ( $text ) {
		return ai_answers_llms_filter( $text );
	}, 28 );
}
