const { PutCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { dynamoDocClient } = require('../config/aws');
const { getEnv } = require('../config/env');
const { logger } = require('./logger');

const TTL_SECONDS = 90 * 24 * 60 * 60;

/**
 * Writes one security-relevant record to the DynamoDB AuditLog table.
 * Never throws: an audit failure must not break the request, but it is logged loudly.
 *
 * Table design: PK `date` (YYYY-MM-DD), SK `timestamp#requestId`, TTL 90 days.
 *
 * @param {import('express').Request} req
 * @param {{action: string, resource?: string, result: 'success'|'denied'|'failed', statusCode?: number, actor?: object}} entry
 * @returns {Promise<void>}
 */
const recordAudit = async (req, { action, resource, result, statusCode, actor }) => {
  try {
    const now = new Date();
    const who = actor || req.user || {};
    await dynamoDocClient().send(
      new PutCommand({
        TableName: getEnv().AUDIT_TABLE,
        Item: {
          date: now.toISOString().slice(0, 10),
          sk: `${now.toISOString()}#${req.id || 'no-request-id'}`,
          actorSub: who.sub || 'anonymous',
          actorRole: who.role || 'none',
          action,
          resource: resource || req.originalUrl?.split('?')[0],
          result,
          statusCode,
          ip: req.ip,
          expiresAt: Math.floor(now.getTime() / 1000) + TTL_SECONDS,
        },
      }),
    );
  } catch (err) {
    logger.error({ requestId: req.id, action, err: err.message }, 'audit write failed');
  }
};

/**
 * Builds the Query input for one audit day. The sort key starts with an ISO timestamp, so a
 * lower time bound is a key condition (cheap); other conditions are filters.
 */
const dayQuery = (date, { result, action, statusCode, since } = {}) => {
  const names = { '#d': 'date' };
  const values = { ':d': date };
  const filters = [];
  if (result) {
    names['#r'] = 'result';
    values[':r'] = result;
    filters.push('#r = :r');
  }
  if (action) {
    names['#a'] = 'action';
    values[':a'] = action;
    filters.push('#a = :a');
  }
  if (statusCode) {
    names['#s'] = 'statusCode';
    values[':s'] = statusCode;
    filters.push('#s = :s');
  }
  let key = '#d = :d';
  if (since) {
    names['#sk'] = 'sk';
    values[':since'] = since;
    key += ' AND #sk >= :since';
  }
  return {
    TableName: getEnv().AUDIT_TABLE,
    KeyConditionExpression: key,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
    ...(filters.length ? { FilterExpression: filters.join(' AND ') } : {}),
  };
};

/**
 * Reads audit records of one day (newest first), following DynamoDB pagination until
 * `limit` matching records were collected (Limit alone would count filtered-out items too).
 * @param {string} date YYYY-MM-DD
 * @param {{result?: string, action?: string, limit?: number}} [opts]
 */
const queryAudit = async (date, { result, action, limit = 100 } = {}) => {
  const items = [];
  let startKey;
  do {
    const res = await dynamoDocClient().send(
      new QueryCommand({
        ...dayQuery(date, { result, action }),
        ScanIndexForward: false,
        ExclusiveStartKey: startKey,
      }),
    );
    items.push(...(res.Items || []));
    startKey = res.LastEvaluatedKey;
  } while (startKey && items.length < limit);
  return items.slice(0, limit);
};

/**
 * Counts audit records of one day matching the filters since an ISO timestamp.
 * @param {string} date YYYY-MM-DD
 * @param {{result?: string, action?: string, statusCode?: number, since?: string}} [filters]
 * @returns {Promise<number>}
 */
const countAudit = async (date, filters = {}) => {
  let total = 0;
  let startKey;
  do {
    const res = await dynamoDocClient().send(
      new QueryCommand({
        ...dayQuery(date, filters),
        Select: 'COUNT',
        ExclusiveStartKey: startKey,
      }),
    );
    total += res.Count || 0;
    startKey = res.LastEvaluatedKey;
  } while (startKey);
  return total;
};

module.exports = { recordAudit, queryAudit, countAudit };
