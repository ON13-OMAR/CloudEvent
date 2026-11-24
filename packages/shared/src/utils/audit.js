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
 * Reads audit records for one day, optionally filtered by result (e.g. denied).
 * @param {string} date YYYY-MM-DD
 * @param {{result?: string, limit?: number}} [opts]
 */
const queryAudit = async (date, { result, limit = 100 } = {}) => {
  const res = await dynamoDocClient().send(
    new QueryCommand({
      TableName: getEnv().AUDIT_TABLE,
      KeyConditionExpression: '#d = :d',
      ExpressionAttributeNames: { '#d': 'date', ...(result ? { '#r': 'result' } : {}) },
      ExpressionAttributeValues: { ':d': date, ...(result ? { ':r': result } : {}) },
      ...(result ? { FilterExpression: '#r = :r' } : {}),
      ScanIndexForward: false,
      Limit: limit,
    }),
  );
  return res.Items || [];
};

module.exports = { recordAudit, queryAudit };
