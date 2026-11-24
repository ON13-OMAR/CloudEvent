#!/usr/bin/env bash
# One-command deployment of the whole system onto Floci, from zero. Idempotent: run it again to
# update. Order matters (each step feeds the next through infra/.state):
#   floci up -> 01 cognito -> secrets -> 03 s3 -> 04 dynamodb -> 05 sqs -> 06 ses -> 07 iam
#   -> 08 lambdas -> 09 api gateway -> 10 triggers -> 11 cloudwatch -> 12 frontend -> (seed)
#
#   usage: deploy-all.sh [--local-mongo] [--seed] [--skip-frontend]
#     --local-mongo    use the dev-only MongoDB container instead of Atlas (no prompt)
#     --seed           create demo users, venues, events and registrations afterwards
#     --skip-frontend  do not build/upload the React app
# Without --local-mongo the Atlas connection string is requested at a hidden prompt the first time
# (a terminal is required); an existing secret is reused.
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh

LOCAL_MONGO=0; SEED=0; FRONTEND=1
for a in "$@"; do
  case "$a" in
    --local-mongo) LOCAL_MONGO=1 ;;
    --seed) SEED=1 ;;
    --skip-frontend) FRONTEND=0 ;;
    *) echo "unknown option: $a"; exit 2 ;;
  esac
done

step() { echo; echo "=== $*"; }
run() { local s="$1"; shift; bash "infra/scripts/$s" "$@"; }

step "prerequisites"
bash infra/scripts/00-check-prereqs.sh | grep -vE '^warn +Floci' || true
command -v docker >/dev/null && command -v aws >/dev/null && command -v jq >/dev/null \
  || { echo "docker, aws and jq are required"; exit 1; }

step "Floci"
services=(floci); [ "$LOCAL_MONGO" = 1 ] && services+=(mongo)
docker compose -f infra/docker-compose.yml ${LOCAL_MONGO:+--profile local-db} up -d "${services[@]}"
for i in $(seq 1 60); do
  curl -fsS -m 2 "$FLOCI_ENDPOINT/_floci/health" >/dev/null 2>&1 && break
  [ "$i" = 60 ] && { echo "Floci did not become healthy"; exit 1; }
  sleep 2
done
echo "Floci is healthy at ${FLOCI_ENDPOINT}"

step "Cognito"; run 01-cognito.sh

step "secrets"
if ! awsl secretsmanager describe-secret --secret-id "$MONGO_SECRET" >/dev/null 2>&1; then
  if [ "$LOCAL_MONGO" = 1 ]; then run "02-secrets.sh" --local-mongo
  elif [ -t 0 ]; then run 02-secrets.sh
  else echo "Mongo secret ${MONGO_SECRET} is missing: run 02-secrets.sh in a terminal or use --local-mongo"; exit 1; fi
else
  echo "reusing existing ${MONGO_SECRET}"
fi
awsl secretsmanager describe-secret --secret-id "$OPENWEATHER_SECRET" >/dev/null 2>&1 \
  || echo "note: ${OPENWEATHER_SECRET} is not set - weather forecasts return 503 until you run 02-secrets.sh"

step "S3";         run 03-s3.sh
step "DynamoDB";   run 04-dynamodb.sh
step "SQS";        run 05-sqs.sh
step "SES";        run 06-ses.sh
step "IAM";        run 07-iam.sh
step "Lambdas";    run 08-lambdas.sh
step "API Gateway"; run 09-apigateway.sh
step "Triggers";   run 10-triggers.sh
step "CloudWatch"; run 11-cloudwatch.sh

if [ "$FRONTEND" = 1 ] && [ -f infra/scripts/12-frontend.sh ] && [ -f frontend/package.json ]; then
  step "Frontend"; run 12-frontend.sh
fi
if [ "$SEED" = 1 ]; then step "Seed data"; run seed.sh; fi

load_state
echo
echo "================ deployed ================"
echo "API:       ${API_URL}"
echo "Frontend:  ${FRONTEND_ORIGIN}"
echo "SES inbox: curl ${FLOCI_ENDPOINT}/_aws/ses"
echo "Next:      bash infra/scripts/seed.sh   (demo data)   |   bash infra/scripts/monitoring-queries.sh"
