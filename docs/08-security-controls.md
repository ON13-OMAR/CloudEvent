# 8 - Security controls

How each control is **implemented** (not just named). Threat mapping: [07](07-threat-model.md). Proof: [12](12-security-tests.md).

## 8.1 Authentication and sessions

- **Cognito** user pool (password policy: 8+, upper, lower, digit) with app client flows `USER_PASSWORD_AUTH` + refresh. `auth-service` proxies sign-up / sign-in; the
  browser never talks to Cognito directly.
- **Verification in every Lambda** (`authenticate.js`): `jose.jwtVerify` with the pool's JWKS (`createRemoteJWKSet`, cached, 3 s timeout), `algorithms: ['RS256']`,
  issuer pinned, `token_use === 'access'`, `client_id` pinned. Failure -> 401 + audit record. API Gateway methods have no authoriser on purpose
  (defence in depth would add one, but code verification is the control that is tested).
- Admin disable / role change -> `AdminDisableUser` / group change + `AdminUserGlobalSignOut`.

## 8.2 Authorisation and ownership

Role from the token's groups only; `requireRole(...)` middleware (403); ownership by comparing the resource owner with `req.user.sub`
(`requireEventOwner`, service-level checks). Full matrix with files: [04](04-role-matrix.md). Every 403 is audited centrally in `errorHandler.js`.

## 8.3 Input validation and output handling

| Control             | Implementation                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Schema validation   | **zod** on `body`, `params`, `query` through `validate()`; `.strict()` so unknown fields -> 400; enums, lengths, ISO dates, integer ranges |
| ObjectId validation | `objectId` schema -> 400 before touching the database                                                                                      |
| No HTML in text     | `safeText()` rejects `<` and `>`; e-mail templates and the UI escape anyway                                                                |
| Operator injection  | `express-mongo-sanitize`, `hpp`; objects rejected where strings are expected; regex input escaped                                          |
| Body size           | `express.json({limit:'100kb'})` -> 413                                                                                                     |
| Errors              | `{error:{code,message,details},requestId}`; unknown errors -> generic 500, stack only in logs                                              |
| Output              | React escapes; no `dangerouslySetInnerHTML` (lint rule `react/no-danger` = error); CSV cells prefixed against formulas                     |
| Headers / CORS      | `helmet`; CORS allowlist (S3 site + `localhost:5173`); `x-powered-by` removed                                                              |

## 8.4 Rate limiting and abuse controls

Login 5 / 15 min per IP+e-mail; register 10 / h per IP; writes 60 / min per user; announcements 10 / h per user **and** 3 per event per rolling 24 h;
registrations <= 10 upcoming per attendee; check-in window; one feedback per attendee; queue retries bounded (3) with a DLQ. Limiters answer 429 and
write an audit record.

## 8.5 Secrets management

- Secrets live only in **Secrets Manager**: `cloudevents/mongo-uri`, `cloudevents/openweather-key`. `02-secrets.sh` reads them with `read -s` (hidden prompt), never from
  files or arguments. Lambdas get only the secret **names** in environment variables and load values at cold start (`config/secrets.js`, cached per container).
  IAM allows `GetSecretValue` on the exact secret ARN only (`cloudevents/mongo-uri-*`).
- Repository hygiene: `.env*` ignored (`.env.example` has placeholders), **gitleaks** pre-commit hook (`.githooks/pre-commit` refuses to commit without a clean scan), full-history scan
  in ST-14 (0 leaks), the frontend deploy aborts if the bundle contains key-like strings, demo passwords are generated at seed time into a git-ignored file.
- Logs: `pino` redaction (authorization, cookie, password, token, `*.secret`); URLs containing the API key are never logged.

## 8.6 Least-privilege IAM (one role per Lambda)

Policies in `infra/iam/policies/`; trust policies in `infra/iam/trust/`. Floci IAM enforcement is **on**; ST-11 deploys a probe under four roles and checks each action.

| Role                    | Allowed (exact resources)                                                                                                                                                                                          | Notably **not** allowed                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `auth`                  | secret `mongo-uri`; Cognito SignUp/InitiateAuth/AdminConfirm/AddToGroup/DeleteUser on the one pool; `PutItem` AuditLog; own log group                                                                              | S3, SES, SQS, other secrets, Lambda invoke  |
| `event-api`             | secrets mongo + openweather; `PutObject/GetObject` on `banners/*`; `SendMessage` on the queue; `CreateSchedule/DeleteSchedule` on `cloudevents-reminder-*`; `PassRole` only the scheduler role; `PutItem` AuditLog | S3 outside `banners/*`, SES, invoke Lambdas |
| `event-internal`        | secret `mongo-uri`; own logs                                                                                                                                                                                       | everything else (no queue, no audit)        |
| `registration-api`      | secret `mongo-uri`; **`lambda:InvokeFunction` on `event-internal` only**; `SendMessage`; `PutItem` AuditLog                                                                                                        | **S3, SES** (ST-11), other Lambdas          |
| `notification-api`      | secret `mongo-uri`; Cognito Admin* group/enable/disable/sign-out on the one pool; `Query` Notifications + AuditLog, `PutItem` AuditLog; `SendMessage`                                                              | Lambda invoke (ST-11), S3, SES              |
| `notification-consumer` | queue Receive/Delete/GetAttributes; secret `mongo-uri`; `ses:SendEmail`; Notifications `PutItem/GetItem/UpdateItem`                                                                                                | SQS send, S3, Cognito                       |
| `notification-reminder` | secrets mongo + openweather; `ses:SendEmail`; Notifications `PutItem/GetItem/UpdateItem`                                                                                                                           | everything else                             |
| `scheduler`             | `lambda:InvokeFunction` on the reminder Lambda only                                                                                                                                                                |                                             |

