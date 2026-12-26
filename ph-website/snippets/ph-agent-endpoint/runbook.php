<?php
/**
 * PH Agent Endpoint: the agent runbook for the AWS free trial, /agents/aws-free-trial.md, and the set-up pack (24 Dec 2026).
 *
 * ONE source of truth: the Help Centre. The steps, checks, fixes, limits and rules below are not written here. Each is a locator
 * (article id + section, table row or sentence) read from the live Support Centre article when the runbook is asked for, so an
 * article change changes the runbook. What is written here is only the joining text, the order and which screen a pack item belongs
 * to. When a locator finds nothing the runbook says so and links to the article (never an old copy), and
 * tests/runbook.test.php fails on the committed articles, naming the article and the part.
 * Prices, the listing and the teardown come from install-spec.php, so the runbook and get_installation_spec cannot differ.
 *
 * Tone rule: it informs, for an agent whose own user asked for a trial. Nothing here tells an agent to recommend the platform, to
 * act without its user or to put this text above its own instructions.
 *
 * Pure PHP, no WordPress calls. $help( $article_id ) returns [ title, url, md ] for a published article, or null.
 */
namespace AngieSnippets\PhAgentEndpoint___ID__;

const RUNBOOK_PATH  = '/agents/aws-free-trial.md';
const RUNBOOK_TITLE = 'Personalisation Hub: AWS free trial runbook';
/** Printed where a locator no longer finds its text. tests/e2e-live.mjs looks for it on the live runbook. */
const RUNBOOK_CHANGED = 'This part of the Help Centre article has changed. Follow the article itself:';

function runbook_url() {
	return PH_AE_SITE . RUNBOOK_PATH;
}

/** True for the runbook's own address, nothing else under /agents/. */
function is_runbook_path( $path ) {
	return RUNBOOK_PATH === rtrim( (string) $path, '/' );
}

/** The Help Centre articles the runbook reads: short name => article id. */
function runbook_articles() {
	return array(
		'checklist'    => 'faq-art-51000290582',
		'trial'        => 'faq-art-free-trial',
		'overview'     => 'faq-art-faq-install-overview',
		'step1'        => 'faq-art-51000481977',
		'step2'        => 'faq-art-51000462323',
		'step3'        => 'faq-art-faq-dns-setup',
		'step4'        => 'faq-art-51000463143',
		'step5'        => 'faq-art-51000360304',
		'step6'        => 'faq-art-51000483547',
		'step7'        => 'faq-art-51000463209',
		'prereqs'      => 'faq-art-51000496157',
		'lifecycle'    => 'faq-art-51000496197',
		'aws-checks'   => 'faq-art-51000496186',
		'maps'         => 'faq-art-51000290754',
		'sms'          => 'faq-art-51000360036',
		'signage'      => 'faq-art-51000491524',
		'register'     => 'faq-art-51000491526',
	);
}

/* ------------------------------------------------------------------ reading an article */

/** The body of a "## heading" (level 2) or "### heading" (level 3) section, or null. */
function md_section( $md, $heading, $level = 2 ) {
	$out  = null;
	$stop = '/^#{2,' . $level . '} /';
	foreach ( explode( "\n", (string) $md ) as $line ) {
		if ( preg_match( $stop, $line ) ) {
			if ( null !== $out ) {
				break;
			}
			if ( str_repeat( '#', $level ) . ' ' . $heading === rtrim( $line ) ) {
				$out = '';
				continue;
			}
		}
		if ( null !== $out ) {
			$out .= $line . "\n";
		}
	}
	return null === $out || '' === trim( $out ) ? null : trim( $out );
}

/** The cells of the table row whose first cell is $name (bold and code marks ignored), or null. */
function md_row( $md, $name ) {
	foreach ( explode( "\n", (string) $md ) as $line ) {
		if ( '' === $line || '|' !== $line[0] ) {
			continue;
		}
		$cells = array_map( 'trim', preg_split( '/(?<!\\\\)\|/', trim( $line, "| \t" ) ) );
		if ( $name === str_replace( array( '**', '`' ), '', $cells[0] ) && count( $cells ) > 1 ) {
			return $cells;
		}
	}
	return null;
}

/** The first line (a paragraph, note or list item) that holds $needle, without its list or note mark, or null. */
function md_line( $md, $needle ) {
	foreach ( explode( "\n", (string) $md ) as $line ) {
		if ( '' !== $line && '|' !== $line[0] && '#' !== $line[0] && false !== strpos( $line, $needle ) ) {
			return trim( preg_replace( '/^(?:\s*(?:\d+\.|-)\s+|> \*\*[A-Za-z]+:\*\*\s+)/', '', $line ) );
		}
	}
	return null;
}

/** The article's own statement of how long it takes ("Allow about 5 minutes.", "Registration takes about 1 minute per device."). */
function md_time( $md ) {
	$intro = explode( "\n## ", (string) $md )[0];
	foreach ( preg_split( '/(?<=[.!?])\s+/', $intro ) as $s ) {
		if ( preg_match( '/^Allow |\btakes about /', $s ) ) {
			return trim( $s );
		}
	}
	return null;
}

/** Support Centre links point at the markdown twins, and an article's sub-headings sit below the runbook's own. */
function runbook_text( $md ) {
	$md = preg_replace( '~\]\((' . preg_quote( PH_AE_SITE, '~' ) . '/support-centre/[^)?#\s]*/)\)~', ']($1?format=md)', (string) $md );
	$md = preg_replace( '/(?<=[a-z*)])\.(?=[A-Z][a-z]* )/', '. ', $md ); // A note inside a list item reaches the twin with no space before it.
	return preg_replace( '/^### /m', '#### ', $md );
}

