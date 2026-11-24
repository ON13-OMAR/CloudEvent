# Technical decisions log

## Phase 0 - Floci findings (from floci.io docs; items marked **TO VERIFY** need a live run)

| Topic                 | Finding                                                                                                                                       | Decision / fallback                                                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Image                 | `floci/floci:latest`, port 4566, default storage is **memory**                                                                                | Compose sets `FLOCI_STORAGE_MODE=persistent` + named volume `/app/data` so restarts keep state                                                                                  |
| Lambda                | Real Docker containers; needs `/var/run/docker.sock`. Docs list nodejs22.x; **nodejs20.x not mentioned**                                      | Use **`nodejs22.x`** (spec said Node 20; any supported LTS is acceptable). esbuild target `node22`. TO VERIFY nodejs20.x if required                                            |
| Lambda networking     | `FLOCI_SERVICES_LAMBDA_DOCKER_NETWORK`; `FLOCI_HOSTNAME` must equal the compose service name                                                  | Network pinned to `cloudevents-net`; Lambdas get `AWS_ENDPOINT_URL=http://floci:4566`                                                                                           |
| API Gateway URL       | `http://{apiId}.execute-api.localhost.floci.io:4566/{stage}/{path}` (also `/execute-api/{apiId}/{stage}/{path}`)                              | `api_url()` in `infra/config.sh`. TO VERIFY `*.localhost.floci.io` resolves on this machine; else use the path-style form                                                       |
| Cognito               | JWKS at `/{poolId}/.well-known/jwks.json`; RS256; `cognito:groups` in access tokens; USER_PASSWORD_AUTH supported; no refresh-token rotation  | Verify JWT inside Express with `jose` against that JWKS. Issuer template is undocumented: **TO VERIFY** the `iss` claim live (Phase 1). Document no-rotation as a limitation    |
| API GW authorizer     | REST Cognito authorizer is enforced by Floci; HTTP-API JWT rules undocumented                                                                 | Express verification stays mandatory (defence in depth); use REST API (v1), optionally add the authorizer                                                                       |
| SES                   | Sender must be verified. Captured mail: `GET /_aws/ses` (list), `?id=`, `DELETE /_aws/ses`                                                    | Documented in README for the demo. `?email=` filters on _sender_, not recipient                                                                                                 |
| EventBridge Scheduler | Supported (`at()`, `rate()`, `cron()`); Lambda target supported; retries lost on restart                                                      | Use per-event `at()` schedule at startAt-24h. Fallback `rate(15 minutes)` rule if needed                                                                                        |
| CloudWatch            | Metric filters (JSON/regex) and single-metric alarms **supported**; Logs Insights only a subset (`fields/filter/sort/dedup/limit`)            | Real alarms in Phase 5; `monitoring-queries.sh` limited to `filter-log-events`                                                                                                  |
| IAM                   | Enforcement flag is `FLOCI_SERVICES_IAM_ENFORCEMENT_ENABLED` (default false); denials return AccessDenied                                     | Wired in compose through `FLOCI_IAM_ENFORCE`; enabled in Phase 1 once per-Lambda policies exist (needed for ST-11). Seed deployer: `FLOCI_SERVICES_IAM_SEED_DEPLOYER_PRINCIPAL` |
| Secrets Manager       | Secret values are **stored in clear** in Floci (KMS not applied)                                                                              | Limitation for docs/16; real AWS encrypts with KMS                                                                                                                              |
| S3                    | Presigned POST supported; SSE-S3 supported; public-access-block via s3control; `RestrictPublicBuckets` needs `FLOCI_SERVICES_S3_ENFORCE_AUTH` | Enable `ENFORCE_AUTH` so ST-12 (bucket not public) is meaningful. TO VERIFY POST policy conditions (content-length-range) are enforced                                          |
| DynamoDB              | TTL sweep every 60s; GSIs supported                                                                                                           | As spec                                                                                                                                                                         |
| SQS                   | DLQ via RedrivePolicy; Lambda ESM supports `ReportBatchItemFailures`, BatchSize                                                               | As spec. `/_aws/sqs/messages` helps the DLQ-depth script                                                                                                                        |

