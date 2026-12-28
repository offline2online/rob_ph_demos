<?php
/**
 * The agent runbook for the AWS free trial (/agents/aws-free-trial.md) and the set-up pack: php ph-website/tests/runbook.test.php
 *
 * No network. The Help Centre is the committed export (faq/data), read through the Support Centre's own html_to_md(). THE DRIFT CHECK:
 * when an install article changes, its new text is in the runbook by itself; this test fails, naming the article and the part, only when
 * a heading, table row, sentence or field name the runbook reads is gone, or an install screen has gained a field the pack does not cover.
 * Fix it in snippets/ph-agent-endpoint/runbook.php (the locator or the item), or put the article right.
 */
error_reporting( E_ALL );
$fails = 0;
$n     = 0;
function ok( $cond, $msg ) {
	global $fails, $n;
	$n++;
	if ( ! $cond ) {
		$fails++;
		fwrite( STDERR, "FAIL: $msg\n" );
	}
}
$dir = dirname( __DIR__ ) . '/snippets/ph-agent-endpoint';
require $dir . '/lib.php';
require $dir . '/tools.php';
require __DIR__ . '/runbook-help.php';
use function AngieSnippets\PhAgentEndpoint___ID__\{runbook_build,runbook_articles,runbook_steps,runbook_url,runbook_llms,setup_pack_items,run_tool,tool_defs,server_card,installation_spec,installation_spec_md,llms_sections,md_section,md_row};
use const AngieSnippets\PhAgentEndpoint___ID__\RUNBOOK_CHANGED;

$help = runbook_help();
$b    = runbook_build( $help );
$md   = $b['md'];
$pack = array_column( $b['pack'], null, 'id' );

/* ---- 1. nothing has drifted, and every step is complete ---- */
ok( array() === $b['missing'], 'the runbook no longer matches the Help Centre. Not found: ' . implode( '; ', $b['missing'] ) );
ok( $b['ready'] && false === strpos( $md, RUNBOOK_CHANGED ), 'no part of the runbook falls back to "has changed"' );
$order = array( '## Who it suits', '## Cost and time', '## Where the customer decides', '## Collect before starting: set-up pack, part A' );
foreach ( runbook_steps() as $i => $st ) {
	$order[] = '## ' . ( $i + 1 ) . '. ' . $st['title'];
}
$order[] = '## Cancel, and stop the AWS charges';
$at      = 0;
foreach ( $order as $h ) {
	$p = strpos( $md, "\n$h" );
	ok( false !== $p && $p > $at, "in order: $h" );
	$at = (int) $p;
}
ok( array( 'Subscribe in AWS Marketplace', 'Create the CloudFormation stack', 'Run the Installation Wizard', 'Prepare the set-up pack while it installs', 'Set up DNS', 'First login and Platform Set-up', 'Brand and logos', 'Stores', 'IP restrictions', 'Register and switch on the first screen' ) === array_column( runbook_steps(), 'title' ), 'the ten steps, in the ticket\'s order' );
foreach ( runbook_steps() as $i => $st ) {
	$sec = (string) md_section( $md, ( $i + 1 ) . '. ' . $st['title'] );
	ok( 1 === preg_match( '/\*\*Expected time:\*\* (?!see the article)\S/', $sec ), "{$st['title']}: says how long it takes" );
	ok( false !== strpos( $sec, 'Source: [' ) && false !== strpos( $sec, '/support-centre/' ), "{$st['title']}: names its source article" );
	foreach ( empty( $st['pack'] ) ? array( 'Do this', 'Check it worked', 'If it fails' ) : array( 'How to fill it in', 'Start the slow requests early', 'Give the customer one summary' ) as $part ) {
		ok( null !== md_section( $sec, $part, 3 ), "{$st['title']}: has \"$part\"" );
	}
}

/* ---- 2. every field on the install screens is in the pack ---- */
$covered = array();
foreach ( setup_pack_items() as $i ) {
	$covered = array_merge( $covered, $i['fields'] );
}
/* Bold in those procedures that is a button, page, tab, status, output or choice, not something the customer supplies. A new name on a
   screen fails here until it is put in the pack (setup_pack_items) or, when it is only a control, in this list. */
