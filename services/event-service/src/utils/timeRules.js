const { AppError } = require('@cloudevents/shared');

const MAX_DURATION_MS = 12 * 60 * 60 * 1000;

/**
 * Half-open interval overlap: two events clash when each starts before the other ends.
 * Events that merely touch (A ends exactly when B starts) do NOT clash.
 * @param {{startAt: Date, endAt: Date}} a
 * @param {{startAt: Date, endAt: Date}} b
 * @returns {boolean}
 */
const overlaps = (a, b) => a.startAt < b.endAt && a.endAt > b.startAt;

/**
 * Validates event timing rules.
 * @param {{startAt: Date, endAt: Date}} times
 * @param {Date} now
 * @param {{requireFuture?: boolean}} [opts] when false (editing unrelated fields) the start may be in the past
 * @throws {AppError} 400 START_IN_PAST | END_BEFORE_START | DURATION_TOO_LONG
 */
const validateTimes = ({ startAt, endAt }, now = new Date(), { requireFuture = true } = {}) => {
  if (requireFuture && startAt <= now) {
    throw new AppError(400, 'START_IN_PAST', 'Event must start in the future');
  }
  if (endAt <= startAt) {
    throw new AppError(400, 'END_BEFORE_START', 'Event must end after it starts');
  }
  if (endAt - startAt > MAX_DURATION_MS) {
    throw new AppError(400, 'DURATION_TOO_LONG', 'Event cannot last longer than 12 hours');
  }
};

/**
 * @param {number} capacity requested event capacity
 * @param {{maxCapacity: number}} venue
 * @throws {AppError} 400 CAPACITY_EXCEEDS_VENUE
 */
const assertCapacityFitsVenue = (capacity, venue) => {
  if (capacity > venue.maxCapacity) {
    throw new AppError(
      400,
      'CAPACITY_EXCEEDS_VENUE',
      `Capacity ${capacity} exceeds the venue maximum of ${venue.maxCapacity}`,
    );
  }
};

/** Escapes user input for safe use inside a RegExp (prevents regex injection / ReDoS patterns). */
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = { overlaps, validateTimes, assertCapacityFitsVenue, escapeRegex, MAX_DURATION_MS };
