#!/usr/bin/env bash
# Builds the React app with the API URL baked in and publishes it to the S3 website bucket.
#   * only VITE_API_URL (a public URL) is injected; the bundle is scanned for secret-looking strings
#   * hashed assets are cached for a year, index.html is never cached
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state
: "${API_URL:?run 09-apigateway.sh first}"

echo "building frontend (API: ${API_URL})"
VITE_API_URL="$API_URL" npm run build -w @cloudevents/frontend >/dev/null

# ST-14 guard: nothing that looks like a credential may end up in the public bundle
if grep -rEl 'AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|mongodb(\+srv)?://|BEGIN (RSA |EC )?PRIVATE KEY|aws_secret_access_key|eyJhbGciOi[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}' frontend/dist; then
  echo "ERROR: secret-looking content found in the frontend build - aborting"; exit 1
fi

DIST=$(cd frontend/dist && { pwd -W 2>/dev/null || pwd; })
# Explicit content types: the AWS CLI guesses them from the OS registry (on Windows a .js file can
# come out as text/plain, which browsers refuse to run as a module script).
awsl s3 rm "s3://${FRONTEND_BUCKET}" --recursive --only-show-errors || true
IMMUTABLE="public,max-age=31536000,immutable"
upload() { # <glob> <content-type> <cache-control>
  awsl s3 cp "$DIST" "s3://${FRONTEND_BUCKET}" --recursive --exclude "*" --include "$1" \
    --content-type "$2" --cache-control "$3" --only-show-errors
}
upload '*.js' 'text/javascript; charset=utf-8' "$IMMUTABLE"
upload '*.css' 'text/css; charset=utf-8' "$IMMUTABLE"
upload '*.svg' 'image/svg+xml' "$IMMUTABLE"
upload '*.png' 'image/png' "$IMMUTABLE"
upload '*.ico' 'image/x-icon' "$IMMUTABLE"
upload '*.woff2' 'font/woff2' "$IMMUTABLE"
upload '*.json' 'application/json' 'no-cache'
upload 'index.html' 'text/html; charset=utf-8' 'no-cache'

echo "frontend published: ${FRONTEND_ORIGIN}/"
echo "  files: $(awsl s3api list-objects-v2 --bucket "$FRONTEND_BUCKET" --query 'length(Contents)' --output text)"
