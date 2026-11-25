# 14 - Cost and resource statement

## Actual cost of this submission

**US$0.** Everything runs locally: Floci (open source, Docker), MongoDB Atlas free tier **M0** (or the local `mongo:7` container), public OpenStreetMap services (free, usage-policy compliant),
OpenWeatherMap free plan (1,000 calls/day; the 1-hour cache keeps usage far below that). Host requirements: Docker Desktop (~2-3 GB RAM with Floci + Lambda containers), Node 20+, AWS CLI v2.

## Resources created by `deploy-all.sh`

| Resource              |                                                                             Count | Names / notes                                                                                                                                       |
| --------------------- | --------------------------------------------------------------------------------: | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lambda functions      |                                                                                 7 | `cloudevents-{auth, event-api, event-internal, registration-api, notification-api, notification-consumer, notification-reminder}` (Node 22, 256 MB) |
| API Gateway           |                                                               1 REST API, 1 stage | ~30 explicit resources / routes                                                                                                                     |
| IAM roles             |                                                                                 8 | one per Lambda + `scheduler-role`; inline least-privilege policies                                                                                  |
| Cognito               |                                               1 user pool, 1 app client, 3 groups |                                                                                                                                                     |
| DynamoDB tables       |                                                                                 2 | `AuditLog` (TTL 90 d), `Notifications` (+1 GSI), on-demand, SSE                                                                                     |
| SQS queues            |                                                                                 2 | notifications + DLQ (maxReceiveCount 3)                                                                                                             |
| S3 buckets            |                                                                                 2 | banners (private, SSE), frontend website                                                                                                            |
| Secrets               |                                                                                 2 | `cloudevents/mongo-uri`, `cloudevents/openweather-key`                                                                                              |
| SES                   |                                                        1 verified sender identity |                                                                                                                                                     |
| EventBridge Scheduler |                       1 recurring (15-min sweep) + 1 one-time per published event | one-time schedules delete themselves                                                                                                                |
| CloudWatch            |              7 log groups (14-day retention), 35 metric filters (5 x 7), 4 alarms | + 1 SNS topic                                                                                                                                       |
| Atlas                 | 1 free cluster, 1 DB user (`readWrite` on `cloudevents`), 1 IP in the access list |                                                                                                                                                     |

## Estimated monthly cost on real AWS (us-east-1), small production use

Assumptions: 150,000 API requests/month, 300,000 DynamoDB writes, 3,000 e-mails, 1 GB of logs, 5 custom metrics, 4 alarms, 2 secrets, 1 GB of banners and frontend files. List prices without
any free tier (the Lambda, Cognito, SQS, Scheduler and SNS free tiers would make most lines **0**). _These are estimates for planning, not a quote; verify with the AWS Pricing Calculator._

| Service                     | Basis                                                       |                                                                  Estimate |
| --------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------: |
| API Gateway (REST)          | 0.15 M requests x $3.50/M                                   |                                                                     $0.53 |
| Lambda                      | 0.3 M invocations, ~200 ms, 256 MB (free tier covers it)    |                                                                    ~$0.00 |
| DynamoDB on-demand          | 0.3 M writes x $1.25/M + reads                              |                                                                    ~$0.45 |
| S3                          | ~1 GB + requests                                            |                                                                    ~$0.05 |
| SQS                         | < 1 M requests (free tier)                                  |                                                                     $0.00 |
| SES                         | 3,000 e-mails x $0.10/1,000                                 |                                                                     $0.30 |
| Cognito                     | < 50,000 MAU (free tier)                                    |                                                                     $0.00 |
| Secrets Manager             | 2 secrets x $0.40                                           |                                                                     $0.80 |
| CloudWatch                  | 1 GB ingest $0.50 + 5 custom metrics $1.50 + 4 alarms $0.40 |                                                                     $2.40 |
| EventBridge Scheduler / SNS | within free tier                                            |                                                                     $0.00 |
| MongoDB Atlas               | M0 free (M10 would be ~$57/month)                           |                                                                     $0.00 |
| **Total**                   |                                                             | **~ $4.5 / month** (about $0.3 with free tiers, excluding Atlas upgrades) |

## Cost controls built into the design

- On-demand billing everywhere (nothing idle to pay for); Lambda sized at 256 MB with short timeouts.
- **Weather cache** (1 h) and the 5-day window guard avoid paying/limiting OpenWeatherMap calls; geocoding is cached and rate-limited.
- Log retention 14 days; audit TTL 90 days; one-time schedules delete themselves.
- Metric filters instead of a log-analytics product; SES instead of a mail server; no NAT gateway or always-on compute.
- Biggest future cost drivers: API Gateway request volume, CloudWatch custom metrics/logs, an Atlas tier above M0, and CloudFront/WAF if added.
