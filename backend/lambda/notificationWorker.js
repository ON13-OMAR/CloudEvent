// SQS -> Lambda: sends the emails for registration events (Notification component).
// In AWS this replaces the long-running jobs/queueWorker.js.
const notificationService = require('../services/notificationService');
const { connectDb } = require('../config/db');
const logger = require('../utils/logger');

exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  await connectDb();

  // Only the failed messages go back to the queue. After 3 tries they move to the dead-letter queue.
  const batchItemFailures = [];
  for (const record of event.Records) {
    try {
      await notificationService.handleQueueMessage(JSON.parse(record.body));
    } catch (err) {
      logger.error('Queue message failed', { id: record.messageId, error: logger.errorText(err) });
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
};
