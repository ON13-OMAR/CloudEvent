const { AppError, ROLES } = require('@cloudevents/shared');
const Registration = require('../models/registration.model');
const events = require('../clients/eventService.client');
const { isWithinCheckInWindow } = require('../utils/rules');
const { toRegistrationDto } = require('./ticket.service');

/**
 * Checks an attendee in by ticket code.
 *
 * Only the organizer of that event (or an admin) may do it, only from 2 h before the start until
 * the end, and only for a `confirmed` registration of a published event.
 *
 * @param {{sub: string, role: string}} user
 * @param {string} ticketCode already validated/upper-cased
 * @param {Date} [now]
 */
const checkIn = async (user, ticketCode, now = new Date()) => {
  const reg = await Registration.findOne({ ticketCode });
  if (!reg) throw new AppError(404, 'TICKET_NOT_FOUND', 'Unknown ticket code');

  const ev = await events.getEventSummary(reg.eventId);
  if (!ev) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found');
  if (user.role !== ROLES.ADMIN && ev.organizerId !== user.sub) {
    throw new AppError(403, 'FORBIDDEN', 'You are not the organizer of this event');
  }
  if (ev.status !== 'published') {
    throw new AppError(409, 'EVENT_NOT_OPEN', `The event is ${ev.status}`);
  }
  if (reg.status === 'checked_in') {
    throw new AppError(409, 'ALREADY_CHECKED_IN', 'This ticket has already been used');
  }
  if (reg.status !== 'confirmed') {
    throw new AppError(409, 'NOT_CONFIRMED', `Ticket is ${reg.status}, not confirmed`);
  }
  if (!isWithinCheckInWindow(ev, now)) {
    throw new AppError(
      409,
      'CHECKIN_WINDOW_CLOSED',
      'Check-in is open from 2 hours before the start until the event ends',
    );
  }

  // atomic: a ticket scanned twice at the same instant is accepted only once
  const updated = await Registration.findOneAndUpdate(
    { _id: reg._id, status: 'confirmed' },
    { $set: { status: 'checked_in', checkedInAt: now } },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'ALREADY_CHECKED_IN', 'This ticket has already been used');
  return toRegistrationDto(updated, { includeAttendee: true });
};

module.exports = { checkIn };
