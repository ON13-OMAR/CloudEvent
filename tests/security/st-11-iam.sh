#!/usr/bin/env bash
# ST-11 - IAM least privilege. Deploys a throwaway probe Lambda under a given service role, lets it try
# four actions and compares the outcome with what that role's policy allows. Needs Floci IAM
# enforcement (the default in infra/docker-compose.yml). Exit 0 = every action behaved as expected.
#
# usage: st-11-iam.sh <role-name-without-prefix> <comma list of actions that MUST be allowed>
#   st-11-iam.sh registration-api  sqs:SendMessage,lambda:InvokeFunction
#   st-11-iam.sh notification-api  sqs:SendMessage
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state

ROLE_NAME="${1:-registration-api}"
ALLOWED="${2:-sqs:SendMessage,lambda:InvokeFunction}"
FN="${APP}-iam-probe"

node infra/scripts/build-lambda.mjs tests/security/probes/iam-probe.js iam-probe >/dev/null
ENVF="$STATE_DIR/env-iam-probe.json"
jq -n --arg e "$LAMBDA_AWS_ENDPOINT_URL" --arg q "${SQS_QUEUE_URL:-}" \
  '{Variables:{AWS_ENDPOINT_URL:$e, SQS_QUEUE_URL:$q}}' > "$ENVF"
awsl lambda delete-function --function-name "$FN" >/dev/null 2>&1 || true
awsl lambda create-function --function-name "$FN" --runtime nodejs22.x --handler index.handler \
  --role "arn:aws:iam::${ACCOUNT_ID}:role/${APP}-${ROLE_NAME}-role" \
  --zip-file fileb://dist/iam-probe.zip --timeout 20 --environment "file://${ENVF}" >/dev/null
OUT="$STATE_DIR/st11-${ROLE_NAME}.json"
awsl lambda invoke --function-name "$FN" --cli-binary-format raw-in-base64-out "$OUT" >/dev/null
awsl lambda delete-function --function-name "$FN" >/dev/null 2>&1 || true

echo "ST-11 role=${APP}-${ROLE_NAME}-role   must be allowed: ${ALLOWED}"
fail=0
while IFS=$'\t' read -r action allowed err; do
  action=${action%$'\r'}; allowed=${allowed%$'\r'}; err=${err%$'\r'}
  want=denied; case ",${ALLOWED}," in *",${action%% *},"*) want=allowed;; esac
  got=denied; [ "$allowed" = "true" ] && got=allowed
  if [ "$want" = "$got" ]; then verdict=ok; else verdict=MISMATCH; fail=1; fi
  printf '  %-9s expected=%-8s actual=%-8s %-40s %s\n' "$verdict" "$want" "$got" "$action" "$err"
done < <(jq -r '.[] | [.action, (.allowed|tostring), (.error // "")] | @tsv' "$OUT")
[ "$fail" = 0 ] && echo "ST-11 PASS (${ROLE_NAME})" || { echo "ST-11 FAIL (${ROLE_NAME})"; exit 1; }
