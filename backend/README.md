# CloudEvents backend

Cloud-based event management system: Node.js 20, Express 4, MongoDB (Mongoose 8), CommonJS.

## Quick start

Requirements: Node.js 20 or newer and Docker.

```bash
cp .env.example .env      # then fill in JWT_SECRET and the SEED_* values
npm install
npm run db:up             # MongoDB on :27017, mongo-express on http://localhost:8081
npm run seed              # demo data, prints the demo logins
npm run dev               # API on http://localhost:4000
```

| Script | What it does |
|---|---|
| `npm start` / `npm run dev` | Run the API (dev restarts on change) |
| `npm run worker` | Consume registration events from SQS (`QUEUE_MODE=sqs`) |
| `npm run seed` | Create or reset the demo data |
| `npm test` | All tests with coverage (in-memory MongoDB, external services mocked) |
| `npm run docs` | Regenerate `docs/api-tables.md` and the Postman collection |
| `npm run db:up` / `db:down` | Start / stop the local database containers |

Without an AWS emulator running, everything works locally except the banner upload
(answers 502). CSV downloads work but skip the S3 copy.

## Structure

```
backend/
├── server.js            local entry: database, all routes, cron jobs
├── app.js               createApp({ mount }) builds the Express app
├── config/              env validation, database connection, AWS clients
├── routes/              URL -> middleware -> controller (routes/index.js groups them by component)
├── controllers/         HTTP only
├── services/            business logic
├── models/              Mongoose schemas
├── middlewares/         auth, roles, validation, ids, upload, errors
├── validators/          Joi schemas (common.js holds shared building blocks)
├── mails/               email templates (layout.js is the shared frame)
├── jobs/                scheduler, reminder job, SQS worker
├── lambda/              one Lambda entry per component
├── utils/               errors, responses, logger, CSV, dates, pagination, ticket codes
├── scripts/             seed.js, generate-docs.js
├── docs/                API tables, testing log, Postman collection
└── tests/               Jest + Supertest (reporter.js writes docs/testing-log.md)
```

Request path: **route → controller (HTTP) → service (rules) → model (data)**.
Controllers hold no business rules; services never see `req` or `res`.

## Component ownership

| Component | Services | Models | Routes |
|---|---|---|---|
| Event | venueService, eventService, geocodingService, weatherService, storageService (banners) | Venue, Event | `/api/venues`, `/api/events` |
| Registration & Ticketing | registrationService, feedbackService, queueService | Registration, Feedback | `/api/registrations`, `/api/feedback` |
| Notification & Reporting | notificationService, reportService, emailService, mails, reminderJob, storageService (exports) | Notification | `/api/notifications`, `/api/reports` |
| Auth / Users (shared) | authService, userService | User | `/api/auth`, `/api/users` |

`metricsService` is shared infrastructure.

### Communication between components

A component never imports another component's model; it calls that component's service.
A test (`tests/e2e.flow.test.js`, "Architecture rules") enforces this.

| From → To | Calls |
|---|---|
| Registration → Event | `getPublishedEventOrThrow`, `reserveSeat`, `releaseSeat`, `hasEnded`, `getEvent`, `getManagedEvent`, `getEventSummaries` |
| Registration → Notification | confirmation / waitlist / promoted / cancellation mails, via `queueService.publish` |
| Event → Registration | `cancelAllForEvent`, `countConfirmed`, `promoteWaitlist`, `registrationsExist` |
| Event → Notification | `eventUpdated`, `eventCancelled` |
| Notification → Registration | `getRecipients`, `countByStatus`, `topEvents`, `countByDay`, `listForExport` |
| Notification → Event | `getEvent`, `getManagedEvent`, `getEventSummaries`, `getForecast`, `findEventsDueForReminder`, `claimReminder`, `releaseReminder`, `countByStatus` |
| Report → Feedback | `getSummary` |
| All → Users | `userService` lookups (names, emails, counts) |

Services that call each other use a lazy `require` inside a function to avoid circular imports.

## Business logic highlights

- **Race-safe seats:** `reserveSeat` is one atomic `findOneAndUpdate` that checks
  `confirmedCount < capacity` and increments it.
- **Waitlist:** first in, first out by `registeredAt`; nobody can jump a non-empty queue;
  cancellations and capacity increases promote automatically.
- **Venue conflicts:** no two non-cancelled events overlap in one venue.
- **Resilience:** email, queue and metrics failures are logged and never fail the request.
- **External APIs:** Nominatim geocodes venues (city search, map coordinates); Open-Meteo
  supplies the forecast on the event page and in reminder emails.

## Endpoints

All except sign-up and log-in need `Authorization: Bearer <token>`.
"Manager" means the organizer who owns the event, or an admin.
Full request, validation and error details: [docs/api-tables.md](docs/api-tables.md).

