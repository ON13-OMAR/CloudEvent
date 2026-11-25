# Individual Contribution Statement

**Student:** Omar Nagy - **ID:** 227750 - **Module:** Cloud Computing (final phase) - **Project:** CloudEvents
**Project type:** individual. Every component below was designed, implemented, deployed, tested and documented as part of this one submission.

> Review and adapt this text to your own words before submitting; the facts below (components, functions, commits, decisions) are taken from the repository.

## 1. Components and who owns them

All three graded services, the shared platform component, the frontend, the infrastructure scripts, the tests and the documentation are the work of the student.

| Area                                     | What it contains                                                                                                                                                                                                                                           | Main files                                                                              | Commits                                                                     |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Platform proof and repository setup      | Monorepo, lint/format, gitleaks hook, Floci compose, proof that Lambda can reach Secrets Manager, S3 and the internet                                                                                                                                      | `infra/docker-compose.yml`, `.githooks/pre-commit`, `infra/scripts/00-check-prereqs.sh` | `f2a706e`                                                                   |
| Shared package                           | Config/env validation, AWS clients, Mongo connection, JWT verification (`jose`), role gate, zod validation, rate limiters, security middleware, pino logging with redaction, audit writer, SQS publisher, CSV-injection-safe builder, weather client/rules | `packages/shared/src/**`                                                                | `19bd408`, `70c22fa`, `1672c66`, `cd07bc1`, `f3f590a`                       |
| Auth service (platform)                  | Register / login / refresh / me on Cognito, generic errors, audit, compensation                                                                                                                                                                            | `services/auth-service/**`                                                              | `7d7b7ce`                                                                   |
| **Service 1 - Event & Venue**            | Venues (Nominatim), events, clash rule, capacity rules, status workflow, banners (S3 presigned POST), weather (OpenWeatherMap), reminder scheduling, atomic seat Lambda                                                                                    | `services/event-service/**`                                                             | `3bdc485`, `1eb2dff`, `7da1e83`                                             |
| **Service 2 - Registration & Ticketing** | Registration via Lambda Invoke, waiting list + auto-promotion, tickets, check-in window, feedback, ownership checks                                                                                                                                        | `services/registration-service/**`                                                      | `ef649dd`, `6536ff4`                                                        |
| **Service 3 - Notification & Reporting** | SQS consumer + SES, idempotent delivery, reminders (Scheduler + sweep), announcements, reports + CSV, notification history, admin users/roles/stats/audit                                                                                                  | `services/notification-service/**`                                                      | `64af5bb`, `f4a9608`                                                        |
| Cloud infrastructure                     | Cognito, S3, DynamoDB, SQS, SES, IAM roles/policies (one per Lambda), Lambda bundling, API Gateway routes, triggers                                                                                                                                        | `infra/scripts/01..10-*.sh`, `infra/iam/**`                                             | `3b547e2`, `c2f16e8`, `871050d`, `610ecf4`                                  |
| Monitoring and operations                | Metric filters, 4 alarms, SNS, monitoring queries, suspicious-activity generator, deploy-all, seed, destroy, backup, restore                                                                                                                               | `infra/scripts/11-cloudwatch.sh`, `deploy-all.sh`, `seed.sh`, `backup.sh`, ...          | `8a2c6d4`, `d36b6e7`                                                        |
| Frontend                                 | React 18 SPA: auth, event search/detail (map, weather), tickets with QR, organizer and admin tools, API client with silent refresh                                                                                                                         | `frontend/**`, `infra/scripts/12-frontend.sh`                                           | `abb3311`, `601988a`, `c9018a3`                                             |
| Testing                                  | 322 Jest tests, 15 Vitest, e2e (48 checks), Newman (72 requests / 124 assertions), 20 security tests, IAM probe                                                                                                                                            | `**/tests/**`, `tests/**`                                                               | `1eb2dff`, `6536ff4`, `f4a9608`, `601988a`, `830feb2`, `425c244`, `5874458` |
| Documentation                            | This `docs/` folder, README, decisions log, diagrams                                                                                                                                                                                                       | `docs/**`, `README.md`                                                                  | `feature/docs`                                                              |

## 2. The functions each service implements (>= 3 related, rule-driven functions each)

- **Event & Venue:** (1) venue management with geocoding and capacity protection, (2) event lifecycle with clash detection and status workflow, (3) banner upload and weather lookup, (4) atomic seat reservation used by Registration.
- **Registration & Ticketing:** (1) register / waiting list with atomic seats, (2) cancellation with automatic promotion, (3) ticket check-in with time window, (4) post-event feedback restricted to attendees.
- **Notification & Reporting:** (1) event-driven e-mail delivery (SQS -> SES) with history, (2) reminders and announcements with limits, (3) reports/CSV, (4) admin user management, statistics and audit.

## 3. Key technical decisions made (full log: [decisions.md](decisions.md))

1. Serverless Express-in-Lambda on Floci with Atlas, instead of a hosted PaaS (cloud architecture marks).
2. JWT verification inside every service (not only at the gateway) and roles only from Cognito groups.
3. Reserve-first promotion order after a concurrency test exposed a transient "confirmed without a seat" state.
4. Idempotent e-mail delivery through deterministic DynamoDB keys and conditional writes.
5. Least-privilege IAM per Lambda, enforced and proven with a probe Lambda (ST-11); documented the single justified `*` (SES).
6. Moved the OpenWeatherMap client into the shared package so the reminder Lambda can reuse it.
7. Floci-specific fixes found by testing (S3 anonymous access, default block-public-access on the site bucket, content types, SES resource evaluation).
8. HashRouter + explicit content types for hosting the SPA on a plain S3 website.

## 4. Testing and verification performed by the student

Unit/integration (Jest, in-memory MongoDB, mocked AWS), concurrency tests, end-to-end lifecycle on the deployed stack, Postman/Newman collection, 20 scripted security tests, monitoring evidence
(alarms triggered on purpose), and a destroy -> redeploy -> restore drill. Results: [12](12-security-tests.md), [13](13-integrated-testing.md), [11](11-logging-monitoring.md).

## 5. Tools and AI assistance (declare according to your module's policy)

The code, scripts and documents in this repository were produced **with the assistance of Claude Code (Anthropic's AI coding assistant), working under the student's direction** from a written specification (`CLAUDE.md`),
phase by phase, with the student reviewing the results of each phase. Other tools: Floci, Docker, Node.js, MongoDB Atlas, Postman/Newman, Jest/Vitest, gitleaks, Mermaid CLI.
_Edit this section so it matches what your university requires you to state about AI-assisted work, and make sure you can explain and defend every part of the code in the viva/demo._

## 6. Declaration

I confirm that this is my own individual submission, that I understand how every component works, and that any third-party services and tools used are listed above.

Signed: ______________________ Date: ______________
