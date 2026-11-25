# CLAUDE.md - CloudEvents working agreement

University coursework (Cloud Computing, final phase, individual: Omar Nagy 227750). Goal: a full-marks, secure, three-service cloud event management system on the Floci AWS emulator.
This file is the condensed working agreement used while building the project; the full phase-by-phase specification is the assignment brief (keep your own copy of it next to this file if you need it).

## Hard requirements (grading)

- Allowed tech: Node.js, Express, HTML, CSS, JS, ReactJS. One web app, real backend, **no hard-coded data**.
- **3 services**, each >= 3 related functions with real business rules and inter-service communication (not CRUD-only); shared login, roles, navigation, data.
- REST with correct verbs and codes (200, 201, 202, 204, 400, 401, 403, 404, 409, 413, 429, 502), input validation, persistent DB.
- > = 2 roles enforced **in the backend** (401/403), ownership checks on every by-id route, no secrets in code or git history.
- > = 1 external API doing real work (Nominatim, OpenWeatherMap), logging + monitoring evidence, threat model >= 6, security tests >= 8.
- Deploy on **Floci**, each service on >= 3 AWS services; never Vercel/Render-only.

## Working rules

1. Work phase by phase (0 platform proof, 1 shared+auth, 2 event, 3 registration, 4 notification, 5 ops/monitoring, 6 frontend, 7 tests, 8 docs); stop and report after each.
2. **Never put a real secret in the repo** (code, tests, docs, commit messages). Secrets live in Secrets Manager; scripts read them from hidden prompts. Run gitleaks before every commit (the pre-commit hook does).
3. Verify a Floci feature before relying on it; write findings and fallbacks to `docs/decisions.md`.
4. One branch per phase/service, Conventional Commits, merge to `main`.
5. Code quality: async/await, JSDoc on business logic, one error format, every business rule has a test. Layering: routes -> middleware (authenticate -> authorize -> validate -> ownership) -> controller -> service -> model/client.
6. When unsure, choose what best satisfies the grading requirements and record the decision.

## Commands

```bash
npm install
npm run lint && npm test && npm run test:frontend        # no cloud needed
bash infra/scripts/deploy-all.sh --local-mongo --seed     # deploy everything to Floci
npm run test:e2e && npm run test:postman && npm run test:security
bash infra/scripts/monitoring-queries.sh                  # monitoring evidence
bash infra/scripts/backup.sh | restore.sh <dir> | destroy.sh
```

## Where things are

`packages/shared` (middlewares, config, utils) - `services/{auth,event,registration,notification}-service` - `frontend` - `infra` (scripts, IAM) - `tests` (e2e, postman, security) - `docs` (report sections, `decisions.md`).
