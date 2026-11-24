const crypto = require('node:crypto');
const { SendMessageCommand } = require('@aws-sdk/client-sqs');
const { sqsClient } = require('../config/aws');
const { getEnv } = require('../config/env');
const { MESSAGE_TYPES } = require('../constants/messageTypes');
const { logger } = require('./logger');

/**
 * Publishes a typed message envelope to the notifications queue.
 * Envelope: { id, type, version, occurredAt, payload }. `id` lets consumers de-duplicate.
 *
 * @param {keyof typeof MESSAGE_TYPES} type one of MESSAGE_TYPES
 * @param {object} payload message body
 * @returns {Promise<string>} the envelope id
 */
const publish = async (type, payload) => {
  if (!MESSAGE_TYPES[type]) throw new Error(`Unknown message type: ${type}`);
  const envelope = {
    id: crypto.randomUUID(),
    type,
    version: 1,
    occurredAt: new Date().toISOString(),
    payload,
  };
  await sqsClient().send(
    new SendMessageCommand({
      QueueUrl: getEnv(['SQS_QUEUE_URL']).SQS_QUEUE_URL,
      MessageBody: JSON.stringify(envelope),
      MessageAttributes: { type: { DataType: 'String', StringValue: type } },
    }),
  );
  return envelope.id;
};

/**
 * Like publish(), but never throws: used after the database change is already committed, where a
 * queue failure must not fail the request (it is logged; a transactional outbox is the production fix).
 * @returns {Promise<string|null>} envelope id, or null when publishing failed
 */
const publishBestEffort = async (type, payload) => {
  try {
    return await publish(type, payload);
  } catch (err) {
    logger.error({ type, err: err.message }, 'failed to enqueue notification');
    return null;
  }
};

module.exports = { publish, publishBestEffort };
