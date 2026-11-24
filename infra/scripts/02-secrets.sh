#!/usr/bin/env bash
# Stores secrets in Secrets Manager from values typed at a hidden prompt (read -s).
# Values are never read from files, never echoed, never passed on the command line of a logged
# process list longer than needed. Press Enter to skip a secret (keeps the existing value).
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh

put_secret() {
  local name="$1" prompt="$2" value
  read -rsp "${prompt} (Enter to skip): " value; echo
  [ -z "$value" ] && { echo "skipped ${name}"; return 0; }
  if awsl secretsmanager describe-secret --secret-id "$name" >/dev/null 2>&1; then
    awsl secretsmanager put-secret-value --secret-id "$name" --secret-string "$value" >/dev/null
    echo "updated ${name}"
  else
    awsl secretsmanager create-secret --name "$name" --secret-string "$value" >/dev/null
    echo "created ${name}"
  fi
}

upsert() {
  if awsl secretsmanager describe-secret --secret-id "$1" >/dev/null 2>&1; then
    awsl secretsmanager put-secret-value --secret-id "$1" --secret-string "$2" >/dev/null
  else
    awsl secretsmanager create-secret --name "$1" --secret-string "$2" >/dev/null
  fi
}

# DEV-ONLY: use the local Mongo container (no credentials involved, so nothing sensitive to prompt for).
if [ "${1:-}" = "--local-mongo" ]; then
  upsert "$MONGO_SECRET" "mongodb://mongo:27017/cloudevents"
  echo "set ${MONGO_SECRET} -> local dev MongoDB container (NOT Atlas)"
  exit 0
fi

put_secret "$MONGO_SECRET" "MongoDB Atlas connection string (mongodb+srv://...)"
put_secret "$OPENWEATHER_SECRET" "OpenWeatherMap API key"
