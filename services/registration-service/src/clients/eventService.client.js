const { InvokeCommand } = require('@aws-sdk/client-lambda');
const { lambdaClient, getEnv, AppError, logger } = require('@cloudevents/shared');

/**
 * Synchronous call into the event-service internal Lambda (not reachable through API Gateway).
 * IAM: only the registration-api role may invoke it.
 * @throws {AppError} 502 UPSTREAM_ERROR when the Lambda cannot be invoked or fails
 */
const invoke = async (action, eventId) => {
  let res;
  try {
    res = await lambdaClient().send(
      new InvokeCommand({
        FunctionName: getEnv().EVENT_INTERNAL_FUNCTION,
        InvocationType: 'RequestResponse',
        Payload: Buffer.from(JSON.stringify({ action, eventId: String(eventId) })),
      }),
    );
  } catch (err) {
    logger.error({ action, err: err.message }, 'event-internal invoke failed');
    throw new AppError(502, 'UPSTREAM_ERROR', 'Event service is unavailable');
  }
  if (res.FunctionError) {
    logger.error({ action, fnError: res.FunctionError }, 'event-internal returned an error');
    throw new AppError(502, 'UPSTREAM_ERROR', 'Event service is unavailable');
  }
  const text = Buffer.from(res.Payload || []).toString('utf8');
  return text ? JSON.parse(text) : null;
};

/** @returns {Promise<{reserved: boolean, reason?: 'FULL'|'NOT_OPEN'|'NOT_FOUND'}>} */
const reserveSeat = (eventId) => invoke('reserveSeat', eventId);
/** @returns {Promise<{released: boolean}>} */
const releaseSeat = (eventId) => invoke('releaseSeat', eventId);
/** @returns {Promise<object|null>} event summary, null if the event does not exist */
const getEventSummary = (eventId) => invoke('getEventSummary', eventId);

module.exports = { reserveSeat, releaseSeat, getEventSummary };