## Other decisions

- Project layout, workspaces and tech stack follow `CLAUDE.md` exactly.
- Git hooks live in `.githooks/` (`core.hooksPath` set by `npm run prepare`). The pre-commit hook **refuses to commit if gitleaks is missing**.
- Phase 0 uses a throwaway `services/hello` Lambda; it is deleted before Phase 1 ends.

## Phase 1 - verified on live Floci (resolves the earlier TO VERIFY items)

| Item                                    | Result                                                                                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `*.execute-api.localhost.floci.io:4566` | Resolves on the dev machine; API Gateway invoke URL format confirmed                                                                                               |
| `nodejs22.x` Lambda                     | Works (auth Lambda cold-starts, talks to Cognito, DynamoDB, Secrets Manager and Mongo)                                                                             |
| Cognito issuer                          | `iss` = `http://floci:4566/<poolId>` (depends on `FLOCI_HOSTNAME`). JWKS: `<iss>/.well-known/jwks.json`, one RS256 key, `kid` = pool id                            |
| Access token claims                     | `sub, token_use=access, client_id, iss, exp, username, cognito:groups`. **No `email`/`name` claim**, so the app gets email from the login body / Mongo mirror      |
| ID token claims                         | `aud`, `cognito:username`, `cognito:groups`; `name`/`email` only if set as user attributes (SignUp sets them)                                                      |
| JWT verification in Lambda              | `jose` + `createRemoteJWKSet(<iss>/.well-known/jwks.json)` works from inside the Lambda container. Checks signature, `iss`, `exp`, `token_use=access`, `client_id` |
| Admin disable                           | Cognito reports `User is disabled.` as `NotAuthorizedException`; mapped to 403 `ACCOUNT_DISABLED`                                                                  |

## Phase 1 - design decisions

- **Express 4** (not 5): `express-mongo-sanitize` mutates `req.query`, which Express 5 makes read-only.
- **Mongoose 8** (not 9): Mongoose 9 / driver 7 could not connect to the `mongodb-memory-server` binary ("Missing required sub-document 'driver'"). Mongoose 8 works everywhere.
- **jose 5** (CommonJS-compatible, works under Jest and esbuild). `aws-jwt-verify` was not used because Floci's issuer is plain http.
- **Authentication is verified in Express, not at API Gateway.** The gateway methods use `authorization-type NONE` and only route; Express verifies every JWT (defence in depth, and consistent with the spec).
- **`authenticate` / `requireRole` / `validate` / limiters are factories** so tests inject a local key pair instead of Cognito and short rate limits.
- **Role mirror:** the `users` collection is synced on login (role from `cognito:groups`). Authorization always uses the role in the verified token, never the database copy.
- **Rate limiting** uses `express-rate-limit`'s in-memory store: it is per Lambda container, so limits are best-effort. Documented limitation; production would use API Gateway usage plans / WAF.
- **Audit logging** is fire-and-forget (an audit failure is logged, never breaks the request). Written for login success/failure, 401, 403, 429 and registration.
- **Secrets**: scripts accept values only via hidden prompts (`02-secrets.sh`). `--local-mongo` is a dev-only shortcut that stores the non-secret URI of the local `mongo` container (compose profile `local-db`); the real target stays MongoDB Atlas.
- **IAM enforcement** is still off (`FLOCI_IAM_ENFORCE=false`). The seven least-privilege policies exist and are attached to per-Lambda roles by `07-iam.sh`; switching enforcement on needs the Floci deployer principal for the scripts and a check of how Floci maps Lambda role credentials. This is done together with ST-11 in Phase 3.
- **Phase 0 hello Lambda removed** (history keeps the proof: commit `f2a706e`).
