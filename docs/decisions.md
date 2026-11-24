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

## Phase 2 - event service findings and decisions

| Item                              | Result                                                                                                                                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nominatim from a Lambda container | Works (live). Needs `accept-language=en` or the city comes back localized (Arabic for Cairo). A 1.1 s throttle, an in-memory cache and a descriptive User-Agent follow the usage policy                                                           |
| S3 presigned POST on Floci        | **Enforces** the policy: 3 MB upload -> `EntityTooLarge` (400), wrong `Content-Type` -> `AccessDenied` (403), valid PNG -> 204. Works with the Lambda role's temporary credentials                                                                |
| curl `--form-string` uploads      | Floci answers 500 for curl multipart uploads of presigned POSTs; Node/browser `FormData` works. Evidence scripts therefore upload with Node, not curl                                                                                             |
| Anonymous S3 access (ST-12)       | **Failed by default**: Floci served objects of a "private" bucket (Block Public Access on) to unsigned requests. Fixed with `FLOCI_SERVICES_S3_ENFORCE_AUTH=true` in compose; anonymous GET/LIST now 403, presigned URLs and SDK calls still work |
| Public frontend bucket            | `put-bucket-policy` with a `*` principal is refused (`AccessDenied`, Block Public Policy is always enforced). Solve in Phase 6 (disable that bucket's public access block or serve via signed/proxied path)                                       |
| EventBridge Scheduler             | `CreateSchedule` with `at(...)` accepted and listed (`cloudevents-reminder-<eventId>`); firing is verified in Phase 4 with the reminder Lambda                                                                                                    |
| Direct Lambda invoke              | `event-internal` works through `aws lambda invoke`: reserve until FULL, release, and input validation (`FunctionError: Unhandled` for a malformed payload)                                                                                        |

Design decisions:

- **`organizerId` / `createdBy` store the Cognito `sub`** (string), not a Mongo ObjectId. It is what the verified token contains, so ownership checks need no user lookup. In the ER diagram this is a reference to `users.cognitoSub`.
- **Venue clash is check-then-insert.** Two simultaneous creates for the same slot could both pass. Mitigation options (unique slot index / transaction) are listed as a limitation; the seat counter, which is the money-critical path, is fully atomic (`findOneAndUpdate` with `$expr`).
- **Notifications are best-effort after the DB commit** (queue or scheduler failure is logged, the request still succeeds; `reminderScheduled=false` lets the 15-minute sweep catch up). A transactional outbox is the production improvement.
- **Every 403 is audited in one place** (the shared error handler), including ownership failures raised inside services. `NO_ROLE` is audited by `authenticate`, which knows the actor.
- **A draft can never hold registrations** (only published events accept them and there is no way back to draft), so "delete only drafts without registrations" is enforced as `status==='draft' && seatsTaken===0` without reading the registration service's collection.
- **Weather**: 5-day OpenWeatherMap forecast, nearest 3-hour slot, cached 1 h on the event; `OUTDOOR_RAIN_RISK` when the venue is outdoors and (rain probability >= 50% or a thunderstorm/drizzle/rain condition). Missing API key -> 503 `WEATHER_NOT_CONFIGURED`; upstream failure after one retry -> 502.
- **API Gateway** uses explicit resources for event-service routes (not a catch-all proxy) so registration-service and notification-service can share the `/api/events/{id}/...` prefix.

## Phase 3 - registration service findings and decisions

| Item                             | Result                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Lambda Invoke between services   | Works live: `registration-api` invokes `event-internal` (reserve / release / summary). Only that role holds `lambda:InvokeFunction` on it                                                                                                                                                                                                                                                                          |
| **IAM enforcement**              | Enabled (`FLOCI_SERVICES_IAM_ENFORCEMENT_ENABLED`, now the compose default). Floci maps a Lambda's execution role to temporary credentials and evaluates the inline policy. Verified with `tests/security/st-11-iam.sh`: registration, notification and event roles are denied `s3:PutObject` / `ses:SendEmail` and (except registration) `lambda:InvokeFunction event-internal`, while their allowed actions work |
| Deploy scripts under enforcement | Use Floci's seeded deployer principal (`FLOCI_SERVICES_IAM_SEED_DEPLOYER_PRINCIPAL`, access key id/secret `floci`), which has AdministratorAccess. It exists only in the emulator; in real AWS the deploy identity would be a separate, MFA-protected admin role, never a Lambda role                                                                                                                              |
| Whole platform under enforcement | Re-checked: Cognito (unauthenticated sign-in APIs), API Gateway invoke, scheduler + `iam:PassRole`, S3 presign, DynamoDB audit writes, SQS and Lambda Invoke all keep working                                                                                                                                                                                                                                      |
| Concurrency                      | 20 parallel registrations on a 5-seat event -> exactly 5 confirmed / 15 waitlisted, `seatsTaken` = 5; 6 double-clicks by one user -> 1 registration; 5 simultaneous cancellations with 5 waiting -> all 5 promoted, seats stay at capacity; 5 simultaneous scans of one ticket -> 1 accepted                                                                                                                       |

Design decisions:

- **Promotion order = reserve first, then claim.** The first version claimed the head of the queue and then reserved a seat; the concurrency test showed that the transient `confirmed` state (without a seat) leaked into parallel responses. Now a seat is reserved first, the queue head is claimed atomically, and the seat is released again if nobody is waiting.
- **Self-healing queue.** After joining the waiting list an attendee triggers one promotion attempt, which closes the race where a seat was freed between "FULL" and joining the queue.
- **Cancel releases, then promotes only if someone waits** (saves two Lambda round-trips in the common case).
- **Registrations store snapshots** (attendee name/e-mail, event title/times) so tickets, e-mails and reports need no cross-service call. If an organizer reschedules, the snapshot times are stale until the next write; authoritative checks (check-in window, feedback eligibility, ownership) always read the event through the internal Lambda.
- **`userId` is the Cognito `sub`** everywhere; never taken from the body (a test posts `userId`/`status` and proves they are ignored).
- **Waitlisted and cancelled registrations expose no ticket code** in any API response.
- **Check-in is atomic** (`findOneAndUpdate` on `status: confirmed`), so a ticket scanned twice at once is accepted once.
- **Unique index** on `{eventId, userId}` restricted by a partial filter to active statuses: re-registering after cancelling is allowed, duplicates are impossible even under races.
