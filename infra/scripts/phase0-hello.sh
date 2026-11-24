#!/usr/bin/env bash
# Phase 0 proof of platform. Idempotent. Proves: Lambda -> Secrets Manager, Lambda -> S3,
# Lambda -> internet, and the API Gateway invoke URL format. The secret value is a random
# throwaway generated here; no real secret is used.
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh

FN="${APP}-hello"
BUCKET="${APP}-hello-proof"
SECRET="${APP}/hello-proof"
ROLE="${APP}-hello-role"
EXTERNAL_URL="https://nominatim.openstreetmap.org/status.php"

echo "== build"
node infra/scripts/build-lambda.mjs services/hello/src/handler.js hello

echo "== resources"
awsl s3api head-bucket --bucket "$BUCKET" 2>/dev/null || awsl s3api create-bucket --bucket "$BUCKET" >/dev/null
awsl secretsmanager describe-secret --secret-id "$SECRET" >/dev/null 2>&1 \
  || awsl secretsmanager create-secret --name "$SECRET" --secret-string "$(openssl rand -hex 16)" >/dev/null
awsl iam get-role --role-name "$ROLE" >/dev/null 2>&1 \
  || awsl iam create-role --role-name "$ROLE" --assume-role-policy-document file://infra/iam/trust/lambda-trust.json >/dev/null
ROLE_ARN="arn:aws:iam::${ACCOUNT_ID}:role/${ROLE}"

echo "== lambda"
ENV="Variables={AWS_ENDPOINT_URL=${LAMBDA_AWS_ENDPOINT_URL},HELLO_BUCKET=${BUCKET},HELLO_SECRET_NAME=${SECRET},EXTERNAL_URL=${EXTERNAL_URL}}"
if awsl lambda get-function --function-name "$FN" >/dev/null 2>&1; then
  awsl lambda update-function-code --function-name "$FN" --zip-file fileb://dist/hello.zip >/dev/null
  awsl lambda update-function-configuration --function-name "$FN" --environment "$ENV" >/dev/null
else
  awsl lambda create-function --function-name "$FN" --runtime nodejs22.x --handler index.handler \
    --role "$ROLE_ARN" --zip-file fileb://dist/hello.zip --timeout 15 --environment "$ENV" >/dev/null
fi

echo "== api gateway"
API_ID=$(awsl apigateway get-rest-apis --query "items[?name=='${APP}-hello'].id | [0]" --output text)
if [ "$API_ID" = "None" ] || [ -z "$API_ID" ]; then
  API_ID=$(awsl apigateway create-rest-api --name "${APP}-hello" --query id --output text)
  ROOT=$(awsl apigateway get-resources --rest-api-id "$API_ID" --query "items[0].id" --output text)
  RES=$(awsl apigateway create-resource --rest-api-id "$API_ID" --parent-id "$ROOT" --path-part hello --query id --output text)
  awsl apigateway put-method --rest-api-id "$API_ID" --resource-id "$RES" --http-method GET --authorization-type NONE >/dev/null
  awsl apigateway put-integration --rest-api-id "$API_ID" --resource-id "$RES" --http-method GET --type AWS_PROXY \
    --integration-http-method POST \
    --uri "arn:aws:apigateway:${AWS_REGION}:lambda:path/2015-03-31/functions/arn:aws:lambda:${AWS_REGION}:${ACCOUNT_ID}:function:${FN}/invocations" >/dev/null
  awsl apigateway create-deployment --rest-api-id "$API_ID" --stage-name "$STAGE" >/dev/null
fi

URL="$(api_url "$API_ID")/hello"
echo "== invoke $URL"
curl -sS -i "$URL"
echo
echo "$URL" > dist/phase0-api-url.txt
