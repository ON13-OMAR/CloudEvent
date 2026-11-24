#!/usr/bin/env bash
# One REST API ("cloudevents") with {proxy+} routes per service, stage "dev". Idempotent.
# Authentication is enforced inside each Express app (JWT verification), so methods use
# authorization NONE at the gateway - the gateway only routes.
# Later phases append routes to ROUTES.
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state

# path (no leading slash) | lambda function suffix
#   proxy -> path/{proxy+} catches every sub-path;  exact -> only that resource.
# API Gateway prefers the more specific static/exact resource, so different services can share
# the /api/events prefix (event-api here; registration/notification add /{id}/registrations etc.).
ROUTES=(
  "api/auth|auth|proxy"
  "api/venues|event-api|exact"
  "api/venues/{id}|event-api|exact"
  "api/events|event-api|exact"
  "api/events/mine|event-api|exact"
  "api/events/{id}|event-api|exact"
  "api/events/{id}/status|event-api|exact"
  "api/events/{id}/weather|event-api|exact"
  "api/events/{id}/banner|event-api|exact"
  "api/events/{id}/banner/upload-url|event-api|exact"
  "api/events/{id}/registrations|registration-api|exact"
  "api/events/{id}/feedback|registration-api|exact"
  "api/registrations/me|registration-api|exact"
  "api/registrations/checkin|registration-api|exact"
  "api/registrations/{id}|registration-api|exact"
  "api/events/{id}/announcements|notification-api|exact"
  "api/events/{id}/report|notification-api|exact"
  "api/notifications/me|notification-api|exact"
  "api/admin/stats|notification-api|exact"
  "api/admin/users|notification-api|exact"
  "api/admin/users/{id}/role|notification-api|exact"
  "api/admin/users/{id}/status|notification-api|exact"
  "api/admin/audit|notification-api|exact"
)

API_ID=$(awsl apigateway get-rest-apis --query "items[?name=='${APP}'].id | [0]" --output text)
if [ "$API_ID" = "None" ] || [ -z "$API_ID" ]; then
  echo "creating REST API ${APP}"
  API_ID=$(awsl apigateway create-rest-api --name "$APP" --query id --output text)
fi

# ensure_resource <parent id> <path part> -> echoes resource id
ensure_resource() {
  local parent="$1" part="$2" id
  id=$(awsl apigateway get-resources --rest-api-id "$API_ID" --limit 500 \
        --query "items[?parentId=='${parent}' && pathPart=='${part}'].id | [0]" --output text)
  if [ "$id" = "None" ] || [ -z "$id" ]; then
    id=$(awsl apigateway create-resource --rest-api-id "$API_ID" --parent-id "$parent" \
          --path-part "$part" --query id --output text)
  fi
  echo "$id"
}

wire() { # <resource id> <lambda fn name>
  local res="$1" fn="$2"
  awsl apigateway put-method --rest-api-id "$API_ID" --resource-id "$res" --http-method ANY \
    --authorization-type NONE >/dev/null 2>&1 || true
  awsl apigateway put-integration --rest-api-id "$API_ID" --resource-id "$res" --http-method ANY \
    --type AWS_PROXY --integration-http-method POST \
    --uri "arn:aws:apigateway:${AWS_REGION}:lambda:path/2015-03-31/functions/arn:aws:lambda:${AWS_REGION}:${ACCOUNT_ID}:function:${fn}/invocations" >/dev/null
  awsl lambda add-permission --function-name "$fn" --statement-id "apigw-${API_ID}-${res}" \
    --action lambda:InvokeFunction --principal apigateway.amazonaws.com \
    --source-arn "arn:aws:execute-api:${AWS_REGION}:${ACCOUNT_ID}:${API_ID}/*/*/*" >/dev/null 2>&1 || true
}

ROOT=$(awsl apigateway get-resources --rest-api-id "$API_ID" --query "items[?path=='/'].id | [0]" --output text)
for row in "${ROUTES[@]}"; do
  IFS='|' read -r path suffix mode <<<"$row"
  parent="$ROOT"
  IFS='/' read -ra parts <<<"$path"
  for part in "${parts[@]}"; do parent=$(ensure_resource "$parent" "$part"); done
  target="$parent"
  [ "$mode" = "proxy" ] && target=$(ensure_resource "$parent" "{proxy+}")
  wire "$target" "${APP}-${suffix}"
  echo "route /${path}$([ "$mode" = "proxy" ] && echo '/{proxy+}') -> ${APP}-${suffix}"
done

awsl apigateway create-deployment --rest-api-id "$API_ID" --stage-name "$STAGE" >/dev/null
URL="$(api_url "$API_ID")"
cat > "$STATE_DIR/api.env" <<EOF
API_ID=${API_ID}
API_URL=${URL}
EOF
echo "API ready: ${URL}"