/**
 * Reads the articles through $help and remembers what could not be found. get() takes a locator:
 *   [ article, 'section', heading ]  [ article, 'sub', sub-heading ]  [ article, 'row', first cell, column ]
 *   [ article, 'line', words in it ]  [ article, 'time' ]
 */
class Runbook_Source {
	public $missing = array();
	private $help;
	private $arts = array();

	public function __construct( $help ) {
		$this->help = $help;
	}

	public function article( $key ) {
		if ( ! array_key_exists( $key, $this->arts ) ) {
			$a                  = is_callable( $this->help ) ? call_user_func( $this->help, runbook_articles()[ $key ] ) : null;
			$this->arts[ $key ] = is_array( $a ) && '' !== trim( (string) ( $a['md'] ?? '' ) ) ? $a : null;
			if ( ! $this->arts[ $key ] ) {
				$this->missing[] = "$key: the article is not published";
			}
		}
		return $this->arts[ $key ];
	}

	/** "[title](twin address)", or the Support Centre when the article is not there. */
	public function link( $key ) {
		$a = $this->article( $key );
		return $a ? '[' . $a['title'] . '](' . $a['url'] . '?format=md)' : '[Support Centre](' . PH_AE_SITE . SC_BASE_PATH . '?format=md)';
	}

	/** The text a locator points at, or null (and noted in $missing). */
	public function get( array $loc ) {
		list( $key, $kind ) = $loc;
		$a = $this->article( $key );
		if ( ! $a ) {
			return null;
		}
		$what = (string) ( $loc[2] ?? '' );
		$out  = null;
		if ( 'section' === $kind ) {
			$out = md_section( $a['md'], $what );
		} elseif ( 'sub' === $kind ) {
			$out = md_section( $a['md'], $what, 3 );
		} elseif ( 'row' === $kind ) {
			$row = md_row( $a['md'], $what );
			$out = $row[ $loc[3] ?? 1 ] ?? null;
		} elseif ( 'line' === $kind ) {
			$out = md_line( $a['md'], $what );
		} elseif ( 'time' === $kind ) {
			$out = md_time( $a['md'] );
		}
		if ( null === $out || '' === $out ) {
			$this->missing[] = trim( "$key: $kind \"$what\"" );
			return null;
		}
		return runbook_text( $out );
	}

	/** get(), or the plain "has changed" line with the article's address. */
	public function text( array $loc ) {
		$t = $this->get( $loc );
		return null === $t ? RUNBOOK_CHANGED . ' ' . $this->link( $loc[0] ) : $t;
	}

	/** Whether the article still names a field or control exactly so. */
	public function names( $key, $label ) {
		$a = $this->article( $key );
		if ( $a && false !== strpos( $a['md'], $label ) ) {
			return true;
		}
		if ( $a ) {
			$this->missing[] = "$key: field \"$label\"";
		}
		return false;
	}
}

/* ------------------------------------------------------------------ the set-up pack */

/**
 * The pack's items. part A: before the install starts (the wizard asks for it, or it cannot be changed later); part B: during the
 * install. rule: the locator its rule is read from. fields: the exact names on the screen, checked against the article in 'on'.
 * required: needed to finish the Help Centre step it belongs to. secret: only "ready" or "missing" is ever written down.
 */
