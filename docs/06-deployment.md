# 6 - Deployment approach

## Chosen approach: serverless on Floci + MongoDB Atlas

- **Compute:** every service is an Express app wrapped by `serverless-http` and bundled with esbuild into one zip per Lambda (Node 22,
  256 MB, 15-60 s). 7 Lambdas: `auth`, `event-api`, `event-internal`, `registration-api`, `notification-api`, `notification-consumer`,
  `notification-reminder`.
- **Platform:** **Floci** (local AWS emulator, `floci/floci` Docker image, port 4566) provides API Gateway, Lambda (real Docker containers),
  Cognito, S3, SQS, SES, DynamoDB, Secrets Manager, EventBridge Scheduler, CloudWatch, SNS and IAM. State is persisted in a Docker volume.
- **Database:** **MongoDB Atlas** (free M0) is the recommended external DB; for development without credentials a `mongo:7` container on the same Docker
  network is available (`docker compose --profile local-db`). Only the connection _secret_ differs.
- **Frontend:** static files on an **S3 website bucket** (Vite build, `HashRouter`). CloudFront is not available on Floci; it is the production
  improvement (HTTPS, caching, WAF).
- **Not used:** Vercel/Render-style hosting - the cloud architecture is the point of the exercise.

## Why this approach

| Aspect      | Rationale / trade-off                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Cost        | Floci and Atlas M0 are free; a real AWS deployment of this size would be a few dollars per month ([14](14-cost-resources.md))   |
| Complexity  | More moving parts than one VM (IAM per function, queues, triggers) but each part is small, replaceable and individually secured |
| Scalability | Lambda scales per request; atomic Mongo updates and SQS absorb bursts (the race test books 20 users on 5 seats correctly)       |
| Security    | One IAM role per function, secrets never in env vars/code, API surface limited to explicit routes                               |
| Portability | AWS SDK v3 everywhere; endpoint comes from `AWS_ENDPOINT_URL` (unset on real AWS), so the same code runs on AWS                 |
| Trade-off   | Cold starts (~1-2 s on Floci), in-memory rate-limit store per container, Floci differences (see below)                          |

## Deploy from zero (one command)

```bash
bash infra/scripts/deploy-all.sh --local-mongo --seed     # or without --local-mongo: Atlas URI is requested at a hidden prompt
```

Steps (all idempotent, in order): start Floci -> `01-cognito` -> secrets -> `03-s3` -> `04-dynamodb` -> `05-sqs` -> `06-ses` -> `07-iam` -> `08-lambdas`
-> `09-apigateway` -> `10-triggers` (SQS mapping, 15-min sweep) -> `11-cloudwatch` -> `12-frontend` -> `seed`.
**Measured: destroy followed by full redeploy took 5 min 49 s.** `destroy.sh`, `backup.sh`, `restore.sh` complete the lifecycle ([15](15-recovery.md)).

## Runtime configuration

| Setting          | Value                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| API base URL     | `http://<apiId>.execute-api.localhost.floci.io:4566/dev` (stored in `infra/.state/api.env`, baked into the frontend as `VITE_API_URL`) |
| Frontend         | `http://cloudevents-frontend.s3-website.localhost.floci.io:4566/`                                                                      |
| Lambda -> Floci  | `AWS_ENDPOINT_URL=http://floci:4566` on the Docker network `cloudevents-net`                                                           |
| Cognito issuer   | `http://floci:4566/<poolId>` (JWKS fetched from the same host)                                                                         |
| Secrets          | names only in env: `cloudevents/mongo-uri`, `cloudevents/openweather-key`                                                              |
| Captured e-mails | `curl http://localhost:4566/_aws/ses`                                                                                                  |

## Floci differences found and how they were handled

| Finding                                                                       | Handling                                                                             |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| IAM enforcement is off by default                                             | Enabled; proven per role by ST-11. Deploy scripts use Floci's seeded admin principal |
| `ses:SendEmail` is evaluated against `*` and has no `ses:FromAddress` context | Policy uses `*` for that single action (documented)                                  |
| S3 served "private" objects to anonymous callers                              | `FLOCI_SERVICES_S3_ENFORCE_AUTH=true`; ST-12                                         |
| Default Block Public Access also hits the site bucket                         | Removed for the site bucket only                                                     |
| AWS CLI on Windows guessed `text/plain` for `.js`                             | Explicit content types in `12-frontend.sh`                                           |
| Presigned-URL signatures not verified by default                              | Documented limitation (ST-12 note)                                                   |
| Secrets Manager stores values unencrypted                                     | Documented ([16](16-limitations.md)); real AWS encrypts with KMS                     |
| API Gateway answers unknown paths with its own 403                            | Documented (ST-19)                                                                   |
| Alarms evaluate when the 5-minute window closes                               | Observed and documented ([11](11-logging-monitoring.md))                             |

Full log with evidence: [decisions.md](decisions.md).
