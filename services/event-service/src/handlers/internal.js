const { z } = require('zod');
const { objectId, connectFromSecret, logger } = require('@cloudevents/shared');
const seatService = require('../services/seat.service');

const payload = z
  .object({
    action: z.enum(['reserveSeat', 'releaseSeat', 'getEventSummary']),
    eventId: objectId,
  })
  .strict();

/**
 * Internal Lambda, NOT exposed through API Gateway. Invoked directly (lambda:InvokeFunction) by the
 * registration-service role only. Input: { action, eventId }.
 *
 *  - reserveSeat     -> { reserved: true, seatsTaken, capacity } | { reserved: false, reason }
 *  - releaseSeat     -> { released: boolean }
 *  - getEventSummary -> event summary | null
 *
 * @param {{action: string, eventId: string}} event
 */
exports.handler = async (event) => {
  const parsed = payload.safeParse(event);
  if (!parsed.success) {
    throw new Error(
      `Invalid internal invocation: ${parsed.error.issues.map((i) => i.path.join('.')).join(',')}`,
    );
  }
  await connectFromSecret();
  const { action, eventId } = parsed.data;
  const started = Date.now();
  const result = await seatService[action](eventId);
  logger.info(
    { action, eventId, latencyMs: Date.now() - started, status: 200 },
    'internal invocation',
  );
  return result;
};