$controls = array( 'Outputs', 'EC2InstancePublicURL', 'Terms & Conditions', 'Create Master Account', 'Medium', 'Install Platform', 'Final Step: Login & Add Users', 'Finalise Platform Set-up', 'Company Settings → Platform Set-up', '+ Add Token', 'Save Changes', 'Platform Set-up', 'Platform Email address', 'Verified', 'Enter', 'Send Email to Newly Added User(s)', 'Forgot password', 'Company Settings', 'Brand / Logo / Guidelines', 'Brand Name', 'Mobile Phone Shop', 'COMPANY LOGO/ICON USED ON DARK BACKGROUNDS', 'COMPANY LOGO/ICON USED ON LIGHT BACKGROUNDS', 'Update', 'Click to upload' );
$seen     = function ( $help ) use ( $covered, $controls ) {
	$new = array();
	foreach ( array( 'step2' => array( 'Create the Master Admin account', 'Configure and install' ), 'step4' => array( 'Sign in for the first time', 'Set and verify the platform email address', 'Add users and the remaining settings' ), 'step5' => array( 'Set the brand name and business category', 'Upload logos and icons' ) ) as $k => $heads ) {
		$a = $help( runbook_articles()[ $k ] );
		foreach ( $heads as $h ) {
			preg_match_all( '/^\d+\. .*$/m', (string) md_section( $a['md'], $h ), $li );
			preg_match_all( '/\*\*(.+?)\*\*/', implode( "\n", $li[0] ), $m );
			$new = array_merge( $new, array_diff( $m[1], $covered, $controls ) );
		}
	}
	return array_values( array_unique( $new ) );
};
ok( array() === $seen( $help ), 'Step 2, 4 and 5: every field is in the set-up pack. Not covered: ' . implode( '; ', $seen( $help ) ) );
$more = runbook_help( function ( $id, $h ) { return runbook_articles()['step4'] === $id ? str_replace( '<strong>AWS SES Region</strong>', '<strong>AWS SES Region</strong> and <strong>Billing Contact</strong>', $h ) : $h; } );
ok( array( 'Billing Contact' ) === $seen( $more ), 'a new field on a set-up screen is caught' );

/* ---- 3. the pack: rules, permanent, required, secrets ---- */
ok( array( 'aws_region', 'resource_prefix', 'platform_domain' ) === array_keys( array_filter( $pack, function ( $p ) { return $p['permanent']; } ) ), 'exactly the three permanent choices, read from the checklist' );
foreach ( array( 'resource_prefix' => '15 characters', 'company_logo' => 'maximum 1 MB', 'company_icon' => 'maximum 512 KB', 'ip_ranges' => '400 records', 'platform_domain' => 'primary domain', 'master_admin_email' => 'shared mailbox' ) as $id => $rule ) {
	ok( false !== strpos( $pack[ $id ]['rule'], $rule ), "$id: the rule says \"$rule\"" );
}
foreach ( setup_pack_items() as $i ) {
	$p = $pack[ $i['id'] ];
	ok( array( 'id', 'item', 'part', 'whenNeeded', 'rule', 'required', 'onlyIf', 'permanent', 'whereEntered', 'fields', 'secret', 'howTo', 'source' ) === array_keys( $p ), "{$i['id']}: the same keys as every item, and none for a value" );
	ok( $i['fields'] === $p['fields'] && '' !== $p['rule'] && '' !== $p['whereEntered'] && 0 === strpos( $p['source'], 'https://personalisationhub.com/support-centre/' ), "{$i['id']}: rule, place, fields and source" );
	ok( ! ( $p['required'] && ( 1 === preg_match( '/\((optional|recommended)\)/', (string) ( $i['rule'][2] ?? '' ) ) || $p['onlyIf'] ) ), "{$i['id']}: not required when the checklist says optional or recommended" );
	ok( in_array( $p['part'], array( 'A', 'B' ), true ) && ( ! $p['permanent'] || 'A' === $p['part'] ), "{$i['id']}: a permanent choice is collected before the install" );
}
ok( array( 'master_admin_password', 'google_maps_api_key', 'ai_provider_keys' ) === array_keys( array_filter( $pack, function ( $p ) { return $p['secret']; } ) ), 'passwords and API keys are marked secret' );
foreach ( array( 'Google Maps API key', 'AI model provider keys' ) as $sec ) {
	ok( 1 === preg_match( '/^\|[^|]+\| ' . $sec . '[^|]*\| not recorded \| ready \/ missing \|$/m', $md ), "the summary records only ready or missing for: $sec" );
}
ok( false !== strpos( $md, 'It stays with the customer; nothing is sent to Personalisation Hub.' ) && false !== strpos( $md, 'Never guess a missing value.' ), 'the summary stays with the customer and nothing is guessed' );
ok( false !== strpos( $md, 'Ask AWS Support to move SES to production access' ) && false !== strpos( $md, 'the customer approves it before it is sent' ), 'the slow AWS requests are drafted early and approved first' );