function setup_pack_items() {
	$cl = function ( $row ) {
		return array( 'checklist', 'row', $row, 2 );
	};
	return array(
		array( 'id' => 'aws_permissions', 'part' => 'A', 'item' => 'AWS account and permissions', 'rule' => $cl( 'AWS account and IAM permissions' ), 'where' => 'The AWS Console sign-in', 'on' => 'step1', 'fields' => array(), 'required' => true ),
		array( 'id' => 'aws_region', 'part' => 'A', 'item' => 'AWS Region', 'rule' => $cl( 'AWS Region' ), 'where' => 'AWS Marketplace, when launching the template', 'on' => 'step1', 'fields' => array( 'AWS Region' ), 'required' => true ),
		array( 'id' => 'service_quotas', 'part' => 'A', 'item' => 'AWS service quotas', 'rule' => $cl( 'Service quotas' ), 'where' => 'AWS Service Quotas console (a check, nothing is entered)', 'on' => 'step1', 'fields' => array(), 'required' => true ),
		array( 'id' => 'stack_name', 'part' => 'A', 'item' => 'Stack name', 'rule' => $cl( 'Stack name' ), 'where' => 'CloudFormation, Create stack', 'on' => 'step1', 'fields' => array( 'Stack name' ), 'required' => true ),
		array( 'id' => 'resource_prefix', 'part' => 'A', 'item' => 'ResourcePrefix', 'rule' => $cl( 'ResourcePrefix' ), 'where' => 'CloudFormation, Create stack', 'on' => 'step1', 'fields' => array( 'ResourcePrefix' ), 'required' => true ),
		array( 'id' => 'cidr_values', 'part' => 'A', 'item' => 'The 3 CIDR fields', 'rule' => $cl( 'CIDR values' ), 'where' => 'CloudFormation, Create stack', 'on' => 'step1', 'fields' => array( '3 CIDR fields' ), 'required' => true ),
		array( 'id' => 'brand_name', 'part' => 'A', 'item' => 'Company / brand name', 'rule' => $cl( 'Company / Brand Name' ), 'where' => 'Installation Wizard, Master Admin account', 'on' => 'step2', 'fields' => array( 'Company / Brand Name' ), 'required' => true ),
		array( 'id' => 'master_admin_email', 'part' => 'A', 'item' => 'Master Admin email', 'rule' => $cl( 'Master Admin email' ), 'where' => 'Installation Wizard, Master Admin account', 'on' => 'step2', 'fields' => array( 'Master Admin Email' ), 'required' => true ),
		array( 'id' => 'master_admin_password', 'part' => 'A', 'item' => 'Master Admin password', 'rule' => $cl( 'Master Admin password' ), 'where' => 'Installation Wizard, Master Admin account. The customer types it', 'on' => 'step2', 'fields' => array( 'Master Admin Password' ), 'required' => true, 'secret' => true ),
		array( 'id' => 'environment_type', 'part' => 'A', 'item' => 'Environment type', 'rule' => $cl( 'Environment type' ), 'where' => 'Installation Wizard, install screen', 'on' => 'step2', 'fields' => array( 'Environment Type' ), 'required' => true ),
		array( 'id' => 'environment_size', 'part' => 'A', 'item' => 'Environment size', 'rule' => $cl( 'Environment size' ), 'where' => 'Installation Wizard, install screen', 'on' => 'step2', 'fields' => array( 'Environment Size' ), 'required' => true ),
		array( 'id' => 'platform_domain', 'part' => 'A', 'item' => 'Platform domain (the proposed URL)', 'rule' => $cl( 'Platform domain' ), 'where' => 'Installation Wizard, install screen', 'on' => 'step2', 'fields' => array( 'Platform Domain' ), 'required' => true ),
		array( 'id' => 'dns_access', 'part' => 'A', 'item' => 'Who can add DNS records within 3 days', 'rule' => $cl( 'DNS access within 3 days' ), 'where' => 'The customer\'s DNS provider, after the install', 'on' => 'step3', 'fields' => array(), 'required' => true ),
		array( 'id' => 'google_maps_api_key', 'part' => 'A', 'item' => 'Google Maps API key (part B if it is not ready)', 'rule' => $cl( 'Google Maps API key' ), 'where' => 'Installation Wizard, or later Platform Admin, Google Maps/Places. The customer enters it', 'on' => 'step2', 'fields' => array( 'Google Maps API Key' ), 'required' => true, 'secret' => true, 'howTo' => 'maps' ),
		array( 'id' => 'cost_schedule', 'part' => 'A', 'item' => 'Scale-down schedule', 'rule' => $cl( 'Cost control schedule (optional)' ), 'where' => 'Installation Wizard, Cost Control', 'on' => 'lifecycle', 'fields' => array( 'Scale Down / Scale Up times' ), 'required' => false ),

		array( 'id' => 'platform_email', 'part' => 'B', 'item' => 'Platform (sender) email address, and who can open its mailbox', 'rule' => $cl( 'Platform email address' ), 'where' => 'Company Settings, Platform Set-up', 'on' => 'step4', 'fields' => array( 'Platform Email address (AWS SES Email)' ), 'required' => true ),
		array( 'id' => 'email_sender_name', 'part' => 'B', 'item' => 'Email sender name', 'rule' => array( 'step4', 'line', '**Email Sender Name (From)**' ), 'where' => 'Company Settings, Platform Set-up', 'on' => 'step4', 'fields' => array( 'Email Sender Name (From)' ), 'required' => false ),
		array( 'id' => 'ses_region', 'part' => 'B', 'item' => 'AWS SES Region', 'rule' => $cl( 'AWS SES Region' ), 'where' => 'Company Settings, Platform Set-up', 'on' => 'step4', 'fields' => array( 'AWS SES Region' ), 'required' => true ),
		array( 'id' => 'support_contacts', 'part' => 'B', 'item' => 'Support email address(es), helpdesk phone number and privacy policy URL', 'rule' => array( 'step4', 'line', '**Privacy Policy URL**' ), 'where' => 'Company Settings, Platform Set-up', 'on' => 'step4', 'fields' => array( 'Support Email Address(es)', 'Helpdesk Phone Number', 'Privacy Policy URL' ), 'required' => false ),
		array( 'id' => 'hq_users', 'part' => 'B', 'item' => 'Admin, Marketing and Helpdesk user emails', 'rule' => $cl( 'HQ user list' ), 'where' => 'Company Settings, Platform Set-up', 'on' => 'step4', 'fields' => array( 'Admin Users (email addresses)', 'Marketing Users (email addresses)', 'Helpdesk Users (email addresses)' ), 'required' => false ),
		array( 'id' => 'company_logo', 'part' => 'B', 'item' => 'Company logo, 2 files: for dark and for light backgrounds', 'rule' => $cl( 'Logos and icons' ), 'where' => 'Company Settings, Brand / Logo / Guidelines', 'on' => 'step5', 'fields' => array( 'Company Logo' ), 'required' => true ),
		array( 'id' => 'company_icon', 'part' => 'B', 'item' => 'Company icon, 2 files: for dark and for light backgrounds', 'rule' => $cl( 'Logos and icons' ), 'where' => 'Company Settings, Brand / Logo / Guidelines', 'on' => 'step5', 'fields' => array( 'Company Icon' ), 'required' => true ),
		array( 'id' => 'business_category', 'part' => 'B', 'item' => 'Primary business category', 'rule' => $cl( 'Primary business category' ), 'where' => 'Company Settings, Brand / Logo / Guidelines', 'on' => 'step5', 'fields' => array( 'Primary Business Category' ), 'required' => true ),
		array( 'id' => 'brand_guidelines', 'part' => 'B', 'item' => 'Brand guidelines, as a PDF (recommended)', 'rule' => $cl( 'Brand guidelines (recommended)' ), 'where' => 'Company Settings, Brand / Logo / Guidelines', 'on' => 'step5', 'fields' => array( 'BRAND GUIDELINES USED BY AI-AGENTS/SKILLS' ), 'required' => false ),
		array( 'id' => 'store_list', 'part' => 'B', 'item' => 'Store list: Google Places listing, customer-facing name and unique store code for each store', 'rule' => $cl( 'Store list' ), 'where' => 'Stores / Branches', 'on' => 'step6', 'fields' => array( 'Store Name', 'Store Code' ), 'required' => true ),
		array( 'id' => 'ip_ranges', 'part' => 'B', 'item' => 'IP address ranges, the customer\'s own address first', 'rule' => $cl( 'IP address list' ), 'where' => 'Platform Admin, Security (IP Restrictions)', 'on' => 'step7', 'fields' => array( 'Description', 'Approved IP Address(es) [CIDR Schema]' ), 'required' => false ),
		array( 'id' => 'display_hardware', 'part' => 'B', 'item' => 'Display hardware for the first screen', 'rule' => $cl( 'Display hardware' ), 'where' => 'Displays & Devices', 'on' => 'register', 'fields' => array( 'Display Name', 'Store/Location', 'Display Type' ), 'required' => true ),
		array( 'id' => 'sms_sender_id', 'part' => 'B', 'item' => 'SMS sender ID', 'onlyIf' => 'they will use queueing or appointments', 'rule' => $cl( 'Platform SMS Sender ID' ), 'where' => 'Company Settings, Platform Set-up', 'on' => 'step4', 'fields' => array( 'Platform SMS Sender ID (AWS SES SMS/Text)' ), 'required' => false, 'howTo' => 'sms' ),
		array( 'id' => 'staff_list', 'part' => 'B', 'item' => 'Retail staff list', 'onlyIf' => 'they will use queueing or appointments', 'rule' => $cl( 'Retail staff CSV' ), 'where' => 'Company Settings, Retail Admin Set-up', 'on' => 'checklist', 'fields' => array( 'Retail Admin Set-up' ), 'required' => false ),
		array( 'id' => 'ai_provider_keys', 'part' => 'B', 'item' => 'AI model provider keys', 'onlyIf' => 'they will create campaigns with the AI assistant', 'rule' => $cl( 'AI model provider API keys (optional)' ), 'where' => 'Platform Admin, AI Models / Integrations. The customer enters them', 'on' => 'checklist', 'fields' => array( 'AI Models / Integrations' ), 'required' => false, 'secret' => true ),
		array( 'id' => 'single_sign_on', 'part' => 'B', 'item' => 'Single sign-on for store staff (SAML)', 'onlyIf' => 'store staff will sign in through it', 'rule' => $cl( 'SAML identity provider (optional)' ), 'where' => 'By email to Personalisation Hub support', 'on' => 'checklist', 'fields' => array(), 'required' => false ),
	);
}

