const { EVENT_STATUS } = require('@cloudevents/shared');
const Event = require('../models/event.model');
const Venue = require('../models/venue.model');

/**
 * Atomically takes one seat. A single findOneAndUpdate checks that the event is published, has not
 * started and still has room, and increments seatsTaken in the same operation, so concurrent
 * callers can never oversell the event.
 *
 * @param {string} eventId
 * @param {Date} [now]
 * @returns {Promise<{reserved: true, seatsTaken: number, capacity: number} | {reserved: false, reason: 'FULL'|'NOT_OPEN'|'NOT_FOUND'}>}
 */
const reserveSeat = async (eventId, now = new Date()) => {
  const doc = await Event.findOneAndUpdate(
    {
      _id: eventId,
      status: EVENT_STATUS.PUBLISHED,
      startAt: { $gt: now },
      $expr: { $lt: ['$seatsTaken', '$capacity'] },
    },
    { $inc: { seatsTaken: 1 } },
    { new: true, projection: { seatsTaken: 1, capacity: 1 } },
  );
  if (doc) return { reserved: true, seatsTaken: doc.seatsTaken, capacity: doc.capacity };

  const ev = await Event.findById(eventId).select('status startAt seatsTaken capacity');
  if (!ev) return { reserved: false, reason: 'NOT_FOUND' };
  if (ev.status !== EVENT_STATUS.PUBLISHED || ev.startAt <= now) {
    return { reserved: false, reason: 'NOT_OPEN' };
  }
  return { reserved: false, reason: 'FULL' };
};

/**
 * Atomically gives a seat back; never lets seatsTaken go below zero.
 * @param {string} eventId
 * @returns {Promise<{released: boolean, seatsTaken?: number}>}
 */
const releaseSeat = async (eventId) => {
  const doc = await Event.findOneAndUpdate(
    { _id: eventId, seatsTaken: { $gt: 0 } },
    { $inc: { seatsTaken: -1 } },
    { new: true, projection: { seatsTaken: 1 } },
  );
  return doc ? { released: true, seatsTaken: doc.seatsTaken } : { released: false };
};

/**
 * Read-only summary used by registration-service (Lambda Invoke).
 * @param {string} eventId
 * @returns {Promise<object|null>} null when the event does not exist
 */
const getEventSummary = async (eventId) => {
  const ev = await Event.findById(eventId).lean();
  if (!ev) return null;
  const venue = await Venue.findById(ev.venueId).lean();
  return {
    eventId: String(ev._id),
    title: ev.title,
    status: ev.status,
    startAt: ev.startAt,
    endAt: ev.endAt,
    organizerId: ev.organizerId,
    capacity: ev.capacity,
    seatsTaken: ev.seatsTaken,
    venue: venue
      ? {
          name: venue.name,
          address: venue.address,
          city: venue.city,
          isOutdoor: venue.isOutdoor,
          location: venue.location,
        }
      : null,
  };
};

module.exports = { reserveSeat, releaseSeat, getEventSummary };
