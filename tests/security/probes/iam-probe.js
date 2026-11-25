// Security-test probe (ST-11). Deployed ONLY by tests/security/st-11-iam.sh under the role being
// tested, so it exercises exactly that role's permissions. Not part of the product.
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');
const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');
const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');

const attempt = async (action, fn) => {
  try {
    await fn();
    return { action, allowed: true };
  } catch (err) {
    return { action, allowed: false, error: err.name };
  }
};

exports.handler = async () => {
  const s3 = new S3Client({ forcePathStyle: true });
  const sqs = new SQSClient({});
  const ses = new SESClient({});
  const lambda = new LambdaClient({});
  return [
    await attempt('s3:PutObject', () =>
      s3.send(
        new PutObjectCommand({ Bucket: 'cloudevents-banners', Key: 'probe/x.txt', Body: 'x' }),
      ),
    ),
    await attempt('ses:SendEmail', () =>
      ses.send(
        new SendEmailCommand({
          Source: 'noreply@cloudevents.example',
          Destination: { ToAddresses: ['victim@example.com'] },
          Message: { Subject: { Data: 's' }, Body: { Text: { Data: 'b' } } },
        }),
      ),
    ),
    await attempt('sqs:SendMessage', () =>
      sqs.send(
        new SendMessageCommand({
          QueueUrl: process.env.SQS_QUEUE_URL,
          MessageBody: JSON.stringify({
            id: 'iam-probe-' + Date.now(),
            type: 'ANNOUNCEMENT', // valid but harmless: the event does not exist, so nobody is e-mailed
            version: 1,
            occurredAt: new Date().toISOString(),
            payload: {
              eventId: '000000000000000000000000',
              eventTitle: 'probe',
              subject: 'probe',
              body: 'probe',
            },
          }),
        }),
      ),
    ),
    await attempt('lambda:InvokeFunction event-internal', () =>
      lambda.send(
        new InvokeCommand({
          FunctionName: 'cloudevents-event-internal',
          Payload: Buffer.from(
            JSON.stringify({ action: 'getEventSummary', eventId: 'a'.repeat(24) }),
          ),
        }),
      ),
    ),
  ];
};
