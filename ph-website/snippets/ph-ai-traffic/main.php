<?php
/**
 * PH AI Traffic: counts AI agent and crawler requests to personalisationhub.com, per day, on the server, and sends the
 * daily totals to the PH Agent Console (agentTrafficIngest) for the Conversion Funnel's Human vs AI view.
 *
 * GA4 cannot see this traffic: AI crawlers and fetchers mostly don't run JavaScript. So every request PHP handles is
 * matched early against agents.php (the one maintained list) and the agent-facing endpoints:
 *   - a listed User-Agent token                     -> its agent, operator and purpose
 *   - a Signature-Agent header (Web Bot Auth)       -> "AI agent (signed)"
 *   - /llms.txt, /llms-full.txt, /agents/*.md (the AWS free trial runbook), ?format=md, /.well-known/mcp.json, /mcp, /help-api/* (and its alias /helpSearch/*), the ph-agent/v1 REST routes
 *     (the WebMCP tools call these)                 -> counted whatever the User-Agent (pageGroup "agent endpoint")
 * Stored: daily aggregates only (date in the site time zone, operator, agent, purpose, pageGroup, industry, verified,
 * hits). No IP, no User-Agent, no query string, no personal data. Rows older than 24 months are purged daily.
 * The IP is used in memory only, to mark a hit verified when the operator publishes its ranges (refreshed at most daily).
 * Yesterday's totals (and any unsent day, oldest first, up to 7 a run) are pushed once a day with the lead ingest key, server to server.
 */

namespace AngieSnippets\PhAiTraffic___ID__;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VER          = '1.0.0';
const DB_VER       = '1';
const SCHEMA       = 1;
const INGEST_URL   = 'https://backlog-tracker-e4ed2.web.app/agentTrafficIngest/v1/submit';
const SITE         = 'personalisationhub.com';
const PURGE_MONTHS = 24;
const CATCH_UP     = 7; // most days pushed in one run; a longer backlog is caught up over the next runs
const RANGES_OPT   = 'ph_ai_traffic_ranges';
const PUSHED_OPT   = 'ph_ai_traffic_pushed';

function cfg() {
	static $c;
	return $c ? $c : ( $c = require __DIR__ . '/agents.php' );
}

/* ---------- classification (pure, unit-tested) ---------- */

/** The listed agent a User-Agent string names, or null. Whole-word, case-insensitive; the first listed match wins. */
function match_agent( $ua, ?array $agents = null ) {
	$ua = (string) $ua;
	if ( '' === $ua ) {
		return null;
	}
	foreach ( null === $agents ? cfg()['agents'] : $agents as $a ) {
		if ( preg_match( '/(?<![A-Za-z0-9_-])' . preg_quote( $a['token'], '/' ) . '(?![A-Za-z0-9_-])/i', $ua ) ) {
			return $a;
		}
	}
	return null;
}

/** The industry slug a path has (/industries/<slug>/...), or "". Same rule as PH GA4's industry_of(). */
function industry_of( $path ) {
	return preg_match( '#^/industries/([a-z0-9-]{2,40})(?:/|$)#', (string) $path, $m ) ? $m[1] : '';
}

/** True for the agent-facing endpoints: AI traffic by definition. $query is the parsed query string (only keys are read). */
function is_agent_endpoint( $path, array $query = array() ) {
	$p = '/' . ltrim( (string) $path, '/' );
	if ( isset( $query['format'] ) && 'md' === $query['format'] ) {
		return true;
	}
	if ( in_array( rtrim( $p, '/' ), array( '/llms.txt', '/llms-full.txt', '/.well-known/mcp.json', '/mcp', '/help-api', '/helpSearch' ), true ) ) {
		return true;
	}
	if ( preg_match( '#^/agents/[a-z0-9-]+\.md/?$#', $p ) ) {
		return true;
	}
	if ( 0 === strpos( $p, '/help-api/' ) || 0 === strpos( $p, '/helpSearch/' ) || preg_match( '#^/wp-json/ph-agent/v1(/|$)#', $p ) ) {
		return true;
	}
	return isset( $query['rest_route'] ) && preg_match( '#^/ph-agent/v1(/|$)#', (string) $query['rest_route'] );
}

