const { SecretsManagerClient } = require('@aws-sdk/client-secrets-manager');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const { SQSClient } = require('@aws-sdk/client-sqs');
const { CognitoIdentityProviderClient } = require('@aws-sdk/client-cognito-identity-provider');
const { S3Client } = require('@aws-sdk/client-s3');
const { LambdaClient } = require('@aws-sdk/client-lambda');
const { SchedulerClient } = require('@aws-sdk/client-scheduler');
const { SESClient } = require('@aws-sdk/client-ses');
const { getEnv } = require('./env');

const cache = new Map();

/** Common client options. endpoint is only set on Floci (AWS_ENDPOINT_URL unset in real AWS). */
const baseConfig = () => {
  const env = getEnv();
  return {
    region: env.AWS_REGION,
    ...(env.AWS_ENDPOINT_URL ? { endpoint: env.AWS_ENDPOINT_URL } : {}),
  };
};

const memo = (key, factory) => {
  if (!cache.has(key)) cache.set(key, factory());
  return cache.get(key);
};

const secretsClient = () => memo('secrets', () => new SecretsManagerClient(baseConfig()));
const cognitoClient = () => memo('cognito', () => new CognitoIdentityProviderClient(baseConfig()));
const sqsClient = () => memo('sqs', () => new SQSClient(baseConfig()));
const lambdaClient = () => memo('lambda', () => new LambdaClient(baseConfig()));
const s3Client = () =>
  memo(
    's3',
    () => new S3Client({ ...baseConfig(), forcePathStyle: Boolean(getEnv().AWS_ENDPOINT_URL) }),
  );
const sesClient = () => memo('ses', () => new SESClient(baseConfig()));
const schedulerClient = () => memo('scheduler', () => new SchedulerClient(baseConfig()));
/** S3 client whose endpoint is the browser-reachable one, so presigned URLs work from the frontend. */
const s3PresignClient = () =>
  memo('s3presign', () => {
    const env = getEnv();
    const endpoint = env.S3_PUBLIC_ENDPOINT || env.AWS_ENDPOINT_URL;
    return new S3Client({
      region: env.AWS_REGION,
      ...(endpoint ? { endpoint } : {}),
      forcePathStyle: Boolean(endpoint),
    });
  });
const dynamoDocClient = () =>
  memo('ddb', () =>
    DynamoDBDocumentClient.from(new DynamoDBClient(baseConfig()), {
      marshallOptions: { removeUndefinedValues: true },
    }),
  );

module.exports = {
  secretsClient,
  cognitoClient,
  sqsClient,
  lambdaClient,
  s3Client,
  s3PresignClient,
  schedulerClient,
  sesClient,
  dynamoDocClient,
};