| Method | Path | Who |
|---|---|---|
| POST | `/api/auth/signup`, `/api/auth/login` | public |
| GET | `/api/auth/me` | logged in |
| GET | `/api/users` | admin |
| PATCH | `/api/users/:id/role`, `/api/users/:id/status` | admin |
| POST | `/api/venues` | organizer, admin |
| GET | `/api/venues`, `/api/venues/:id` | logged in |
| PUT, DELETE | `/api/venues/:id` | organizer, admin |
| POST | `/api/events` | organizer, admin |
| GET | `/api/events`, `/api/events/:id`, `/api/events/:id/weather` | logged in |
| PUT, DELETE | `/api/events/:id` | manager |
| PATCH | `/api/events/:id/publish`, `/api/events/:id/cancel` | manager |
| POST | `/api/events/:id/banner` | manager |
| POST | `/api/registrations` | attendee |
| GET | `/api/registrations/me` | logged in |
| GET | `/api/registrations/event/:eventId`, `.../waitlist` | manager |
| GET | `/api/registrations/ticket/:ticketCode` | manager |
| PATCH | `/api/registrations/:id/cancel` | its owner, admin |
| PATCH | `/api/registrations/:id/check-in` | manager |
| POST | `/api/feedback` | attendee |
| GET | `/api/feedback/event/:eventId` | manager |
| POST | `/api/notifications/announce` | manager |
| GET | `/api/notifications/event/:eventId` | manager |
| POST | `/api/notifications/reminders/run` | admin |
| GET | `/api/reports/event/:eventId`, `.../csv` | manager |
| GET | `/api/reports/admin/stats` | admin |

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `NODE_ENV` | development | development, test or production |
| `PORT` | 4000 | Local server port |
| `MONGO_URI` | required | MongoDB connection string |
| `JWT_SECRET` | required (16+ characters) | Token signing key |
| `JWT_EXPIRES_IN` | 1d | Token lifetime |
| `CORS_ORIGIN` | http://localhost:5173 | Allowed origins, comma separated |
| `APP_TIMEZONE` | Africa/Cairo | Time zone of event dates and times |
| `AWS_REGION` | us-east-1 | AWS region |
| `AWS_ENDPOINT_URL` | empty (real AWS) | Emulator endpoint, e.g. Floci |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | test | Used only with an emulator endpoint |
| `S3_BUCKET_BANNERS`, `S3_BUCKET_EXPORTS` | cloudevents-banners / -exports | Buckets |
| `QUEUE_MODE` | direct | `direct` (in process) or `sqs` |
| `SQS_QUEUE_URL` | required for sqs | Queue URL |
| `EMAIL_TRANSPORT` | console (ses in production) | `console` or `ses` |
| `EMAIL_FROM` | no-reply@example.com | SES sender (must be verified) |
| `NOMINATIM_BASE_URL`, `NOMINATIM_USER_AGENT` | public server / app name | Geocoding |
| `OPEN_METEO_BASE_URL` | https://api.open-meteo.com | Weather |
| `ALLOW_CHECKIN_ANY_DAY` | false | Demo switch for check-in |
| `ENABLE_CLOUDWATCH_METRICS` | false | Send custom metrics |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | required to seed | Demo admin |
| `SEED_DEMO_PASSWORD` | admin password | Password of the demo organizers and attendees |

## Deployment on Floci

Requirements: Docker running, Node.js 20+, `npm install` done in `backend/` and `frontend/`, and
`MONGO_URI` (MongoDB Atlas) and `JWT_SECRET` set in `backend/.env`. The Atlas access list must
contain your current public IP address.

```bash
npm run aws:up    # start Floci on http://localhost:4566
npm run deploy    # create or update everything; prints the website and API addresses
npm run smoke     # test the deployed application, writes docs/deployment-log.md
```

Website: <http://cloudevents-web.s3-website.localhost.floci.io:4566>.
Emails are not really sent: Floci keeps them, see <http://localhost:4566/_aws/ses>.

The deploy scripts are in `deploy/`:

| File | What it creates |
|---|---|
| `config.js` | Names, the list of Lambdas with their permissions, API routes, environment variables |
| `resources.js` | S3 buckets, SQS queue and dead-letter queue, SES sender |
| `lambdas.js` | IAM roles, Lambda functions, SQS and EventBridge triggers, log groups, alarm |
| `api.js` | API Gateway REST API |
| `frontend.js` | Builds the React app and uploads it to S3 |

### On a public server

On a Linux server with Docker and Node.js (ports 80 and 443 open, never 4566), add
`PUBLIC_URL=https://<server name>` to `backend/.env`, allow the server's IP in Atlas, then:

```bash
npm run aws:up
npm run deploy
docker compose --profile public up -d gateway
```

The gateway (`deploy/gateway.js`) lets only the website, the API and the banner images through.

## AWS mapping

| Component | Lambda functions | AWS services |
|---|---|---|
| Event | `event`, `event-completion` | API Gateway, Lambda, S3 (banners), EventBridge (hourly completion), IAM, CloudWatch |
| Registration & Ticketing | `registration` | API Gateway, Lambda, SQS (publishes), IAM, CloudWatch |
| Notification & Reporting | `notification`, `notification-worker`, `notification-reminder` | API Gateway, Lambda, SQS (consumes), SES, S3 (CSV exports), EventBridge (reminders), IAM, CloudWatch |
| Auth / Users (shared) | `auth` | API Gateway, Lambda, IAM, CloudWatch |
| Frontend | none | S3 static website |

### Good to know

- Components call each other **in process**, so the Event Lambda may also send emails (SES) and
  publish to SQS. The IAM permissions in `deploy/config.js` reflect that.
- The Lambdas receive `MONGO_URI` and `JWT_SECRET` as environment variables, read from
  `backend/.env` at deploy time. On real AWS, Secrets Manager would be the better place.
- SES permission uses `*` because Floci does not match SES permissions against one sender.
- The API has no gateway authorizer: every Lambda checks the token and role itself.
- Paths such as `/events` are answered by `index.html` through the S3 error document, so the
  page shows correctly but the HTTP status is 403.
- The auth rate limit is kept in memory, so in Lambda it applies per container.
