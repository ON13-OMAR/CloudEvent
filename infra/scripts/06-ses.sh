#!/usr/bin/env bash
# Verifies the sender identity in SES. On Floci e-mails are captured, not delivered:
#   list them:   curl http://localhost:4566/_aws/ses
#   clear them:  curl -X DELETE http://localhost:4566/_aws/ses
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh

awsl ses verify-email-identity --email-address "$SENDER_EMAIL"
echo "ses sender verified: ${SENDER_EMAIL}"
