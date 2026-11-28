// Emails confirmed attendees of events that start within 24 hours, with the forecast.
// Runs hourly (scheduler) or on demand (POST /api/notifications/reminders/run).
const eventService = require('../services/eventService');
const registrationService = require('../services/registrationService');
const notificationService = require('../services/notificationService');
const logger = require('../utils/logger');

// The email is still useful without a forecast.
async function forecastOrNull(eventId) {
  try {
    return await eventService.getForecast(eventId);
  } catch (err) {
    logger.warn('Reminder sent without forecast', {
      eventId: String(eventId),
      error: err.message,
    });
    return null;
  }
}

async function runReminderJob(now = new Date()) {
  const due = await eventService.findEventsDueForReminder(now);
  let eventsProcessed = 0;
  let emailsSent = 0;

  for (const event of due) {
    // Claiming first guarantees that two overlapping runs cannot email twice.
    if (!(await eventService.claimReminder(event._id, now))) continue;

    try {
      const forecast = await forecastOrNull(event._id);
      const recipients = await registrationService.getRecipients(event._id, ['confirmed']);
      emailsSent += await notificationService.sendReminder({ event, forecast, recipients });
      eventsProcessed += 1;
    } catch (err) {
      // Nothing was recorded as done: let the next run try again.
      await eventService.releaseReminder(event._id);
      logger.error('Reminder failed', { eventId: String(event._id), error: err.message });
    }
  }

  logger.info('Reminder job finished', { eventsProcessed, emailsSent });
  return { eventsProcessed, emailsSent };
}

module.exports = { runReminderJob };
