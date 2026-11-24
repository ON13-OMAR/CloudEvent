#!/usr/bin/env bash
# One least-privilege role per Lambda, built from infra/iam/policies/<name>.json
# (role name: cloudevents-<name>-role). Idempotent: roles are created if missing and the inline
# policy is always re-put.
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state

: "${COGNITO_USER_POOL_ID:?run 01-cognito.sh first}"

# Role assumed by EventBridge Scheduler to invoke the reminder Lambda (nothing else).
awsl iam get-role --role-name "${APP}-scheduler-role" >/dev/null 2>&1 \
  || awsl iam create-role --role-name "${APP}-scheduler-role" \
       --assume-role-policy-document file://infra/iam/trust/scheduler-trust.json >/dev/null
awsl iam put-role-policy --role-name "${APP}-scheduler-role" --policy-name invoke-reminder-only \
  --policy-document file://infra/iam/scheduler-policy.json
echo "role ${APP}-scheduler-role ready"

for policy in infra/iam/policies/*.json; do
  name=$(basename "$policy" .json)
  role="${APP}-${name}-role"
  awsl iam get-role --role-name "$role" >/dev/null 2>&1 \
    || awsl iam create-role --role-name "$role" \
         --assume-role-policy-document file://infra/iam/trust/lambda-trust.json >/dev/null
  rendered="$STATE_DIR/policy-${name}.json"
  sed "s/__POOL_ID__/${COGNITO_USER_POOL_ID}/g" "$policy" > "$rendered"
  awsl iam put-role-policy --role-name "$role" --policy-name "${name}-least-privilege" \
    --policy-document "file://${rendered}"
  echo "role ${role} ready"
done
