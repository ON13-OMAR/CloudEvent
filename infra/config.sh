#!/usr/bin/env bash
# Shared, non-secret configuration for all infra scripts. Source it: `. infra/config.sh`
export AWS_REGION="us-east-1"
export AWS_DEFAULT_REGION="$AWS_REGION"
export FLOCI_ENDPOINT="http://localhost:4566"
# Floci accepts any non-empty credentials (documented dummy values, not secrets).
export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-test}"
export AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-test}"
export AWS_PAGER=""

# Address Lambda containers use to reach Floci (compose service name on cloudevents-net).
export LAMBDA_AWS_ENDPOINT_URL="http://floci:4566"

export ACCOUNT_ID="000000000000"
export APP="cloudevents"
export STAGE="dev"

# aws wrapper pointed at Floci
awsl() { aws --endpoint-url "$FLOCI_ENDPOINT" "$@"; }

# REST API invoke URL (Floci docs): http://{apiId}.execute-api.localhost.floci.io:4566/{stage}/{path}
api_url() { echo "http://$1.execute-api.localhost.floci.io:4566/${STAGE}"; }
