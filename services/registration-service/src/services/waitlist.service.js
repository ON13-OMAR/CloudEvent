const { MESSAGE_TYPES, publishBestEffort, logger } = require('@cloudevents/shared');
const Registration = require('../models/registration.model');
const events = require('../clients/eventService.client');
const { withUniqueTicket } = require('./ticket.service');

/**
 * Re-numbers the waiting list 1..n in join order (createdAt, then _id as tie-break).
 * @param {string} eventId
 * @returns {Promise<number>} length of the waiting list
 */
const renumberWaitlist = async (eventId) => {
  const waiting = await Registration.find({ eventId, status: 'waitlisted' })
    .sort({ createdAt: 1, _id: 1 })
    .select('waitlistPosition')
    .lean();
  const ops = waiting
    .map((r, i) => ({ r, position: i + 1 }))
    .filter(({ r, position }) => r.waitlistPosition !== position)
    .map(({ r, position }) => ({
      updateOne: { filter: { _id: r._id }, update: { $set: { waitlistPosition: position } } },
    }));
  if (ops.length) await Registration.bulkWrite(ops);
  return waiting.length;
};

/**
 * Promotes the earliest waitlisted attendee if a seat is free.
 *
 * 1. reserve a seat through the event service (none free -> nothing happens, the queue is untouched);
 * 2. atomically claim the head of the queue (confirmed + fresh ticket), so two concurrent
 *    promotions can never take the same person; if the queue is empty the seat is released again;
 * 3. renumber the queue and enqueue WAITLIST_PROMOTED.
 *
 * @param {string} eventId
 * @param {object} [eventInfo] summary used for the notification (venue etc.)
 * @param {Date} [now]
 * @returns {Promise<object|null>} the promoted registration or null
 */
const promoteNext = async (eventId, eventInfo, now = new Date()) => {
  // 1. take the seat first: nobody ever observes a "confirmed" registration without a seat
  let seat;
  try {
    seat = await events.reserveSeat(eventId);
  } catch (err) {
    logger.error({ eventId, err: err.message }, 'promotion: seat reservation failed');
    return null;
  }
  if (!seat.reserved) return null;

  // 2. atomically claim the head of the queue; two concurrent promotions cannot pick the same person
  let claimed;
  try {
    claimed = await withUniqueTicket((ticketCode) =>
      Registration.findOneAndUpdate(
        { eventId, status: 'waitlisted' },
        {
          $set: { status: 'confirmed', ticketCode, promotedAt: now },
          $unset: { waitlistPosition: 1 },
        },
        { sort: { createdAt: 1, _id: 1 }, new: true },
      ),
    );
  } catch (err) {
    await events.releaseSeat(eventId).catch(() => {});
    throw err;
  }
  if (!claimed) {
    // nobody is waiting: give the seat back
    await events.releaseSeat(eventId);
    return null;
  }

  await renumberWaitlist(eventId);
  await publishBestEffort(MESSAGE_TYPES.WAITLIST_PROMOTED, {
    registrationId: String(claimed._id),
    eventId: String(eventId),
    eventTitle: claimed.eventTitle,
    startAt: claimed.eventStartAt,
    endAt: claimed.eventEndAt,
    venue: eventInfo?.venue || null,
    userId: claimed.userId,
    userName: claimed.userName,
    userEmail: claimed.userEmail,
    ticketCode: claimed.ticketCode,
  });
  return claimed;
};

module.exports = { renumberWaitlist, promoteNext };
