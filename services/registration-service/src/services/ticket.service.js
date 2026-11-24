const Registration = require('../models/registration.model');
const { generateTicketCode } = require('../utils/rules');

const MAX_ATTEMPTS = 5;

const isTicketCollision = (err) => err?.code === 11000 && err.keyPattern?.ticketCode;

/**
 * Runs `create(ticketCode)` with a fresh random ticket code, retrying on the (astronomically
 * unlikely) unique-index collision. Other errors propagate untouched.
 * @template T
 * @param {(code: string) => Promise<T>} create
 * @returns {Promise<T>}
 */
const withUniqueTicket = async (create) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await create(generateTicketCode());
    } catch (err) {
      if (!isTicketCollision(err) || attempt >= MAX_ATTEMPTS) throw err;
    }
  }
};

/** Public/ticket representation of a registration. */
const toRegistrationDto = (reg, { includeAttendee = false } = {}) => ({
  id: String(reg._id),
  eventId: String(reg.eventId),
  eventTitle: reg.eventTitle,
  eventStartAt: reg.eventStartAt,
  eventEndAt: reg.eventEndAt,
  status: reg.status,
  ticketCode:
    reg.status === 'waitlisted' || reg.status === 'cancelled' ? undefined : reg.ticketCode,
  waitlistPosition: reg.status === 'waitlisted' ? reg.waitlistPosition : undefined,
  checkedInAt: reg.checkedInAt,
  cancelledAt: reg.cancelledAt,
  createdAt: reg.createdAt,
  ...(includeAttendee
    ? { userId: reg.userId, userName: reg.userName, userEmail: reg.userEmail }
    : {}),
});

module.exports = { withUniqueTicket, toRegistrationDto, Registration };