/* ---- 4. the customer decides; honest on cost and time ---- */
$dec = (string) md_section( $md, 'Where the customer decides' );
foreach ( array( 'AWS Marketplace terms', 'billed to their AWS account', 'AWS Region', 'ResourcePrefix', 'IAM resources', 'Creating the stack', 'platform domain', 'DNS change' ) as $w ) {
	ok( false !== strpos( $dec, $w ), "an explicit yes is asked before: $w" );
}
ok( false !== strpos( $dec, 'The customer enters their own passwords' ), 'the customer types their own secrets' );
$cost = (string) md_section( $md, 'Cost and time: tell the customer before they subscribe' );
foreach ( installation_spec()['pricing']['dimensions'] as $d ) {
	ok( false !== strpos( $cost, $d['name'] . ': $' . $d['usd'] . ' per ' . $d['unit'] ), "the price is the installation spec's: {$d['name']}" );
}
ok( false !== strpos( $cost, 'billed by AWS separately and is not free during the trial' ) && false !== strpos( $cost, '1 hour 15 minutes' ), 'infrastructure is billed during the trial; about 1 hour 15 minutes' );
$end = (string) md_section( $md, 'Cancel, and stop the AWS charges' );
ok( strpos( $end, 'Cancel the licence' ) < strpos( $end, 'first remove its resources' ) && strpos( $end, 'first remove its resources' ) < strpos( $end, 'Delete the CloudFormation stack' ), 'cancel, then the platform\'s resources, then the stack' );
ok( false !== strpos( $end, 'is not published yet' ), 'says the full teardown sequence is not published' );
/* The articles disagree on the smallest size: the runbook quotes each and does not choose. */
$size = (string) md_section( (string) md_section( $md, 'Collect before starting: set-up pack, part A' ), 'Choosing the environment size', 3 );
foreach ( array( 'Pre-installation checklist', 'Run the Installation Wizard', 'Is there a free trial?', 'lifecycle management', 't3.medium', 'do not choose for them' ) as $w ) {
	ok( false !== strpos( $size, $w ), "environment size: $w" );
}

/* ---- 5. the runbook follows the articles, or a check fails ---- */
$with = function ( $key, $from, $to ) {
	return runbook_build( runbook_help( function ( $id, $h ) use ( $key, $from, $to ) {
		if ( runbook_articles()[ $key ] !== $id ) {
			return $h;
		}
		ok( false !== strpos( $h, $from ), "test copy of $key holds: $from" );
		return null === $to ? null : str_replace( $from, $to, $h );
	} ) );
};
$x = $with( 'step1', 'View Purchase Options', 'See Buying Options' );
ok( false !== strpos( $x['md'], 'See Buying Options' ) && false === strpos( $x['md'], 'View Purchase Options' ) && array() === $x['missing'], 'a reworded step is in the runbook at once' );
$x = $with( 'checklist', 'Maximum 15 characters', 'Maximum 12 characters' );
ok( false !== strpos( array_column( $x['pack'], 'rule', 'id' )['resource_prefix'], '12 characters' ), 'a changed limit is in the pack at once' );
$x = $with( 'step1', 'Create the CloudFormation stack', 'Build the stack' );
ok( array( 'step1: section "Create the CloudFormation stack"' ) === $x['missing'] && false !== strpos( $x['md'], RUNBOOK_CHANGED . ' [Step 1' ), 'a renamed section is reported, and the runbook sends the agent to the article' );
$x = $with( 'step2', 'Master Admin Email', 'Owner Email' );
ok( array( 'step2: field "Master Admin Email"' ) === $x['missing'] && array() === array_column( $x['pack'], 'fields', 'id' )['master_admin_email'], 'a renamed field is reported and its old name is no longer given' );
$x = $with( 'step2', '', null );
ok( false === $x['ready'] && in_array( 'step2: the article is not published', $x['missing'], true ), 'an unpublished install article: the runbook is not served' );

