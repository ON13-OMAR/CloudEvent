# 11 - Logging and monitoring

## 11.1 What is logged

Every Lambda writes **one JSON line per request** (pino, to stdout -> CloudWatch Logs `/aws/lambda/cloudevents-<function>`, retention 14 days):

```json
{
  "level": "warn",
  "time": 1795557065955,
  "service": "event-service",
  "requestId": "9fd6b2bb-...",
  "userId": "08937c6c-...",
  "method": "POST",
  "path": "/api/events",
  "status": 409,
  "latencyMs": 42,
  "errorCode": "VENUE_CLASH",
  "msg": "request completed"
}
```

- `requestId` is generated (or accepted if well-formed) by the first middleware, returned in `x-request-id` and in every error body, and appears in every log line and audit record.
- Level: `info` (2xx/3xx), `warn` (4xx), `error` (5xx). Queue consumer and reminder add `messageId` / `result` lines with `status` 200 or 500.
- **Never logged:** `Authorization` / cookies, passwords, tokens, request bodies, query strings, API-key URLs (pino redaction + custom serializers; unit test `logging.test.js`).
- **Audit log (DynamoDB `AuditLog`, 90-day TTL):** login success/failure, every 401/403/429, registrations and cancellations, check-ins, event status changes, role/status changes,
  announcements. Fields: `actorSub`, `actorRole`, `action`, `resource`, `result` (success|denied|failed), `statusCode`, `ip`. Queryable by admins (`/api/admin/audit`, _Audit log_ page).
- **Notification log (DynamoDB `Notifications`):** every e-mail with status `sent|failed` and the SES message id - failed e-mails are visible here.

## 11.2 Metric filters and alarms (`infra/scripts/11-cloudwatch.sh`)

| Metric (namespace `CloudEvents`) | Filter pattern                    | Meaning                                    |
| -------------------------------- | --------------------------------- | ------------------------------------------ |
| `AuthFailures`                   | `{ $.status = 401 }`              | rejected/missing token or bad credentials  |
| `LoginFailures`                  | `{ $.event = "login_failed" }`    | failed sign-ins                            |
| `Forbidden403`                   | `{ $.status = 403 }`              | role/ownership denials                     |
| `ServerErrors5xx`                | `{ $.status >= 500 }`             | unhandled errors and failed queue messages |
| `VenueClash409`                  | `{ $.errorCode = "VENUE_CLASH" }` | business conflicts                         |

| Alarm                     | Condition (5-minute window, Sum)                        | Action                   |
| ------------------------- | ------------------------------------------------------- | ------------------------ |
| `RepeatedLoginFailures`   | `LoginFailures >= 5`                                    | SNS `cloudevents-alerts` |
| `High403Rate`             | `Forbidden403 >= 10`                                    | SNS                      |
| `ServerErrors`            | `ServerErrors5xx >= 1`                                  | SNS                      |
| `DeadLetterQueueNotEmpty` | `AWS/SQS ApproximateNumberOfMessagesVisible (DLQ) >= 1` | SNS                      |

Floci supports metric filters and alarms, so no fallback is needed; `infra/scripts/monitoring-queries.sh` still prints the same evidence from the CLI
(`filter-log-events`, `get-metric-statistics`, `describe-alarms`, DLQ depth, latest denied audit rows). Floci's Logs Insights supports only a query subset, so it is not relied on.

## 11.3 Generating and capturing the evidence

```bash
bash tests/security/generate-suspicious-activity.sh      # 6 failed logins (5x401 then 429), 6 token-less calls, 12 forbidden calls; waits 75 s
bash infra/scripts/monitoring-queries.sh 60              # metrics, alarms, DLQ, audit rows
```

Observed behaviour (documented in [decisions.md](decisions.md)): the metrics match the log lines (e.g. `AuthFailures 22`, `LoginFailures 5`, `Forbidden403 24` for one run); the two alarms moved
from OK to ALARM at 22:00:09 UTC, i.e. when the 5-minute window containing the burst closed - identical to real CloudWatch. A captured run is stored in
[evidence/11-monitoring-queries.txt](evidence/11-monitoring-queries.txt) (all four alarms in ALARM after the e2e/security suites).

## 11.4 Screenshots to take (save into `docs/screenshots/11-logging/`)

| File name                 | What to capture                                                                                                                                                           | What it shows                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `01-metric-sums.png`      | Terminal: output section 1+2 of `monitoring-queries.sh`                                                                                                                   | Filters count the suspicious traffic; metric sums agree     |
| `02-alarms.png`           | Terminal: section 3 (`describe-alarms`) or the Floci UI at `http://localhost:4566/_floci/ui` -> CloudWatch                                                                | `RepeatedLoginFailures` and `High403Rate` in ALARM          |
| `03-log-line.png`         | `aws --endpoint-url http://localhost:4566 logs filter-log-events --log-group-name /aws/lambda/cloudevents-auth --filter-pattern '{ $.event = "login_failed" }' --limit 3` | Structured JSON with requestId, status, latency, no secrets |
| `04-audit-api.png`        | Web app -> Admin -> _Audit log_ filtered to _Denied_                                                                                                                      | Denied requests with actor role, status, IP                 |
| `05-admin-stats.png`      | Admin -> _Statistics_ (failed logins / forbidden counters)                                                                                                                | Security signals surfaced in the product                    |
| `06-dlq.png`              | `bash infra/scripts/dlq-depth.sh`                                                                                                                                         | Queue and DLQ depth, dead-letter peek                       |
| `07-ses-capture.png`      | `curl http://localhost:4566/_aws/ses` (or `jq` subjects)                                                                                                                  | E-mails sent by the consumer                                |
| `08-notification-log.png` | Web app -> _Notifications_                                                                                                                                                | DynamoDB notification history incl. `sent`/`failed` status  |

## 11.5 Operating the alerts

1. Alarm fires -> check `monitoring-queries.sh` sections 1 and 5 to see _which_ filter and _who_ (audit rows list actor, route, IP).
2. `LoginFailures` spike -> look for one IP/e-mail (brute force) -> disable the account (`PATCH /api/admin/users/:id/status`) if it is a real user under attack.
3. `Forbidden403` spike -> a user probing routes: read the audit rows, disable if malicious.
4. `ServerErrors` -> use the `requestId` from the failing response to find the log line; fix, redeploy (`08-lambdas.sh <key>`).
5. `DeadLetterQueueNotEmpty` -> `dlq-depth.sh` shows the poison message; fix the cause, then redrive or purge (`--purge`).
