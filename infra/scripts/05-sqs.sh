#!/usr/bin/env bash
# Notification queue + dead-letter queue (DLQ after 3 receives). Idempotent.
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh

DLQ_NAME="${QUEUE_NAME}-dlq"
awsl sqs create-queue --queue-name "$DLQ_NAME" >/dev/null
DLQ_URL=$(awsl sqs get-queue-url --queue-name "$DLQ_NAME" --query QueueUrl --output text)
DLQ_ARN=$(awsl sqs get-queue-attributes --queue-url "$DLQ_URL" --attribute-names QueueArn --query Attributes.QueueArn --output text)

attrs="$STATE_DIR/queue-attrs.json"
jq -n --arg arn "$DLQ_ARN" '{
  VisibilityTimeout: "60",
  MessageRetentionPeriod: "345600",
  SqsManagedSseEnabled: "true",
  RedrivePolicy: ({deadLetterTargetArn:$arn, maxReceiveCount:3} | tostring) }' > "$attrs"

awsl sqs create-queue --queue-name "$QUEUE_NAME" --attributes "file://${attrs}" >/dev/null
# create-queue is idempotent only for identical attributes; make sure they are applied on re-runs
QUEUE_URL=$(awsl sqs get-queue-url --queue-name "$QUEUE_NAME" --query QueueUrl --output text)
awsl sqs set-queue-attributes --queue-url "$QUEUE_URL" --attributes "file://${attrs}" >/dev/null

QUEUE_ARN=$(awsl sqs get-queue-attributes --queue-url "$QUEUE_URL" --attribute-names QueueArn --query Attributes.QueueArn --output text)
# Lambdas run inside the compose network, so they reach Floci as http://floci:4566
cat > "$STATE_DIR/sqs.env" <<EOF
SQS_QUEUE_URL=${LAMBDA_AWS_ENDPOINT_URL}/${ACCOUNT_ID}/${QUEUE_NAME}
SQS_QUEUE_ARN=${QUEUE_ARN}
SQS_DLQ_URL=${DLQ_URL}
EOF
echo "sqs ready: ${QUEUE_NAME} (+ ${DLQ_NAME}, maxReceiveCount=3)"
