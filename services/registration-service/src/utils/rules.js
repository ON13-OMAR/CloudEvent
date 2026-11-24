const crypto = require('node:crypto');

const CHECKIN_OPENS_BEFORE_MS = 2 * 60 * 60 * 1000;
const MAX_ACTIVE_FUTURE_REGISTRATIONS = 10;
// no 0/O/1/I so codes can be read out and typed without confusion
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TICKET_PATTERN = /^CE-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

/**
 * Cryptographically random ticket code, e.g. CE-7K2M-Q9XD.
 * @returns {string}
 */
const generateTicketCode = () => {
  const bytes = crypto.randomBytes(8);
  const chars = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  return `CE-${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
};

/**
 * Check-in is open from 2 hours before the start until the event ends.
 * @param {{startAt: Date|string, endAt: Date|string}} event
 * @param {Date} [now]
 */
const isWithinCheckInWindow = (event, now = new Date()) => {
  const start = new Date(event.startAt).getTime();
  const end = new Date(event.endAt).getTime();
  return now.getTime() >= start - CHECKIN_OPENS_BEFORE_MS && now.getTime() <= end;
};

/** Feedback is only possible after the event has ended. */
const hasEnded = (event, now = new Date()) => new Date(event.endAt).getTime() < now.getTime();

/** Arithmetic mean rounded to 2 decimals; null when there are no ratings. */
const averageRating = (ratings) =>
  ratings.length
    ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100
    : null;

module.exports = {
  generateTicketCode,
  isWithinCheckInWindow,
  hasEnded,
  averageRating,
  TICKET_PATTERN,
  CHECKIN_OPENS_BEFORE_MS,
  MAX_ACTIVE_FUTURE_REGISTRATIONS,
};
