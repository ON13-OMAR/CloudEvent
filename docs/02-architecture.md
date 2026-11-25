# 2 - Architecture

![Architecture](screenshots/02-architecture/architecture.png)

_Source: [02-architecture.mmd](02-architecture.mmd) (Mermaid). The same diagram as editable text is below; the PNG is exported with
`node node_modules/@mermaid-js/mermaid-cli/src/cli.js -i docs/02-architecture.mmd -o docs/screenshots/02-architecture/architecture.png`._

```mermaid
flowchart TB
  SPA["Browser - React 18 SPA"] -->|"GET static files"| S3W[("S3 website bucket")]
  SPA -->|"HTTPS + Bearer JWT"| APIGW["API Gateway (REST)"]
  SPA -.->|"presigned POST"| S3B[("S3 banners (private)")]
  APIGW --> AUTH["auth-service"]
  APIGW --> EVT["event-api"]
  APIGW --> REG["registration-api"]
  APIGW --> NOT["notification-api"]
  AUTH --> COG["Cognito"]
  EVT --> NOM["Nominatim"]
  EVT --> OWM["OpenWeatherMap"]
  REG ==>|"Lambda Invoke"| INT["event-internal"]
  EVT & REG & NOT --> SQS[["SQS + DLQ"]]
  SQS --> CON["notification-consumer"] --> SES["SES"]
  EVT --> SCH["EventBridge Scheduler"] --> REM["notification-reminder"] --> SES
  AUTH & EVT & REG & NOT & INT & CON --> ATLAS[("MongoDB Atlas")]
  NOT & CON & REM --> DDB[("DynamoDB")]
```

## Layers and how they communicate

| Layer          | Components                                                                                                                                          | Protocol / mechanism                                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Presentation   | React SPA served from the S3 website bucket                                                                                                         | HTTPS static files; calls the API with `fetch` and `Authorization: Bearer <access token>` (CORS allowlist)                                      |
| API            | **API Gateway** (REST, one stage `dev`) with explicit resources per route; gateway only routes (`AWS_PROXY`), authentication happens in the Lambdas | HTTP/JSON                                                                                                                                       |
| Business logic | 4 API Lambdas (Express wrapped by `serverless-http`), 3 internal/async Lambdas                                                                      | Synchronous: HTTP, **Lambda Invoke** (`registration-api` -> `event-internal`). Asynchronous: **SQS** typed envelopes, **EventBridge Scheduler** |
| Data           | **MongoDB Atlas** (business data, Mongoose), **DynamoDB** (notification log, audit log), **S3** (banners), **Cognito** (identities)                 | TLS / AWS SDK v3                                                                                                                                |
| Platform       | **Secrets Manager**, **CloudWatch** (Logs, metric filters, alarms) + **SNS**, **IAM**, **SES**                                                      | AWS SDK v3                                                                                                                                      |
| External       | **Nominatim** (geocoding), **OpenWeatherMap** (forecast), OSM tile server (map in the browser)                                                      | HTTPS, timeouts, retries, caching                                                                                                               |

Authentication is **not** delegated to API Gateway: every Lambda verifies the Cognito JWT (signature against the pool's JWKS, issuer, expiry,
`token_use`, client id) and takes the role from `cognito:groups`. A Cognito authorizer could be added, but it would not replace this.

## The three graded services and the AWS services each one uses

| Service                                            | Lambdas                                                              | AWS services used (>= 3 each)                                                                                                                                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Event & Venue**                                  | `event-api`, `event-internal`                                        | API Gateway, Lambda (x2), **S3** (banners), **Secrets Manager** (Mongo URI, OpenWeather key), **EventBridge Scheduler** (reminders), **SQS** (EVENT_UPDATED/CANCELLED), DynamoDB (audit), CloudWatch |
| **Registration & Ticketing**                       | `registration-api`                                                   | API Gateway, Lambda + **Lambda Invoke** into `event-internal`, **SQS** (REGISTRATION__, WAITLIST__), **Secrets Manager**, DynamoDB (audit), CloudWatch                                               |
| **Notification & Reporting**                       | `notification-api`, `notification-consumer`, `notification-reminder` | API Gateway, Lambda (x3), **SQS** event source mapping, **SES**, **DynamoDB** (Notifications, AuditLog), **EventBridge Scheduler**, **Cognito** (admin user management), Secrets Manager, CloudWatch |
| _Shared platform: auth-service_ (not one of the 3) | `auth-service`                                                       | API Gateway, Lambda, **Cognito**, Secrets Manager, DynamoDB (audit), CloudWatch                                                                                                                      |

## Key flows

1. **Register for an event.** SPA -> API Gateway -> `registration-api` -> _Lambda Invoke_ `event-internal.reserveSeat` (one atomic
   `findOneAndUpdate` with `$expr: seatsTaken < capacity`) -> registration saved (`confirmed` + ticket, or `waitlisted`) -> SQS message
   `REGISTRATION_CONFIRMED` / `WAITLISTED` -> `notification-consumer` -> SES e-mail + DynamoDB `Notifications` record.
2. **Cancel.** `registration-api` -> releases the seat -> promotes the earliest waitlisted attendee (reserve first, then claim, so nobody sees a
   confirmed registration without a seat) -> messages `REGISTRATION_CANCELLED` and `WAITLIST_PROMOTED`.
3. **Publish an event.** `event-api` -> status change -> EventBridge Scheduler `at(start-24h)` -> `notification-reminder` -> SES (with the
   OpenWeatherMap rain warning for outdoor venues). A 15-minute sweep covers events whose schedule is missing.
4. **Banner upload.** `event-api` returns a presigned POST whose policy pins key prefix, content type and 2 MB; the browser uploads directly
   to the private S3 bucket; `event-api` confirms with `HeadObject`.

## Design choices (see [decisions.md](decisions.md) for the full log)

- Serverless (Lambda + API Gateway) on Floci: matches the cloud brief, one deployable unit per service, one IAM role per function.
- **Database per service ownership:** each service writes only its own collections; cross-service data goes through Lambda Invoke or SQS.
  `notification-service` has read-only views of other collections for reporting (documented exception).
- **Typed SQS envelope** `{id, type, version, occurredAt, payload}` with an idempotent consumer (deterministic DynamoDB key + conditional put).
- Express layering everywhere: routes -> middleware (authenticate -> authorize -> validate -> ownership) -> controller -> service -> model/client.
