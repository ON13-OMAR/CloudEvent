# 16 - Limitations, residual risks and assumptions

Honest list of what is **not** done or only partly done, why, and what would fix it.

## Residual security risks

| #   | Limitation                                                                                                                                                        | Why it exists                                                                            | Risk                                                                                                                                                      | Improvement for production                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1   | **Tokens in `sessionStorage`** (and memory) in the SPA                                                                                                            | Simple, works on a static S3 site, no cookies/CSRF surface                               | An XSS bug could read them. Mitigated: React escaping, `react/no-danger` lint error, HTML rejected by the API, 1 h token lifetime                         | HttpOnly `SameSite` cookies via a backend-for-frontend, strict CSP on CloudFront |
| 2   | **Rate-limit store is in memory per Lambda container**                                                                                                            | No Redis/ElastiCache in scope                                                            | Limits are best-effort across containers (an attacker could be spread over cold containers); the 5-attempt login limit is exact only per container        | API Gateway usage plans / AWS WAF rate rules, or DynamoDB-backed counters        |
| 3   | **Venue clash is check-then-insert**                                                                                                                              | Atlas M0 / standalone dev Mongo without multi-document transactions on the critical path | Two simultaneous creations for the same slot could both succeed (the seat counter - the critical path - is fully atomic)                                  | Unique "slot lock" documents or transactions on a replica set                    |
| 4   | **`ses:SendEmail` policy uses `Resource: "*"`**                                                                                                                   | Floci evaluates it that way and ignores `ses:FromAddress`                                | A compromised mail Lambda could send as any _verified_ identity (only one exists)                                                                         | Identity ARN + `ses:FromAddress` condition on real AWS                           |
| 5   | **Secrets stored unencrypted by Floci**                                                                                                                           | Emulator limitation                                                                      | None on real AWS (KMS)                                                                                                                                    | Real AWS Secrets Manager + customer-managed key and rotation                     |
| 6   | **Presigned-URL signatures not verified by Floci**                                                                                                                | `FLOCI_AUTH_VALIDATE_SIGNATURES` is off by default                                       | Emulator accepts a tampered signature; real S3 does not                                                                                                   | Enable the flag or test on AWS                                                   |
| 7   | **No WAF / DDoS protection, plain HTTP locally**                                                                                                                  | Emulator has no CloudFront/ACM/WAF                                                       | Volumetric attacks, no transport encryption between browser and local API                                                                                 | CloudFront + ACM (HTTPS), WAF managed rules, Shield                              |
| 8   | **Dependencies:** `npm audit --omit=dev` reports 3 advisories: `zod` < 4.6.6 (high: memory exhaustion on huge constrained collections), `react-router` (moderate) | Fixes are semver-major (zod 4, react-router 7) and were not applied late in the project  | zod: schemas use no large arrays and bodies are capped at 100 kb; react-router: client only. The other ~39 findings are dev tooling (Newman, Mermaid CLI) | Upgrade in a dedicated branch, rerun the whole suite                             |
| 9   | **Cognito account recovery / MFA not configured**                                                                                                                 | Out of scope for the module                                                              | Weak passwords protected only by policy + rate limit                                                                                                      | Enable MFA, e-mail verification and password reset flows (SES in production)     |
| 10  | **Audit log is best-effort** (fire-and-forget)                                                                                                                    | An audit outage must not break the product                                               | A security event could be lost if DynamoDB is down at that moment (still present in CloudWatch logs)                                                      | Write-ahead to SQS/Kinesis, alarm on audit failures                              |

## Functional and scope limits

- No payments, no mobile app, no real e-mail delivery (SES is emulated and captured), no multi-tenant organisations, no SSO (explicitly out of scope).
- Notifications are **best-effort after the database commit**: if SQS is down at the moment of a cancellation the change succeeds but the e-mail is not queued (logged; the reminder sweep
  covers reminders). A transactional outbox would remove this.
- Registration records keep **snapshots** (event title/times, attendee name/e-mail). If an organizer reschedules, the "My tickets" times are stale until a later write; authoritative checks
  (check-in window, feedback, ownership) always read the event live.
- Reports and broadcasts use **read-only views of other services' collections** (documented exception to database-per-service); the notification role cannot invoke `event-internal` (ST-11).
- Weather is limited to the 5-day OpenWeatherMap window and needs the free API key; without it the endpoint answers 503 and reminders go out without a warning.
- Geocoding relies on OpenStreetMap coverage (the British University in Egypt address, for example, is not found).
- The e-mail "From" address is the verified placeholder `noreply@cloudevents.example`.
- The hosted S3 website was verified by headers, content types, bundle contents and CORS preflight; the interactive UI was exercised in a browser against the Vite dev server (the available browser
  pane blocks sub-resources of the non-localhost S3 host).
- Lambda cold starts on Floci (~1-2 s) are visible on the first request after idle.

## Assumptions

- The user (examiner) runs Docker, Node 20+, AWS CLI v2 and Git Bash/WSL; Windows path quirks are handled in the scripts (long OneDrive paths may need `BACKUP_DIR`).
- Atlas: free M0 cluster, IP access list = the developer's IP only, database user limited to `readWrite` on `cloudevents` (set up manually; no Atlas credentials are ever committed).
- Demo data and accounts are generated by `seed.sh`; passwords are random per installation.
- Times are stored in UTC and shown in the browser's time zone.

## Deliberately _not_ done (and why)

- No authoriser at API Gateway: JWT verification in code is the tested control and works identically on any compute target.
- No separate "staging" environment: one Floci stack; the same scripts would target another endpoint/account.
- No load/performance testing beyond the concurrency tests (module scope).
