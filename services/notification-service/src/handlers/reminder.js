const { z } = require('zod');
const { objectId, connectFromSecret, logger } = require('@cloudevents/shared');
const { sendRemindersForEvent, sweep } = require('../services/reminder.service');

const scheduled = z.object({ eventId: objectId }).strict();

/**
 * Two entry points in one Lambda:
 *  - EventBridge Scheduler at startAt-24h with { eventId }   -> reminders for that event
 *  - rule every 15 minutes with {} / { sweep: true }          -> fallback sweep (missing schedules)
 */
exports.handler = async (event) => {
  await connectFromSecret();
  const result = event?.eventId
    ? await sendRemindersForEvent(scheduled.parse({ eventId: event.eventId }).eventId)
    : await sweep();
  logger.info({ result, status: 200 }, 'reminder run finished');
  return result;
};
