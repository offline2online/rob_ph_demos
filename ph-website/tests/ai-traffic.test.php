<?php
/** Offline tests for the PH AI Traffic snippet: php ph-website/tests/ai-traffic.test.php */
error_reporting( E_ALL );
define( 'ABSPATH', '/' );
define( 'HOUR_IN_SECONDS', 3600 );
define( 'ARRAY_A', 'ARRAY_A' );
$fails = 0; $n = 0;
function ok( $c, $m ) { global $fails, $n; $n++; if ( ! $c ) { $fails++; fwrite( STDERR, "FAIL: $m\n" ); } }

/* WordPress stubs: just enough to load main.php and drive it. */
$GLOBALS['opt'] = array(); $GLOBALS['db'] = 0; $GLOBALS['sched'] = 0;
function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['opt'] ) ? $GLOBALS['opt'][ $k ] : $d; }
function add_option( $k, $v ) { if ( isset( $GLOBALS['opt'][ $k ] ) ) { return false; } $GLOBALS['opt'][ $k ] = $v; return true; }
function update_option( $k, $v ) { $GLOBALS['opt'][ $k ] = $v; return true; }
function delete_option( $k ) { unset( $GLOBALS['opt'][ $k ] ); return true; }
function wp_next_scheduled() { return $GLOBALS['sched'] ? time() : false; }
function wp_schedule_event() { $GLOBALS['sched']++; }
function dbDelta( $sql ) { $GLOBALS['db']++; $GLOBALS['ddl'] = $sql; }
function add_action() {}
function wp_json_encode( $v ) { return json_encode( $v ); }
function wp_timezone() { return new DateTimeZone( 'Australia/Sydney' ); }

/** An in-memory table that honours the unique key, so the upsert is exercised for real. */
$GLOBALS['wpdb'] = new class {
	public $prefix = 'wp_';
	public $rows   = array();
	function get_charset_collate() { return ''; }
	function prepare( $sql, ...$args ) { return array( $sql, $args ); }
	function query( $q ) {
		list( $sql, $a ) = $q;
		if ( 0 === strpos( $sql, 'INSERT' ) ) {
			$k = implode( '|', $a );
			if ( isset( $this->rows[ $k ] ) ) { $this->rows[ $k ]['hits']++; } else {
				$this->rows[ $k ] = array( 'day' => $a[0], 'operator' => $a[1], 'agent' => $a[2], 'purpose' => $a[3], 'page_group' => $a[4], 'industry' => $a[5], 'verified' => $a[6], 'hits' => 1 );
			}
			return 1;
		}
		if ( 0 === strpos( $sql, 'DELETE' ) ) {
			$before = count( $this->rows );
			$this->rows = array_filter( $this->rows, function ( $r ) use ( $a ) { return $r['day'] >= $a[0]; } );
			return $before - count( $this->rows );
		}
		return 0;
	}
	function get_var( $sql ) { if ( ! $this->rows ) { return null; } $d = array_column( $this->rows, 'day' ); sort( $d ); return $d[0]; }
	function get_results( $q ) { list( , $a ) = $q; return array_values( array_filter( $this->rows, function ( $r ) use ( $a ) { return $r['day'] === $a[0]; } ) ); }
};

$dir = dirname( __DIR__ ) . '/snippets/ph-ai-traffic';
$src = str_replace( array( '__ID__', '__DIR__' ), array( '1', "'" . $dir . "'" ), file_get_contents( $dir . '/main.php' ) );
file_put_contents( sys_get_temp_dir() . '/ph-ai-traffic-main.php', $src );
require sys_get_temp_dir() . '/ph-ai-traffic-main.php';
use function AngieSnippets\PhAiTraffic_1\{cfg,match_agent,classify,page_group_of,industry_of,is_agent_endpoint,ip_in_cidr,parse_ranges,is_verified,refresh_ranges,table_sql,maybe_install,record,days_to_push,ingest_body,push_pending,purge,purge_cutoff,site_day};

