# Configuration reference

Every setting the Pharmacy Screen reads: the admin Settings page, the deploy options, every environment
variable and every query parameter. **Nothing here is a credential except where the "Secret" column says so**,
and the one real credential, the Personalisation Hub API token, is never an environment variable: an admin
types it into Admin → Settings and it is stored envelope-encrypted ([DATA-CONTRACT.md](DATA-CONTRACT.md) →
"PH API token").

`pharmacy-screen/test/handover-docs.test.mjs` fails if an environment variable or query parameter the code
reads is missing from this file, or if this file lists one the code no longer reads. Keep the tables'
first column to one backticked name per row.

## Where settings live

| Setting | Where it is set | Applies to |
|---|---|---|
| PH API base URL(s) and the PH API token | Admin → Settings (stored server-side; the token encrypted) | Both environments |
| Deploy options (region, domain, VPC, identity provider…) | `npm run deploy:aws -- <options>` ([below](#aws-deploy-options)) | AWS |
| Function environment variables | Written by the deploy: on AWS by the CDK stack (`aws/infra/stack.js`), on Firebase from `.env.rob-ph-demos` beside each function | Both |
| Screen API servers | `<meta name="pharmacy-screen-api">` in `pharmacy-screen/pharmacy-screen.html` | Both |
| Admin editor sign-in and API location | `pharmacy-screen/admin/config.js` (written by the deploy) | Both |
| Pharmacies, promotions, templates, services | The admin editor ([USER-GUIDE.md](USER-GUIDE.md)) | Both |

`.env.example` (this folder) lists the function settings with placeholders; `pharmacy-screen/ph-proxy/.env.example`
is the proxy's own copy for running it on Firebase.

## Admin → Settings (Personalisation Hub API)

| Setting | Type | Default | Example | Secret |
|---|---|---|---|---|
| API base URL(s) | List of https URLs, at most 5, tried in order (last good one first) | `PH_API_DEFAULT_BASE_URL` (`https://ph.mipharmacy.net`) until an admin saves a list | `https://ph.mipharmacy.net`, `https://ph-backup.mipharmacy.net` | No |
| API token (`x-api-key`) | String, 8–4096 characters, no spaces | None: screens show "Screen data could not load" until one is saved | `<your PH API key>` | **Yes**: write-only, stored envelope-encrypted, only its last 4 characters are ever shown |

Saving, replacing and removing the token need the admin role and are audit-logged. Rotation takes effect within
`PH_PROXY_CACHE_SECONDS` (15 s) with no redeploy.

## Fixed behaviour (not configurable)

| Behaviour | Value | Where |
|---|---|---|
| Store data poll (Location API through the proxy) | Every 20 s, one request in flight; at once when the page is shown again or the network returns | `pharmacy-screen/js/live-data.js` `STORE_POLL_MS` |
| Config poll (published screen config) | Every 15 s, one request in flight, answered `304` with no body while nothing changed | `live-data.js` `CONFIG_POLL_MS` |
| Config poll on `promo=local-promo` | Every 10 s, so that with the 5 s public config cache a change to a local promo shows within 15 s | `live-data.js` `LOCAL_PROMO_POLL_MS` |
| Local promos | At most 20 a location, 8 s each (a Sales promo 10 s); one is active at a time, and it plays | `config-api/src/own-templates.js`, `js/render.js` `localPromoPlay` |
| Request timeout per server (screen) | 8 s | `live-data.js` |
| "Last 30 minutes" bar state | 30 minutes before close | `pharmacy-screen/js/hours.js` `LAST_MINUTES` |
| Screen update check (service worker) | Every 30 minutes, and on every page load | `pharmacy-screen/js/player.js` |
| Screen file caching | `assets/` (fingerprinted scripts, stylesheets, fonts, photo): `public, max-age=31536000, immutable`; the page, `sw.js` and everything else: `no-cache` | `firebase.json`, `aws/infra/stack.js` |
| Playback (screen) | Once through, then the last scene stays (still following the store's clock and new data) until the next campaign loads; from the first scene again when the page is loaded or shown again; `loop=1` loops forever. The editor's preview always loops | `pharmacy-screen/js/player.js` |
| Public config cache | 5 s (`Cache-Control: public, max-age=5`, with an `ETag`) | `config-api/src/api.js` |
| Upload limits | Logos PNG/WebP ≤ 2 MB; backgrounds PNG/JPEG/WebP ≤ 5 MB (≤ 4 MB on AWS); images for a location's own templates PNG/JPEG/WebP ≤ 20 MB in the editor, which sends at most 4 MB | `config-api/src/service.js`, `config-api/src/own-templates.js` |
| Logged history day and week | The enquiries and sales logged until 28 Dec 2026 read back on Australia/Sydney calendar days (daylight saving followed); a week starts Monday 00:00; counters hold 56 days by day and everything to date | `config-api/src/promo-performance.js` |
| Transaction API retries | Every 5 minutes while a sale logged before 28 Dec 2026 still waits: backoff 1, 2, 4 … minutes, at most an hour; recorded as failed after 30 attempts (about a day) | `config-api/src/transaction-api.js` |

## AWS deploy options

`npm run deploy:aws -- --region <region> [options]` (`aws/infra/params.js`; `npm run deploy:aws -- --help`
prints the same list). All values are non-secret.

| Option | Type | Default | Example |
|---|---|---|---|
| `--region` | AWS region (or env `AWS_REGION`) | Required | `ap-southeast-2` |
| `--profile` | AWS named profile | Default credentials | `mipharmacy-prod` |
| `--stack-name` | Stack name and resource prefix | `PharmacyScreen` | `PharmacyScreenTest` |
| `--domain-name` | Host name for the screen and admin | The CloudFront domain | `screens.mipharmacy.net` |
| `--certificate-arn` | ACM certificate **in us-east-1** for that domain | Required with `--domain-name` | `arn:aws:acm:us-east-1:111122223333:certificate/…` |
| `--hosted-zone-id`, `--hosted-zone-name` | Route 53 zone to create the alias records in | None (point DNS yourself) | `Z0123456789`, `mipharmacy.net` |
| `--vpc-id` | Run both functions in this VPC | No VPC | `vpc-0abc…` |
| `--subnet-ids` | Comma-separated subnets | The VPC's private subnets with egress | `subnet-a,subnet-b` |
| `--security-group-ids` | Comma-separated security groups | A new one, all outbound | `sg-0abc…` |
| `--vpc-endpoints` | Flag: add S3 and DynamoDB gateway endpoints and a KMS interface endpoint | Off | |
| `--oidc-issuer`, `--oidc-client-id` | Use your own identity provider instead of a new Cognito pool | Cognito | `https://login.mipharmacy.net`, `pharmacy-screen-admin` |
| `--oidc-authorize-url`, `--oidc-token-url`, `--oidc-logout-url`, `--oidc-jwks-uri` | Provider endpoints | Read from the issuer's discovery document | |
| `--oidc-scopes` | Scopes the editor asks for | `openid email profile` | |
| `--admin-claim`, `--admin-value` | ID token claim and value that grant the admin role | `cognito:groups` = `admin` (`groups` = `admin` with `--oidc-issuer`) | `roles`, `pharmacy-screen-admin` |
| `--cognito-domain-prefix` | Cognito hosted sign-in prefix | `<stack name>-<account id>` | `mipharmacy-screens` |
| `--ph-api-base-url` | Default PH API base URL until an admin saves one | `https://ph.mipharmacy.net` | |
| `--retain-data` | Flag: keep table, media bucket, KMS key and user pool when the stack is deleted | Off (recommended on for production) | |
| `--admin-email` | Cognito only: create this admin user | None | `admin@example.com` |
| `--dry-run` | Print every step, change nothing | Off | |

The Firebase deploy (`npm run deploy`) takes `--project <id>`, `--skip-setup` and `--dry-run`.

## Environment variables

Function settings are written by the deploy; you only set them yourself to run a function somewhere else.
"Set by" says who sets each one in a normal install.

### Config API (`pharmacyScreenConfigApi` / Lambda `ConfigApi`)

| Variable | Type | Default | Example | Secret | Set by |
|---|---|---|---|---|---|
| `PS_ADMIN_CLAIM` | ID token claim name | `admin` (Firebase custom claim); `cognito:groups` on AWS | `cognito:groups` | No | `.env.rob-ph-demos`; the CDK stack (`--admin-claim`). On AWS also used by `PhApi` |
| `PS_ADMIN_VALUE` | Claim value meaning admin (AWS/OIDC only) | `admin` | `admin` | No | The CDK stack (`--admin-value`) |
| `PS_ALLOWED_ORIGINS` | Comma-separated origins allowed to call admin endpoints from a browser | None (same-origin only) | `https://screens.mipharmacy.net` | No | `.env.rob-ph-demos`; the CDK stack (the site URL). Local dev server default `http://localhost:5173,http://localhost:8080` |
| `PS_REQUIRE_PH_SESSION` | `true`: accept only editor sessions started from Personalisation Hub ([PH-EMBED.md](PH-EMBED.md)); every other sign-in gets 401 (Firebase) | `false` | `true` | No | `.env.rob-ph-demos`, together with `PH_REQUIRE_PH_SESSION` and `PS_ADMIN_AUTH=ph` |
| `PS_MEDIA_BUCKET` | Bucket for logos and backgrounds | `<project>-pharmacy-screen-media` (Firebase) | `pharmacyscreen-media-…` | No | `.env.rob-ph-demos`; the CDK stack |
| `PS_MEDIA_BASE_URL` | Public base URL media is served from (AWS) | None | `https://screens.mipharmacy.net` | No | The CDK stack (the site URL; CloudFront serves `/pharmacyScreen/media/*`) |
| `PS_FIRESTORE_ROOT` | Top-level Firestore collection (Firebase) | `pharmacyScreen` | `pharmacyScreen` | No | `.env.rob-ph-demos` |
| `PS_ROOT` | Key prefix in the DynamoDB table (AWS) | `pharmacyScreen` | `pharmacyScreen` | No | The CDK stack |
| `PS_TABLE` | DynamoDB table name (AWS) | None (required on AWS) | `PharmacyScreen-Config…` | No | The CDK stack |
| `PS_REGION` | Cloud Functions region (Firebase). Must match the region in `firebase.json`'s rewrites | `australia-southeast1` | `australia-southeast1` | No | `.env.rob-ph-demos` |
| `PS_MIN_INSTANCES` | Instances kept warm (Firebase). `0` scales to zero, with a cold start after idle; above `0` is a monthly cost whether or not screens call it, so only with the owner's yes | `0` | `1` | No | Default (`.env.rob-ph-demos` to change it) |
| `PS_RATE_LIMIT_SCREENS_PER_IP_PER_MIN` | `GET /api/screens/**` requests per client address per minute, per instance; past it `429` with `Retry-After` (`0` = no limit). Answers the CDN serves from cache are not counted. Sizing: a screen asks every 15 s (4 a minute), so 600 fits about 150 screens behind one shared address (a pharmacy group's head-office firewall); raise it for more. On `promo=local-promo` a screen asks every 10 s (6 a minute) | `600` | `600` | No | Default |
| `PS_TRUSTED_PROXY_HOPS` | `X-Forwarded-For` entries, from the right, added by our own platform: the address the screen read's limit counts (Firebase; as `PH_TRUSTED_PROXY_HOPS`) | `1` | `1` | No | Default |
| `PS_ORIGIN_VERIFY_SECRET_ARN` | ARN of the Secrets Manager secret holding the value CloudFront adds to every API request (AWS). Both functions read it at run time and answer `403` to a request without that value (`503` if the secret cannot be read); it also decides whether the viewer address is trusted. Also used by `PhApi` | None (no check) | `arn:aws:secretsmanager:ap-southeast-2:…:secret:OriginVerify…` | No (a reference; only the two functions' roles may read the secret) | The CDK stack |
| `PS_OIDC_ISSUER` | OIDC issuer URL (AWS) | None (required on AWS) | `https://cognito-idp.ap-southeast-2.amazonaws.com/ap-southeast-2_AbC…` | No | The CDK stack (Cognito, or `--oidc-issuer`); also used by `PhApi` |
| `PS_OIDC_AUDIENCE` | The admin editor's client id; ID tokens must carry it as `aud` (AWS) | None (required on AWS) | `3n4b5…` | No | The CDK stack; also used by `PhApi` |
| `PS_SCREEN_PAGE_URL` | This site's screen page, which Download MP4 renders (the worker loads it with `capture=1`). Unset: `POST /api/admin/videos` answers `503` "Download MP4 is not set up on this deployment" | None | `https://rob-ph-demos-pharmacy-screen.web.app/pharmacy-screen.html` | No | `.env.rob-ph-demos`; the CDK stack (`<site URL>/pharmacy-screen.html`) |
| `PS_VIDEO_FUNCTION` | Download MP4's worker Lambda, invoked asynchronously with `{jobId}` (AWS). Unset: no Download MP4 (`503`) | None | `PharmacyScreen-VideoWorker` | No | The CDK stack, when the deploy staged the worker |
| `PS_OIDC_JWKS_URI` | Signing keys URL (AWS) | `<issuer>/.well-known/jwks.json` from discovery | `https://…/.well-known/jwks.json` | No | The CDK stack; also used by `PhApi` |
| `PS_SECRET_STORE` | What encrypts the PH Transaction API token (used only while sales logged before 28 Dec 2026 still wait to be sent): `gcp-kms` or `local` (Firebase; AWS always uses AWS KMS) | `gcp-kms` | `gcp-kms` | No | `.env.rob-ph-demos` |
| `PS_TOKEN_KMS_KEY` | KMS key that wraps the Transaction API token's data key: the same key as `PH_TOKEN_KMS_KEY` (Cloud KMS key name, or AWS KMS key ARN); a different purpose string (encryption context) keeps the two tokens apart | None: a Transaction API token cannot be saved (`503 secret-store-not-configured`), and a sale still waiting is recorded as failed after about a day | `arn:aws:kms:ap-southeast-2:111122223333:key/…` | No (a key reference; only the functions' roles may use the key) | `.env.rob-ph-demos`; the CDK stack |
| `PS_LOCAL_KMS_KEY` | Base64 of 32 random bytes, for `PS_SECRET_STORE=local` | None | `<base64 32 bytes>` | **Yes**. Emulators, the dev server and tests only: refused on Cloud Functions/Run and Lambda | Never in a deployment |
| `PS_TRANSACTION_API_DEFAULT_BASE_URL` | The PH instance's address: the Transaction API address (Admin → Settings → Transaction API) until an administrator saves another | None (an administrator must save one) | `https://ph.mipharmacy.net` | No | `.env.rob-ph-demos`; the CDK stack (`--ph-api-base-url`, its first URL) |
| `PS_TRANSACTION_API_ALLOWED_HOSTS` | Comma-separated hosts an administrator may save as the Transaction API address (the token is sent there). `.example.com` allows any host under it | The host of `PS_TRANSACTION_API_DEFAULT_BASE_URL` | `ph.mipharmacy.net,.personalisationhub.com` | No | Default; the CDK stack (`--ph-api-allowed-hosts`) |

### PH API settings and Location API proxy (`pharmacyScreenPhApi` / Lambda `PhApi`)

| Variable | Type | Default | Example | Secret | Set by |
|---|---|---|---|---|---|
| `PH_SECRET_STORE` | `gcp-kms` or `local` (Firebase; AWS always uses AWS KMS) | `gcp-kms` | `gcp-kms` | No | `.env.rob-ph-demos` |
| `PH_TOKEN_KMS_KEY` | KMS key that wraps the token's data key: Cloud KMS key name, or AWS KMS key ARN | None: saving a token answers `SECRET_STORE_NOT_CONFIGURED` | `arn:aws:kms:ap-southeast-2:111122223333:key/…` | No (a key reference; only the function's role may use the key) | `.env.rob-ph-demos`; the CDK stack |
| `PH_LOCAL_KMS_KEY` | Base64 of 32 random bytes, for `PH_SECRET_STORE=local` | None | `<base64 32 bytes>` | **Yes**. Emulators and tests only: refused on Cloud Functions/Run and Lambda | Never in a deployment |
| `PH_API_DEFAULT_BASE_URL` | Comma-separated https URLs used until an admin saves a list | `https://ph.mipharmacy.net` | `https://ph.mipharmacy.net` | No | `.env.rob-ph-demos`; the CDK stack (`--ph-api-base-url`) |
| `PH_API_ALLOWED_HOSTS` | Comma-separated hosts an admin may save as a PH API base URL (the token is sent to them). `.example.com` allows any host under it; `*` any https host | The hosts of `PH_API_DEFAULT_BASE_URL` | `ph.mipharmacy.net,.personalisationhub.com` | No | Default; the CDK stack (`--ph-api-allowed-hosts`, which does not accept `*`) |
| `PH_ADMIN_CLAIM` | Firebase custom claim marking an admin (Firebase) | `admin` | `admin` | No | `.env.rob-ph-demos` (on AWS `PS_ADMIN_CLAIM` is used) |
| `PH_ALLOWED_ORIGINS` | Comma-separated origins allowed to call the settings endpoints from a browser | None | `https://screens.mipharmacy.net` | No | `.env.rob-ph-demos`; the CDK stack |
| `PH_SETTINGS_DOC` | Firestore document for the settings and encrypted token (Firebase) | `pharmacyScreen/private/settings/phApi` | | No | `.env.rob-ph-demos` |
| `PH_AUDIT_COLLECTION` | Firestore collection for the settings audit log (Firebase) | `pharmacyScreen/private/auditLog` | | No | `.env.rob-ph-demos` |
| `PH_TABLE` | DynamoDB table (AWS) | None (required on AWS) | `PharmacyScreen-Config…` | No | The CDK stack |
| `PH_ROOT` | Key prefix in that table (AWS) | `pharmacyScreen` | `pharmacyScreen` | No | The CDK stack |
| `PH_REGION` | Cloud Functions region (Firebase). Must match the region in `firebase.json`'s rewrites | `australia-southeast1` | `australia-southeast1` | No | `.env.rob-ph-demos` |
| `PH_MIN_INSTANCES` | Instances kept warm (Firebase). `0` scales to zero; above `0` is a monthly cost, only with the owner's yes | `0` | `1` | No | Default (`.env.rob-ph-demos` to change it) |
| `PH_PROXY_CACHE_SECONDS` | Seconds a device's answer and the decrypted settings are reused | `15` | `15` | No | Default |
| `PH_PROXY_TIMEOUT_MS` | Timeout per PH server call, ms | `8000` | `8000` | No | Default |
| `PH_PROXY_STALE_SECONDS` | Seconds the last good answer may be served (`meta.stale`) when a rate limit trips | `600` | `600` | No | Default |
| `PH_RATE_LIMIT_PER_DEVICE_PER_MIN` | Cache misses per device per minute, per instance | `12` | `12` | No | Default |
| `PH_RATE_LIMIT_PER_IP_PER_MIN` | Cache misses per client address per minute, per instance | `600` | `600` | No | Default |
| `PH_UPSTREAM_CALLS_PER_MIN` | Calls to PH per minute, per instance | `1200` | `1200` | No | Default |
| `PH_RATE_LIMIT_UNKNOWN_PER_IP_PER_MIN` | "Not registered to a store" answers per client address per minute, per instance. Past it, that address gets `429` for any device without a recent good answer; devices known to be real are still refreshed. A lookup for a device not yet known holds a slot while it is in flight (so requests sent all at once count against each other) and gives it back when the answer is a real device or a failure Not-found answers are kept in their own small cache, so they never push a real device's fallback out | `30` | `30` | No | Default |
| `PH_SESSION_AUTH` | `on` or `off`: whether `POST /api/auth/ph-session` (sign-in from Personalisation Hub) exists (Firebase) | `on` | `on` | No | Default |
| `PH_REQUIRE_PH_SESSION` | `true`: the settings endpoints accept only sessions started from Personalisation Hub (Firebase) | `false` | `true` | No | `.env.rob-ph-demos`, together with `PS_REQUIRE_PH_SESSION` |
| `PH_SESSION_HQ_ROLES` | Comma-separated HQ Admin roles that open the editor as an administrator | `ADMIN` | `ADMIN,HELP_DESK` | No | Default |
| `PH_SESSION_MAX_HOURS` | Longest an editor session lasts before Personalisation Hub is asked again | `8` | `8` | No | Default |
| `PH_SESSION_RATE_LIMIT_PER_IP_PER_MIN` | Sign-in attempts per client address per minute, per instance | `30` | `30` | No | Default |
| `PH_TRUSTED_PROXY_HOPS` | `X-Forwarded-For` entries, from the right, added by our own platform | `1` (Firebase); `2` on AWS | `1` | No | `.env.rob-ph-demos`; the CDK stack |
| `PS_ORIGIN_VERIFY` | The CloudFront origin value itself, for tests and local runs only (a deployment uses `PS_ORIGIN_VERIFY_SECRET_ARN`; the stack never puts the value in a function's environment) | None | `<test value>` | **Yes** | Tests only |

### Set by the platform (read, never set)

| Variable | What the code uses it for |
|---|---|
| `GCLOUD_PROJECT` | Firebase project id: default media bucket name; `set-admin-claim.js` project when `--project` is not given |
| `GOOGLE_CLOUD_PROJECT` | The same, on newer runtimes |
| `K_SERVICE` | Present on Cloud Functions/Run: the `local` secret store refuses to start |
| `AWS_LAMBDA_FUNCTION_NAME` | Present on Lambda: the `local` secret store refuses to start |

### Deploy scripts

| Variable | Type | Default | Example | Secret |
|---|---|---|---|---|
| `AWS_REGION` | Region when `--region` is not given (`deploy:aws`, `seed:aws`) | None | `ap-southeast-2` | No |
| `AWS_PROFILE` | AWS named profile (set from `--profile`) | Default credentials | `mipharmacy-prod` | No |
| `CDK_DEFAULT_ACCOUNT` | Account the CDK app deploys to (set by the CDK CLI from your credentials) | From credentials | `111122223333` | No |
| `PS_ADMIN_AUTH` | How people sign in to the editor on Firebase (`npm run deploy`): `ph` (only from Personalisation Hub), `ph+firebase` (the same, with the Firebase sign-in where the embedding page hands no session over) or `firebase` | `ph+firebase` | `ph` | No |
| `CDK_DEFAULT_REGION` | Region the CDK app deploys to (set by `deploy:aws`) | `--region` | `ap-southeast-2` | No |

### Local development and tests

| Variable | Used by | Default |
|---|---|---|
| `PORT` | `config-api` dev server (`npm run dev`) | `8787` |
| `PS_DEV_ADMIN_TOKEN` | `config-api` dev server: the access token that is an admin | `dev-admin` |
| `PS_DEV_VIEWER_TOKEN` | `config-api` dev server: a signed-in non-admin | `dev-viewer` |
| `PS_DEV_API_DELAY_MS` | Local dev server and the browser tests that use it: every API answer arrives this many milliseconds late, as on a slow connection (the tests must pass with `150`) | 0 |
| `CHROMIUM_PATH` | Browser tests, the copy-fit audit and the dev server's Download MP4: Chromium binary | Playwright's own |
| `BROWSER_CLOCK` | The admin's browser tests (`admin/test/clock.mjs`): the browser's date and time, as ISO 8601, to show that no test depends on the day or the hour | The real one |
| `API_DELAY_MS` | The Templates page's browser test (`admin/test/library.e2e.mjs`): holds back every admin API answer by this many milliseconds, to show that no test depends on timing | `0` |
| `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS` | Local promo browser test only, which sets it itself: lets Playwright answer the service worker's requests | `1` |
| `FFMPEG_PATH` | The dev server's Download MP4 and `test/e2e/video.test.mjs`: ffmpeg binary (the cloud workers use `ffmpeg-static`) | `ffmpeg` on the `PATH`, else the npm build in `pharmacy-screen/tools/.ffmpeg/` (`tools/ffmpeg-bin.mjs`) |
| `FFPROBE_PATH` | `test/e2e/video.test.mjs`: ffprobe binary, to check the MP4's format | `ffprobe` on the `PATH`, else the npm build in `pharmacy-screen/tools/.ffmpeg/` |
| `FIRESTORE_EMULATOR_HOST` | Seed and Firestore adapter tests: use the emulator | None |
| `PS_TEST_STORE` | `config-api/test/api.test.js`: run the API suite on another store (the AWS tests use it for DynamoDB) | In-memory store |
| `DYNAMODB_ENDPOINT` | `aws/` DynamoDB Local tests | None (those tests fail rather than pass without it) |
| `DYNAMODB_TEST_TABLE` | `aws/` DynamoDB Local tests: table name | Set by the test |

## Query parameters

### Screen page (`pharmacy-screen.html`)

The campaign URL is the same for every pharmacy and never carries a store code:

```
https://<site>/pharmacy-screen.html?device=${UniqueDeviceID}&promo=<promo id>
```

| Parameter | Type | Default | Example | Used in the campaign |
|---|---|---|---|---|
| `device` | Device ID, `[A-Za-z0-9._:-]`, 1–128 characters | None: "Invalid screen URL" | `${UniqueDeviceID}` (PH swaps in the screen's ID) | **Yes** |
| `promo` | A promo ID (see [DATA-CONTRACT.md](DATA-CONTRACT.md) → "Promo IDs"): the defaults are `sale` (Sales Promos), `morning`, `afternoon`, `closed`, `christmas`, `new-years`, `australia-day`, `valentines-day`, `easter` and `anzac-day`. It names exactly what plays, whatever the date; an unknown one shows "Promotion not found". `promo=sale` always plays the pharmacy's sale, whatever its end date (the end date is wording only). Personalisation Hub's campaign schedules decide when every promotion plays | None: "Promotion not found" | `morning`, `sale` | **Yes** |
| `orientation` | `portrait` (1080x1920) or `landscape` (1920x1080), overriding the screen's own shape | The screen's shape: wider than tall is landscape, and a turned screen is followed | `landscape` | Optional |
| `loop` | Flag: loop the promotion forever, for a screen that shows this one campaign only. Without it the promotion plays once through and stays on its last scene (a day template: its last beat) until the player loads the next campaign; it plays from the start again when the page is loaded or shown again | Off: plays once, then holds its last scene | `loop=1` | Optional: only on a screen with no rotation |
| `mockapi` | Flag: read the fixtures (`pharmacy-screen/fixtures/`) instead of the API | Off | `mockapi=1` | No, testing only |
| `debug` | Flag: show the debug panel (device, store code, last fetches, server used, store time, bar state) with a test time override | Off | `debug=1` | No, testing only |
| `scene` | Hold on scene *n* (0-based) instead of playing the promotion | Plays the promotion (once, then holds its last scene; `loop=1` loops) | `scene=2` | No, testing only |
| `now` | Pretend the store's local time is this (`<day>-<HH:MM>`), for the "Open today" bar | Real time in `store_timezone` | `now=fri-18:45` | No, testing only |
| `date` | Pretend the store's date is this (`YYYY-MM-DD`, or `MM-DD` for this year), for which special opening hours apply (with `now=`, the time comes from `now=` and the weekday from the date; it does not affect Sales Promos) | Today in `store_timezone` | `date=2026-12-20` | No, testing only |
| `capture` | Flag: Download MP4's frame capture (`config-api/src/video/`). The page draws the first scene and waits, with no service worker, no polling after the first data and no clock ticks, until the renderer calls `window.pharmacyScreen.capture()`, which plays one loop from the first scene (as `loop=1`) under the renderer's stepped 25 fps clock. The renderer hands the page head office's details of the pharmacy as its store data, so there is no `device` | Off | `capture=1` | No, the video worker only |
| `nosw` | Flag: don't keep the screen on the device (no service worker) | Off | `nosw=1` | No |
| `sw` | Flag: use the service worker on `localhost` too (off there by default) | Off on localhost | `sw=1` | No, local testing only |

A flag is on when present with any value except `0`, `false`, `no` or `off`.

**`promo=local-promo`** is the reserved code of the Local promo campaign: it plays the location's active local
promo, or its branded Fallback when none is active. One URL for every location, playback duration 9 seconds
([DEPLOYMENT.md](DEPLOYMENT.md) → "Set up the Local promo campaign").

### Admin page (`admin/`)

Typed into the editor's link to open one location's own page
([USER-GUIDE.md](USER-GUIDE.md) → "Your display promotions"). Example: `https://<site>/admin/?store=VIC-MP-002`.

| Parameter | Meaning |
|---|---|
| `store` | A pharmacy's store code (case and spaces ignored, like a typed store code). Opens that location's own page (Local promos, then head office's default and seasonal promos), locked to that pharmacy, with the editor behind Edit; an unknown code, or an unresolved `${StoreCode}`, shows "Location not found". Without it, the full admin view (Templates, for an administrator). Also accepted on the site root, `<site>?store=<code>`: the redirect to `/admin/` keeps the query string |
| `storeCode` | Same as `store`; `store` wins if both are set |
| `promo` | With `store`: a template's code. Opens that template's editor on the location's page; one that is not for the location's business type, or that nobody has, shows a message there instead |

Set by the identity provider when it sends a signer-in back to the editor (AWS, OIDC authorization code + PKCE);
never typed by a person.

| Parameter | Meaning |
|---|---|
| `code` | Authorization code to exchange for tokens |
| `state` | Must match the value the editor stored before redirecting, or the sign-in is refused |
| `error` | The provider refused the sign-in; the editor shows "Sign-in did not complete. Try again." |

### Config API (`/api/…`)

| Parameter | Endpoint | Meaning |
|---|---|---|
| `promo` | `GET /api/screens/{storeCode}` | Only that promotion. One that is not for the location's business type answers 200 with `promotions: {}` and its code in `fallbackFor` ([DATA-CONTRACT.md](DATA-CONTRACT.md) → "Which types a template is for"); a code nobody has, 404 `unknown-promo` |
| `expectedVersion` | Admin updates and deletes | The record version you edited (same as `If-Match`); a newer save answers 409 `version-conflict` |
| `for` | `PUT /api/admin/pharmacies/{id}/details`, `PUT` and `DELETE …/logo` | `previews`: save the location's own details, which only the previews on its page show, as that page does. Without it an administrator saves head office's; a store user always saves its own |
| `limit` | `GET /api/admin/audit` | Entries to return, 1–500 (default 100), newest first |
| `entity` | `GET /api/admin/audit` | Only this entity type: `pharmacy`, `promotion`, `template`, `service`, `own-template` (a location's own templates), `transactionApiSettings`, or `promoPerformance` (history the seed moved or removed). Older entries (up to 28 Dec 2026) can also be `brandCampaign`, `schedule` or `schedule-set`; nothing writes these any more |
| `entityId` | `GET /api/admin/audit` | Only this record |
| `storeCode` | `GET /api/admin/promo-totals` | Logged history (until 28 Dec 2026): totals for one store code, or `all` (the default): every store for HQ, a store user's own stores only |
| `byStore` | `GET /api/admin/promo-totals` | `1` adds each store's own rows with any activity to date (`byStore`). |
| `storeCode` | `GET /api/admin/promo-series` | Logged history: per-day series for one store code, or `all` (the default): every store for HQ, a store user's own stores only |
| `from` | `GET /api/admin/promo-series` | First day of the range, `YYYY-MM-DD` (Sydney), at most 28 days before `to` (default 13 days before it); the previous range is the same length just before |
| `to` | `GET /api/admin/promo-series` | Last day of the range, `YYYY-MM-DD` (Sydney), no later than today (the default) |
| `metric` | `GET /api/admin/promo-series` | `sale` (the default) or `enquiry` |
| `storeCode` | `GET /api/admin/promo-records` | The one store whose records and streak to read (required); a store user only their own |
| `storeCode` | `GET /api/admin/promo-activity` | Logged history: every enquiry, sale and undo for one store code, or `all` (the default); administrators only |
| `from` | `GET /api/admin/promo-activity` | First day, `YYYY-MM-DD` (Sydney); default 2 days before `to`; at most 92 days before `to` |
| `to` | `GET /api/admin/promo-activity` | Last day, `YYYY-MM-DD` (Sydney), no later than today (the default) |
| `event` | `GET /api/admin/promo-activity` | `all` (the default), `sale`, `enquiry` or `undo` |
| `promo` | `GET /api/admin/promo-activity` | `all` (the default), `brandCampaigns`, `salesPromos`, `morning` or `afternoon` |
| `offset` | `GET /api/admin/promo-activity` | Rows to skip, newest first (default 0) |
| `limit` | `GET /api/admin/promo-activity` | Rows to return, 1–200 (default 25) |
| `all` | `GET /api/admin/promo-activity` | `1` returns every matching row (the Excel export), ignoring `offset` and `limit` |

## Screen API servers

`<meta name="pharmacy-screen-api" content="">` in `pharmacy-screen/pharmacy-screen.html`: comma-separated base
URLs, each serving both `/api/device/…` and `/api/screens/…`. Empty (the default, and what both deploys ship)
means the page's own origin, which routes `/api/*` to the functions. The screen tries the last server that
answered first, then the rest in order.

## Admin editor `config.js`

`pharmacy-screen/admin/config.js` (served to the browser, non-secret; both deploys overwrite the staged copy):

| Key | Meaning | Default |
|---|---|---|
| `apiBase` | Where `/api/**` is served | `''` (this site) |
| `screenPage` | Screen page URL that "Copy experience URL" builds on | `''` (`../pharmacy-screen.html`) |
| `auth.mode` | `ph` (the Personalisation Hub session of the page that embeds the editor, [PH-EMBED.md](PH-EMBED.md)), `firebase`, `oidc` (AWS) or `token` (local development only, never deployed) | `firebase` in the repo; the Firebase deploy writes `ph` (`PS_ADMIN_AUTH`) |
| `auth.ph` | `{parentOrigins, fallback}`: the origins allowed to hand a PH session to the editor (`https://ph.mipharmacy.net`), and `fallback: 'firebase'` to offer the Firebase sign-in when none does | Written by the Firebase deploy |
| `auth.firebase` | Firebase web app config `{apiKey, authDomain, projectId}` (public by design) | `null` in the repo, so an undeployed copy refuses to sign in |
| `auth.oidc` | `{clientId, authorizeUrl, tokenUrl, logoutUrl, logoutParam, scopes}` | Written by the AWS deploy |
