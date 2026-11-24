#!/usr/bin/env bash
# Removes every CloudEvents resource from Floci (reverse of deploy-all.sh). DESTRUCTIVE: deletes the
# user pool (all accounts), tables, buckets (all banners), queues and secrets. MongoDB data is NOT
# touched. Take a backup first: infra/scripts/backup.sh
#   usage: destroy.sh [--yes]      (without --yes you must type "destroy")
set -uo pipefail
cd "$(dirname "$0")/../.."
. infra/config.sh
load_state

if [ "${1:-}" != "--yes" ]; then
  read -rp "This deletes ALL CloudEvents resources on Floci. Type 'destroy' to continue: " answer
  [ "$answer" = "destroy" ] || { echo "aborted"; exit 1; }
fi

try() { "$@" >/dev/null 2>&1 || true; }

echo "- schedules";  for s in $(awsl scheduler list-schedules --query 'Schedules[].Name' --output text 2>/dev/null | tr -d '\r'); do try awsl scheduler delete-schedule --name "$s"; done
echo "- event source mappings"; for u in $(awsl lambda list-event-source-mappings --query 'EventSourceMappings[].UUID' --output text 2>/dev/null | tr -d '\r'); do try awsl lambda delete-event-source-mapping --uuid "$u"; done
echo "- API Gateway"; for a in $(awsl apigateway get-rest-apis --query "items[?starts_with(name,'${APP}')].id" --output text 2>/dev/null | tr -d '\r'); do try awsl apigateway delete-rest-api --rest-api-id "$a"; done
echo "- Lambdas";    for f in $(awsl lambda list-functions --query "Functions[?starts_with(FunctionName,'${APP}-')].FunctionName" --output text 2>/dev/null | tr -d '\r'); do try awsl lambda delete-function --function-name "$f"; done
echo "- IAM roles";  for r in $(awsl iam list-roles --query "Roles[?starts_with(RoleName,'${APP}-')].RoleName" --output text 2>/dev/null | tr -d '\r'); do
  for p in $(awsl iam list-role-policies --role-name "$r" --query PolicyNames --output text 2>/dev/null | tr -d '\r'); do try awsl iam delete-role-policy --role-name "$r" --policy-name "$p"; done
  try awsl iam delete-role --role-name "$r"; done
echo "- queues";     for q in "$QUEUE_NAME" "${QUEUE_NAME}-dlq"; do u=$(awsl sqs get-queue-url --queue-name "$q" --query QueueUrl --output text 2>/dev/null | tr -d '\r'); [ -n "$u" ] && try awsl sqs delete-queue --queue-url "$u"; done
echo "- DynamoDB";   for t in "$AUDIT_TABLE" "$NOTIFICATIONS_TABLE"; do try awsl dynamodb delete-table --table-name "$t"; done
echo "- S3";         for b in "$BANNER_BUCKET" "$FRONTEND_BUCKET"; do try awsl s3 rb "s3://$b" --force; done
echo "- secrets";    for s in "$MONGO_SECRET" "$OPENWEATHER_SECRET"; do try awsl secretsmanager delete-secret --secret-id "$s" --force-delete-without-recovery; done
echo "- Cognito";    pool=$(awsl cognito-idp list-user-pools --max-results 60 --query "UserPools[?Name=='${USER_POOL_NAME}'].Id | [0]" --output text 2>/dev/null | tr -d '\r'); [ -n "$pool" ] && [ "$pool" != None ] && try awsl cognito-idp delete-user-pool --user-pool-id "$pool"
echo "- CloudWatch"; try awsl cloudwatch delete-alarms --alarm-names RepeatedLoginFailures High403Rate ServerErrors DeadLetterQueueNotEmpty
for g in $(awsl logs describe-log-groups --log-group-name-prefix "/aws/lambda/${APP}-" --query 'logGroups[].logGroupName' --output text 2>/dev/null | tr -d '\r'); do try awsl logs delete-log-group --log-group-name "$g"; done
echo "- SNS / SES";  t=$(awsl sns list-topics --query "Topics[?contains(TopicArn,'${APP}-alerts')].TopicArn | [0]" --output text 2>/dev/null | tr -d '\r'); [ -n "$t" ] && [ "$t" != None ] && try awsl sns delete-topic --topic-arn "$t"; try awsl ses delete-identity --identity "$SENDER_EMAIL"

rm -rf dist "$STATE_DIR"
echo "destroyed. Recreate with: bash infra/scripts/deploy-all.sh --local-mongo --seed"
