#!/usr/bin/env bash
# Bundles each handler with esbuild and creates/updates its Lambda (idempotent).
# Lambdas receive secret NAMES and resource identifiers only - never secret values.
# Usage: 08-lambdas.sh [function-key ...]   (default: all keys in the registry below)
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state
: "${COGNITO_USER_POOL_ID:?run 01-cognito.sh first}"

# Registry: key|entry file|IAM policy name|function name suffix|extra env (JSON object)
# Later phases append their functions here.
EVENT_ENV="{\"SERVICE_NAME\":\"event-service\",\"BANNER_BUCKET\":\"${BANNER_BUCKET}\",\"S3_PUBLIC_ENDPOINT\":\"${FLOCI_ENDPOINT}\",\"SQS_QUEUE_URL\":\"${SQS_QUEUE_URL:-}\"}"
REG_ENV="{\"SERVICE_NAME\":\"registration-service\",\"SQS_QUEUE_URL\":\"${SQS_QUEUE_URL:-}\",\"EVENT_INTERNAL_FUNCTION\":\"${APP}-event-internal\"}"
NOTIF_ENV="\"SQS_QUEUE_URL\":\"${SQS_QUEUE_URL:-}\",\"SENDER_EMAIL\":\"${SENDER_EMAIL}\",\"APP_URL\":\"${FRONTEND_ORIGIN}\""
REGISTRY=(
  "auth|services/auth-service/src/handlers/api.js|auth|auth|{\"SERVICE_NAME\":\"auth-service\"}"
  "event-api|services/event-service/src/handlers/api.js|event-api|event-api|${EVENT_ENV}"
  "registration-api|services/registration-service/src/handlers/api.js|registration-api|registration-api|${REG_ENV}"
  "notification-api|services/notification-service/src/handlers/api.js|notification-api|notification-api|{\"SERVICE_NAME\":\"notification-service\",${NOTIF_ENV}}"
  "notification-consumer|services/notification-service/src/handlers/queueConsumer.js|notification-consumer|notification-consumer|{\"SERVICE_NAME\":\"notification-consumer\",${NOTIF_ENV}}"
  "notification-reminder|services/notification-service/src/handlers/reminder.js|notification-reminder|notification-reminder|{\"SERVICE_NAME\":\"notification-reminder\",${NOTIF_ENV}}"
  "event-internal|services/event-service/src/handlers/internal.js|event-internal|event-internal|{\"SERVICE_NAME\":\"event-internal\"}"
)

base_env() {
  jq -n \
    --arg endpoint "$LAMBDA_AWS_ENDPOINT_URL" --arg pool "$COGNITO_USER_POOL_ID" \
    --arg client "$COGNITO_CLIENT_ID" --arg issuer "$COGNITO_ISSUER" --arg cors "$CORS_ORIGINS" \
    --arg mongo "$MONGO_SECRET" --arg ow "$OPENWEATHER_SECRET" \
    --arg audit "$AUDIT_TABLE" --arg notif "$NOTIFICATIONS_TABLE" \
    '{AWS_ENDPOINT_URL:$endpoint, COGNITO_USER_POOL_ID:$pool, COGNITO_CLIENT_ID:$client,
      COGNITO_ISSUER:$issuer, CORS_ORIGINS:$cors, MONGO_URI_SECRET_NAME:$mongo,
      OPENWEATHER_SECRET_NAME:$ow, AUDIT_TABLE:$audit, NOTIFICATIONS_TABLE:$notif}'
}

deploy_fn() {
  local key="$1" entry="$2" policy="$3" suffix="$4" extra="$5"
  local timeout=15; [ "$suffix" = notification-consumer ] && timeout=30; [ "$suffix" = notification-reminder ] && timeout=60
  local fn="${APP}-${suffix}" role="arn:aws:iam::${ACCOUNT_ID}:role/${APP}-${policy}-role"
  echo "== ${fn}"
  node infra/scripts/build-lambda.mjs "$entry" "$suffix"
  local envfile="$STATE_DIR/env-${suffix}.json"
  jq -n --argjson base "$(base_env)" --argjson extra "$extra" '{Variables: ($base + $extra)}' > "$envfile"

  if awsl lambda get-function --function-name "$fn" >/dev/null 2>&1; then
    awsl lambda update-function-code --function-name "$fn" --zip-file "fileb://dist/${suffix}.zip" >/dev/null
    awsl lambda wait function-updated --function-name "$fn" 2>/dev/null || true
    awsl lambda update-function-configuration --function-name "$fn" --role "$role" \
      --timeout $timeout --memory-size 256 --environment "file://${envfile}" >/dev/null
  else
    awsl lambda create-function --function-name "$fn" --runtime nodejs22.x --handler index.handler \
      --role "$role" --zip-file "fileb://dist/${suffix}.zip" --timeout $timeout --memory-size 256 \
      --environment "file://${envfile}" >/dev/null
  fi
}

want=("$@")
for row in "${REGISTRY[@]}"; do
  IFS='|' read -r key entry policy suffix extra <<<"$row"
  if [ ${#want[@]} -eq 0 ] || printf '%s\n' "${want[@]}" | grep -qx "$key"; then
    deploy_fn "$key" "$entry" "$policy" "$suffix" "$extra"
  fi
done
echo "lambdas ready"