/** industry page | blog | help | agent endpoint | other. $ctx: is_post (a single blog post), is_blog_index. */
function page_group_of( $path, array $query = array(), array $ctx = array() ) {
	$p = '/' . ltrim( (string) $path, '/' );
	if ( is_agent_endpoint( $p, $query ) ) {
		return 'agent endpoint';
	}
	if ( '' !== industry_of( $p ) ) {
		return 'industry page';
	}
	if ( ! empty( $ctx['is_post'] ) || ! empty( $ctx['is_blog_index'] ) || preg_match( '#^/blog(/|$)#', $p ) ) {
		return 'blog';
	}
	if ( preg_match( '#^/support-centre(/|$)#', $p ) ) {
		return 'help';
	}
	return 'other';
}

/** The operator a Signature-Agent header value names ("https://chatgpt.com" or a structured-field string). */
function signer_of( $sig ) {
	$s = strtolower( trim( (string) $sig, " \t\"" ) );
	$h = (string) parse_url( false === strpos( $s, '://' ) ? 'https://' . $s : $s, PHP_URL_HOST );
	foreach ( cfg()['signers'] as $host => $op ) {
		if ( $h === $host || substr( $h, -strlen( '.' . $host ) ) === '.' . $host ) {
			return $op;
		}
	}
	return 'Other';
}

/**
 * The aggregate a request adds to, or null when it is not AI traffic.
 * $req: ua, sig (Signature-Agent header or ""), path, query (array), ctx (see page_group_of), verified (bool).
 * Returns {operator, agent, purpose, pageGroup, industry, verified}. Never holds the IP, the User-Agent or the query.
 */
function classify( array $req ) {
	$path  = isset( $req['path'] ) ? (string) $req['path'] : '/';
	$query = isset( $req['query'] ) && is_array( $req['query'] ) ? $req['query'] : array();
	$group = page_group_of( $path, $query, isset( $req['ctx'] ) && is_array( $req['ctx'] ) ? $req['ctx'] : array() );
	$a     = match_agent( isset( $req['ua'] ) ? $req['ua'] : '' );
	$sig   = isset( $req['sig'] ) ? trim( (string) $req['sig'] ) : '';
	if ( $a ) {
		$row = array( 'operator' => $a['operator'], 'agent' => $a['agent'], 'purpose' => $a['purpose'] );
	} elseif ( '' !== $sig ) {
		$row = array( 'operator' => signer_of( $sig ), 'agent' => 'AI agent (signed)', 'purpose' => 'signed-agent' );
	} elseif ( 'agent endpoint' === $group ) {
		$row = array( 'operator' => 'Unidentified', 'agent' => 'Unidentified', 'purpose' => 'agent-endpoint' );
	} else {
		return null;
	}
	$row['pageGroup'] = $group;
	$row['industry']  = industry_of( '/' . ltrim( $path, '/' ) );
	$row['verified']  = $a && ! empty( $req['verified'] );
	return $row;
}

/* ---------- IP range verification (in memory only) ---------- */

