"use strict";

// AWS Lambda entry for the config API (miPharmacy's environment). The AWS
// counterpart of pharmacy-screen/config-api/index.js: it only wires the AWS
// adapters into the same framework-neutral createConfigApi(); routes,
// validation, publishing and audit are unchanged.
//
// Configuration (set by the CDK stack, infra/stack.js; all non-secret):
//   PS_TABLE             DynamoDB table (config records, audit log, published screens)
//   PS_ROOT              key prefix in that table                       (default "pharmacyScreen")
//   PS_MEDIA_BUCKET      S3 bucket for logos and backgrounds
//   PS_MEDIA_BASE_URL    public origin that serves pharmacyScreen/media/* (the CloudFront site)
//   PS_ALLOWED_ORIGINS   comma-separated origins allowed to call admin endpoints from a browser
//   PS_OIDC_ISSUER, PS_OIDC_AUDIENCE, PS_OIDC_JWKS_URI, PS_ADMIN_CLAIM, PS_ADMIN_VALUE
//                        admin sign-in (adapters/oidc-auth.js)
//   PS_ORIGIN_VERIFY_SECRET_ARN  CloudFront's origin header secret (lambda/origin-secret.js): requests without
//                        it get 403; with it, the viewer address keys the screen read's per-client limit
//   PS_RATE_LIMIT_SCREENS_PER_IP_PER_MIN  GET /api/screens/** per client address per minute, per container (default 600)
//   PS_TOKEN_KMS_KEY     the KMS key that wraps the PH Transaction API token's data key (the role may use it only with
//                        that token's encryption context)
//   PS_PH_CORE_SCHEDULES  "mock": the mock PH Core schedule provider (config-api/src/schedules/); off by default
//   PS_TRANSACTION_API_DEFAULT_BASE_URL, PS_TRANSACTION_API_ALLOWED_HOSTS   the Transaction API address and its allowed hosts
//
// Scheduled: an EventBridge rule invokes this function every 5 minutes with {pharmacyScreenTask: "transaction-outbox"}
// to settle the sales logged by hand before 28 Dec 2026 that still wait for the PH Transaction API
// (src/transaction-api.js); with none waiting it reads once and does nothing. Only EventBridge (or a caller with
// lambda:InvokeFunction) can send that event; an API Gateway request never looks like it.
//
// Uploads: a request body reaches Lambda base64-encoded inside a 6 MB event,
// so an image upload here is limited to MAX_UPLOAD_BYTES (4 MB), below the
// API's own 5 MB background limit; a larger file gets the API's normal 413.

const { createConfigApi } = require("../../pharmacy-screen/config-api/src/api");
const { createDynamoStore } = require("../adapters/dynamodb-store");
const { createS3Blobs } = require("../adapters/s3-blobs");
const { oidcAuthFromEnv } = require("../adapters/oidc-auth");
const { fromEvent, toResult, clientIp, originCheck } = require("./apigw");
const { createOriginSecret } = require("./origin-secret");
const { createEnvelopeSecretStore } = require("../../pharmacy-screen/config-api/src/secret-store");
const { awsKmsProvider } = require("../adapters/aws-kms-provider");

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const count = (v, d) => (String(v ?? "").trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : d);

const list = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);

// The Transaction API token's store: AWS KMS, or null when no key is configured (saving a token then answers 503).
function transactionSecretStore(env, deps) {
  try {
    return createEnvelopeSecretStore({ kms: awsKmsProvider({ keyId: env.PS_TOKEN_KMS_KEY, client: deps.kms }) });
  } catch (e) {
    if (e && e.code === "SECRET_STORE_NOT_CONFIGURED") return null;
    throw e;
  }
}

let api = null;
let origin = null;
function getApi(env = process.env, deps = {}) {
  if (api) return api;
  origin = deps.originSecret || createOriginSecret({ env, client: deps.secretsManager });
  const ddb = deps.dynamodb || new (require("@aws-sdk/client-dynamodb").DynamoDBClient)({});
  const s3 = deps.s3 || new (require("@aws-sdk/client-s3").S3Client)({});
  api = createConfigApi({
    store: createDynamoStore({ client: ddb, table: env.PS_TABLE, root: env.PS_ROOT || "pharmacyScreen" }),
    blobs: createS3Blobs({ client: s3, bucket: env.PS_MEDIA_BUCKET, publicBaseUrl: env.PS_MEDIA_BASE_URL }),
    auth: deps.auth || oidcAuthFromEnv(env, { log: (level, msg) => console.warn(msg) }),
    allowedOrigins: String(env.PS_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()),
    // Never log request bodies or headers: an Authorization header is a
    // credential. Only the route and the error.
    log: (level, msg) => (level === "error" ? console.error(msg) : console.warn(msg)),
    screensPerClientLimit: count(env.PS_RATE_LIMIT_SCREENS_PER_IP_PER_MIN, 600),
    // Download MP4: the worker Lambda (video-worker.js), invoked asynchronously; unset on a stack without it.
    video: env.PS_VIDEO_FUNCTION ? {
      screenPageUrl: env.PS_SCREEN_PAGE_URL || "",
      dispatch: async (jobId) => {
        const sdk = deps.lambdaSdk || require("@aws-sdk/client-lambda");
        const client = deps.lambda || new sdk.LambdaClient({});
        await client.send(new sdk.InvokeCommand({ FunctionName: env.PS_VIDEO_FUNCTION, InvocationType: "Event", Payload: Buffer.from(JSON.stringify({ jobId })) }));
      },
    } : {},
    phCoreSchedules: env.PS_PH_CORE_SCHEDULES || "",
    transactionApi: {
      secretStore: transactionSecretStore(env, deps),
      defaultBaseUrl: env.PS_TRANSACTION_API_DEFAULT_BASE_URL || "",
      allowedHosts: list(env.PS_TRANSACTION_API_ALLOWED_HOSTS),
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    },
  });
  return api;
}

async function handler(event) {
  const a = getApi();
  // The scheduled drain (EventBridge): not an HTTP request, so no origin check and no HTTP answer.
  if (event && event.pharmacyScreenTask === "transaction-outbox" && !event.requestContext) return a.transactions.drain();
  const gate = await originCheck(event, origin);
  if (!gate.ok) return gate.result;
  const req = fromEvent(event);
  if (req.body && req.body.length > MAX_UPLOAD_BYTES) {
    return toResult({ status: 413, headers: { "Cache-Control": "no-store" }, body: { error: { code: "too-large", message: `Uploads are limited to ${MAX_UPLOAD_BYTES / 1048576} MB here` } } });
  }
  const out = await a.handle({ method: req.method, path: req.path, headers: req.headers, query: req.query, body: req.body, ip: clientIp(event, req.allHeaders, gate.secret) });
  return toResult(out);
}

// For tests: build with injected clients, and forget the cached instance.
function _reset() {
  api = null;
  origin = null;
}

module.exports = { handler, getApi, _reset, MAX_UPLOAD_BYTES };
