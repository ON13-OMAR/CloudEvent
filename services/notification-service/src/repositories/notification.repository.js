const { PutCommand, GetCommand, UpdateCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { dynamoDocClient, getEnv, AppError } = require('@cloudevents/shared');

/**
 * DynamoDB access for the Notifications table.
 *   PK userId, SK "<isoTime>#<id>"; GSI eventId-index (eventId, sk).
 * The sort key is deterministic for a given message, which makes deliveries idempotent.
 */
const table = () => getEnv().NOTIFICATIONS_TABLE;

/**
 * Creates the notification item only if it does not exist yet.
 * @returns {Promise<boolean>} true when created, false when it already existed
 */
const reserve = async (item) => {
  try {
    await dynamoDocClient().send(
      new PutCommand({
        TableName: table(),
        Item: { ...item, createdAt: item.createdAt || new Date().toISOString() },
        ConditionExpression: 'attribute_not_exists(userId)',
      }),
    );
    return true;
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') return false;
    throw err;
  }
};

const get = async (userId, sk) => {
  const res = await dynamoDocClient().send(
    new GetCommand({ TableName: table(), Key: { userId, sk } }),
  );
  return res.Item || null;
};

/** Sets the delivery outcome: 'sent' (with the SES message id) or 'failed' (with the error name). */
const mark = async (userId, sk, status, { messageId, error } = {}) => {
  await dynamoDocClient().send(
    new UpdateCommand({
      TableName: table(),
      Key: { userId, sk },
      UpdateExpression: 'SET #s = :s, updatedAt = :u, messageId = :m, errorName = :e',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':s': status,
        ':u': new Date().toISOString(),
        ':m': messageId || null,
        ':e': error || null,
      },
    }),
  );
};

const encodeToken = (key) => Buffer.from(JSON.stringify(key)).toString('base64url');
const decodeToken = (token, userId) => {
  try {
    const key = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    if (key.userId !== userId || typeof key.sk !== 'string') throw new Error('foreign key');
    return { userId: key.userId, sk: key.sk };
  } catch {
    throw new AppError(400, 'INVALID_TOKEN', 'Invalid pagination token');
  }
};

/**
 * A user's notifications, newest first, with cursor pagination.
 * @returns {Promise<{items: object[], nextToken: string|null}>}
 */
const listForUser = async (userId, { limit = 20, nextToken } = {}) => {
  const res = await dynamoDocClient().send(
    new QueryCommand({
      TableName: table(),
      KeyConditionExpression: 'userId = :u',
      ExpressionAttributeValues: { ':u': userId },
      ScanIndexForward: false,
      Limit: limit,
      ...(nextToken ? { ExclusiveStartKey: decodeToken(nextToken, userId) } : {}),
    }),
  );
  return {
    items: res.Items || [],
    nextToken: res.LastEvaluatedKey ? encodeToken(res.LastEvaluatedKey) : null,
  };
};

module.exports = { reserve, get, mark, listForUser };