/** True when $ip is inside $cidr (IPv4 or IPv6). */
function ip_in_cidr( $ip, $cidr ) {
	$parts = explode( '/', (string) $cidr, 2 );
	$net   = @inet_pton( $parts[0] );
	$addr  = @inet_pton( (string) $ip );
	if ( false === $net || false === $addr || strlen( $net ) !== strlen( $addr ) ) {
		return false;
	}
	$bits = isset( $parts[1] ) ? (int) $parts[1] : strlen( $net ) * 8;
	if ( $bits < 0 || $bits > strlen( $net ) * 8 ) {
		return false;
	}
	$bytes = intdiv( $bits, 8 );
	if ( substr( $net, 0, $bytes ) !== substr( $addr, 0, $bytes ) ) {
		return false;
	}
	$rem = $bits % 8;
	if ( 0 === $rem ) {
		return true;
	}
	$mask = ( 0xff << ( 8 - $rem ) ) & 0xff;
	return ( ord( $net[ $bytes ] ) & $mask ) === ( ord( $addr[ $bytes ] ) & $mask );
}

/** CIDRs from a published range file: {"prefixes":[{"ipv4Prefix":"…"},{"ipv6Prefix":"…"}]} (OpenAI, Perplexity, Apple). */
function parse_ranges( $json ) {
	$d   = is_string( $json ) ? json_decode( $json, true ) : null;
	$out = array();
	foreach ( is_array( $d ) && isset( $d['prefixes'] ) && is_array( $d['prefixes'] ) ? $d['prefixes'] : array() as $p ) {
		foreach ( array( 'ipv4Prefix', 'ipv6Prefix' ) as $k ) {
			if ( is_array( $p ) && isset( $p[ $k ] ) && preg_match( '#^[0-9a-fA-F:.]+/\d{1,3}$#', (string) $p[ $k ] ) ) {
				$out[] = (string) $p[ $k ];
			}
		}
	}
	return $out;
}

/** True when $ip is inside the stored ranges for $agent. $ranges: {agent: [cidr…]}. */
function is_verified( $agent, $ip, array $ranges ) {
	foreach ( isset( $ranges[ $agent ] ) && is_array( $ranges[ $agent ] ) ? $ranges[ $agent ] : array() as $cidr ) {
		if ( ip_in_cidr( $ip, $cidr ) ) {
			return true;
		}
	}
	return false;
}

/**
 * Refresh the published ranges, at most once a day. A failed or empty fetch keeps that agent's last good list.
 * $fetch( $url ) returns the body or null (wp_remote_get in production; a stub in the tests).
 */
function refresh_ranges( $fetch = null, $now = null ) {
	$now   = null === $now ? time() : (int) $now;
	$state = get_option( RANGES_OPT );
	$state = is_array( $state ) ? $state : array( 'at' => 0, 'ranges' => array() );
	if ( $now - (int) $state['at'] < 20 * HOUR_IN_SECONDS ) {
		return false;
	}
	$fetch = $fetch ? $fetch : function ( $url ) {
		$r = wp_remote_get( $url, array( 'timeout' => 10 ) );
		return ( ! is_wp_error( $r ) && 200 === (int) wp_remote_retrieve_response_code( $r ) ) ? (string) wp_remote_retrieve_body( $r ) : null;
	};
	foreach ( cfg()['agents'] as $a ) {
		if ( empty( $a['ranges'] ) ) {
			continue;
		}
		$cidrs = array();
		foreach ( $a['ranges'] as $url ) {
			$cidrs = array_merge( $cidrs, parse_ranges( $fetch( $url ) ) );
		}
		if ( $cidrs ) {
			$state['ranges'][ $a['agent'] ] = array_values( array_unique( $cidrs ) );
		}
	}
	$state['at'] = $now;
	update_option( RANGES_OPT, $state, false );
	return true;
}

/* ---------- storage ---------- */

function table() {
	global $wpdb;
	return $wpdb->prefix . 'ph_ai_traffic';
}

