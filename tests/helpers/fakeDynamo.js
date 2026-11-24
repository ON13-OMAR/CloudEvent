const { PutCommand, GetCommand, UpdateCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');

const AUDIT = 'cloudevents-AuditLog';

/**
 * Installs an in-memory stand-in for the Notifications and AuditLog DynamoDB tables on an
 * aws-sdk-client-mock handle, implementing just what the code under test uses
 * (conditional put, get, update, key/filter queries with Limit, COUNT and pagination).
 */
const installFakeTables = (ddb) => {
  const notifications = new Map();
  const audit = [];
  const nk = (userId, sk) => `${userId}|${sk}`;

  ddb.on(PutCommand).callsFake((input) => {
    if (input.TableName === AUDIT) {
      audit.push(input.Item);
      return {};
    }
    const key = nk(input.Item.userId, input.Item.sk);
    if (input.ConditionExpression && notifications.has(key)) {
      throw Object.assign(new Error('The conditional request failed'), {
        name: 'ConditionalCheckFailedException',
      });
    }
    notifications.set(key, { ...input.Item });
    return {};
  });

  ddb.on(GetCommand).callsFake((input) => ({
    Item: notifications.get(nk(input.Key.userId, input.Key.sk)),
  }));

  ddb.on(UpdateCommand).callsFake((input) => {
    const item = notifications.get(nk(input.Key.userId, input.Key.sk));
    const v = input.ExpressionAttributeValues;
    Object.assign(item, {
      status: v[':s'],
      updatedAt: v[':u'],
      messageId: v[':m'],
      errorName: v[':e'],
    });
    return {};
  });

  ddb.on(QueryCommand).callsFake((input) => {
    const v = input.ExpressionAttributeValues;
    if (input.TableName === AUDIT) {
      let rows = audit.filter((a) => a.date === v[':d']);
      if (v[':since']) rows = rows.filter((a) => a.sk >= v[':since']);
      if (v[':r']) rows = rows.filter((a) => a.result === v[':r']);
      if (v[':a']) rows = rows.filter((a) => a.action === v[':a']);
      if (v[':s']) rows = rows.filter((a) => a.statusCode === v[':s']);
      rows.sort((a, b) => (a.sk < b.sk ? 1 : -1));
      return input.Select === 'COUNT' ? { Count: rows.length } : { Items: rows };
    }
    let rows = [...notifications.values()]
      .filter((n) => n.userId === v[':u'])
      .sort((a, b) => (a.sk < b.sk ? 1 : -1));
    if (input.ExclusiveStartKey) {
      const i = rows.findIndex((r) => r.sk === input.ExclusiveStartKey.sk);
      rows = rows.slice(i + 1);
    }
    const page = rows.slice(0, input.Limit || rows.length);
    const more = rows.length > page.length;
    return {
      Items: page,
      ...(more ? { LastEvaluatedKey: { userId: page.at(-1).userId, sk: page.at(-1).sk } } : {}),
    };
  });

  return { notifications, audit };
};

module.exports = { installFakeTables };
