#!/usr/bin/env bash
# Prints the depth of the notifications queue and its dead-letter queue, and peeks (without
# consuming) at up to 3 dead-lettered messages. Monitoring evidence for report section 11.
#   --purge   delete everything in the DLQ afterwards
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state

depth() {
  awsl sqs get-queue-attributes --queue-url "$1" \
    --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible \
    --query 'Attributes.[ApproximateNumberOfMessages,ApproximateNumberOfMessagesNotVisible]' --output text
}
MAIN_URL=$(awsl sqs get-queue-url --queue-name "$QUEUE_NAME" --query QueueUrl --output text)
read -r visible inflight < <(depth "$MAIN_URL")
echo "queue ${QUEUE_NAME}:      visible=${visible} in-flight=${inflight}"
read -r dlq_visible dlq_inflight < <(depth "$SQS_DLQ_URL")
echo "queue ${QUEUE_NAME}-dlq:  visible=${dlq_visible} in-flight=${dlq_inflight}"
if [ "${dlq_visible:-0}" -gt 0 ]; then
  echo "dead-lettered messages (peek):"
  awsl sqs receive-message --queue-url "$SQS_DLQ_URL" --max-number-of-messages 3 --visibility-timeout 0 \
    --query 'Messages[].Body' --output text | tr '\t' '\n' | cut -c1-200 | sed 's/^/  /'
fi
if [ "${1:-}" = "--purge" ]; then awsl sqs purge-queue --queue-url "$SQS_DLQ_URL" && echo "DLQ purged"; fi
