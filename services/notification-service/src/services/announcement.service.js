const { AppError, MESSAGE_TYPES, publish } = require('@cloudevents/shared');
const Announcement = require('../models/announcement.model');
const { ReadRegistration } = require('../readModels');
const { requireOwnedEvent } = require('./eventAccess');

const MAX_PER_EVENT_PER_DAY = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Queues an organizer announcement for every active attendee of an event.
 *
 * Rules: caller owns the event (or is admin); the event is published; at most 3 announcements per
 * event per rolling 24 h (429). The announcement is stored first and the limit is verified after
 * the insert, so parallel requests cannot slip past it; it is removed again when over the limit or
 * when it cannot be queued. Delivery itself happens asynchronously in the queue consumer (202).
 *
 * @param {{sub: string, role: string}} user
 * @param {string} eventId
 * @param {{subject: string, body: string}} input
 * @param {Date} [now]
 */
const createAnnouncement = async (user, eventId, { subject, body }, now = new Date()) => {
  const event = await requireOwnedEvent(user, eventId);
  if (event.status !== 'published') {
    throw new AppError(
      409,
      'EVENT_NOT_PUBLISHED',
      'Announcements can only be sent for published events',
    );
  }

  const doc = await Announcement.create({ eventId, authorId: user.sub, subject, body });
  const recent = await Announcement.countDocuments({
    eventId,
    createdAt: { $gte: new Date(now.getTime() - DAY_MS) },
  });
  if (recent > MAX_PER_EVENT_PER_DAY) {
    await doc.deleteOne();
    throw new AppError(
      429,
      'ANNOUNCEMENT_LIMIT',
      `At most ${MAX_PER_EVENT_PER_DAY} announcements per event every 24 hours`,
    );
  }

  try {
    await publish(MESSAGE_TYPES.ANNOUNCEMENT, {
      announcementId: String(doc._id),
      eventId: String(event._id),
      eventTitle: event.title,
      startAt: event.startAt,
      subject,
      body,
    });
  } catch {
    await doc.deleteOne();
    throw new AppError(502, 'UPSTREAM_ERROR', 'The announcement could not be queued');
  }

  const recipients = await ReadRegistration.countDocuments({
    eventId,
    status: { $in: ['confirmed', 'waitlisted', 'checked_in'] },
  });
  return { id: String(doc._id), status: 'queued', recipients };
};

module.exports = { createAnnouncement, MAX_PER_EVENT_PER_DAY };
