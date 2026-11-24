#!/usr/bin/env bash
# Shared, non-secret configuration for all infra scripts. Source it: `. infra/config.sh`
# Make tools installed on Windows visible in Git Bash (no-ops elsewhere)
for d in "/c/Program Files/Amazon/AWSCLIV2" "/c/Program Files/Docker/Docker/resources/bin" "$HOME/AppData/Local/Microsoft/WinGet/Links"; do [ -d "$d" ] && PATH="$PATH:$d"; done
export PATH

export AWS_REGION="us-east-1"
export AWS_DEFAULT_REGION="$AWS_REGION"
export FLOCI_ENDPOINT="http://localhost:4566"
# Floci dummy credentials. With IAM enforcement on, the seeded deployer principal (floci/floci)
# is the admin identity used by the deploy scripts; Lambdas use their own role credentials.
export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-floci}"
export AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-floci}"
export AWS_PAGER=""

# Address Lambda containers use to reach Floci (compose service name on cloudevents-net).
export LAMBDA_AWS_ENDPOINT_URL="http://floci:4566"

export ACCOUNT_ID="000000000000"
export APP="cloudevents"
export STAGE="dev"

# Git Bash on Windows rewrites arguments that start with "/" (log groups, paths) - turn that off.
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL="*"

# Resource names
export USER_POOL_NAME="${APP}-users"
export AUDIT_TABLE="${APP}-AuditLog"
export NOTIFICATIONS_TABLE="${APP}-Notifications"
export QUEUE_NAME="${APP}-notifications"
export BANNER_BUCKET="${APP}-banners"
export FRONTEND_BUCKET="${APP}-frontend"
export MONGO_SECRET="${APP}/mongo-uri"
export OPENWEATHER_SECRET="${APP}/openweather-key"
export SENDER_EMAIL="noreply@cloudevents.example"

# Origins allowed by the services' CORS allowlist (frontend website + local Vite dev only)
export FRONTEND_ORIGIN="http://${FRONTEND_BUCKET}.s3-website.localhost.floci.io:4566"
export CORS_ORIGINS="http://localhost:5173,${FRONTEND_ORIGIN}"

# Generated, git-ignored state (ids created by scripts)
export STATE_DIR="infra/.state"
mkdir -p "$STATE_DIR"
load_state() { for f in "$STATE_DIR"/*.env; do [ -f "$f" ] && . "$f"; done; return 0; }

# aws wrapper pointed at Floci
awsl() { aws --endpoint-url "$FLOCI_ENDPOINT" "$@"; }

# REST API invoke URL (Floci docs): http://{apiId}.execute-api.localhost.floci.io:4566/{stage}/{path}
api_url() { echo "http://$1.execute-api.localhost.floci.io:4566/${STAGE}"; }
