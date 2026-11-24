#!/usr/bin/env bash
# Produces the traffic a monitoring dashboard should flag, for the screenshots in report section 11:
#   * 6 failed logins for one e-mail  -> 5 x 401 (+ login_failed log lines) then 429 (rate limit)
#   * 6 requests without a token      -> 401
#   * 12 forbidden calls (an attendee creating events) -> 403
# Uses a throw-away attendee with a random password that is never stored anywhere.
# Afterwards it prints the monitoring evidence (metrics + alarms) once the alarm period has passed.
#   usage: generate-suspicious-activity.sh [--no-wait]
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state
: "${API_URL:?run 09-apigateway.sh first}"
B="${API_URL}/api"; J='content-type: application/json'
RUN="$(date +%s)"

code() { curl -s -m 60 -o /dev/null -w '%{http_code}' "$@"; }

echo "== 1. brute force: 6 failed logins for victim-${RUN}@example.com"
for i in 1 2 3 4 5 6; do
  printf '  attempt %s -> %s\n' "$i" "$(code -X POST "$B/auth/login" -H "$J" -d "{\"email\":\"victim-${RUN}@example.com\",\"password\":\"Wrong-pass-${i}\"}")"
done

echo "== 2. 6 requests without a token"
for i in 1 2 3 4 5 6; do printf '  %s' "$(code "$B/events")"; done; echo

echo "== 3. 12 forbidden calls by an attendee (POST /api/events)"
PW="Tmp-$(openssl rand -hex 8)-Aa1"
EMAIL="sectest-${RUN}@example.com"
curl -s -m 90 -X POST "$B/auth/register" -H "$J" -d "{\"name\":\"Security Tester\",\"email\":\"${EMAIL}\",\"password\":\"${PW}\"}" >/dev/null
TOKEN=$(curl -s -m 90 -X POST "$B/auth/login" -H "$J" -d "{\"email\":\"${EMAIL}\",\"password\":\"${PW}\"}" | jq -r .accessToken | tr -d '\r')
for i in $(seq 1 12); do printf '  %s' "$(code -X POST "$B/events" -H "$J" -H "Authorization: Bearer ${TOKEN}" -d '{}')"; done; echo

if [ "${1:-}" != "--no-wait" ]; then
  echo "== waiting 75 s for metric filters and alarm evaluation ..."
  sleep 75
  bash infra/scripts/monitoring-queries.sh 15
fi
