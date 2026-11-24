const crypto = require('node:crypto');
const { SendMessageCommand } = require('@aws-sdk/client-sqs');
const { sqsClient } = require('../config/aws');
const { getEnv } = require('../config/env');
const { MESSAGE_TYPES } = require('../constants/messageTypes');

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

module.exports = { publish };
