// Carries registration events to the Notification component.
// QUEUE_MODE=direct: call the handler in this process. QUEUE_MODE=sqs: publish to SQS
// and let jobs/queueWorker.js call the very same handler.
const { SendMessageCommand } = require('@aws-sdk/client-sqs');
const aws = require('../config/aws');
const env = require('../config/env');
const logger = require('../utils/logger');

// Never throws: a notification problem must not fail the registration request.
async function publish(type, payload) {
  const notificationService = require('./notificationService');
  const message = { type, payload };

  try {
    if (env.queueMode === 'sqs') {
      await aws.sqs.send(
        new SendMessageCommand({
          QueueUrl: env.sqsQueueUrl,
          MessageBody: JSON.stringify(message),
        })
      );
    } else {
      await notificationService.handleQueueMessage(message);
    }
    return true;
  } catch (err) {
    const reason = logger.errorText(err);
    logger.error('Could not publish notification event', { type, error: reason });
    await notificationService.recordFailure(type, payload, reason);
    return false;
  }
}

module.exports = { publish };
