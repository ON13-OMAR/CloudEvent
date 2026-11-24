const {
  CreateScheduleCommand,
  UpdateScheduleCommand,
  DeleteScheduleCommand,
} = require('@aws-sdk/client-scheduler');
const { schedulerClient, getEnv, logger } = require('@cloudevents/shared');

const REMINDER_LEAD_MS = 24 * 60 * 60 * 1000;

const scheduleName = (eventId) => `cloudevents-reminder-${eventId}`;

/** EventBridge Scheduler one-time expression: at(yyyy-mm-ddThh:mm:ss) in UTC. */
const atExpression = (date) => `at(${date.toISOString().slice(0, 19)})`;

/**
 * Creates (or replaces) the one-time reminder schedule at startAt - 24h that invokes the
 * notification-service reminder Lambda. Skipped when that moment is already in the past.
 *
 * @param {{_id: unknown, startAt: Date}} event
 * @param {Date} [now]
 * @returns {Promise<boolean>} true when a schedule exists after the call
 */
const scheduleReminder = async (event, now = new Date()) => {
  const fireAt = new Date(event.startAt.getTime() - REMINDER_LEAD_MS);
  if (fireAt <= now) return false;
  const env = getEnv();
  const params = {
    Name: scheduleName(event._id),
    ScheduleExpression: atExpression(fireAt),
    ScheduleExpressionTimezone: 'UTC',
    FlexibleTimeWindow: { Mode: 'OFF' },
    ActionAfterCompletion: 'DELETE',
    Target: {
      Arn: env.REMINDER_FUNCTION_ARN,
      RoleArn: env.SCHEDULER_ROLE_ARN,
      Input: JSON.stringify({ eventId: String(event._id) }),
    },
  };
  try {
    try {
      await schedulerClient().send(new CreateScheduleCommand(params));
    } catch (err) {
      if (err.name !== 'ConflictException') throw err;
      await schedulerClient().send(new UpdateScheduleCommand(params));
    }
    return true;
  } catch (err) {
    // The 15-minute fallback sweep (notification-service) picks up events with reminderScheduled=false.
    logger.error({ eventId: String(event._id), err: err.message }, 'failed to schedule reminder');
    return false;
  }
};

/** Removes the reminder schedule; a missing schedule is not an error. */
const cancelReminder = async (eventId) => {
  try {
    await schedulerClient().send(new DeleteScheduleCommand({ Name: scheduleName(eventId) }));
  } catch (err) {
    if (err.name !== 'ResourceNotFoundException') {
      logger.error({ eventId: String(eventId), err: err.message }, 'failed to delete reminder');
    }
  }
};

module.exports = { scheduleReminder, cancelReminder, scheduleName, atExpression, REMINDER_LEAD_MS };
