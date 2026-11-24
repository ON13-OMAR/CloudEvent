const { AppError, ROLES } = require('@cloudevents/shared');
const { ReadEvent } = require('../readModels');

/**
 * Loads an event (read-only) and checks that the caller is its organizer or an admin.
 * @throws {AppError} 404 unknown event, 403 when the caller does not own it
 */
const requireOwnedEvent = async (user, eventId) => {
  const event = await ReadEvent.findById(eventId).lean();
  if (!event) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found');
  if (user.role !== ROLES.ADMIN && event.organizerId !== user.sub) {
    throw new AppError(403, 'FORBIDDEN', 'You do not own this event');
  }
  return event;
};

module.exports = { requireOwnedEvent };
