// IAM roles, Lambda functions, their triggers (SQS, EventBridge) and CloudWatch logs.
const path = require('path');
const esbuild = require('esbuild');
const AdmZip = require('adm-zip');
const iamSdk = require('@aws-sdk/client-iam');
const lambdaSdk = require('@aws-sdk/client-lambda');
const logsSdk = require('@aws-sdk/client-cloudwatch-logs');
const events = require('@aws-sdk/client-eventbridge');
const { PutMetricAlarmCommand, CloudWatchClient } = require('@aws-sdk/client-cloudwatch');
const config = require('./config');

const { CLIENT, ACCOUNT, NAMES, arn, functionName } = config;
const iam = new iamSdk.IAMClient(CLIENT);
const lambda = new lambdaSdk.LambdaClient(CLIENT);
const logs = new logsSdk.CloudWatchLogsClient(CLIENT);
const eventBridge = new events.EventBridgeClient(CLIENT);
const cloudwatch = new CloudWatchClient(CLIENT);

// Runs a create command and ignores "it already exists".
async function createIfMissing(client, command) {
  try {
    await client.send(command);
  } catch (err) {
    if (!/AlreadyExists|ResourceConflict/.test(err.name)) throw err;
  }
}

async function createRole(fn) {
  const RoleName = `${functionName(fn.name)}-role`;
  const trust = {
    Version: '2012-10-17',
    Statement: [
      { Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' },
    ],
  };
  await createIfMissing(
    iam,
    new iamSdk.CreateRoleCommand({ RoleName, AssumeRolePolicyDocument: JSON.stringify(trust) })
  );

  // Every function may write its own logs and the application metrics.
  const policy = {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Action: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
        Resource: arn('logs', `log-group:/aws/lambda/${functionName(fn.name)}:*`),
      },
      { Effect: 'Allow', Action: ['cloudwatch:PutMetricData'], Resource: '*' },
      ...fn.permissions,
    ],
  };
  await iam.send(
    new iamSdk.PutRolePolicyCommand({
      RoleName,
      PolicyName: 'permissions',
      PolicyDocument: JSON.stringify(policy),
    })
  );
  return `arn:aws:iam::${ACCOUNT}:role/${RoleName}`;
}

// One file with all dependencies, zipped in memory.
async function bundle(entry) {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, '..', entry)],
    bundle: true,
    platform: 'node',
    target: 'node22',
    write: false,
    logLevel: 'error',
    // Optional MongoDB add-ons that are not installed and not needed.
    external: [
      'kerberos',
      '@mongodb-js/zstd',
      '@aws-sdk/credential-providers',
      'gcp-metadata',
      'snappy',
      'socks',
      'aws4',
      'mongodb-client-encryption',
    ],
  });
  const zip = new AdmZip();
  zip.addFile('index.js', Buffer.from(result.outputFiles[0].contents), '', 0o644);
  return zip.toBuffer();
}

async function waitUntilReady(FunctionName) {
  await lambdaSdk.waitUntilFunctionUpdatedV2({ client: lambda, maxWaitTime: 120 }, { FunctionName });
}

async function deployFunction(fn, environment) {
  const FunctionName = functionName(fn.name);
  const Role = await createRole(fn);
  const ZipFile = await bundle(fn.entry);
  const settings = {
    FunctionName,
    Role,
    Runtime: 'nodejs22.x',
    Handler: 'index.handler',
    Timeout: 30,
    MemorySize: 512,
    Environment: { Variables: environment },
  };

  try {
    await lambda.send(new lambdaSdk.CreateFunctionCommand({ ...settings, Code: { ZipFile } }));
  } catch (err) {
    if (err.name !== 'ResourceConflictException') throw err;
    await lambda.send(new lambdaSdk.UpdateFunctionCodeCommand({ FunctionName, ZipFile }));
    await waitUntilReady(FunctionName);
    await lambda.send(new lambdaSdk.UpdateFunctionConfigurationCommand(settings));
  }

  const logGroupName = `/aws/lambda/${FunctionName}`;
  await createIfMissing(logs, new logsSdk.CreateLogGroupCommand({ logGroupName }));
  await logs.send(new logsSdk.PutRetentionPolicyCommand({ logGroupName, retentionInDays: 14 }));
}

// SQS calls the function whenever messages arrive.
async function connectQueue(fn) {
  const FunctionName = functionName(fn.name);
  const EventSourceArn = arn('sqs', NAMES.queue);
  const { EventSourceMappings = [] } = await lambda.send(
    new lambdaSdk.ListEventSourceMappingsCommand({ FunctionName, EventSourceArn })
  );
  if (EventSourceMappings.length) return;

  await lambda.send(
    new lambdaSdk.CreateEventSourceMappingCommand({
      FunctionName,
      EventSourceArn,
      BatchSize: 10,
      FunctionResponseTypes: ['ReportBatchItemFailures'],
    })
  );
}

// EventBridge calls the function on a timer.
async function connectSchedule(fn) {
  const FunctionName = functionName(fn.name);
  const Name = `${FunctionName}-schedule`;
  const { RuleArn } = await eventBridge.send(
    new events.PutRuleCommand({ Name, ScheduleExpression: fn.schedule, State: 'ENABLED' })
  );
  await eventBridge.send(
    new events.PutTargetsCommand({
      Rule: Name,
      Targets: [{ Id: '1', Arn: arn('lambda', `function:${FunctionName}`) }],
    })
  );
  await createIfMissing(
    lambda,
    new lambdaSdk.AddPermissionCommand({
      FunctionName,
      StatementId: 'eventbridge',
      Action: 'lambda:InvokeFunction',
      Principal: 'events.amazonaws.com',
      SourceArn: RuleArn,
    })
  );
}

// Raises an alarm when an email could not be sent after all retries.
async function createAlarm() {
  await cloudwatch.send(
    new PutMetricAlarmCommand({
      AlarmName: 'cloudevents-dead-letters',
      AlarmDescription: 'Notification messages ended up in the dead-letter queue',
      Namespace: 'AWS/SQS',
      MetricName: 'ApproximateNumberOfMessagesVisible',
      Dimensions: [{ Name: 'QueueName', Value: NAMES.deadLetterQueue }],
      Statistic: 'Maximum',
      Period: 60,
      EvaluationPeriods: 1,
      Threshold: 1,
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      TreatMissingData: 'notBreaching',
    })
  );
}

async function deployFunctions() {
  const environment = config.lambdaEnvironment();
  for (const fn of config.FUNCTIONS) {
    await deployFunction(fn, environment);
    if (fn.readsQueue) await connectQueue(fn);
    if (fn.schedule) await connectSchedule(fn);
    console.log(`  ${functionName(fn.name)} (${fn.component})`);
  }
  await createAlarm();
}

module.exports = { deployFunctions, createIfMissing };
