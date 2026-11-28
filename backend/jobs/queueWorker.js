// "npm run worker": long-polls SQS and handles registration events (QUEUE_MODE=sqs).
const { ReceiveMessageCommand, DeleteMessageCommand } = require('@aws-sdk/client-sqs');
const env = require('../config/env');
const aws = require('../config/aws');
const { connectDb } = require('../config/db');
const notificationService = require('../services/notificationService');
const logger = require('../utils/logger');

const WAIT_SECONDS = 20;
const RETRY_DELAY_MS = 5000;

async function processMessage(message) {
  let body;
  try {
    body = JSON.parse(message.Body);
  } catch {
    // It can never succeed, so it is removed.
    logger.warn('Discarding a queue message that is not JSON', { id: message.MessageId });
  }

  // The same handler that direct mode calls. If it throws, the message stays in the queue.
  if (body) await notificationService.handleQueueMessage(body);

  await aws.sqs.send(
    new DeleteMessageCommand({
      QueueUrl: env.sqsQueueUrl,
      ReceiptHandle: message.ReceiptHandle,
    })
  );
}

// One receive call. Returns the number of messages handled successfully.
async function pollOnce() {
  const { Messages = [] } = await aws.sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: env.sqsQueueUrl,
      MaxNumberOfMessages: 10,
      WaitTimeSeconds: WAIT_SECONDS,
    }),
    // Allow longer than the long poll before giving up on the HTTP request.
    { requestTimeout: (WAIT_SECONDS + 10) * 1000 }
  );

  let handled = 0;
  for (const message of Messages) {
    try {
      await processMessage(message);
      handled += 1;
    } catch (err) {
      logger.error('Queue message failed and will be retried', { error: err.message });
    }
  }
  return handled;
}

async function run(shouldContinue = () => true) {
  while (shouldContinue()) {
    try {
      await pollOnce();
    } catch (err) {
      logger.error('Could not read the queue', { error: err.message });
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

async function main() {
  if (!env.sqsQueueUrl) throw new Error('SQS_QUEUE_URL must be set to run the worker');
  await connectDb();
  logger.info('Queue worker started');
  await run();
}

if (require.main === module) {
  main().catch((err) => {
    logger.error('Queue worker stopped', { error: err.message });
    process.exit(1);
  });
}

module.exports = { pollOnce, run };