/** Daily aggregates only: there is deliberately no IP, User-Agent, URL or query column. NOT NULL keys, so the unique key holds. */
function table_sql( $collate = '' ) {
	return 'CREATE TABLE ' . table() . ' (
		id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
		day date NOT NULL,
		operator varchar(32) NOT NULL DEFAULT \'\',
		agent varchar(32) NOT NULL DEFAULT \'\',
		purpose varchar(16) NOT NULL DEFAULT \'\',
		page_group varchar(16) NOT NULL DEFAULT \'\',
		industry varchar(40) NOT NULL DEFAULT \'\',
		verified tinyint(1) NOT NULL DEFAULT 0,
		hits int(10) unsigned NOT NULL DEFAULT 0,
		PRIMARY KEY  (id),
		UNIQUE KEY agg (day,operator,agent,purpose,page_group,industry,verified)
	) ' . $collate . ';';
}

/**
 * Install on load (same pattern as PH Consent): one request takes an add_option lock, creates the table, schedules the
 * daily job and records the version. Every other request costs one autoloaded get_option.
 */
function maybe_install() {
	if ( get_option( 'ph_ai_traffic_db' ) === DB_VER ) {
		return false;
	}
	if ( ! add_option( 'ph_ai_traffic_lock', time(), '', 'no' ) ) {
		if ( time() - (int) get_option( 'ph_ai_traffic_lock' ) > 300 ) {
			delete_option( 'ph_ai_traffic_lock' );
		}
		return false;
	}
	global $wpdb;
	if ( ! function_exists( 'dbDelta' ) ) {
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
	}
	dbDelta( table_sql( $wpdb->get_charset_collate() ) );
	if ( ! wp_next_scheduled( 'ph_ai_traffic_daily' ) ) {
		wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', 'ph_ai_traffic_daily' );
	}
	update_option( 'ph_ai_traffic_db', DB_VER, true );
	delete_option( 'ph_ai_traffic_lock' );
	return true;
}

/** Adds one hit to today's aggregate: one indexed upsert. */
function record( array $row, $day ) {
	global $wpdb;
	$sql = 'INSERT INTO ' . table() . ' (day,operator,agent,purpose,page_group,industry,verified,hits) VALUES (%s,%s,%s,%s,%s,%s,%d,1) ON DUPLICATE KEY UPDATE hits = hits + 1';
	return $wpdb->query( $wpdb->prepare( $sql, $day, substr( $row['operator'], 0, 32 ), substr( $row['agent'], 0, 32 ), $row['purpose'], $row['pageGroup'], $row['industry'], $row['verified'] ? 1 : 0 ) ); // phpcs:ignore WordPress.DB
}

/* ---------- the request ---------- */

/** The site-time-zone date, $offset days from today. */
function site_day( $offset = 0, $now = null ) {
	$d = new \DateTimeImmutable( '@' . ( null === $now ? time() : (int) $now ) );
	$d = $d->setTimezone( wp_timezone() );
	return $offset ? $d->modify( (int) $offset . ' day' )->format( 'Y-m-d' ) : $d->format( 'Y-m-d' );
}

/** The request as classify() reads it. The query keeps only the two keys the rules look at. */
function current_request( array $ctx = array() ) {
	$uri   = isset( $_SERVER['REQUEST_URI'] ) ? (string) $_SERVER['REQUEST_URI'] : '/'; // phpcs:ignore WordPress.Security
	$query = array();
	foreach ( array( 'format', 'rest_route' ) as $k ) {
		if ( isset( $_GET[ $k ] ) && is_string( $_GET[ $k ] ) ) { // phpcs:ignore WordPress.Security
			$query[ $k ] = substr( (string) $_GET[ $k ], 0, 100 ); // phpcs:ignore WordPress.Security
		}
	}
	return array(
		'ua'    => isset( $_SERVER['HTTP_USER_AGENT'] ) ? substr( (string) $_SERVER['HTTP_USER_AGENT'], 0, 512 ) : '', // phpcs:ignore WordPress.Security
		'sig'   => isset( $_SERVER['HTTP_SIGNATURE_AGENT'] ) ? substr( (string) $_SERVER['HTTP_SIGNATURE_AGENT'], 0, 200 ) : '', // phpcs:ignore WordPress.Security
		'path'  => (string) parse_url( $uri, PHP_URL_PATH ),
		'query' => $query,
		'ctx'   => $ctx,
	);
}

