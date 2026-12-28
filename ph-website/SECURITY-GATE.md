# Security gate: agent endpoint release

The go-live gate for the site-wide agent endpoint release (seven tickets, one release). Design: project document "Agent endpoint release: design and build guide", section 6. Written by the build session for the gate ticket; findings were found by reading the code of every endpoint on the train and attacking it with the offline harnesses (no production traffic was sent from the build sandbox).

**Status: every high and critical finding is fixed on the train. The gate is not closed until the three post-deploy items in section 5 are done by the PH Website session.**

## 1. Scope

| Endpoint | Code |
| --- | --- |
| `GET /wp-json/ph-agent/v1/tools`, `/tools/{name}?args=` | `snippets/ph-agent-endpoint/main.php`, `tools.php` |
| Markdown twins `?format=md` (allow-listed pages, industries, blog, Support Centre; since 10646 1.10.0 every other published page that is neither password-protected nor noindex) | `ph-agent-endpoint`, `ph-industry-enhancements/md.php`, `ph-blog`, `ph-support-centre` |
| `/llms-full.txt`, `/.well-known/mcp.json` and the `robots_txt` filter (9 Nov 2026: public, read-only, cached, no input) | `ph-agent-endpoint/main.php`, `tools.php`, `ph-industry-enhancements/ai-surface.php` |
| `/llms.txt` and the `ph_llms_txt` filter | `ph-industry-enhancements/llms.php` plus each snippet's section |
| `GET /help-api/search`, `GET /help-api/article` | `backlog-tracker/functions/help-search.js`, reached through `https://personalisationhub.com/help-api/*` (`ph-agent-endpoint/proxy.php`, 1.8.0) |
| `POST /help-api/mcp` (remote MCP server) | same file, reached through `https://personalisationhub.com/mcp` (same proxy) |
| `https://personalisationhub.com/help-api/*` and `/mcp` (14 Nov 2026): server-side proxy; fixed upstream, allow-listed paths only (no traversal), request headers allow-listed (no cookies or client address forwarded), body ≤ 64 KB, 6 s / 12 s timeouts answering 504/502 with no upstream detail, upstream redirects refused, console addresses rewritten in every answer | `ph-agent-endpoint/proxy.php`, `main.php` |
| `/go/free-trial/`, `/go/demo/` (tracked CTA hop) | `ph-agent-endpoint/main.php`, `tools.php` |
| `POST /wp-json/ph-site/v1/tour-brand` and `GET\|HEAD /industries/tour/brand/<id>/<slot>.<ext>` (4 Dec 2026): the walkthrough's visitor logo, served from this site; public, unauthenticated, the only server-side fetch a visitor can cause on this snippet (section 3.9) | `ph-industry-enhancements/tour.php` (`tour_brand_handle()`, `tour_brand_serve()`, `tour_brand_bytes()`) |
| PH Blog snippet output (the blog's open security review) | `snippets/ph-blog/` |
| `ph-blog/upload-image`, `ph-blog/create-post`, `ph-blog/update-post` (WordPress Abilities API via the MCP Adapter): authenticated, admin-only write abilities, no public route; permissions `upload_files`, `publish_posts`, `edit_post`; schema-validated inputs with unknown keys refused; SSRF guarded by `wp_safe_remote_get` (via `download_url`), https only, 15 MB, image types only | `snippets/ph-blog/abilities.php` |

## 2. Findings and fixes

Severity: Critical = takes the site or data; High = unauthenticated abuse or bypass of a control the release relies on; Medium = weakens a control or leaks a little; Low = hygiene.

| Id | Sev | Finding | Fix (on this train) | Test |
| --- | --- | --- | --- | --- |
| PT-01 | **High** | The help API's rate limit keyed on the **first** `X-Forwarded-For` entry, which the caller writes. Changing the header bought a fresh budget on every request, so the 429s, the abuse alert and the top-offender list could all be dodged. | Client = the edge's `Fastly-Client-IP`; otherwise count from the **right** (the entry before the last hop), so anything a caller prepends only moves entries left. `help-search.js` `clientIp()`. | `help-search.test.js` 5c: five spoofed headers, one budget; edge address has its own budget |
| PT-04 | **High** | `ph-agent/v1/tools/{name}` had no rate limit, and each distinct `args` string created its own 5-minute transient, so a loop of unique queries filled `wp_options`. | Fixed-window limit of 120 requests a minute per address (hashed with the site salt, never stored): `429`, `Retry-After`, `Cache-Control: no-store`. Cache key built from sorted decoded args (`args_key()`), so equivalent calls share one entry. Limit adjustable with the `ph_ae_rate_max_tools` filter. | `tests/run.php`: 120 pass, 121st is 429; key order independent |
| PT-02 | Medium | Every `/go/…` hit read and rewrote the `ph_ae_cta_log` option: an unauthenticated write on each request. | 30 hops a minute per address are recorded; beyond that the visitor is still redirected but nothing is written. | `tests/run.php`: 31st hop is over the limit, another address is not |
| PT-03 | Medium | An MCP batch of up to 20 messages cost one unit of rate limit, a 20-fold amplification onto the WordPress tools route. | A batch is charged one unit per message. | `help-search.test.js` 5c |
| PT-05 | Medium | WordPress reflects any `Origin` and sends `Access-Control-Allow-Credentials: true` on REST responses. Harmless today (public, read-only, no cookies), but it would turn into a hole the day any of these routes read the logged-in user. | `rest_pre_serve_request` filter on `/ph-agent/v1` only: `Access-Control-Allow-Origin: *`, credentials header removed, `nosniff`, `Cross-Origin-Resource-Policy: cross-origin`. | `tests/run.php` registers the filter; live header check in `e2e-live.mjs` |
| PT-06 | Medium | `/help-api/article` returns JSON or markdown at one URL depending on `Accept`, with `Cache-Control: public` and no `Vary`: a shared cache could serve markdown to a JSON client (cache poisoning by one request with the other `Accept`). | `Vary: Accept` on the response. | `help-search.test.js` 5c; live in `e2e-live.mjs` |
| PT-07 | Low | The "Unknown argument" tool error echoed the caller's key name unfiltered into text an LLM then reads. | Key is reduced to `[\w .\/-]` and 40 characters, as the enum error already was. | `tests/run.php` |
| PT-08 | Low | The blog's markdown twin lacked `X-Content-Type-Options: nosniff`. | Header added. | `e2e-live.mjs` (twin content type) |

No critical findings. No open high findings.

### Accepted residual risk (not findings)

* **R-1 Per-instance counters.** The help API's buckets live in each Cloud Function instance (`maxInstances: 10`), so a determined client spread across instances can get up to ten times the limit. The 5-minute cache in front of WordPress (WP_TTL 5 min, 4 s timeout, 256 KB cap) bounds what that costs. Moving the counters to Firestore would add a write per request; not worth it at this traffic. Revisit if the abuse alert fires.
* **R-2 `REMOTE_ADDR` behind a proxy. CLOSED (4 Nov 2026, Rob).** The WordPress limit keys on `REMOTE_ADDR`. Checked on 4 Nov 2026: behind Cloudflare, WordPress sees the real client address in `REMOTE_ADDR`, not a Cloudflare range, so visitors do not share one budget. No filter or `ph_ae_rate_max_tools` change is needed. Re-check only if the CDN or proxy setup changes; a `429` on the tool route in the first minute of normal use would be the sign.
* **R-3 The publishing account stays admin** (Rob, 3 Nov 2026). Moving the `ph-mcp` account on the personalisationhub.com WordPress MCP to least privilege is out of scope for this release.

## 3. Pen test checklist and results

"Offline" = proved by the tests listed; "Live" = also checked by `e2e-live.mjs` on production.

### 3.1 Injection in tool arguments

| Test | Result |
| --- | --- |
| Every argument is validated against the tool's `inputSchema` before anything reads it: type, `enum`, `minLength`/`maxLength`, integer range, unknown keys refused (`validate_args`) | Pass (offline; Live) |
| SQL, shell and template payloads in `query`, `slug`, `url` (`' OR 1=1`, `$(id)`, `{{7*7}}`, `<script>`) | Pass: `slug` is an enum; `query` is only tokenised and scored in memory (PHP and Node), never reaches a database query or a shell |
| `args` that is not JSON, not an object, a list, `null`, 2001+ characters, nested arrays | Pass: `isError`, no cache entry (`tests/run.php`, Live) |
| Wrong types (`limit` as string or float, `query` as array) | Pass: refused |
| Prototype pollution in MCP `arguments` (`__proto__`, `constructor`) | Pass: arguments are only serialised into a query string for the fixed WordPress origin and validated there |

### 3.2 Path traversal and SSRF via `get_help_article`

The tool never fetches what the caller sends. It normalises the URL to a `/support-centre/…` path (`help_article_path`) and looks it up by **equality** against the paths of the articles that are visible right now.

| Input | Result |
| --- | --- |
| `https://evil.example/support-centre/x/`, `https://personalisationhub.com.evil.example/…`, `https://user@personalisationhub.com/…` | Refused (host and user-info checks) |
| `…/support-centre/../wp-admin/`, `%2e%2e`, `%2f`, `%5c`, `%00`, `//`, backslash, control characters | Refused |
| `http://169.254.169.254/latest/meta-data/`, `file:///etc/passwd`, `ftp://…`, `javascript:` | Refused (scheme and host) |
| `/digital-signage/`, `/support-centre/` (no article) | Refused |
| A well-formed path for a draft, out-of-range or unknown article | "No published Support Centre article", nothing else revealed |
| Help API `article?id=` with `../../etc/passwd`, `x'; DROP`, `%00`, 5000 characters | `404`; the id is only compared with Firestore ids in memory |
| Help API markdown twin fetch | Fixed origin: only URLs from the Support Centre's own published map that pass `safeSupportUrl` (https, `personalisationhub.com` host) are fetched, 4 s timeout, size cap |

Offline: 10 refused URL forms in `tests/run.php`, plus `help-leak.test.js`. Live: `e2e-live.mjs` "traversal and SSRF through get_help_article are refused".

### 3.3 Open redirect in the CTA hop

| Test | Result |
| --- | --- |
| Target comes from `go_targets()` constants (`free-trial`, `demo`); never from the request | Pass |
| `?via=https://evil.example`, `?to=`, `?url=`, `//evil.example`, `/go/https://evil.example`, `/go//evil.example/`, `/go/demo/../x`, `/go/demo/extra/` | Pass: unknown slug is no hop; `via` is allow-listed to `webmcp`, `remote-mcp`, otherwise `agent` |
| Response headers | `302`, `nocache_headers()`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer` |
| What is logged | CTA, source, referrer **host**, time. No IP, user agent, query or free text (`cta_event`) |

### 3.4 Cache poisoning

| Test | Result |
| --- | --- |
| Tool results cached by `(generation, tool, sorted args)` in a transient; only successful results; errors `no-store` | Pass |
| A visitor cannot pick the release (`?release=` is removed while the live catalogue is read) | Pass |
| Request headers do not change a tool answer, so `Cache-Control: public, max-age=300` on a tool URL is safe | Pass |
| `/help-api/article` JSON vs markdown at one URL | Fixed (PT-06) |
| Remote MCP cache key is the stable-serialised arguments for a fixed allow-listed tool name; a failed fetch is cached 30 s and the last good answer is kept | Pass |
| Twin cache key includes the page's modified time; saving an allow-listed page starts a new generation | Pass |

### 3.5 Rate limits and 429s

| Endpoint | Limit | Result |
| --- | --- | --- |
| `/help-api/search`, `/article` | 60 a minute per client | `429`, `Retry-After`, `Cache-Control: no-store`, `X-RateLimit-*`; spoof fixed (PT-01) |
| `/help-api/mcp` | 30 a minute per client, batch charged per message | Fixed (PT-03) |
| `personalisationhub.com/help-api/*` and `/mcp` (the proxy) | 60 and 30 a minute per address, MCP batch charged per message, checked before the 60 s shared cache | Added 14 Nov 2026 |
| `/wp-json/ph-agent/v1/tools/{name}` | 120 a minute per address | Added (PT-04) |
| `/go/{slug}/` | 30 recorded a minute per address | Added (PT-02) |
| Body limits | MCP batch ≤ 20, tool `args` ≤ 2000 characters, query ≤ 300 | Pass |

Live: `e2e-live.mjs` "help API answers 429" with `--rate-limit`; "WordPress tool route answers 429" with `--stress`. Both are off by default since 15 Dec 2026: from an ordinary address Cloudflare, in front of the site, answers its own challenge (HTTP 429, `text/html`, `cf-mitigated: challenge`, no `Retry-After`) after about 45 requests in 40 seconds, so the help API's own 60 a minute cannot be reached, and the burst only turns the edge against the rest of the run. That challenge is what the 12 and 15 Dec runs reported as "429 without Retry-After"; the help API's own 429 is JSON with `Retry-After`. The proof of the limits is offline, on every train: `tests/help-proxy.test.php` (through `tests/run.php`) and `backlog-tracker/test/help-search.test.js`. With the flag, a 429 the site wrote is judged strictly, and an edge answer first is COULD NOT CHECK.

### 3.6 Error leakage

| Test | Result |
| --- | --- |
| Tool failures are caught (`\Throwable`) and become "That did not work. Try again later." A thrown exception containing a server path does not appear in the result | Pass (`tests/run.php`) |
| Help API: 500 returns `{"error":"server_error"}` only; stack goes to the server log | Pass |
| `404`, `405`, bad JSON-RPC, odd query strings (`q[]=a&q[]=b`) | Pass: JSON error, no HTML, no framework text |
| Output scanned for `Fatal error`, `Warning:`, `Stack trace`, `/var/www`, `wp-content/plugins`, `PDOException` | None, offline (`leak.php`, 538 checks) and Live |

### 3.7 CORS and security headers

| Endpoint | Headers | Result |
| --- | --- | --- |
| `ph-agent/v1` | `Access-Control-Allow-Origin: *`, no credentials, `nosniff`, CORP | Fixed (PT-05) |
| Twins | `Content-Type: text/markdown`, `X-Content-Type-Options: nosniff` (agent endpoint, blog after PT-08), canonical `Link` | Pass |
| `/help-api/**` | `Access-Control-Allow-Origin: *` (public, no cookies), `nosniff`, CSP `default-src 'none'`, HSTS, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy` (Hosting headers in `backlog-tracker/firebase.json`) | Pass |
| Preflight | `OPTIONS` answered `204` with the allowed methods and headers only | Pass |

### 3.8 Output escaping in the PH Blog snippet (the blog's open security review)

| Area | Result |
| --- | --- |
| Titles, kick line, byline, dek, series name and part text, menu counts, sort labels | `esc_html`, no raw output |
| Attribute values (`data-desk`, `data-date`, `data-mins`, `title`, `aria-label`) | `esc_attr` |
| URLs (`href` of menu, series, Read next, previous/next) | `esc_url( get_permalink() )` |
| JSON-LD | `wp_json_encode` with `JSON_HEX_TAG`: `</script>` in a title cannot end the block |
| Markdown twin | Plain text served as `text/markdown`, `nosniff` |
| `blog.js` | No `innerHTML`, `eval`, `document.write`. The `?section=` value is stripped to `[a-z]` before it is used in a selector, so selector injection is not possible. `sessionStorage` values pass the same strip |
| Post body (`the_content`) | Editors' own HTML, as in WordPress core; the publishing account is a trusted editor |

**Blog security review: closed.** No finding above medium; the only change is the `nosniff` header (PT-08).

### 3.9 Walkthrough visitor logo route (4 Dec 2026, snippet 10063 1.9.40)

The tour page used to load a visitor's company logo straight from the console's file storage (an address carrying a storage access token) or from upload.wikimedia.org. Now `tour-brand` hands out same-origin addresses and `GET /industries/tour/brand/<id>/<slot>.<ext>` serves a copy fetched once, server side. A public route that makes the server fetch something is a server-side request forgery and abuse surface, so:

| Threat | Control | Test |
| --- | --- | --- |
| SSRF: the browser names what the server fetches | The route takes no address. It serves only ids `tour-brand` issued (an HMAC of the source with `wp_salt`, saved in `ph_tour_brand_map` when `tour-brand` answers), and `tour-brand` answers only for a company and email this site captured as a real lead, 10 per hour per address. An unknown or expired id answers 404 and fetches nothing | `tour.test.php`, `leak.php` |
| SSRF: a bad source address from the console | Fetch only https, hosts and paths on `TOUR_BRAND_SOURCES` (the console's storage bucket; upload.wikimedia.org until the console's logo standard lands), no port, credentials or dot segments, through `wp_safe_remote_get` (refuses private and loopback addresses), with no redirects (a 3xx is refused) | `tour.test.php` (refused sources, redirect) |
| Resource abuse | 5 s timeout, at most 512 KB read, one fetch per id (then the cache), a 5-minute back-off after a failure, at most 2,000 mappings, copies and mappings dropped after 30 days by a daily WP-Cron event | `tour.test.php` (oversize, back-off, expiry, clean-up) |
| Stored XSS through an SVG | PNG, WebP or SVG only, by header and by bytes (an SVG may not declare entities); every logo is served with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, so a script inside an SVG never runs, even when the address is opened directly. The cached copy is base64 text under a second, unpublished HMAC name, so the web server never serves it as an image from `wp-content/uploads` | `tour.test.php` (SVG with a script, headers, file name) |
| Enumeration and leaks | No listing; ids are 32 hex characters of an HMAC and reveal no company; the answer and the 404 carry no source host, token or detail; the log line names the id only; no cookies on the route; `X-Robots-Tag: noindex` | `leak.php`, `e2e-live.mjs` |
| Third-party images in the tour | The tour page's CSP has `img-src 'self' data: blob:` plus the two preview asset hosts (raw.githubusercontent.com, rawcdn.githack.com); `fetchBrand()` keeps only this site's logo route | `tour.test.mjs` (page served under the CSP, only same-origin image requests), `e2e-live.mjs` |

Residual: the first visitor from a company waits for one fetch (5 s at most; the tour shows the initials meanwhile). A logo replaced in the console at the same address is served from the cache until the copy is 30 days old.

### 3.10 AWS free trial runbook (24 Dec 2026, snippet 10646 1.9.0)

`GET /agents/aws-free-trial.md` is a new public, read-only address. It takes no input: the path must match exactly and the query is ignored, including `?release=`. It reads published articles of the live release only, by fixed ids. It is built at most once per cache generation (5 minutes, or 1 minute when a part was not found), so a loop of requests does no repeated work (with the install articles missing it is not kept: 17 lookups, then a 503). It sends `nosniff` and `X-Robots-Tag: noindex`, and names no console address or internal article id. It holds no customer data, and the set-up pack has no field for a value. Tests: `tests/runbook.test.php` and `tests/leak.php` (an article outside the live release is never read).

### 3.11 The trial pointer (25 Dec 2026, snippet 10646 1.10.0)

One output buffer completes finished pages and twins (`ph-agent-endpoint/trial-pointer.php`). It takes no input: what it adds is fixed text and the page's own permalink, escaped. JSON-LD it rewrites is encoded with `JSON_HEX_TAG`, so content cannot close the script tag, and JSON that does not parse is left as it is. Only 200 HTML pages and `?format=md` answers are touched. The twin it adds for a page no snippet knows is limited to published pages with no password and no noindex, holds the page's own public text, is cached 5 minutes and is itself noindex. Tests: `tests/trial-pointer.test.php` (noindex, password and draft pages get no twin and no link to one).

## 4. Other tickets' gates

| Ticket | Check | Result |
| --- | --- | --- |
| Leak tests (`qOPs`) | `php ph-website/tests/leak.php`: draft, scheduled, private, password-protected and noindex pages, demo pages, out-of-range help articles and internal fields across llms.txt, twins, JSON-LD, the tool list, every tool call, the loader and the Support Centre routes | **538 checks passed.** `node backlog-tracker/test/help-leak.test.js`: all checks passed. Both run inside `test:mcp`, so every train runs them |
| Rate limits and alerts (`jB00`) | `help-search.test.js`: 429, Retry-After, window reset, abuse and error alert thresholds, 30-minute cooldown, test alert | Passed offline. **Live `helpApiTestAlert` delivery is a post-deploy step (section 5, item 2):** it needs the deployed function and the board key, neither of which the build sandbox has |
| RevOps events (`rH5S`) | `tests/run.php` and `webmcp.test.js`: `ph_agent_tool` dataLayer event, `agentToolLog` row shape (no IP, user agent, arguments or result text), `ph_agent_cta` event shape, via allow-list | Passed offline. **Live check is section 5, item 3** |

## 5. Post-deploy steps (PH Website session, with the personalisationhub.com WordPress MCP as `ph-mcp`; never offline2online.com)

Do these after Deploy to Main and after publishing the changed snippets (`README.md` → How a deploy works). Attach the output to the ticket.

1. **End-to-end check on production:** `node ph-website/tests/e2e-live.mjs`. It covers every page type, every tool, the twins, JSON-LD, llms.txt, the CTA links, the headers and the console. Requests are paced (one every 1.5 seconds, so a full run takes several minutes: run it in the background) and a request Cloudflare refuses (HTTP 429 or a "Just a moment..." page) is tried again with backoff. Read the exit code: **0** every check passed; **1** a check failed; **2** nothing failed but a check is COULD NOT CHECK (its request never got past the edge), which is neither a failure of the site nor a pass: run those again a few minutes later with `--only "<group or part of the name>"`. The two 429 checks are opt-in, from an address Cloudflare lets through: `--rate-limit` (the help API's 60 a minute) and `--stress` (the WordPress route's 120); each spends that address's minute, and section 3.5 names the offline tests that prove the limits. Any FAIL stops the release; a `429` from the tool route in the first minute of normal use would mean the R-2 check (closed 4 Nov 2026) no longer holds.
2. **Alert delivery:** call `helpApiTestAlert` with the board key (it posts the test alert to the webhook) and confirm the alert reaches Rob.
3. **RevOps:** call `start_free_trial` through the remote MCP server (`https://personalisationhub.com/mcp`) and through a WebMCP page, follow each `trackedUrl`, then check that one `agentToolLog` row (`source: "remote-mcp"`), one `ph_agent_tool` dataLayer event and one `ph_agent_cta` event exist, and that none of them holds an IP, user agent or free text.
4. **Roll back** if (1) fails and the cause is not a flaky page: republish the previous snippet versions from the snapshot taken before the deploy.

## 6. Sign-off

| Gate | State |
| --- | --- |
| Pen test record: every high and critical finding fixed | **Done** (PT-01, PT-04 high; no critical) |
| Leak tests green | **Done** (538 + help-leak) |
| Rate limits and alerting verified | Offline done; live alert delivery pending (5.2) |
| Blog security review closed | **Done** (3.8) |
| Rob's sign-off | Recorded on the ticket: "Rob, 4 Nov 2026: permission to deploy this release live". The build session cannot give or extend it |
| Post-deploy end-to-end check on production | Pending (5.1): runs only after the deploy |
