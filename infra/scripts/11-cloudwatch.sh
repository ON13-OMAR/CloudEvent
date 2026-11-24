#!/usr/bin/env bash
# CloudWatch Logs retention, metric filters and alarms (idempotent).
#
# Every Lambda writes one JSON line per request:
#   {level,time,requestId,service,userId,method,path,status,latencyMs,errorCode,msg}
# so metric filters are plain JSON patterns.
#
#   metric (namespace CloudEvents)  filter pattern
#   AuthFailures    { $.status = 401 }                 any rejected/missing token or bad credentials
#   LoginFailures   { $.event = "login_failed" }       failed sign-ins (auth-service)
#   Forbidden403    { $.status = 403 }                 role / ownership denials
#   ServerErrors5xx { $.status >= 500 }                unhandled errors
#   VenueClash409   { $.errorCode = "VENUE_CLASH" }    business-rule conflict
#
#   alarm                    condition (5 min window)       action
#   RepeatedLoginFailures    LoginFailures  >= 5            SNS cloudevents-alerts
#   High403Rate              Forbidden403   >= 10           SNS cloudevents-alerts
#   ServerErrors             ServerErrors5xx >= 1           SNS cloudevents-alerts
#   DeadLetterQueueNotEmpty  AWS/SQS DLQ visible >= 1       SNS cloudevents-alerts
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh

FUNCTIONS=(auth event-api event-internal registration-api notification-api notification-consumer notification-reminder)
NAMESPACE="CloudEvents"
RETENTION_DAYS=14

declare -A FILTERS=(
  [AuthFailures]='{ $.status = 401 }'
  [LoginFailures]='{ $.event = "login_failed" }'
  [Forbidden403]='{ $.status = 403 }'
  [ServerErrors5xx]='{ $.status >= 500 }'
  [VenueClash409]='{ $.errorCode = "VENUE_CLASH" }'
)

for f in "${FUNCTIONS[@]}"; do
  group="/aws/lambda/${APP}-${f}"
  awsl logs create-log-group --log-group-name "$group" >/dev/null 2>&1 || true
  awsl logs put-retention-policy --log-group-name "$group" --retention-in-days "$RETENTION_DAYS"
  for metric in "${!FILTERS[@]}"; do
    awsl logs put-metric-filter --log-group-name "$group" --filter-name "${metric}" \
      --filter-pattern "${FILTERS[$metric]}" \
      --metric-transformations "metricName=${metric},metricNamespace=${NAMESPACE},metricValue=1"
  done
  echo "log group ${group}: retention ${RETENTION_DAYS}d, ${#FILTERS[@]} metric filters"
done

TOPIC_ARN=$(awsl sns create-topic --name "${APP}-alerts" --query TopicArn --output text)
echo "SNS_ALERT_TOPIC_ARN=${TOPIC_ARN}" > "$STATE_DIR/alerts.env"

alarm() { # name metric threshold [namespace] [dimensions]
  local name="$1" metric="$2" threshold="$3" ns="${4:-$NAMESPACE}" dims="${5:-}"
  awsl cloudwatch put-metric-alarm --alarm-name "$name" --namespace "$ns" --metric-name "$metric" \
    --statistic Sum --period 300 --evaluation-periods 1 --threshold "$threshold" \
    --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching \
    --alarm-actions "$TOPIC_ARN" ${dims:+--dimensions "$dims"} \
    --alarm-description "CloudEvents: ${metric} >= ${threshold} within 5 minutes"
  echo "alarm ${name}: ${metric} >= ${threshold}"
}
alarm RepeatedLoginFailures LoginFailures 5
alarm High403Rate Forbidden403 10
alarm ServerErrors ServerErrors5xx 1
alarm DeadLetterQueueNotEmpty ApproximateNumberOfMessagesVisible 1 AWS/SQS "Name=QueueName,Value=${QUEUE_NAME}-dlq"
echo "cloudwatch ready"
