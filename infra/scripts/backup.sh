#!/usr/bin/env bash
# Backup of everything that holds state (report section 15 - recovery):
#   MongoDB      mongodump archive (gzip) of the cloudevents database   -> mongo.archive.gz
#   DynamoDB     full table dumps (AuditLog, Notifications)             -> dynamodb-<table>.json
#   Cognito      user list (attributes + groups; passwords cannot be exported -> re-seed/reset)
#   S3           banner objects                                         -> banners/
# NOT backed up on purpose: secrets (recreate them from your password manager with 02-secrets.sh).
# Output: ${BACKUP_DIR:-backups}/<UTC timestamp>/  (git-ignored). Restore with restore.sh <dir>.
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state

TS=$(date -u +%Y%m%dT%H%M%SZ)
# Set BACKUP_DIR to keep backups outside the project folder (e.g. BACKUP_DIR=C:/ce-backups). On
# Windows very long project paths (OneDrive) can also exceed the 260-character path limit.
OUT="${BACKUP_DIR:-backups}/${TS}"
mkdir -p "$OUT"

echo "- MongoDB"
MONGO_URI=$(awsl secretsmanager get-secret-value --secret-id "$MONGO_SECRET" --query SecretString --output text | tr -d '\r')
export MONGO_URI
# the URI is passed through the environment, never on a command line
docker run --rm --network cloudevents-net -e MONGO_URI mongo:7 \
  sh -c 'mongodump --uri="$MONGO_URI" --archive --gzip --quiet' > "$OUT/mongo.archive.gz"
unset MONGO_URI
echo "  $(du -h "$OUT/mongo.archive.gz" | cut -f1) mongo.archive.gz"

echo "- DynamoDB"
for t in "$AUDIT_TABLE" "$NOTIFICATIONS_TABLE"; do
  awsl dynamodb scan --table-name "$t" --output json > "$OUT/dynamodb-${t}.json"
  echo "  ${t}: $(jq '.Items|length' "$OUT/dynamodb-${t}.json" | tr -d '\r') items"
done

echo "- Cognito users"
POOL=$(awsl cognito-idp list-user-pools --max-results 60 --query "UserPools[?Name=='${USER_POOL_NAME}'].Id | [0]" --output text | tr -d '\r')
awsl cognito-idp list-users --user-pool-id "$POOL" --output json > "$OUT/cognito-users.json"
for g in admin organizer attendee; do
  awsl cognito-idp list-users-in-group --user-pool-id "$POOL" --group-name "$g" --query 'Users[].Username' --output json > "$OUT/cognito-group-${g}.json"
done
echo "  $(jq '.Users|length' "$OUT/cognito-users.json" | tr -d '\r') users"

echo "- S3 banners"
# native Windows AWS CLI needs an absolute Windows-style path
ABS=$(cd "$OUT" && { pwd -W 2>/dev/null || pwd; })
awsl s3 sync "s3://${BANNER_BUCKET}" "$ABS/banners" --only-show-errors || true
echo "  $(find "$OUT/banners" -type f 2>/dev/null | wc -l | tr -d ' ') objects"

echo "backup written to ${OUT}"