/** The pending row for this request (set early, refined at template_redirect, written once at shutdown). */
function pending( $set = null, $clear = false ) {
	static $row = null;
	if ( $clear ) {
		$row = null;
	} elseif ( null !== $set ) {
		$row = $set;
	}
	return $row;
}

function capture( array $ctx = array() ) {
	$req = current_request( $ctx );
	$row = classify( $req );
	if ( $row && ( $a = match_agent( $req['ua'] ) ) && ! empty( $a['ranges'] ) ) {
		$st              = get_option( RANGES_OPT );
		$ip              = isset( $_SERVER['REMOTE_ADDR'] ) ? (string) $_SERVER['REMOTE_ADDR'] : ''; // phpcs:ignore WordPress.Security -- in memory only, never stored.
		$row['verified'] = is_array( $st ) && isset( $st['ranges'] ) && is_verified( $a['agent'], $ip, (array) $st['ranges'] );
	}
	pending( $row ? $row : null, ! $row );
}

function skip_request() {
	return ( function_exists( 'is_admin' ) && is_admin() && ! wp_doing_ajax() ) || wp_doing_cron() || ( defined( 'WP_CLI' ) && WP_CLI );
}

// Early: every request PHP sees, including the endpoints that answer and exit at parse_request (/mcp, /help-api/*).
add_action( 'init', function () {
	maybe_install();
	if ( ! skip_request() ) {
		capture();
	}
}, 1 );

// Front-end pages: refine the page group now that WordPress knows whether this is a blog post.
add_action( 'template_redirect', function () {
	if ( null !== pending() ) {
		capture( array( 'is_post' => is_singular( 'post' ), 'is_blog_index' => is_home() ) );
	}
}, 0 );

// Written once, after the response (WordPress runs shutdown even after an endpoint exits). A failure never affects the page.
add_action( 'shutdown', function () {
	$row = pending();
	if ( ! $row ) {
		return;
	}
	pending( null, true );
	try {
		record( $row, site_day() );
	} catch ( \Throwable $e ) { // phpcs:ignore Generic.CodeAnalysis.EmptyStatement
	}
} );

/* ---------- daily push to the console ---------- */

function ingest_key() {
	return defined( 'PH_LEAD_INGEST_KEY' ) ? (string) PH_LEAD_INGEST_KEY : (string) get_option( 'ph_lead_ingest_key', '' );
}

function ingest_url() {
	if ( defined( 'PH_AGENT_TRAFFIC_INGEST_URL' ) && '' !== PH_AGENT_TRAFFIC_INGEST_URL ) {
		return (string) PH_AGENT_TRAFFIC_INGEST_URL;
	}
	$o = (string) get_option( 'ph_agent_traffic_ingest_url', '' );
	return '' !== $o ? $o : INGEST_URL;
}

/**
 * The days to send, oldest first, at most CATCH_UP per run. Pure. Starts at the oldest unsent day: the day after $last
 * (the last day the console accepted); with nothing sent yet, $first (the oldest day in the table), else $yesterday.
 * Never before $floor (the purge cut-off: older days are gone, and sending them empty would wipe the console's copy).
 * A backlog longer than CATCH_UP days is caught up over the next runs, so no stored day is skipped.
 */
function days_to_push( $last, $yesterday, $first = '', $floor = '' ) {
	$is_day = function ( $d ) {
		return is_string( $d ) && preg_match( '/^\d{4}-\d{2}-\d{2}$/', $d );
	};
	$y = new \DateTimeImmutable( $yesterday );
	if ( $is_day( $last ) ) {
		$start = ( new \DateTimeImmutable( $last ) )->modify( '+1 day' );
	} elseif ( $is_day( $first ) ) {
		$start = new \DateTimeImmutable( $first );
	} else {
		$start = $y;
	}
	if ( $is_day( $floor ) && new \DateTimeImmutable( $floor ) > $start ) {
		$start = new \DateTimeImmutable( $floor );
	}
	$out = array();
	for ( $d = $start; $d <= $y && count( $out ) < CATCH_UP; $d = $d->modify( '+1 day' ) ) {
		$out[] = $d->format( 'Y-m-d' );
	}
	return $out;
}

