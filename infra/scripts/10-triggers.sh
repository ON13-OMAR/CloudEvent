#!/usr/bin/env bash
# Event sources (idempotent):
#  - SQS notifications queue -> notification-consumer (batch 10, partial batch failure reporting)
#  - EventBridge Scheduler rate(15 minutes) -> notification-reminder (fallback sweep for events
#    whose per-event schedule is missing). Per-event reminders are created by event-service.
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state
: "${SQS_QUEUE_ARN:?run 05-sqs.sh first}"

CONSUMER="${APP}-notification-consumer"
REMINDER="${APP}-notification-reminder"

existing=$(awsl lambda list-event-source-mappings --function-name "$CONSUMER" \
  --query "EventSourceMappings[?EventSourceArn=='${SQS_QUEUE_ARN}'].UUID | [0]" --output text)
if [ "$existing" = "None" ] || [ -z "$existing" ]; then
  awsl lambda create-event-source-mapping --function-name "$CONSUMER" --event-source-arn "$SQS_QUEUE_ARN" \
    --batch-size 10 --maximum-batching-window-in-seconds 1 \
    --function-response-types ReportBatchItemFailures >/dev/null
  echo "created SQS -> ${CONSUMER} mapping"
else
  awsl lambda update-event-source-mapping --uuid "$existing" --batch-size 10 \
    --function-response-types ReportBatchItemFailures >/dev/null
  echo "SQS -> ${CONSUMER} mapping already exists (${existing})"
fi

target="$STATE_DIR/sweep-target.json"
jq -n --arg arn "arn:aws:lambda:${AWS_REGION}:${ACCOUNT_ID}:function:${REMINDER}" \
      --arg role "arn:aws:iam::${ACCOUNT_ID}:role/${APP}-scheduler-role" \
  '{Arn:$arn, RoleArn:$role, Input:"{\"sweep\":true}"}' > "$target"
if awsl scheduler get-schedule --name "${APP}-reminder-sweep" >/dev/null 2>&1; then
  awsl scheduler update-schedule --name "${APP}-reminder-sweep" --schedule-expression 'rate(15 minutes)' \
    --flexible-time-window Mode=OFF --target "file://${target}" >/dev/null
else
  awsl scheduler create-schedule --name "${APP}-reminder-sweep" --schedule-expression 'rate(15 minutes)' \
    --flexible-time-window Mode=OFF --target "file://${target}" >/dev/null
fi
echo "reminder sweep schedule ready (every 15 minutes)"
