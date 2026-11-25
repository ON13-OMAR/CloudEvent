# 9 - Source repository

**Repository:** `cloudevents` (npm-workspaces monorepo). _GitHub URL: add it here after pushing (see "Publishing" below)._
**Author of all commits:** Omar Nagy (227750), individual project.

## Layout

```
cloudevents/
├── CLAUDE.md                  working agreement / conventions
├── README.md                  setup, run, deploy, test, demo accounts
├── packages/shared/           @cloudevents/shared: config, db, middlewares, utils, constants (used by every service)
├── services/
│   ├── auth-service/          shared platform component (Cognito register/login/refresh/me)
│   ├── event-service/         Event & Venue (api Lambda + internal Lambda)
│   ├── registration-service/  Registration & Ticketing
│   └── notification-service/  Notification & Reporting (api, SQS consumer, reminder Lambdas)
├── frontend/                  React 18 + Vite + React Router (HashRouter)
├── infra/                     docker-compose, deploy/seed/destroy/backup scripts, IAM policies
├── tests/                     e2e, postman, security, shared helpers
└── docs/                      report sections, decisions log, evidence
```

Each service follows the same layering: `routes -> controllers -> services (business rules) -> models / clients`, with `validators/`, `middlewares/`, `handlers/`
(Lambda entry points) and `tests/`.

## Branching and history (evidence of ownership)

- One branch per phase/service, merged to `main` with merge commits: `feature/infra`, `feature/shared`, `feature/event-service`, `feature/registration-service`,
  `feature/notification-service`, `feature/ops`, `feature/frontend`, `feature/security-tests`, `feature/docs`.
- **Conventional Commits** with a scope (`feat(event): ...`, `test(registration): ...`, `feat(infra): ...`). Messages explain _what rule or risk_ each change addresses.
- 30+ commits at the time of writing, grouped by phase: platform proof (0), shared package + auth (1), event service (2), registration (3), notification (4),
  monitoring/ops (5), frontend (6), e2e/Postman/security (7), documentation (8). `git log --oneline --graph` shows the sequence.
- A **pre-commit hook** (`.githooks/pre-commit`, activated by `npm run prepare`) runs `gitleaks protect --staged` and refuses to commit if gitleaks is missing or finds a secret.
  `gitleaks detect` over the full history is part of ST-14 (0 findings).

## Size and quality gates

| Metric                            | Value                                                                                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source (JS/JSX, excluding tests)  | ~10.6k lines                                                                                                                                               |
| Tests                             | ~4.1k lines: **322** Jest tests (unit + integration), **15** Vitest, **48** e2e checks, **72** Newman requests / **124** assertions, **20** security tests |
| Coverage (Jest, all backend code) | statements 94.2 %, branches 85.1 %, functions 91.6 %, lines 94.9 %                                                                                         |
| Lint / format                     | ESLint (incl. React rules) clean, Prettier                                                                                                                 |
| Scripts                           | 24 shell scripts for infra, ops and security tests                                                                                                         |

## How to run everything

```bash
npm install
npm run lint && npm test && npm run test:frontend               # unit + integration (no cloud needed)
bash infra/scripts/deploy-all.sh --local-mongo --seed            # deploy to Floci
npm run test:e2e && npm run test:postman && npm run test:security
```

## Publishing to GitHub (not done automatically: the GitHub CLI was not available)

```bash
git remote add origin https://github.com/<your-user>/cloudevents.git
git push -u origin --all          # every phase branch
git push origin --tags
```

Because the history contains no secrets, it can be pushed as is. Do not rewrite history after pushing; if a secret is ever committed, rotate it first (see [15](15-recovery.md)).
