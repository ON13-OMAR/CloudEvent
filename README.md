# CloudEvents

Cloud-based event management system for the Cloud Computing module (individual project - Omar Nagy, 227750).
Attendees find events, get a ticket or a waiting-list place, and receive e-mails; organizers run venues, events, check-in, announcements and reports; admins manage users and watch security signals.

**Stack:** React 18 + Vite - Node.js 22 + Express on AWS Lambda behind API Gateway - Cognito - MongoDB Atlas (Mongoose) + DynamoDB - SQS, SES, S3, Secrets Manager, EventBridge Scheduler,
CloudWatch - deployed on the **Floci** local AWS emulator. External APIs: Nominatim (geocoding), OpenWeatherMap (forecast).

|                               |                                                                                                                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture, API, data model | [docs/02-architecture.md](docs/02-architecture.md), [docs/03-api-and-data-model.md](docs/03-api-and-data-model.md)                                                    |
| Security                      | [threat model](docs/07-threat-model.md), [controls](docs/08-security-controls.md), [role matrix](docs/04-role-matrix.md), [security tests](docs/12-security-tests.md) |
| Evidence                      | [integrated tests](docs/13-integrated-testing.md), [logging and monitoring](docs/11-logging-monitoring.md), [decisions log](docs/decisions.md)                        |
| All report sections           | [docs/](docs/) (01 problem ... 16 limitations, contribution statement)                                                                                                |

## Prerequisites

Docker Desktop (running), Node.js 20+, Git, AWS CLI v2, `jq`, `curl`, gitleaks. On Windows run the scripts from **Git Bash** (they add the Windows-installed tools to `PATH`).
Check everything: `bash infra/scripts/00-check-prereqs.sh`.

## Quick start

```bash
npm install                                              # also activates the gitleaks pre-commit hook
bash infra/scripts/deploy-all.sh --local-mongo --seed    # Floci + all AWS resources + demo data (about 6 minutes)
```

When it finishes, the script prints the API URL and the website URL. Open the frontend either at the S3 website URL or with the dev server:

```bash
npm run dev -w @cloudevents/frontend                     # http://localhost:5173 (uses VITE_API_URL from frontend/.env.local)
```

`frontend/.env.local` contains only the public API URL, for example `VITE_API_URL=http://<api-id>.execute-api.localhost.floci.io:4566/dev` (the value is in `infra/.state/api.env`).

### Demo accounts

Created by `seed.sh` (idempotent). **No password is stored in the repository:** a random one is generated on the first run and written to the git-ignored file `infra/.state/demo-credentials.txt`.

| E-mail                                                             | Role                                      |
| ------------------------------------------------------------------ | ----------------------------------------- |
| `admin@cloudevents.example`                                        | admin                                     |
| `organizer1@cloudevents.example`, `organizer2@cloudevents.example` | organizer                                 |
| `attendee1..4@cloudevents.example`                                 | attendee (attendee4 is on a waiting list) |

New attendees can also register in the app; organizer/admin roles are granted by an admin (Users & roles).

### Using MongoDB Atlas instead of the local dev database

1. Create a free **M0** cluster; Database Access: a user with `readWrite` on the `cloudevents` database only; Network Access: **your IP only** (never `0.0.0.0/0`).
2. `bash infra/scripts/deploy-all.sh --seed` (without `--local-mongo`) - the `mongodb+srv://...` connection string is requested at a **hidden prompt** and stored in Secrets Manager (`cloudevents/mongo-uri`).
3. Lambda containers need internet access to reach Atlas; the Floci compose file already provides it.

### Weather forecast (OpenWeatherMap)

Create a free API key, then `bash infra/scripts/02-secrets.sh` and paste it at the second prompt (press Enter to skip the Mongo prompt). Without a key the weather endpoint answers `503` and reminder e-mails simply carry no weather warning.

### Viewing e-mails (SES on Floci)

E-mails are captured, not delivered:

```bash
curl http://localhost:4566/_aws/ses | jq '.messages[] | {to: .Destination.ToAddresses, subject: .Subject}'
curl -X DELETE http://localhost:4566/_aws/ses            # clear the inbox
```

## Scripts (`infra/scripts`)

| Script                                                     | Purpose                                                                                                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy-all.sh [--local-mongo] [--seed] [--skip-frontend]` | Full idempotent deployment (steps 01-12 below)                                                                                              |
| `01-cognito` ... `12-frontend`                             | Cognito - secrets (hidden prompt) - S3 - DynamoDB - SQS - SES - IAM roles - Lambdas - API Gateway - triggers - CloudWatch - frontend upload |
| `seed.sh`                                                  | Demo users, venues (geocoded), events, registrations                                                                                        |
| `destroy.sh [--yes]`                                       | Delete every CloudEvents resource from Floci (Mongo untouched)                                                                              |
| `backup.sh` / `restore.sh <dir>`                           | Mongo archive, DynamoDB dumps, Cognito users, banners                                                                                       |
| `monitoring-queries.sh [minutes]`, `dlq-depth.sh`          | Metrics, alarms, audit rows, queue depths                                                                                                   |

## Tests

```bash
npm run lint && npm test && npm run test:frontend     # 322 Jest + 15 Vitest, no cloud required (in-memory MongoDB, mocked AWS)
npm run test:e2e                                      # ~4 min, deployed stack, writes docs/13-integrated-testing.md
npm run test:postman                                  # Newman: 72 requests, 124 assertions
npm run test:security                                 # 20 scripted tests, writes docs/12-security-tests.md
bash tests/security/generate-suspicious-activity.sh   # trips the CloudWatch alarms for the monitoring screenshots
```

## Security highlights

JWT verification in every Lambda (Cognito JWKS) - roles only from Cognito groups - ownership checks on every by-id route - zod `.strict()` validation, NoSQL/XSS/CSV-injection defences - rate limits and
audit log - secrets only in Secrets Manager, gitleaks hook and history scan - one least-privilege IAM role per Lambda (probed in ST-11) - private S3 bucket with presigned POST policy - atomic seat
reservation (20 parallel registrations on 5 seats -> exactly 5). Details: [docs/08-security-controls.md](docs/08-security-controls.md).

## Repository layout

```
packages/shared  services/{auth,event,registration,notification}-service  frontend  infra  tests  docs
```

See [docs/09-repository.md](docs/09-repository.md) for the layout, branching and commit conventions, and how to publish the repository.

## Troubleshooting

| Symptom                                 | Fix                                                                                             |
| --------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `aws`/`docker` not found in Git Bash    | Restart the terminal after installing; `infra/config.sh` adds the default Windows install paths |
| First request after a pause is slow     | Lambda cold start in a fresh container (1-2 s)                                                  |
| `*.localhost.floci.io` does not resolve | Use the path-style fallback `http://localhost:4566/execute-api/<apiId>/dev/...`                 |
| Newman/e2e say "run deploy-all.sh"      | `infra/.state/` is missing: deploy (and seed) first                                             |
| Banner upload with `curl` returns 500   | Floci quirk with curl multipart; use the web app or Node `FormData` (the tests do)              |
| Login returns 429                       | Rate limit (5 attempts / 15 min per IP + e-mail); wait or use another account                   |