**Wildcards, each justified:** (1) `ses:SendEmail` uses `Resource: "*"` because Floci evaluates it that way - production should use the sender identity ARN and the
`ses:FromAddress` condition; SES itself rejects unverified senders. (2) Log-group ARNs use `:*` for log streams, as AWS requires. No `Action: "*"` and no
`Resource: "*"` anywhere else.

**Why admin / `*` access is inappropriate for these roles:** a Lambda is internet-reachable code that parses user input. If a function ran with `AdministratorAccess`, one injection
bug would expose every secret, bucket, table and user pool. With scoped roles the registration function cannot even write to S3 or send e-mail; the blast radius of a
compromise is one service's own data. The only broad identity is the deployer principal used by scripts (`floci`), which never runs inside a Lambda.

## 8.7 Encryption and network

| Data            | At rest                                                        | In transit                                                               |
| --------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------ |
| S3 banners      | SSE-S3 (AES-256) + Block Public Access                         | presigned URLs, HTTPS in production                                      |
| DynamoDB        | SSE enabled                                                    | AWS SDK TLS                                                              |
| MongoDB Atlas   | provider-managed encryption at rest                            | TLS (`mongodb+srv`)                                                      |
| Secrets         | Secrets Manager (KMS on real AWS; plain in Floci - limitation) | TLS                                                                      |
| Browser <-> API | -                                                              | HTTPS in production (ACM + CloudFront); plain HTTP on the local emulator |

Atlas network access list: **only the developer's IP** (never `0.0.0.0/0`); database user with `readWrite` on the `cloudevents` database only (setup in the README).

## 8.8 Logging, audit and monitoring

JSON log per request `{level,time,requestId,service,userId,method,path,status,latencyMs,errorCode,msg}` -> CloudWatch Logs (14-day retention); metric filters and
four alarms; DynamoDB `AuditLog` (90-day TTL) for security events; request ids returned to the client for support. Details and evidence: [11](11-logging-monitoring.md).

## 8.9 Business-logic abuse controls

Atomic seat reservation + compensation; unique partial index against duplicate registrations; check-in window and one-time check-in; announcement limits; waiting-list promotion that
never creates a confirmed registration without a seat; venue clash rule; status workflow map; feedback only for attendees who were checked in.

## 8.10 Shared responsibility

| Layer                       | Provider (AWS / Atlas / Floci)                                                                        | Team (this project)                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Physical and infrastructure | Data centres, hypervisor, host OS patching of Lambda/DynamoDB/S3/SQS, DB engine patching on Atlas     | -                                                                                                                    |
| Platform security features  | Availability of Cognito token signing, SSE/KMS, S3 Block Public Access, IAM evaluation, TLS endpoints | **Turning them on and configuring them**: Block Public Access, SSE, IAM policies, Cognito password policy, S3 CORS   |
| Identity and access         | Authentication service, JWKS publishing                                                               | Role design, least-privilege policies, JWT verification, ownership checks, admin safeguards                          |
| Application                 | Runtime (Node 22) patching on managed Lambda images                                                   | Code, dependency updates (`npm audit`), input validation, output encoding, rate limits                               |
| Data                        | Durability and replication of managed stores                                                          | What is stored, retention (TTL), backups (`backup.sh`), classification (no card data, minimal PII), secrets handling |
| Monitoring                  | CloudWatch / SNS service                                                                              | Metric filters, alarms, audit log, reviewing alerts                                                                  |
| Network                     | Isolation between tenants, DDoS protection of public endpoints (Shield Standard)                      | Atlas IP allow-list, CORS allowlist, no public buckets                                                               |

## 8.11 Dependency and supply-chain hygiene

`package-lock.json` committed; `npm audit` should be run before release; only AWS SDK v3, Express, zod, jose, mongoose, pino, helmet, cors, express-rate-limit,
express-mongo-sanitize, hpp, React, Leaflet and test tooling are used (allowed stack: Node, Express, HTML/CSS/JS, React). Lambda bundles are built reproducibly with esbuild.