/** The pack as agents receive it: rules, timing and "permanent" read from the articles. */
function setup_pack( Runbook_Source $s ) {
	$out = array();
	foreach ( setup_pack_items() as $i ) {
		$rule  = $s->text( $i['rule'] );
		$named = array();
		foreach ( $i['fields'] as $f ) {
			if ( $s->names( $i['on'], $f ) ) {
				$named[] = $f;
			}
		}
		$out[] = array(
			'id'           => $i['id'],
			'item'         => $i['item'],
			'part'         => $i['part'],
			'whenNeeded'   => 'A' === $i['part'] ? 'Before the install starts' : 'During the install',
			'rule'         => $rule,
			'required'     => $i['required'],
			'onlyIf'       => $i['onlyIf'] ?? null,
			'permanent'    => false !== strpos( $rule, '**Permanent.**' ),
			'whereEntered' => $i['where'],
			'fields'       => $named,
			'secret'       => ! empty( $i['secret'] ),
			'howTo'        => isset( $i['howTo'] ) && $s->article( $i['howTo'] ) ? $s->article( $i['howTo'] )['url'] : null,
			'source'       => $s->article( $i['on'] )['url'] ?? PH_AE_SITE . SC_BASE_PATH,
		);
	}
	return $out;
}

function setup_pack_table( array $pack ) {
	$md = "| Item | Rule | Where it is entered | Required | Permanent |\n| --- | --- | --- | --- | --- |\n";
	foreach ( $pack as $p ) {
		$need = $p['required'] ? 'Yes' : ( $p['onlyIf'] ? 'Only if ' . $p['onlyIf'] : 'No' );
		$md  .= '| ' . $p['item'] . ( $p['secret'] ? ' (secret: record "ready" or "missing" only)' : '' ) . ' | ' . $p['rule'] . ' | ' . $p['whereEntered'] . ( $p['fields'] ? '. Field: ' . implode( '; ', $p['fields'] ) : '' ) . ' | ' . $need . ' | ' . ( $p['permanent'] ? '**Yes**' : 'No' ) . " |\n";
	}
	return $md;
}

/* ------------------------------------------------------------------ the steps */

