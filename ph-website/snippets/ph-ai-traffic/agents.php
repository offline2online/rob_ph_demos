<?php
/**
 * PH AI Traffic: the one maintained list of AI agents and crawlers. A new agent is one line in 'agents'.
 *
 *   token     what the agent sends in its User-Agent (matched case-insensitively, as a whole word)
 *   agent     the name stored in the daily aggregate
 *   operator  the company running it
 *   purpose   training | ai-search | user-fetch   (labels below; signed-agent and agent-endpoint are set by main.php)
 *   ranges    optional: the operator's published IP range file(s) for this agent. A hit from inside a range is stored as
 *             verified; anything else (no published list, list not fetched yet, IP outside it) is stored as claimed.
 *
 * More specific tokens first: the first match wins (Claude-SearchBot and Claude-User before ClaudeBot is not needed, as
 * matching is whole-word, but keep user-triggered fetchers above their operator's crawlers anyway for readability).
 * Tests: php ph-website/tests/ai-traffic.test.php
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

return array(
	'purposes' => array(
		'training'       => 'Training crawler',
		'ai-search'      => 'AI search crawler',
		'user-fetch'     => 'User-triggered fetch',
		'signed-agent'   => 'AI agent (signed)',
		'agent-endpoint' => 'Agent endpoint',
	),
	'agents'   => array(
		// User-triggered fetches: an AI fetching a page for a person right now.
		array( 'token' => 'ChatGPT-User', 'agent' => 'ChatGPT-User', 'operator' => 'OpenAI', 'purpose' => 'user-fetch', 'ranges' => array( 'https://openai.com/chatgpt-user.json' ) ),
		array( 'token' => 'Claude-User', 'agent' => 'Claude-User', 'operator' => 'Anthropic', 'purpose' => 'user-fetch' ),
		array( 'token' => 'Perplexity-User', 'agent' => 'Perplexity-User', 'operator' => 'Perplexity', 'purpose' => 'user-fetch', 'ranges' => array( 'https://www.perplexity.com/perplexity-user.json' ) ),
		array( 'token' => 'Meta-ExternalFetcher', 'agent' => 'Meta-ExternalFetcher', 'operator' => 'Meta', 'purpose' => 'user-fetch' ),
		array( 'token' => 'MistralAI-User', 'agent' => 'MistralAI-User', 'operator' => 'Mistral', 'purpose' => 'user-fetch' ),
		// AI search crawlers.
		array( 'token' => 'OAI-SearchBot', 'agent' => 'OAI-SearchBot', 'operator' => 'OpenAI', 'purpose' => 'ai-search', 'ranges' => array( 'https://openai.com/searchbot.json' ) ),
		array( 'token' => 'Claude-SearchBot', 'agent' => 'Claude-SearchBot', 'operator' => 'Anthropic', 'purpose' => 'ai-search' ),
		array( 'token' => 'PerplexityBot', 'agent' => 'PerplexityBot', 'operator' => 'Perplexity', 'purpose' => 'ai-search', 'ranges' => array( 'https://www.perplexity.com/perplexitybot.json' ) ),
		array( 'token' => 'DuckAssistBot', 'agent' => 'DuckAssistBot', 'operator' => 'DuckDuckGo', 'purpose' => 'ai-search' ),
		array( 'token' => 'YouBot', 'agent' => 'YouBot', 'operator' => 'You.com', 'purpose' => 'ai-search' ),
		// Training crawlers.
		array( 'token' => 'GPTBot', 'agent' => 'GPTBot', 'operator' => 'OpenAI', 'purpose' => 'training', 'ranges' => array( 'https://openai.com/gptbot.json' ) ),
		array( 'token' => 'ClaudeBot', 'agent' => 'ClaudeBot', 'operator' => 'Anthropic', 'purpose' => 'training' ),
		array( 'token' => 'anthropic-ai', 'agent' => 'anthropic-ai', 'operator' => 'Anthropic', 'purpose' => 'training' ),
		array( 'token' => 'CCBot', 'agent' => 'CCBot', 'operator' => 'Common Crawl', 'purpose' => 'training' ),
		array( 'token' => 'Bytespider', 'agent' => 'Bytespider', 'operator' => 'ByteDance', 'purpose' => 'training' ),
		array( 'token' => 'Meta-ExternalAgent', 'agent' => 'Meta-ExternalAgent', 'operator' => 'Meta', 'purpose' => 'training' ),
		array( 'token' => 'Amazonbot', 'agent' => 'Amazonbot', 'operator' => 'Amazon', 'purpose' => 'training' ),
		array( 'token' => 'cohere-ai', 'agent' => 'cohere-ai', 'operator' => 'Cohere', 'purpose' => 'training' ),
		// Applebot also fetches for Apple Intelligence (it sends Applebot either way; Applebot-Extended is a robots.txt token only).
		array( 'token' => 'Applebot', 'agent' => 'Applebot', 'operator' => 'Apple', 'purpose' => 'training', 'ranges' => array( 'https://search.developer.apple.com/applebot.json' ) ),
	),
	// Signature-Agent (Web Bot Auth) hosts we can name. Any other signed request is operator "Other".
	'signers'  => array(
		'chatgpt.com' => 'OpenAI',
		'openai.com'  => 'OpenAI',
	),
);
