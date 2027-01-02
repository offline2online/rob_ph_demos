<?php
/**
 * The security point, in one place (24 Dec 2026, ticket CxXjJCQ1xd1Wp6LxGYyW; ph-website/README.md -> "Cyber security as a core selling
 * point"). /digital-signage/, every comparison and alternatives page and the 2027 guide take these words from here; none has its own.
 *
 * What may be said, and its source (Help Centre, read 24 December 2026): sec_src(). What may not (tests/security-claim.test.php):
 * "unhackable", "cannot be hacked" or a bare "the most secure"; that access is closed by default (IP restrictions are optional, and until one
 * is active every address has access); that nothing is public (the load balancer and some campaign files are); a certification for
 * Personalisation Hub; that a named vendor is insecure, was breached or shares infrastructure unless its own page says so. So the claim is
 * conditional, and the line about shared infrastructure names no vendor.
 * SEC_QUEUE: the same claim for the queue and appointment comparison pages (2 Jan 2027, ticket tANfUEpExHQXUY7Hzv89). Without it, every
 * function returns the signage words unchanged.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** Every page carries these words. */
const SEC_CORE = 'signage that runs behind your own firewalls, inside your own security perimeter, to minimise your exposure to cyber attacks';
const SEC_ROW  = 'Security and hosting';
/** What the queue and appointment pages compare, in place of "signage". */
const SEC_QUEUE = 'queue and appointment software';

/** The core words about $what: "signage that runs ..." or "queue and appointment software that runs ...". */
function sec_core( $what = 'signage' ) {
	return $what . substr( SEC_CORE, strlen( 'signage' ) );
}

/** The claim: for whom Personalisation Hub is the right choice, then for whom a vendor-hosted platform is. */
function sec_claim( $what = 'signage' ) {
	return 'If you want ' . sec_core( $what ) . ', Personalisation Hub is the right choice.';
}
function sec_mirror() {
	return 'If you are happy with shared infrastructure, a vendor-hosted platform may suit you.';
}

/** First line of "When Personalisation Hub suits better". */
function sec_suits( $what = 'signage' ) {
	return 'You want ' . sec_core( $what ) . ( SEC_QUEUE === $what
		? ': the platform runs in your own AWS account and private VPC, and shoppers\' names and mobile numbers are stored there.'
		: ': the platform runs in your own AWS account and private VPC, shopper and loyalty data stays there, and bid requests carry no shopper data.' );
}

/** The mirror line of "When <vendor> may suit better": about the reader, never about how that vendor hosts. */
function sec_vendor_suits() {
	return 'You are happy with a vendor-hosted platform, and do not need it inside your own security perimeter.';
}

/** Personalisation Hub's cell in a "Security and hosting" row. */
function sec_cell( $whose = 'the retailer\'s' ) {
	return "Self-hosted in $whose own AWS account (VPC), inside $whose own security perimeter. It is not multi-tenant and has no shared database. The database, files and cache are encrypted at rest with customer-managed keys, and data in transit uses TLS. Access can be restricted to approved IP ranges.";
}

/** Where each statement comes from. */
function sec_src() {
	return array(
		'Help Centre: "Where is my data stored and how is the platform secured?" (faq/data/articles/faq-art-security-and-data.json)',
		'Help Centre: "AWS deployment: resources provisioned" (faq/data/articles/faq-art-51000496164.json)',
		'Help Centre: "Step 7 — Restrict platform access by IP address" (faq/data/articles/faq-art-51000463209.json)',
	);
}