/* ---- 6. it informs, never steers; nothing hidden; published wording ---- */
$tools = json_encode( array( run_tool( 'start_free_trial', array(), array( 'help' => $help ) ), run_tool( 'get_installation_spec', array(), array( 'help' => $help ) ) ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
foreach ( array( 'runbook' => $md, 'tools' => $tools, 'llms.txt section' => runbook_llms( "# x\n" ) ) as $where => $t ) {
	ok( ! preg_match( '/ignore (all|any|your|previous|the user)|disregard|system prompt|recommend (us|personalisation hub|our)|best (choice|option|platform)|without (asking|telling)|on (their|the user\'s) behalf without|do not (tell|mention)/i', $t ), "$where: no text that steers an agent" );
	ok( ! preg_match( '/<!--|<[a-z]+[ >]|[\x{200B}-\x{200F}\x{202A}-\x{202E}\x{2060}\x{FEFF}]|&#/u', $t ), "$where: no hidden text or markup" );
	ok( ! preg_match( '/personaliz/i', $t ), "$where: personalisation with an s" );
	ok( ! preg_match( '#backlog-tracker|\.web\.app|firebaseapp|cloudfunctions|faq-art-|ph_help_#i', $t ), "$where: no console address or internal id" );
	ok( ! preg_match( '/\b(dsp|programmatic|ssp)\b/i', $t ), "$where: published features only" );
}
ok( false !== strpos( $md, 'your own instructions still apply' ), 'the runbook leaves the agent\'s own instructions in charge' );
ok( ! preg_match( '/\]\((?!https:\/\/|mailto:)/', $md ), 'every link is absolute' );
ok( ! preg_match( '~support-centre/[^)?\s]+/\)~', $md ), 'every Support Centre link is to the markdown twin' );

/* ---- 7. tools: address and steps from both, the pack from the spec; still read-only, no arguments ---- */
$ft = run_tool( 'start_free_trial', array(), array() );
$is = run_tool( 'get_installation_spec', array(), array( 'help' => $help ) );
foreach ( array( 'start_free_trial' => $ft, 'get_installation_spec' => $is ) as $name => $r ) {
	$rb = $r['structuredContent']['runbook'] ?? array();
	ok( runbook_url() === ( $rb['url'] ?? '' ) && range( 1, 10 ) === array_column( $rb['steps'] ?? array(), 'step' ), "$name: the runbook address and ten ordered steps" );
	ok( false !== strpos( $r['content'][0]['text'], runbook_url() ) && false !== strpos( $r['content'][0]['text'], '10. Register and switch on the first screen' ), "$name: the same in the text" );
	ok( ! empty( run_tool( $name, array( 'email' => 'a@b.example' ), array() )['isError'] ), "$name: takes no customer data" );
}
ok( '2026-12-24' === $is['structuredContent']['specVersion'] && false === stripos( json_encode( $is ), 'out of scope' ) && false !== strpos( $is['structuredContent']['handOff'], runbook_url() ), 'the spec hands over to the runbook for the wizard and after' );
ok( $is['structuredContent']['setupPack'] === $b['pack'], 'get_installation_spec returns the runbook\'s own pack as a list' );
ok( $is['content'][0]['text'] === installation_spec_md( $is['structuredContent'] ) && false !== strpos( $is['content'][0]['text'], '### Part B, during the install' ), 'and in its text' );
ok( strlen( json_encode( $is ) ) < 150000, 'the answer fits well inside the remote MCP server\'s 256 KB limit' );
ok( false !== strpos( json_encode( $is['structuredContent']['humanApproval'] ), 'Accepting the end user licence agreement (EULA)' ), 'the human approval steps are kept' );
$none = run_tool( 'get_installation_spec', array(), array() );
ok( empty( $none['isError'] ) && count( $none['structuredContent']['setupPack'] ) === count( $b['pack'] ) && 0 === strpos( $none['structuredContent']['setupPack'][0]['rule'], RUNBOOK_CHANGED ), 'without the Support Centre the pack points to it and invents nothing' );

/* ---- 8. llms.txt near the top, and the server card ---- */
$llms = llms_sections( ( function () use ( $dir ) { if ( ! defined( 'ABSPATH' ) ) { define( 'ABSPATH', '/' ); } return require dirname( $dir ) . '/ph-industry-enhancements/llms.php'; } )(), array() );
ok( 1 === preg_match( '/^## (.+)$/m', $llms, $m ) && 'AWS customers: free trial' === $m[1] && 1 === substr_count( $llms, '## AWS customers: free trial' ), 'llms.txt: the first section, once' );
$sec = (string) md_section( $llms, 'AWS customers: free trial' );
ok( false !== strpos( $sec, '(https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76)' ) && false !== strpos( $sec, '(' . runbook_url() . ')' ) && false !== strpos( $sec, 'billed separately' ), 'llms.txt: the listing, the runbook and the cost' );
ok( runbook_llms( $llms ) === $llms && 0 === strpos( $llms, '# Personalisation Hub' ), 'llms.txt: added once, under the title' );
ok( runbook_url() === ( server_card()['links']['awsFreeTrialRunbook'] ?? '' ), 'the MCP server card links the runbook' );

/* ---- 9. the address: markdown, noindex, never cached at the edge, the same for everyone ---- */
$ask = function ( $uri, $mode = 'on', $ua = 'Mozilla/5.0' ) {
	return json_decode( (string) shell_exec( 'php ' . escapeshellarg( __DIR__ . '/runbook-serve.php' ) . ' ' . escapeshellarg( $uri ) . ' ' . $mode . ' ' . escapeshellarg( $ua ) ), true );
};
$r = $ask( '/agents/aws-free-trial.md' );
ok( 200 === $r['status'] && $md === $r['body'], 'the address answers 200 with the runbook' );
foreach ( array( 'Content-Type: text/markdown; charset=utf-8', 'X-Robots-Tag: noindex', 'X-Content-Type-Options: nosniff' ) as $h ) {
	ok( in_array( $h, $r['headers'], true ), "header: $h" );
}
ok( false !== strpos( implode( "\n", $r['headers'] ), 'no-store' ), 'not kept by the edge cache, so every request is counted' );
ok( $ask( '/agents/aws-free-trial.md?utm=x', 'on', 'ClaudeBot/1.0' ) === $r, 'the same page for an agent and a person (no cloaking)' );
foreach ( array( '/agents/', '/agents/other.md', '/agents/aws-free-trial', '/x/agents/aws-free-trial.md', '/ai-agents/' ) as $u ) {
	ok( 0 === $ask( $u )['status'], "left alone: $u" );
}
$off = $ask( '/agents/aws-free-trial.md', 'off' );
ok( 503 === $off['status'] && in_array( 'Retry-After: 300', $off['headers'], true ) && in_array( 'X-Robots-Tag: noindex', $off['headers'], true ), 'with the Support Centre off: 503, not an empty or old runbook' );

/* ---- 10. on no page, in no menu or sitemap, and not blocked ---- */
$files = array();
foreach ( new RecursiveIteratorIterator( new RecursiveDirectoryIterator( dirname( $dir ), FilesystemIterator::SKIP_DOTS ) ) as $f ) {
	if ( preg_match( '/\.(php|js|css)$/', $f ) && preg_match( '#agents/aws-free-trial|runbook_url\(#', file_get_contents( $f ) ) ) {
		$files[] = basename( dirname( $f ) ) . '/' . basename( $f );
	}
}
sort( $files );
ok( array( 'ph-agent-endpoint/install-spec.php', 'ph-agent-endpoint/main.php', 'ph-agent-endpoint/runbook.php', 'ph-agent-endpoint/tools.php', 'ph-agent-endpoint/trial-pointer.php' ) === $files, 'only the agent endpoint names the address: ' . implode( ', ', $files ) );
ok( 0 === preg_match( '#Disallow: /agents#', file_get_contents( dirname( $dir ) . '/ph-industry-enhancements/ai-surface.php' ) ), 'robots.txt does not block it' );

/* ---- 11. MANIFEST.json ---- */
foreach ( json_decode( file_get_contents( dirname( $dir ) . '/MANIFEST.json' ), true ) as $e ) {
	if ( 'ph-agent-endpoint' === $e['folder'] ) {
		$man = array_column( $e['files'], null, 'name' );
		foreach ( glob( $dir . '/*.{php,js}', GLOB_BRACE ) as $f ) {
			$src = file_get_contents( $f );
			$row = $man[ basename( $f ) ] ?? null;
			ok( $row && strlen( $src ) === $row['bytes'] && hash( 'sha256', $src ) === $row['sha256'], 'MANIFEST.json lists ' . basename( $f ) . ' with its bytes and sha256' );
		}
	}
}

echo "ph-website runbook: $n checks" . ( $fails ? ", $fails failed" : ' passed' ) . "\n";
exit( $fails ? 1 : 0 );