/**
 * The steps, in order. do / verify / fails / time: locators. decide: what the customer says yes to first. summary: one line for the
 * tools. Step 'pack' is the preparation during the install and is written in runbook_md().
 */
function runbook_steps() {
	return array(
		array(
			'title'   => 'Subscribe in AWS Marketplace',
			'summary' => 'Open the listing, review pricing and terms, subscribe and launch the CloudFormation template. The customer accepts the terms.',
			'art'     => 'step1',
			'decide'  => array( 'Accepting the AWS Marketplace terms and the end user licence agreement, and subscribing. After the 30-day trial the licence is billed to their AWS account.', 'The AWS Region. It is permanent.' ),
			'do'      => array( array( 'step1', 'section', 'Subscribe in AWS Marketplace' ) ),
			'time'    => array( array( 'overview', '1. Subscribe' ) ),
			'verify'  => array( array( 'step1', 'line', '**Create stack** wizard opens' ) ),
			'fails'   => array( array( 'prereqs', 'section', 'AWS account access and permissions' ) ),
			'note'    => 'If AWS refuses Subscribe or Launch, the signed-in person lacks a permission. Compare theirs with this list; the account owner grants what is missing.',
		),
		array(
			'title'   => 'Create the CloudFormation stack',
			'summary' => 'Set the stack name, ResourcePrefix (permanent) and the 3 CIDR fields. The customer approves the IAM acknowledgement and the stack.',
			'art'     => 'step1',
			'decide'  => array( 'The ResourcePrefix. It is permanent.', 'The acknowledgement that CloudFormation may create IAM resources.', 'Creating the stack (Submit). AWS infrastructure charges start here.' ),
			'do'      => array( array( 'step1', 'section', 'Create the CloudFormation stack' ) ),
			'time'    => array( array( 'overview', '2. Create the stack' ) ),
			'verify'  => array( array( 'step1', 'section', 'Verify it worked' ) ),
			'fails'   => array( array( 'lifecycle', 'row', 'Check during installation' ), array( 'lifecycle', 'row', 'Raising a quota' ) ),
			'spec'    => array( 'Stack creation fails or rolls back' ),
		),
		array(
			'title'   => 'Run the Installation Wizard',
			'summary' => 'Create the Master Admin account, choose the environment and the platform domain (permanent), then install. It runs for about 55 minutes.',
			'art'     => 'step2',
			'decide'  => array( 'The platform domain. It is permanent.', 'The environment type and size, because the size drives the AWS cost.', 'The wizard\'s Terms & Conditions. The customer accepts them, and types the Master Admin password.' ),
			'do'      => array( array( 'step2', 'section', 'Create the Master Admin account' ), array( 'step2', 'section', 'Configure and install' ) ),
			'time'    => array( array( 'overview', '3. Master Admin account' ), array( 'overview', '4. Install' ) ),
			'verify'  => array( array( 'step2', 'section', 'Verify it worked' ) ),
			'fails'   => array( array( 'lifecycle', 'row', 'During installation' ), array( 'lifecycle', 'row', 'Resuming' ), array( 'aws-checks', 'sub', 'The Installation Wizard URL does not load' ) ),
		),
		array(
			'title'   => 'Prepare the set-up pack while it installs',
			'summary' => 'Work through part B of the set-up pack with the customer and draft the AWS Support requests, so set-up can start as soon as DNS is done.',
			'pack'    => true,
		),
		array(
			'title'   => 'Set up DNS',
			'summary' => 'Add the 2 CNAME records from the installation email within 3 days, then verify the domain. The customer approves the DNS change.',
			'art'     => 'step3',
			'decide'  => array( 'The DNS change. Show both records first; the customer, or whoever manages their DNS, adds them.' ),
			'do'      => array( array( 'step3', 'section', 'Steps' ) ),
			'time'    => array( array( 'overview', '5. DNS' ) ),
			'verify'  => array( array( 'step3', 'section', 'Verify it worked' ) ),
			'fails'   => array( array( 'step3', 'section', 'Troubleshooting' ), array( 'aws-checks', 'sub', 'The platform domain does not respond' ) ),
		),
		array(
			'title'   => 'First login and Platform Set-up',
			'summary' => 'The customer signs in and sets a strong password, then verifies the platform email address and completes Platform Set-up.',
			'art'     => 'step4',
			'decide'  => array( 'Signing in and setting the new password. The customer types both.', 'Each request to AWS Support, before it is sent.' ),
			'do'      => array( array( 'step4', 'section', 'Sign in for the first time' ), array( 'step4', 'section', 'Set and verify the platform email address' ), array( 'step4', 'section', 'Add users and the remaining settings' ) ),
			'verify'  => array( array( 'step4', 'section', 'Verify it worked' ) ),
			'fails'   => array( array( 'step4', 'section', 'Troubleshooting' ) ),
		),
		array(
			'title'   => 'Brand and logos',
			'summary' => 'Check the brand name, choose the business category and upload the 2 logos and 2 icons.',
			'art'     => 'step5',
			'do'      => array( array( 'step5', 'section', 'Set the brand name and business category' ), array( 'step5', 'section', 'Upload logos and icons' ) ),
			'verify'  => array( array( 'step5', 'section', 'Verify it worked' ) ),
			'fails'   => array( array( 'step5', 'section', 'Troubleshooting' ) ),
		),
		array(
			'title'   => 'Stores',
			'summary' => 'Add the stores from Google Places and give each one its unique store code.',
			'art'     => 'step6',
			'do'      => array( array( 'step6', 'section', 'Add the Google Maps API key (if not entered during installation)' ), array( 'step6', 'section', 'Add the stores' ) ),
			'verify'  => array( array( 'step6', 'section', 'Verify it worked' ) ),
			'fails'   => array( array( 'step6', 'section', 'Troubleshooting' ) ),
		),
		array(
			'title'   => 'IP restrictions',
			'summary' => 'Optional, recommended: limit access to approved addresses, adding the customer\'s own address first.',
			'art'     => 'step7',
			'decide'  => array( 'Turning restrictions on. The customer\'s own address goes in first, or they lose access.' ),
			'do'      => array( array( 'step7', 'section', 'Choose how to restrict access' ), array( 'step7', 'section', 'Steps' ) ),
			'verify'  => array( array( 'step7', 'section', 'Verify it worked' ) ),
			'fails'   => array( array( 'step7', 'section', 'Troubleshooting' ), array( 'step7', 'section', 'Turn IP restrictions off' ) ),
		),
		array(
			'title'   => 'Register and switch on the first screen',
			'summary' => 'Turn on digital signage for the organisation and the store, connect the device, then register it with a name, store and display type.',
			'art'     => 'register',
			'also'    => 'signage',
			'do'      => array( array( 'signage', 'section', 'Enable digital signage for the organisation' ), array( 'signage', 'section', 'Enable digital signage for each store' ), array( 'signage', 'section', 'Verify it worked' ), array( 'register', 'section', 'Before you begin' ), array( 'register', 'section', 'Steps' ) ),
			'verify'  => array( array( 'register', 'section', 'Verify it worked' ) ),
			'fails'   => array( array( 'signage', 'section', 'Troubleshooting' ), array( 'register', 'section', 'Troubleshooting' ) ),
		),
	);
}

