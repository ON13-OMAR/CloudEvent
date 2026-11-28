// AWS SDK clients. With AWS_ENDPOINT_URL set they talk to an emulator (e.g. Floci);
// without it they use real AWS and the credentials of the Lambda role / local profile.
const { S3Client } = require('@aws-sdk/client-s3');
const { SESClient } = require('@aws-sdk/client-ses');
const { SQSClient } = require('@aws-sdk/client-sqs');
const { CloudWatchClient } = require('@aws-sdk/client-cloudwatch');
const env = require('./env');

function baseConfig(aws = env.aws) {
  const config = {
    region: aws.region,
    maxAttempts: 2,
    // Fail quickly instead of hanging a request when AWS (or the emulator) is unreachable.
    // Without throwOnRequestTimeout the SDK would only print a warning and keep waiting.
    requestHandler: { connectionTimeout: 3000, requestTimeout: 10000, throwOnRequestTimeout: true },
  };
  if (aws.endpointUrl) {
    config.endpoint = aws.endpointUrl;
    // Inside Lambda the SDK must use the temporary credentials of the function's IAM role.
    if (!process.env.AWS_LAMBDA_FUNCTION_NAME) {
      config.credentials = {
        accessKeyId: aws.accessKeyId,
        secretAccessKey: aws.secretAccessKey,
      };
    }
  }
  return config;
}

function s3Config(aws = env.aws) {
  const config = baseConfig(aws);
  if (aws.endpointUrl) {
    // Emulators expect http://host/bucket/key and often reject the newer default checksums.
    config.forcePathStyle = true;
    config.requestChecksumCalculation = 'WHEN_REQUIRED';
    config.responseChecksumValidation = 'WHEN_REQUIRED';
  }
  return config;
}

module.exports = {
  s3: new S3Client(s3Config()),
  ses: new SESClient(baseConfig()),
  sqs: new SQSClient(baseConfig()),
  cloudwatch: new CloudWatchClient(baseConfig()),
  baseConfig,
  s3Config,
};
