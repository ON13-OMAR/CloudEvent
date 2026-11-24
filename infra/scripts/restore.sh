#!/usr/bin/env bash
# Restores a backup made by backup.sh onto a freshly deployed stack (run deploy-all.sh first).
#   MongoDB   mongorestore --drop  (replaces the collections contained in the archive)
#   DynamoDB  batch-write of the dumped items
#   S3        banners synced back
# Cognito accounts cannot be restored with their passwords: users must be re-created (seed.sh for
# the demo accounts) or reset their password; the `users` collection restored from MongoDB keeps
# the role/status mirror.
#   usage: restore.sh backups/<timestamp>
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state

DIR="${1:?usage: restore.sh backups/<timestamp>}"
[ -f "$DIR/mongo.archive.gz" ] || { echo "no backup found in $DIR"; exit 1; }

echo "- MongoDB"
MONGO_URI=$(awsl secretsmanager get-secret-value --secret-id "$MONGO_SECRET" --query SecretString --output text | tr -d '\r')
export MONGO_URI
docker run --rm -i --network cloudevents-net -e MONGO_URI mongo:7 \
  sh -c 'mongorestore --uri="$MONGO_URI" --archive --gzip --drop --quiet' < "$DIR/mongo.archive.gz"
unset MONGO_URI

echo "- DynamoDB"
for t in "$AUDIT_TABLE" "$NOTIFICATIONS_TABLE"; do
  f="$DIR/dynamodb-${t}.json"; [ -f "$f" ] || continue
  total=$(jq '.Items|length' "$f" | tr -d '\r')
  # batch-write-item accepts 25 items per call
  for start in $(seq 0 25 $(( total > 0 ? total - 1 : 0 ))); do
    [ "$total" -eq 0 ] && break
    jq -c --arg t "$t" --argjson s "$start" '{($t): [.Items[$s:$s+25][] | {PutRequest:{Item:.}}]}' "$f" > "$STATE_DIR/restore-batch.json"
    awsl dynamodb batch-write-item --request-items "file://${STATE_DIR}/restore-batch.json" >/dev/null
  done
  echo "  ${t}: ${total} items"
done

echo "- S3 banners"
if [ -d "$DIR/banners" ]; then
  ABS=$(cd "$DIR" && { pwd -W 2>/dev/null || pwd; })
  awsl s3 sync "$ABS/banners" "s3://${BANNER_BUCKET}" --only-show-errors || true
fi
echo "restore finished"