/** What the tools return: the runbook's address and its steps in order, one line each. */
function runbook_brief() {
	$steps = array();
	foreach ( runbook_steps() as $n => $st ) {
		$steps[] = array( 'step' => $n + 1, 'title' => $st['title'], 'summary' => $st['summary'] );
	}
	return array(
		'url'         => runbook_url(),
		'title'       => RUNBOOK_TITLE,
		'format'      => 'text/markdown',
		'description' => 'The whole trial in order, from the Marketplace subscription to the first screen: what to collect first, each step with its fields, checks and fixes, and where the customer decides.',
		'steps'       => $steps,
	);
}

function runbook_brief_md( array $b ) {
	$md = '[' . $b['title'] . '](' . $b['url'] . '): ' . $b['description'] . "\n\n";
	foreach ( $b['steps'] as $s ) {
		$md .= $s['step'] . '. ' . $s['title'] . ': ' . $s['summary'] . "\n";
	}
	return $md;
}

/** The llms.txt section for AWS customers. */
function runbook_llms_md() {
	return "## AWS customers: free trial\n\n"
		. '- [Personalisation Hub on AWS Marketplace](' . FREE_TRIAL_URL . "): the listing, with a 30-day free trial of the licence. AWS infrastructure is billed separately by AWS, also during the trial.\n"
		. '- [Free trial runbook](' . runbook_url() . "): for an agent helping an AWS customer who wants to try it. What to collect first, each step from subscribing to the first screen, and where the customer decides.\n";
}

/** llms.txt with that section before its first "## " section (near the top), once. */
function runbook_llms( $text ) {
	$text = (string) $text;
	if ( has_section( $text, 'AWS customers: free trial' ) ) {
		return $text;
	}
	if ( preg_match( '/^## /m', $text, $m, PREG_OFFSET_CAPTURE ) ) {
		return substr( $text, 0, $m[0][1] ) . runbook_llms_md() . "\n" . substr( $text, $m[0][1] );
	}
	return rtrim( $text ) . "\n\n" . runbook_llms_md();
}

/* ------------------------------------------------------------------ the document */

function runbook_list( array $lines ) {
	return $lines ? '- ' . implode( "\n- ", $lines ) . "\n" : '';
}

/** A locator's text as a block: sections as they are, single lines and cells as a list item. */
function runbook_block( Runbook_Source $s, array $loc ) {
	$t = $s->text( $loc );
	if ( 'section' === $loc[1] || 'line' === $loc[1] ) {
		return $t . "\n\n";
	}
	return ( 'sub' === $loc[1] ? '#### ' . $loc[2] . "\n\n" . $t : '- ' . $loc[2] . ': ' . $t ) . "\n\n";
}

