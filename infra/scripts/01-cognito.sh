#!/usr/bin/env bash
# Creates (idempotently) the Cognito user pool, app client and the three role groups.
# Writes ids to infra/.state/cognito.env (git-ignored).
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh

POOL_ID=$(awsl cognito-idp list-user-pools --max-results 60 \
  --query "UserPools[?Name=='${USER_POOL_NAME}'].Id | [0]" --output text)
if [ "$POOL_ID" = "None" ] || [ -z "$POOL_ID" ]; then
  echo "creating user pool ${USER_POOL_NAME}"
  POOL_ID=$(awsl cognito-idp create-user-pool --pool-name "$USER_POOL_NAME" \
    --policies 'PasswordPolicy={MinimumLength=8,RequireUppercase=true,RequireLowercase=true,RequireNumbers=true,RequireSymbols=false}' \
    --username-attributes email \
    --query UserPool.Id --output text)
fi

CLIENT_ID=$(awsl cognito-idp list-user-pool-clients --user-pool-id "$POOL_ID" --max-results 60 \
  --query "UserPoolClients[?ClientName=='${APP}-web'].ClientId | [0]" --output text)
if [ "$CLIENT_ID" = "None" ] || [ -z "$CLIENT_ID" ]; then
  echo "creating app client"
  CLIENT_ID=$(awsl cognito-idp create-user-pool-client --user-pool-id "$POOL_ID" --client-name "${APP}-web" \
    --no-generate-secret \
    --explicit-auth-flows ALLOW_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH \
    --query UserPoolClient.ClientId --output text)
fi

for g in admin organizer attendee; do
  awsl cognito-idp get-group --user-pool-id "$POOL_ID" --group-name "$g" >/dev/null 2>&1 \
    || awsl cognito-idp create-group --user-pool-id "$POOL_ID" --group-name "$g" \
         --description "CloudEvents ${g} role" >/dev/null
done

# On Floci the token issuer is the Floci hostname seen by the Lambda containers.
cat > "$STATE_DIR/cognito.env" <<EOF
COGNITO_USER_POOL_ID=${POOL_ID}
COGNITO_CLIENT_ID=${CLIENT_ID}
COGNITO_ISSUER=${LAMBDA_AWS_ENDPOINT_URL}/${POOL_ID}
EOF
echo "cognito ready: pool=${POOL_ID} client=${CLIENT_ID}"
