// Notification & Reporting component: builds emails, sends them and keeps a log.
// Rule: a failed email is recorded as "failed" and never fails the caller.
const Notification = require('../models/Notification');
const emailService = require('./emailService');
const userService = require('./userService');
const metricsService = require('./metricsService');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const { getPagination, buildMeta } = require('../utils/pagination');

const eventUpdatedMail = require('../mails/eventUpdatedMail');
const eventCancelledMail = require('../mails/eventCancelledMail');
const reminderMail = require('../mails/reminderMail');
const announcementMail = require('../mails/announcementMail');

// Message types that arrive through the queue, with their templates.
const REGISTRATION_MAILS = {
  confirmation: require('../mails/confirmationMail'),
  waitlist: require('../mails/waitlistMail'),
  promoted: require('../mails/promotedMail'),
  cancellation: require('../mails/cancellationMail'),
};

// Lazy requires: those services also call this one.
const events = () => require('./eventService');
const registrations = () => require('./registrationService');

async function saveLog(entry) {
  try {
    await Notification.create({
      ...entry,
      subject: entry.subject.slice(0, 250),
      error: entry.error ? entry.error.slice(0, 500) : null,
    });
  } catch (err) {
    logger.error('Could not record notification', { type: entry.type, error: err.message });
  }
}

// Sends one email and records the outcome. Returns true when it was sent.
async function deliver({ eventId, type, recipient, mail }) {
  let failure = null;
  try {
    await emailService.send({ to: recipient.email, ...mail });
  } catch (err) {
    failure = err.message || 'Email could not be sent';
    logger.error('Email failed', { type, eventId: String(eventId), error: failure });
  }

  await saveLog({
    eventId,
    userId: recipient.userId,
    type,
    subject: mail.subject,
    status: failure ? 'failed' : 'sent',
    error: failure,
    sentAt: failure ? null : new Date(),
  });
  await metricsService.record(failure ? 'EmailFailed' : 'EmailSent');
  return !failure;
}

// One at a time, which also stays within SES sending limits. Returns the number sent.
async function sendToAll({ eventId, type, recipients, buildMail }) {
  let sent = 0;
  for (const recipient of recipients) {
    if (await deliver({ eventId, type, recipient, mail: buildMail(recipient) })) sent += 1;
  }
  return sent;
}

// ---- Queue messages (shared by direct mode and the SQS worker) ----

async function handleQueueMessage({ type, payload } = {}) {
  const template = REGISTRATION_MAILS[type];
  if (!template || !payload?.eventId || !payload?.userId) {
    logger.warn('Ignoring an invalid queue message', { type });
    return false;
  }

  let event;
  try {
    event = await events().getEvent(payload.eventId);
  } catch (err) {
    if (err.status !== 404) throw err; // temporary problem: let the queue retry
    logger.warn('Event of a queue message no longer exists', { eventId: payload.eventId });
    return false;
  }

  const users = await userService.getUsersByIds([payload.userId]);
  const user = users.get(String(payload.userId));
  if (!user) return false;

  return deliver({
    eventId: payload.eventId,
    type,
    recipient: { userId: payload.userId, email: user.email },
    mail: template({ ...payload, name: user.name, event }),
  });
}

// Called when a message could not even be queued.
async function recordFailure(type, payload, reason) {
  await saveLog({
    eventId: payload.eventId,
    userId: payload.userId,
    type,
    subject: `${type} notification`,
    status: 'failed',
    error: reason,
  });
}

// ---- Called by the Event component ----

async function eventUpdated({ eventId, changes }) {
  try {
    const event = await events().getEvent(eventId);
    const recipients = await registrations().getRecipients(eventId, [
      'confirmed',
      'waiting',
      'checked-in',
    ]);
    await sendToAll({
      eventId,
      type: 'event_updated',
      recipients,
      buildMail: (r) => eventUpdatedMail({ name: r.name, event, changes }),
    });
  } catch (err) {
    logger.error('eventUpdated notifications failed', { eventId, error: err.message });
  }
}

// userIds is passed in because those registrations are already cancelled.
async function eventCancelled({ eventId, userIds, reason }) {
  try {
    const event = await events().getEvent(eventId);
    const users = await userService.getUsersByIds(userIds);
    const recipients = [...users.values()].map((u) => ({
      userId: String(u._id),
      name: u.name,
      email: u.email,
    }));
    await sendToAll({
      eventId,
      type: 'event_cancelled',
      recipients,
      buildMail: (r) => eventCancelledMail({ name: r.name, event, reason }),
    });
  } catch (err) {
    logger.error('eventCancelled notifications failed', { eventId, error: err.message });
  }
}

// Called by the reminder job.
function sendReminder({ event, forecast, recipients }) {
  return sendToAll({
    eventId: event._id,
    type: 'reminder',
    recipients,
    buildMail: (r) =>
      reminderMail({ name: r.name, event, ticketCode: r.ticketCode, forecast }),
  });
}

// ---- API operations ----

async function announce(user, { eventId, subject, message }) {
  const event = await events().getManagedEvent(user, eventId);
  const recipients = await registrations().getRecipients(eventId, ['confirmed', 'checked-in']);
  if (recipients.length === 0) {
    throw ApiError.conflict('This event has no confirmed attendees to notify');
  }

  const queued = await sendToAll({
    eventId,
    type: 'announcement',
    recipients,
    buildMail: (r) => announcementMail({ name: r.name, event, subject, message }),
  });
  return { recipients: recipients.length, queued };
}

async function listForEvent(user, eventId, query) {
  await events().getManagedEvent(user, eventId);

  const filter = { eventId };
  if (query.type) filter.type = query.type;
  if (query.status) filter.status = query.status;

  const page = getPagination(query);
  const [items, total] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(page.skip)
      .limit(page.limit)
      .lean(),
    Notification.countDocuments(filter),
  ]);
  const users = await userService.getUsersByIds(items.map((n) => n.userId));

  return {
    items: items.map((n) => ({ ...n, user: users.get(String(n.userId)) || null })),
    pagination: buildMeta(page, total),
  };
}

// On-demand trigger of the hourly job (admin endpoint, demo, EventBridge).
const runReminders = () => require('../jobs/reminderJob').runReminderJob();

module.exports = {
  handleQueueMessage,
  recordFailure,
  eventUpdated,
  eventCancelled,
  sendReminder,
  announce,
  listForEvent,
  runReminders,
};