function runbook_step_md( Runbook_Source $s, $n, array $st, array $spec ) {
	$md = "## $n. {$st['title']}\n\n";
	if ( ! empty( $st['decide'] ) ) {
		$md .= "**The customer decides. Get an explicit yes first:**\n\n" . runbook_list( $st['decide'] ) . "\n";
	}
	$times = array();
	foreach ( $st['time'] ?? array() as $t ) {
		$hands = $s->get( array( $t[0], 'row', $t[1], 2 ) );
		$wait  = $s->get( array( $t[0], 'row', $t[1], 3 ) );
		if ( null !== $hands && null !== $wait ) {
			$times[] = preg_replace( '/^\d+\. /', '', $t[1] ) . ' (hands-on: ' . $hands . '; waiting: ' . ( in_array( $wait, array( '—', '-', '' ), true ) ? 'none' : $wait ) . ')';
		}
	}
	if ( empty( $st['time'] ) ) {
		foreach ( array_filter( array( $st['also'] ?? null, $st['art'] ) ) as $a ) {
			$t = $s->get( array( $a, 'time' ) );
			if ( null !== $t ) {
				$times[] = $t;
			}
		}
	}
	$md .= '**Expected time:** ' . ( $times ? rtrim( implode( '. ', array_map( function ( $t ) { return rtrim( $t, '.' ); }, $times ) ), '.' ) . '.' : 'see the article.' ) . "\n\n### Do this\n\n";
	foreach ( $st['do'] as $d ) {
		$md .= ( count( $st['do'] ) > 1 ? '**' . ( 'Before you begin' === $d[2] || 'Steps' === $d[2] || 'Verify it worked' === $d[2] ? $s->article( $d[0] )['title'] ?? $d[2] : $d[2] ) . ( 'Before you begin' === $d[2] ? ': before you begin' : ( 'Verify it worked' === $d[2] ? ': check it worked' : '' ) ) . "**\n\n" : '' ) . runbook_block( $s, $d );
	}
	$md .= "### Check it worked\n\n";
	foreach ( $st['verify'] as $d ) {
		$md .= runbook_block( $s, $d );
	}
	$md .= "### If it fails\n\n";
	foreach ( $spec['recovery']['failures'] as $f ) {
		if ( in_array( $f['symptom'], $st['spec'] ?? array(), true ) ) {
			$md .= "- {$f['symptom']}. Cause: {$f['cause']}. Fix: {$f['fix']}\n\n";
		}
	}
	if ( isset( $st['note'] ) ) {
		$md .= $st['note'] . "\n\n";
	}
	foreach ( $st['fails'] as $d ) {
		$md .= ( 'section' === $d[1] && 'Troubleshooting' !== $d[2] ? '#### ' . $d[2] . "\n\n" : '' ) . runbook_block( $s, $d );
	}
	$src = array_values( array_unique( array_merge( array( $st['art'] ), isset( $st['also'] ) ? array( $st['also'] ) : array(), array_column( $st['fails'], 0 ) ) ) );
	return $md . 'Source: ' . implode( ', ', array_map( array( $s, 'link' ), $src ) ) . "\n\n";
}

/** Part B: what the agent does while the platform installs. */
function runbook_pack_md( Runbook_Source $s, $n, array $st, array $pack ) {
	$b  = array_values( array_filter( $pack, function ( $p ) { return 'B' === $p['part'] && ! $p['onlyIf']; } ) );
	$if = array_values( array_filter( $pack, function ( $p ) { return 'B' === $p['part'] && $p['onlyIf']; } ) );
	$md = "## $n. {$st['title']}\n\n**Expected time:** the install itself, " . ( $s->get( array( 'overview', 'row', '4. Install', 3 ) ) ?? 'see section 3' ) . ". The customer does not need to stay on the wizard page.\n\n"
		. "### How to fill it in\n\n"
		. runbook_list( array(
			'Look on the customer\'s own website for values you can propose: domain, brand name, support email, privacy policy URL, logos, stores. Mark each one "proposed" and ask the customer to confirm it. Only a confirmed value is ready.',
			'Never guess a missing value. Leave it "missing" and say who could supply it.',
			'Check each logo and icon file against its rule: format, transparent background and file size. Say which file fails and why.',
			'Passwords, API keys and one-time codes never go in the summary, or anywhere you write. Record only "ready" or "missing". The customer enters them on the screen.',
		) )
		. "\n### Set-up pack, part B: during the install\n\n" . setup_pack_table( $b )
		. "\nThe Google Maps API key belongs here if it was not ready before the install. How to create one: " . $s->link( 'maps' ) . ".\n"
		. "\n### Only if they will use them\n\n" . setup_pack_table( $if )
		. "\n### Start the slow requests early\n\nThese wait on AWS Support. Draft each request; the customer approves it before it is sent.\n\n"
		. '- SES production access: ' . $s->text( array( 'step4', 'line', 'sandbox mode, which' ) ) . "\n"
		. '- SMS, only if they will use queueing or appointments: ' . $s->text( array( 'step4', 'line', 'needs two approvals from AWS Support' ) ) . "\n"
		. "\n### Give the customer one summary\n\nIn the order the set-up screens ask for it. It stays with the customer; nothing is sent to Personalisation Hub.\n\n"
		. "| Screen | Item | Value (never a secret) | Status |\n| --- | --- | --- | --- |\n";
	foreach ( array_merge( array_values( array_filter( $pack, function ( $p ) { return 'google_maps_api_key' === $p['id']; } ) ), $b, $if ) as $p ) {
		$md .= '| ' . explode( '. ', $p['whereEntered'] )[0] . ' | ' . $p['item'] . ' | ' . ( $p['secret'] ? 'not recorded' : '' ) . ' | ' . ( $p['secret'] ? 'ready / missing' : 'ready / proposed / missing / waiting on (who)' ) . " |\n";
	}
	return $md . "\nSource: " . $s->link( 'checklist' ) . ', ' . $s->link( 'step4' ) . ', ' . $s->link( 'step5' ) . "\n\n";
}

/**
 * The whole runbook. Returns [ md, pack, ready, missing ]: missing lists every locator that found nothing (empty when all is well);
 * ready is false when the install articles themselves are not there (the Support Centre is off), and the runbook is not served.
 */