/** The console body for one day. Pure. $rows are table rows (day, operator, agent, purpose, page_group, industry, verified, hits). */
function ingest_body( $day, array $rows, $tz ) {
	$out = array();
	foreach ( $rows as $r ) {
		$r     = (array) $r;
		$out[] = array(
			'date'      => (string) $day,
			'operator'  => (string) $r['operator'],
			'agent'     => (string) $r['agent'],
			'purpose'   => (string) $r['purpose'],
			'pageGroup' => (string) $r['page_group'],
			'industry'  => '' !== (string) $r['industry'] ? (string) $r['industry'] : null,
			'verified'  => (bool) (int) $r['verified'],
			'hits'      => (int) $r['hits'],
		);
	}
	return array( 'site' => SITE, 'schema' => SCHEMA, 'date' => (string) $day, 'timeZone' => (string) $tz, 'rows' => $out );
}

/**
 * Sends each unsent full day (a day with no rows too, so the console's copy of that day is replaced), oldest first,
 * and stops at the first failure without moving on: a non-2xx, including a 404 before the console endpoint exists,
 * is retried on the next run. No key, nothing sent. $post( $url, $headers, $json ) returns the HTTP status (0 on error).
 */
function push_pending( $post = null, $now = null ) {
	global $wpdb;
	$key = ingest_key();
	if ( '' === $key ) {
		return 0;
	}
	$post = $post ? $post : function ( $url, $headers, $json ) {
		$r = wp_remote_post( $url, array( 'timeout' => 15, 'headers' => $headers, 'body' => $json ) );
		return is_wp_error( $r ) ? 0 : (int) wp_remote_retrieve_response_code( $r );
	};
	$sent  = 0;
	$last  = get_option( PUSHED_OPT );
	$first = $last ? '' : (string) $wpdb->get_var( 'SELECT MIN(day) FROM ' . table() ); // phpcs:ignore WordPress.DB
	foreach ( days_to_push( $last, site_day( -1, $now ), $first, purge_cutoff( $now ) ) as $day ) {
		$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT day,operator,agent,purpose,page_group,industry,verified,hits FROM ' . table() . ' WHERE day = %s', $day ), ARRAY_A ); // phpcs:ignore WordPress.DB
		$code = $post( ingest_url(), array( 'Content-Type' => 'application/json', 'X-Lead-Key' => $key ), wp_json_encode( ingest_body( $day, is_array( $rows ) ? $rows : array(), wp_timezone()->getName() ) ) );
		if ( $code < 200 || $code >= 300 ) {
			break;
		}
		update_option( PUSHED_OPT, $day, false );
		$sent++;
	}
	return $sent;
}

/** The first day kept (site time zone): rows before it are older than PURGE_MONTHS and are deleted. */
function purge_cutoff( $now = null ) {
	return site_day( 0, strtotime( '-' . PURGE_MONTHS . ' months', null === $now ? time() : (int) $now ) );
}

/** Deletes rows dated before $cutoff (a Y-m-d day; default purge_cutoff(), 24 months back). */
function purge( $cutoff = null ) {
	global $wpdb;
	return $wpdb->query( $wpdb->prepare( 'DELETE FROM ' . table() . ' WHERE day < %s', null === $cutoff ? purge_cutoff() : (string) $cutoff ) ); // phpcs:ignore WordPress.DB
}

add_action( 'ph_ai_traffic_daily', function () {
	refresh_ranges();
	push_pending();
	purge();
} );
