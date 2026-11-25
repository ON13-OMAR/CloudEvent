# 15 - Recovery approach

Objective for this system: recover from the loss of the emulator, of a database, of a secret, or of an account **without data loss beyond the last backup**, and have a defined response to a
compromise. Everything below was exercised (marked ✔) or is a documented procedure.

## 15.1 What is rebuilt from code and what must be restored from data

| State                                                                               | Source of truth for recovery                                                                                      | Procedure                                                                                                                                          |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| All AWS resources (Lambdas, API, IAM, queues, tables, buckets, alarms, triggers)    | **Infrastructure scripts in git** (`infra/scripts/*.sh`, `infra/iam/`)                                            | `deploy-all.sh` - idempotent, **✔ destroy -> full redeploy in 5 min 49 s**                                                                         |
| MongoDB data (users mirror, venues, events, registrations, feedback, announcements) | Atlas continuous backup / snapshots **and** `backup.sh` archives                                                  | Atlas: restore a snapshot to a new cluster; or `restore.sh <backup-dir>` (**✔ restored to identical document counts**)                             |
| DynamoDB (audit, notifications)                                                     | Point-in-time recovery on real AWS (script enables it, Floci does not support it) **and** `backup.sh` table dumps | `restore.sh` batch-writes the dump (**✔ 90 + 17 items restored**)                                                                                  |
| Banner images (S3)                                                                  | `backup.sh` sync / S3 versioning on real AWS                                                                      | `restore.sh` syncs them back (**✔**)                                                                                                               |
| Cognito users                                                                       | User attributes + group membership exported by `backup.sh`; **passwords cannot be exported**                      | Re-create accounts (`seed.sh` for demo; real users use "forgot password"); the Mongo `users` mirror keeps roles/status and re-links on first login |
| Secrets                                                                             | **Not** in backups on purpose; the password manager / Atlas / OpenWeather console                                 | `02-secrets.sh` (hidden prompt)                                                                                                                    |
| Source code                                                                         | git (all phases as branches)                                                                                      | clone                                                                                                                                              |

## 15.2 Runbooks

**A. Emulator lost / recreate everything (✔ tested).**

1. `docker compose -f infra/docker-compose.yml up -d floci` (add `mongo` with `--profile local-db` for the dev DB).
2. `bash infra/scripts/deploy-all.sh` (enter the Atlas URI and OpenWeather key at the hidden prompts, or `--local-mongo`).
3. `bash infra/scripts/restore.sh <backup-dir>` (Mongo + DynamoDB + banners), then `seed.sh` if demo users are needed.
4. Run `npm run test:e2e` / `test:security` to prove the restored system.

**B. Take a backup (✔).** `bash infra/scripts/backup.sh` -> `backups/<UTC timestamp>/` (git-ignored; set `BACKUP_DIR` to store elsewhere): `mongo.archive.gz`, `dynamodb-*.json`, `cognito-*.json`, `banners/`.
Recommended schedule: before every deployment of a new version and daily in production (Atlas snapshots + DynamoDB PITR cover the continuous part).

**C. Wrong data written / bad deployment.** Redeploy the previous git tag with `08-lambdas.sh`; for data, restore the latest snapshot into a _new_ database, compare, then switch the secret (`02-secrets.sh`) to it.

**D. Secret rotation.**

- _Mongo URI:_ create a new Atlas DB user, run `02-secrets.sh` (it updates the secret value), restart is automatic on the next cold start (or `08-lambdas.sh` to force it), then delete the old DB user.
- _OpenWeatherMap key:_ generate a new key in the provider console, `02-secrets.sh`, revoke the old one.
- _Cognito:_ rotate by creating a new app client (`01-cognito.sh` logic) if a client id is ever abused; users sign in again.
- Secrets are loaded once per Lambda container, so a rotation takes effect as containers recycle; forcing it = update function configuration.

**E. Suspected compromise playbook.**

1. **Contain:** disable the affected account(s) (`PATCH /api/admin/users/:id/status` -> Cognito disable + global sign-out); if a role/Lambda is suspected, set its policy to deny-all (`put-role-policy`) - the other services keep working because roles are per function.
2. **Assess:** `monitoring-queries.sh` and `/api/admin/audit?result=denied|failed` -> actors, IPs, time window; CloudWatch logs by `requestId`/`userId`.
3. **Eradicate:** rotate every secret the function could read (Mongo URI, OpenWeather key); remove the leaked credential from git history only after rotating it (it must be considered public); redeploy from a clean checkout.
4. **Recover:** restore data from the last good backup if integrity is in doubt (runbook A); re-enable accounts after password resets.
5. **Learn:** add a regression test (new `ST-xx`), update [07](07-threat-model.md) and [16](16-limitations.md).

**F. Poison messages.** `dlq-depth.sh` shows queue and DLQ depth and peeks at dead letters; fix the cause, then `--purge` or redrive. The consumer is idempotent, so redriving cannot send an e-mail twice.

## 15.3 Targets

|                         | Target                                                                        | Basis                                             |
| ----------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------- |
| RTO (recreate platform) | < 15 min                                                                      | measured 5 min 49 s for the deploy + restore time |
| RPO (business data)     | last backup (manual) / minutes with Atlas continuous backup + DynamoDB PITR   |                                                   |
| Tested                  | deploy-from-zero, Mongo restore (counts), DynamoDB + S3 restore, DLQ handling | `docs/decisions.md` Phase 5                       |