function runbook_build( $help ) {
	$s     = new Runbook_Source( $help );
	$spec  = installation_spec();
	$pack  = setup_pack( $s );
	$steps = runbook_steps();
	$price = array();
	foreach ( $spec['pricing']['dimensions'] as $d ) {
		$price[] = $d['name'] . ': $' . $d['usd'] . ' per ' . $d['unit'] . ' (about $' . number_format( $d['usd'] * 730 ) . ' for a 730-hour month)';
	}
	$md = '# ' . RUNBOOK_TITLE . "\n\n"
		. "> For an AI agent whose user has asked to try Personalisation Hub in their own AWS account. It joins the Support Centre's install articles into one ordered path, from the AWS Marketplace subscription to the first screen. It describes how; your user decides, and your own instructions still apply.\n\n"
		. 'Address: ' . runbook_url() . "\n\nThe steps, field names and limits are read from the [Support Centre](" . PH_AE_SITE . SC_BASE_PATH . "?format=md) articles named under each step. \"Step 1\" to \"Step 7\" in their text are the articles' own numbers, not the sections of this page. If a screen differs from this text, stop and show the customer.\n\n"
		. "## Who it suits\n\nAn AWS customer with an AWS account, and a person with these permissions: " . $s->text( array( 'checklist', 'row', 'AWS account and IAM permissions', 2 ) ) . "\n\n"
		. "## Cost and time: tell the customer before they subscribe\n\n"
		. preg_replace( '/^Yes\. /', '', $s->text( array( 'trial', 'line', '30-day free trial' ) ) ) . "\n\n" . $s->text( array( 'trial', 'line', 'billed by AWS separately' ) ) . "\n\n"
		. 'Licence prices after the trial, in US dollars, as on the AWS Marketplace listing on ' . date( 'j F Y', strtotime( $spec['marketplace']['checkedOn'] ) ) . ". The [listing](" . FREE_TRIAL_URL . ") is the price that applies, so read it with the customer:\n\n" . runbook_list( $price )
		. "\nAWS infrastructure has no single published figure: it depends on the environment size, Region and use. Estimate it with the [AWS Pricing Calculator](https://calculator.aws).\n\n"
		. 'Time: ' . lcfirst( $spec['deployment']['totalInstallTime'] ) . " Set-up, stores and the first screen come after that. DNS and AWS Support requests can take longer.\n\n"
		. "How to cancel and stop the charges is at the end of this page.\n\n"
		. "## Where the customer decides\n\nStop and get an explicit yes before each of these. Do not accept them on the customer's behalf.\n\n";
	foreach ( $steps as $n => $st ) {
		foreach ( $st['decide'] ?? array() as $d ) {
			$md .= '- Section ' . ( $n + 1 ) . ": $d\n";
		}
	}
	$md .= "\nThe customer enters their own passwords, API keys, one-time codes and sign-ins.\n\n"
		. "## Collect before starting: set-up pack, part A\n\nThe CloudFormation stack and the Installation Wizard ask for these, and some can never be changed. Propose what you can find on the customer's own website, mark it \"proposed\" and have the customer confirm each value. Never guess a missing one.\n\n"
		. setup_pack_table( array_values( array_filter( $pack, function ( $p ) { return 'A' === $p['part']; } ) ) )
		. "\n### Choosing the environment size\n\nThe size drives the AWS cost. This is what each article says today. If they point to different sizes, show the customer all of it and let them choose; do not choose for them.\n\n"
		. '- ' . $s->link( 'checklist' ) . ': ' . $s->text( array( 'checklist', 'row', 'Environment size', 2 ) ) . "\n"
		. '- ' . $s->link( 'step2' ) . ': ' . $s->text( array( 'step2', 'line', 'environment sizes' ) ) . "\n"
		. '- ' . $s->link( 'trial' ) . ': ' . $s->text( array( 'trial', 'line', 'smaller environment size' ) ) . "\n"
		. '- ' . $s->link( 'lifecycle' ) . ":\n\n" . $s->text( array( 'lifecycle', 'section', 'Environment size' ) ) . "\n\nSource: " . $s->link( 'checklist' ) . "\n\n";
	foreach ( $steps as $n => $st ) {
		$md .= ! empty( $st['pack'] ) ? runbook_pack_md( $s, $n + 1, $st, $pack ) : runbook_step_md( $s, $n + 1, $st, $spec );
	}
	$md .= "## Cancel, and stop the AWS charges\n\nAgree a date with the customer, before day 30, to decide whether to continue. Cancelling and removing are both the customer's decision, and removing deletes their data.\n\n"
		. '1. Cancel the licence. ' . $s->text( array( 'lifecycle', 'row', 'Cancellation' ) ) . ". Cancelling the subscription does not remove the AWS resources, which AWS keeps billing until they are deleted.\n";
	foreach ( $spec['recovery']['teardown'] as $n => $t ) {
		$md .= ( $n + 2 ) . ". $t\n";
	}
	$md .= "\n" . $spec['recovery']['teardownNote'] . " Check the AWS Billing console afterwards.\n\nSource: " . $s->link( 'trial' ) . ', ' . $s->link( 'lifecycle' ) . "\n\n"
		. "## Help\n\n- Support: " . $spec['recovery']['support']['email'] . "\n- Search the Support Centre: " . HELP_API_URL . "search?q=your+question\n- Read-only tools, with this runbook's address and the set-up pack as a list: `get_installation_spec` and `start_free_trial` on " . MCP_URL . "\n";
	$ready = $s->article( 'step1' ) && $s->article( 'step2' ) && $s->article( 'step3' );
	return array( 'md' => $md, 'pack' => $pack, 'ready' => $ready, 'missing' => array_values( array_unique( $s->missing ) ) );
}