/* 1. The list: user agents -> operator and purpose; browsers are not counted. */
$uas = array(
	'GPTBot'        => array( 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot', 'OpenAI', 'training' ),
	'ClaudeBot'     => array( 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +https://www.anthropic.com/claudebot)', 'Anthropic', 'training' ),
	'PerplexityBot' => array( 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)', 'Perplexity', 'ai-search' ),
	'ChatGPT-User'  => array( 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot', 'OpenAI', 'user-fetch' ),
	'Claude-User'   => array( 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +https://www.anthropic.com/claude-user)', 'Anthropic', 'user-fetch' ),
	'Applebot'      => array( 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)', 'Apple', 'training' ),
	'OAI-SearchBot' => array( 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot', 'OpenAI', 'ai-search' ),
	'Claude-SearchBot' => array( 'Mozilla/5.0 (compatible; Claude-SearchBot/1.0; +https://www.anthropic.com/claude-searchbot)', 'Anthropic', 'ai-search' ),
	'Perplexity-User'  => array( 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)', 'Perplexity', 'user-fetch' ),
	'Meta-ExternalAgent' => array( 'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)', 'Meta', 'training' ),
	'CCBot'         => array( 'CCBot/2.0 (https://commoncrawl.org/faq/)', 'Common Crawl', 'training' ),
);
foreach ( $uas as $agent => $x ) {
	$a = match_agent( $x[0] );
	ok( $a && $agent === $a['agent'] && $x[1] === $a['operator'] && $x[2] === $a['purpose'], "$agent -> {$x[1]}, {$x[2]}" );
}
$safari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
$chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
ok( null === match_agent( $safari ) && null === match_agent( $chrome ) && null === match_agent( '' ), 'Safari, Chrome and an empty UA match no agent' );
ok( null === classify( array( 'ua' => $safari, 'path' => '/industries/telco/' ) ), 'a Safari visit to a page is not counted' );
ok( null === classify( array( 'ua' => $chrome, 'path' => '/blog/x/' ) ), 'a Chrome visit to a page is not counted' );
ok( null === match_agent( 'Mozilla/5.0 (compatible; NotGPTBotX/1.0)' ), 'a token inside a longer word does not match' );
$seen = array();
foreach ( cfg()['agents'] as $a ) {
	ok( $a['token'] && $a['agent'] && $a['operator'] && isset( cfg()['purposes'][ $a['purpose'] ] ), 'list row complete: ' . $a['token'] );
	ok( ! isset( $seen[ strtolower( $a['token'] ) ] ), 'token listed once: ' . $a['token'] );
	$seen[ strtolower( $a['token'] ) ] = 1;
	ok( match_agent( 'x ' . $a['token'] . '/1.0 y' )['agent'] === $a['agent'], 'each listed token matches its own row: ' . $a['token'] );
}
foreach ( array( 'GPTBot', 'ClaudeBot', 'anthropic-ai', 'CCBot', 'Bytespider', 'Meta-ExternalAgent', 'Amazonbot', 'cohere-ai', 'Applebot', 'OAI-SearchBot', 'Claude-SearchBot', 'PerplexityBot', 'DuckAssistBot', 'YouBot', 'ChatGPT-User', 'Claude-User', 'Perplexity-User', 'Meta-ExternalFetcher', 'MistralAI-User' ) as $t ) {
	ok( isset( $seen[ strtolower( $t ) ] ), "the ticket's $t is on the list" );
}

/* 2. Agent endpoints count whatever the user agent. */
$r = classify( array( 'ua' => $chrome, 'path' => '/llms.txt' ) );
ok( $r && 'agent endpoint' === $r['pageGroup'] && 'agent-endpoint' === $r['purpose'] && 'Unidentified' === $r['operator'] && ! $r['verified'], '/llms.txt with a browser UA -> agent endpoint traffic' );
foreach ( array( array( '/llms-full.txt', array() ), array( '/industries/telco/', array( 'format' => 'md' ) ), array( '/mcp', array() ), array( '/help-api/search', array() ), array( '/helpSearch', array() ), array( '/helpSearch/search', array() ), array( '/helpSearch/mcp', array() ), array( '/wp-json/ph-agent/v1/tools/get_pricing', array() ), array( '/', array( 'rest_route' => '/ph-agent/v1/tools' ) ), array( '/.well-known/mcp.json', array() ), array( '/agents/aws-free-trial.md', array() ) ) as $e ) {
	ok( is_agent_endpoint( $e[0], $e[1] ), 'agent endpoint: ' . $e[0] . ( $e[1] ? '?' . http_build_query( $e[1] ) : '' ) );
}
foreach ( array( '/', '/industries/telco/', '/blog/', '/wp-json/ph-site/v1/consent', '/llms.txt.bak', '/agents/', '/ai-agents/', '/agents/a/b.md' ) as $p ) {
	ok( ! is_agent_endpoint( $p ), "not an agent endpoint: $p" );
}
foreach ( array( '/agents/aws-free-trial.md', '/wp-json/ph-agent/v1/tools/start_free_trial', '/wp-json/ph-agent/v1/tools/get_installation_spec' ) as $p ) { // the AWS free trial runbook and its two tools (24 Dec 2026)
	$r = classify( array( 'ua' => 'Mozilla/5.0 (compatible; Claude-User/1.0)', 'path' => $p ) );
	ok( $r && 'agent endpoint' === $r['pageGroup'] && 'Claude-User' === $r['agent'], "counted under its agent as agent endpoint traffic: $p" );
}
$r = classify( array( 'ua' => $safari, 'path' => '/industries/telco/', 'query' => array( 'format' => 'md' ) ) );
ok( $r && 'agent endpoint' === $r['pageGroup'] && 'telco' === $r['industry'], 'a Markdown twin keeps its industry' );

/* 3. Signature-Agent -> AI agent (signed). */
$r = classify( array( 'ua' => $chrome, 'sig' => '"https://chatgpt.com"', 'path' => '/industries/banking/' ) );
ok( $r && 'AI agent (signed)' === $r['agent'] && 'signed-agent' === $r['purpose'] && 'OpenAI' === $r['operator'] && 'banking' === $r['industry'], 'Signature-Agent -> AI agent (signed), OpenAI' );
$r = classify( array( 'ua' => $chrome, 'sig' => 'https://agent.example', 'path' => '/' ) );
ok( $r && 'AI agent (signed)' === $r['agent'] && 'Other' === $r['operator'] && 'other' === $r['pageGroup'], 'an unknown signer is "Other"' );

/* Page groups. */
ok( 'industry page' === page_group_of( '/industries/telco/' ) && 'telco' === industry_of( '/industries/telco/' ), 'industry page' );
ok( 'blog' === page_group_of( '/blog/' ) && 'blog' === page_group_of( '/some-post/', array(), array( 'is_post' => true ) ), 'blog index and a single post' );
ok( 'help' === page_group_of( '/support-centre/getting-started/' ), 'help' );
ok( 'other' === page_group_of( '/' ) && 'other' === page_group_of( '/pricing/' ), 'other' );

/* Verification: published ranges, in memory. */
ok( ip_in_cidr( '20.171.206.7', '20.171.206.0/24' ) && ! ip_in_cidr( '20.171.207.7', '20.171.206.0/24' ), 'IPv4 CIDR' );
ok( ip_in_cidr( '52.230.152.1', '52.230.152.0/22' ) && ip_in_cidr( '52.230.155.255', '52.230.152.0/22' ) && ! ip_in_cidr( '52.230.156.0', '52.230.152.0/22' ), 'IPv4 /22 edges' );
ok( ip_in_cidr( '2a02:6ea0:c000::5', '2a02:6ea0:c000::/40' ) && ! ip_in_cidr( '2a02:6ea1::5', '2a02:6ea0:c000::/40' ), 'IPv6 CIDR' );
ok( ! ip_in_cidr( '20.171.206.7', '2a02::/16' ) && ! ip_in_cidr( 'junk', '1.2.3.0/24' ) && ! ip_in_cidr( '1.2.3.4', '1.2.3.0/40' ), 'family mismatch, junk and a bad prefix are not inside' );
$json = '{"creationTime":"2026-12-01","prefixes":[{"ipv4Prefix":"20.171.206.0/24"},{"ipv6Prefix":"2a02:6ea0:c000::/40"},{"ipv4Prefix":"evil"}]}';
ok( array( '20.171.206.0/24', '2a02:6ea0:c000::/40' ) === parse_ranges( $json ) && array() === parse_ranges( 'nope' ) && array() === parse_ranges( null ), 'range file parsed, junk ignored' );
ok( is_verified( 'GPTBot', '20.171.206.9', array( 'GPTBot' => array( '20.171.206.0/24' ) ) ) && ! is_verified( 'GPTBot', '9.9.9.9', array( 'GPTBot' => array( '20.171.206.0/24' ) ) ) && ! is_verified( 'ClaudeBot', '20.171.206.9', array() ), 'verified only inside the agent\'s ranges' );
$r = classify( array( 'ua' => $uas['GPTBot'][0], 'path' => '/', 'verified' => true ) );
ok( $r['verified'], 'a verified GPTBot hit is stored verified' );
$r = classify( array( 'ua' => $chrome, 'path' => '/llms.txt', 'verified' => true ) );
ok( ! $r['verified'], 'an unidentified hit is never verified' );
$calls = array();
$fetch = function ( $u ) use ( &$calls, $json ) { $calls[] = $u; return false !== strpos( $u, 'gptbot' ) ? $json : null; };
$GLOBALS['opt'] = array();
ok( true === refresh_ranges( $fetch, 1000000 ) && count( $calls ) === 6, 'refresh fetches the six published range files' );
ok( array( '20.171.206.0/24', '2a02:6ea0:c000::/40' ) === $GLOBALS['opt']['ph_ai_traffic_ranges']['ranges']['GPTBot'] && ! isset( $GLOBALS['opt']['ph_ai_traffic_ranges']['ranges']['ClaudeBot'] ), 'GPTBot ranges stored, no list for ClaudeBot' );
$calls = array();
ok( false === refresh_ranges( $fetch, 1000000 + 3600 ) && ! $calls, 'refreshed at most daily' );
ok( true === refresh_ranges( function () { return null; }, 1000000 + 86400 ) && isset( $GLOBALS['opt']['ph_ai_traffic_ranges']['ranges']['GPTBot'] ), 'a failed fetch keeps the last good ranges' );

/* 5. The table holds no IP or User-Agent column. */
$GLOBALS['opt'] = array(); $GLOBALS['db'] = 0; $GLOBALS['sched'] = 0;
ok( true === maybe_install() && 1 === $GLOBALS['db'] && 1 === $GLOBALS['sched'] && false === maybe_install() && 1 === $GLOBALS['db'], 'installs once: table and daily job' );
$ddl = strtolower( $GLOBALS['ddl'] );
foreach ( array( ' ip ', 'ip_', 'addr', 'user_agent', 'useragent', ' ua ', 'url', 'query', 'referer', 'referrer', 'email', 'path' ) as $bad ) {
	ok( false === strpos( $ddl, $bad ), "no '" . trim( $bad ) . "' column" );
}
preg_match_all( '/^\s*([a-z_]+) (?:bigint|date|varchar|tinyint|int)\b/m', $ddl, $cols );
ok( array( 'id', 'day', 'operator', 'agent', 'purpose', 'page_group', 'industry', 'verified', 'hits' ) === $cols[1], 'columns are exactly the aggregate' );
ok( false !== strpos( $ddl, 'unique key agg (day,operator,agent,purpose,page_group,industry,verified)' ) && ! preg_match( '/(?<!not) null/', $ddl ), 'one unique key over the aggregate, no nullable key column' );

/* 4. Two GPTBot hits on /industries/telco/ on one day -> one row, hits 2. */
$wpdb = $GLOBALS['wpdb'];
$wpdb->rows = array();
$hit = classify( array( 'ua' => $uas['GPTBot'][0], 'path' => '/industries/telco/' ) );
record( $hit, '2026-12-10' );
record( $hit, '2026-12-10' );
$rows = array_values( $wpdb->rows );
ok( 1 === count( $rows ) && 2 === $rows[0]['hits'] && 'telco' === $rows[0]['industry'] && 'industry page' === $rows[0]['page_group'] && 'GPTBot' === $rows[0]['agent'] && 'training' === $rows[0]['purpose'], 'two GPTBot hits on /industries/telco/ -> one row, hits 2, telco, industry page' );
record( classify( array( 'ua' => $chrome, 'path' => '/llms.txt' ) ), '2026-12-10' );
record( $hit, '2026-12-09' );
ok( 3 === count( $wpdb->rows ), 'another agent or another day is its own row' );

/* Days in the site time zone. */
ok( '2026-12-11' === site_day( 0, strtotime( '2026-12-10T14:00:00Z' ) ) && '2026-12-10' === site_day( -1, strtotime( '2026-12-10T14:00:00Z' ) ), 'dates are Sydney dates, not UTC' );

/* 6. The daily push sends yesterday once; a re-run sends nothing. */
$posts = array();
$post  = function ( $url, $h, $json ) use ( &$posts ) { $posts[] = array( $url, $h, json_decode( $json, true ) ); return 201; };
$now   = strtotime( '2026-12-11T02:00:00Z' ); // 13:00 on 11 Dec in Sydney: yesterday is 10 Dec.
$GLOBALS['opt'] = array( 'ph_ai_traffic_pushed' => '2026-12-09' );
ok( 0 === push_pending( $post, $now ) && ! $posts, 'no key, nothing sent' );
$GLOBALS['opt']['ph_lead_ingest_key'] = 'k-test';
ok( 1 === push_pending( $post, $now ) && 1 === count( $posts ), 'yesterday sent once' );
list( $url, $h, $b ) = $posts[0];
ok( 'https://backlog-tracker-e4ed2.web.app/agentTrafficIngest/v1/submit' === $url && 'k-test' === $h['X-Lead-Key'], 'to agentTrafficIngest with the lead key header' );
ok( '2026-12-10' === $b['date'] && 'Australia/Sydney' === $b['timeZone'] && 1 === $b['schema'] && 2 === count( $b['rows'] ), "the body carries 10 Dec's two rows, the time zone and the schema" );
$g = array_values( array_filter( $b['rows'], function ( $r ) { return 'GPTBot' === $r['agent']; } ) )[0];
ok( array( 'date', 'operator', 'agent', 'purpose', 'pageGroup', 'industry', 'verified', 'hits' ) === array_keys( $g ) && 2 === $g['hits'] && 'telco' === $g['industry'] && false === $g['verified'], 'row shape: date, operator, agent, purpose, pageGroup, industry, verified, hits' );
$u = array_values( array_filter( $b['rows'], function ( $r ) { return 'Unidentified' === $r['agent']; } ) )[0];
ok( null === $u['industry'] && 'agent endpoint' === $u['pageGroup'], 'no industry is null' );
ok( false === strpos( json_encode( $b ), 'Mozilla' ), 'no User-Agent in the body' );
ok( 0 === push_pending( $post, $now ) && 1 === count( $posts ), 're-running does not duplicate' );
ok( '2026-12-10' === $GLOBALS['opt']['ph_ai_traffic_pushed'], 'the last day sent is recorded' );

/* Failures and catch-up. */
$posts = array();
$GLOBALS['opt']['ph_ai_traffic_pushed'] = '2026-12-07';
$fail  = function ( $url, $h, $json ) use ( &$posts ) { $posts[] = json_decode( $json, true )['date']; return 404; };
ok( 0 === push_pending( $fail, $now ) && array( '2026-12-08' ) === $posts && '2026-12-07' === $GLOBALS['opt']['ph_ai_traffic_pushed'], 'a 404 (console not built yet) stops and keeps the day for the next run' );
$posts = array();
ok( 3 === push_pending( $post, $now ) && array( '2026-12-08', '2026-12-09', '2026-12-10' ) === array_map( function ( $p ) { return $p[2]['date']; }, $posts ), 'missed days go oldest first, empty days included' );
ok( array() === $posts[0][2]['rows'], 'a day with no rows is still sent (replaces the console copy)' );
$wk = days_to_push( '2026-01-01', '2026-12-10' );
ok( 7 === count( $wk ) && '2026-01-02' === $wk[0] && '2026-01-08' === $wk[6], 'catch-up sends at most 7 days a run, starting from the oldest unsent day' );
ok( '2026-01-09' === days_to_push( '2026-01-08', '2026-12-10' )[0], 'the next run carries on where the last one stopped, so no day is skipped' );
ok( '2024-12-11' === days_to_push( '2024-01-01', '2026-12-10', '', '2024-12-11' )[0], 'never before the purge cut-off' );
ok( array( '2026-12-10' ) === days_to_push( '', '2026-12-10' ), 'nothing sent yet and no rows: yesterday only' );
ok( '2026-11-01' === days_to_push( '', '2026-12-10', '2026-11-01' )[0] && 7 === count( days_to_push( '', '2026-12-10', '2026-11-01' ) ), 'nothing sent yet: starts from the oldest stored day' );
ok( array() === days_to_push( '2026-12-10', '2026-12-10' ), 'nothing after yesterday' );
/* A console that ships weeks after the snippet: every stored day still reaches it, 7 per run, oldest first. */
$saved = $wpdb->rows; $wpdb->rows = array( 'old' => array( 'day' => '2026-11-20', 'operator' => 'OpenAI', 'agent' => 'GPTBot', 'purpose' => 'training', 'page_group' => 'blog', 'industry' => '', 'verified' => 1, 'hits' => 4 ) );
$GLOBALS['opt'] = array( 'ph_lead_ingest_key' => 'k-test' ); $posts = array();
ok( 0 === push_pending( $fail, $now ) && ! isset( $GLOBALS['opt']['ph_ai_traffic_pushed'] ), 'console not built yet: nothing recorded as sent' );
$posts = array(); $runs = 0;
while ( push_pending( $post, $now ) ) { $runs++; }
$days = array_map( function ( $p ) { return $p[2]['date']; }, $posts );
ok( 21 === count( $days ) && '2026-11-20' === $days[0] && '2026-12-10' === end( $days ) && 3 === $runs && count( array_unique( $days ) ) === 21, 'a 21-day backlog from 20 Nov goes in 3 runs of at most 7, oldest first, none skipped or repeated' );
ok( 4 === $posts[0][2]['rows'][0]['hits'], 'the oldest day carries its stored rows' );
$wpdb->rows = $saved;
define( 'PH_AGENT_TRAFFIC_INGEST_URL', 'https://example.test/ingest' );
$GLOBALS['opt']['ph_ai_traffic_pushed'] = '2026-12-09'; $posts = array();
push_pending( $post, $now );
ok( 'https://example.test/ingest' === $posts[0][0], 'the URL can be set in wp-config.php' );

/* Purge after 24 months. */
$wpdb->rows = array( 'a' => array( 'day' => '2024-12-09', 'hits' => 1 ), 'b' => array( 'day' => '2024-12-11', 'hits' => 1 ) );
purge( '2024-12-10' );
ok( array( 'b' ) === array_keys( $wpdb->rows ), 'rows older than the cut-off are purged' );
ok( '2024-12-11' === purge_cutoff( strtotime( '2026-12-10T14:00:00Z' ) ) && '2024-12-10' === purge_cutoff( strtotime( '2026-12-10T02:00:00Z' ) ), 'the default cut-off is 24 months back, in the site time zone' );
$wpdb->rows = array( 'a' => array( 'day' => '2024-12-09', 'hits' => 1 ), 'b' => array( 'day' => purge_cutoff(), 'hits' => 1 ) );
purge();
ok( array( 'b' ) === array_keys( $wpdb->rows ), 'purge() with no argument keeps the cut-off day and deletes older rows' );
$src = file_get_contents( $dir . '/main.php' );
ok( false !== strpos( $src, "PURGE_MONTHS = 24" ), '24-month purge' );
ok( ! preg_match( '/REMOTE_ADDR[^;]*(record|update_option|insert)/', $src ) && false === strpos( $src, 'HTTP_X_FORWARDED_FOR' ), 'the IP is never stored, and no spoofable forwarded header is trusted' );

/* MANIFEST.json lists this snippet's files as committed, so a deploy's byte check matches the repo. */
$man = array_values( array_filter( json_decode( file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ), function ( $e ) { return isset( $e['folder'] ) && 'ph-ai-traffic' === $e['folder']; } ) );
ok( 1 === count( $man ) && 2 === count( $man[0]['files'] ), 'MANIFEST.json has one PH AI Traffic entry with its two files' );
foreach ( $man ? $man[0]['files'] : array() as $f ) {
	$b = file_get_contents( $dir . '/' . $f['name'] );
	ok( strlen( $b ) === $f['bytes'] && hash( 'sha256', $b ) === $f['sha256'], 'MANIFEST.json bytes and sha256 match ' . $f['name'] );
}

echo "ph-website ai-traffic: $n checks, $fails failed\n";
exit( $fails ? 1 : 0 );
