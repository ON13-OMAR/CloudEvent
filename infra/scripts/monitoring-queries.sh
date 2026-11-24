#!/usr/bin/env bash
# Monitoring evidence (report section 11): what the metric filters see, the metric values, the
# alarm states and the dead-letter queue - all from the CLI, so it also works when alarms are not
# available (filter-log-events is the documented fallback; Floci's Logs Insights supports only a
# subset of the query language).
#   usage: monitoring-queries.sh [minutes=60]
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state

MINUTES="${1:-60}"
NOW_MS=$(( $(date +%s) * 1000 ))
START_MS=$(( NOW_MS - MINUTES * 60 * 1000 ))
FUNCTIONS=(auth event-api event-internal registration-api notification-api notification-consumer notification-reminder)

declare -A PATTERNS=(
  [AuthFailures]='{ $.status = 401 }'
  [LoginFailures]='{ $.event = "login_failed" }'
  [Forbidden403]='{ $.status = 403 }'
  [ServerErrors5xx]='{ $.status >= 500 }'
  [VenueClash409]='{ $.errorCode = "VENUE_CLASH" }'
)

echo "=== 1. log events matching each filter pattern (last ${MINUTES} min, all Lambdas)"
printf '%-18s %s\n' EVENT COUNT
for metric in AuthFailures LoginFailures Forbidden403 ServerErrors5xx VenueClash409; do
  total=0
  for f in "${FUNCTIONS[@]}"; do
    n=$(awsl logs filter-log-events --log-group-name "/aws/lambda/${APP}-${f}" --start-time "$START_MS" \
          --filter-pattern "${PATTERNS[$metric]}" --query 'length(events)' --output text 2>/dev/null || echo 0)
    total=$(( total + ${n:-0} ))
  done
  printf '%-18s %s\n' "$metric" "$total"
done

echo
echo "=== 2. CloudWatch metric sums (namespace CloudEvents, 5-min buckets)"
START_ISO=$(date -u -d "@$(( NOW_MS / 1000 - MINUTES * 60 ))" +%Y-%m-%dT%H:%M:%SZ)
END_ISO=$(date -u -d "@$(( NOW_MS / 1000 + 60 ))" +%Y-%m-%dT%H:%M:%SZ)
for metric in AuthFailures LoginFailures Forbidden403 ServerErrors5xx VenueClash409; do
  sum=$(awsl cloudwatch get-metric-statistics --namespace CloudEvents --metric-name "$metric" \
          --start-time "$START_ISO" --end-time "$END_ISO" --period 300 --statistics Sum \
          --query 'sum(Datapoints[].Sum)' --output text 2>/dev/null || echo "n/a")
  printf '%-18s %s\n' "$metric" "${sum:-0}"
done

echo
echo "=== 3. alarms"
awsl cloudwatch describe-alarms --query 'MetricAlarms[].[AlarmName,StateValue,MetricName,Threshold]' --output text 2>/dev/null \
  | tr -d '\r' | awk -F'\t' '{printf "%-26s %-18s %-36s threshold=%s\n",$1,$2,$3,$4}' || echo "(alarms not available)"

echo
echo "=== 4. queues"
bash infra/scripts/dlq-depth.sh 2>/dev/null | head -4 || true

echo
echo "=== 5. most recent denied requests (audit log, DynamoDB)"
TODAY=$(date -u +%F)
awsl dynamodb query --table-name "$AUDIT_TABLE" --key-condition-expression '#d = :d' \
  --filter-expression '#r = :r' --expression-attribute-names '{"#d":"date","#r":"result"}' \
  --expression-attribute-values "{\":d\":{\"S\":\"${TODAY}\"},\":r\":{\"S\":\"denied\"}}" \
  --no-scan-index-forward --max-items 5 \
  --query 'Items[].[sk.S,action.S,statusCode.N,actorRole.S]' --output text 2>/dev/null | tr -d '\r' | cut -c1-120 || true
