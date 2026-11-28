// S3 buckets, the SQS queue and the SES sender. Safe to run again.
const s3Sdk = require('@aws-sdk/client-s3');
const sqsSdk = require('@aws-sdk/client-sqs');
const { SESClient, VerifyEmailIdentityCommand } = require('@aws-sdk/client-ses');
const { CLIENT, NAMES, arn } = require('./config');

const s3 = new s3Sdk.S3Client({ ...CLIENT, forcePathStyle: true });
const sqs = new sqsSdk.SQSClient(CLIENT);
const ses = new SESClient(CLIENT);

async function createBucket(Bucket) {
  try {
    await s3.send(new s3Sdk.CreateBucketCommand({ Bucket }));
  } catch (err) {
    if (!['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'].includes(err.name)) throw err;
  }
}

// Anyone may read the files (banners and the website). Nobody may list or write them.
async function allowPublicRead(Bucket) {
  await s3.send(new s3Sdk.DeletePublicAccessBlockCommand({ Bucket }));
  const policy = {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Principal: '*',
        Action: 's3:GetObject',
        Resource: `arn:aws:s3:::${Bucket}/*`,
      },
    ],
  };
  await s3.send(new s3Sdk.PutBucketPolicyCommand({ Bucket, Policy: JSON.stringify(policy) }));
}

async function createStorage() {
  await createBucket(NAMES.bannersBucket);
  await allowPublicRead(NAMES.bannersBucket);

  // CSV reports contain personal data, so this bucket stays private.
  await createBucket(NAMES.exportsBucket);

  await createBucket(NAMES.webBucket);
  await allowPublicRead(NAMES.webBucket);
  // index.html also answers unknown paths, so React Router can show the right page.
  await s3.send(
    new s3Sdk.PutBucketWebsiteCommand({
      Bucket: NAMES.webBucket,
      WebsiteConfiguration: {
        IndexDocument: { Suffix: 'index.html' },
        ErrorDocument: { Key: 'index.html' },
      },
    })
  );
}

async function createQueue(QueueName, Attributes) {
  const { QueueUrl } = await sqs.send(new sqsSdk.CreateQueueCommand({ QueueName }));
  if (Attributes) {
    await sqs.send(new sqsSdk.SetQueueAttributesCommand({ QueueUrl, Attributes }));
  }
}

async function createQueues() {
  await createQueue(NAMES.deadLetterQueue);
  await createQueue(NAMES.queue, {
    VisibilityTimeout: '180',
    RedrivePolicy: JSON.stringify({
      deadLetterTargetArn: arn('sqs', NAMES.deadLetterQueue),
      maxReceiveCount: 3,
    }),
  });
}

async function verifySender() {
  await ses.send(new VerifyEmailIdentityCommand({ EmailAddress: NAMES.sender }));
}

module.exports = { createStorage, createQueues, verifySender, s3 };
