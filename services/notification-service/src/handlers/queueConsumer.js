const { connectFromSecret, logger } = require('@cloudevents/shared');
const { processEnvelope } = require('../services/delivery.service');

/**
 * SQS trigger (batch size 10, ReportBatchItemFailures). Messages are processed one by one; the ones
 * that fail are reported back so only they are retried (3 receives, then the DLQ).
 *
 * @param {{Records: Array<{messageId: string, body: string}>}} event
 * @returns {Promise<{batchItemFailures: Array<{itemIdentifier: string}>}>}
 */
exports.handler = async (event) => {
  await connectFromSecret();
  const batchItemFailures = [];
  for (const record of event.Records || []) {
    try {
      const result = await processEnvelope(record.body);
      logger.info({ messageId: record.messageId, ...result, status: 200 }, 'message processed');
    } catch (err) {
      logger.error(
        { messageId: record.messageId, err: err.message, status: 500 },
        'message failed',
      );
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
};
