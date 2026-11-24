#!/usr/bin/env bash
# DynamoDB tables: AuditLog (security events, 90-day TTL) and Notifications (per-user log).
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh

table_exists() { awsl dynamodb describe-table --table-name "$1" >/dev/null 2>&1; }

if ! table_exists "$AUDIT_TABLE"; then
  echo "creating $AUDIT_TABLE"
  awsl dynamodb create-table --table-name "$AUDIT_TABLE" --billing-mode PAY_PER_REQUEST \
    --attribute-definitions AttributeName=date,AttributeType=S AttributeName=sk,AttributeType=S \
    --key-schema AttributeName=date,KeyType=HASH AttributeName=sk,KeyType=RANGE \
    --sse-specification Enabled=true >/dev/null
fi
awsl dynamodb update-time-to-live --table-name "$AUDIT_TABLE" \
  --time-to-live-specification Enabled=true,AttributeName=expiresAt >/dev/null 2>&1 || echo "warn: TTL not applied"

if ! table_exists "$NOTIFICATIONS_TABLE"; then
  echo "creating $NOTIFICATIONS_TABLE"
  awsl dynamodb create-table --table-name "$NOTIFICATIONS_TABLE" --billing-mode PAY_PER_REQUEST \
    --attribute-definitions AttributeName=userId,AttributeType=S AttributeName=sk,AttributeType=S \
      AttributeName=eventId,AttributeType=S \
    --key-schema AttributeName=userId,KeyType=HASH AttributeName=sk,KeyType=RANGE \
    --global-secondary-indexes 'IndexName=eventId-index,KeySchema=[{AttributeName=eventId,KeyType=HASH},{AttributeName=sk,KeyType=RANGE}],Projection={ProjectionType=ALL}' \
    --sse-specification Enabled=true >/dev/null
fi

for t in "$AUDIT_TABLE" "$NOTIFICATIONS_TABLE"; do
  awsl dynamodb update-continuous-backups --table-name "$t" \
    --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true >/dev/null 2>&1 \
    || echo "warn: PITR not supported on $t (documented limitation)"
done
echo "dynamodb ready"
