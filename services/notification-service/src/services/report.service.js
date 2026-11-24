const mongoose = require('mongoose');
const { toCsv } = require('@cloudevents/shared');
const { ReadRegistration, ReadFeedback } = require('../readModels');
const { requireOwnedEvent } = require('./eventAccess');

const round = (n, d = 4) =>
  n === null || n === undefined ? null : Math.round(n * 10 ** d) / 10 ** d;

/**
 * Pure calculation of the report figures (unit-tested).
 * @param {{capacity: number, seatsTaken: number}} event
 * @param {Record<string, number>} byStatus registration counts per status
 * @param {number[]} ratings
 */
const computeMetrics = (event, byStatus, ratings) => {
  const confirmed = byStatus.confirmed || 0;
  const checkedIn = byStatus.checked_in || 0;
  const holders = confirmed + checkedIn; // people who hold a seat
  return {
    registrationsByStatus: {
      confirmed,
      waitlisted: byStatus.waitlisted || 0,
      cancelled: byStatus.cancelled || 0,
      checked_in: checkedIn,
    },
    seatHolders: holders,
    checkInRate: holders ? round(checkedIn / holders) : null,
    fillRate: event.capacity ? round(event.seatsTaken / event.capacity) : null,
    waitingListLength: byStatus.waitlisted || 0,
    averageRating: ratings.length
      ? round(ratings.reduce((a, b) => a + b, 0) / ratings.length, 2)
      : null,
    feedbackCount: ratings.length,
  };
};

/**
 * Event report for its organizer (or admin).
 * @param {{sub: string, role: string}} user
 * @param {string} eventId
 */
const buildReport = async (user, eventId) => {
  const event = await requireOwnedEvent(user, eventId);
  const oid = new mongoose.Types.ObjectId(eventId);
  const [statusRows, perDay, feedback] = await Promise.all([
    ReadRegistration.aggregate([
      { $match: { eventId: oid } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]),
    ReadRegistration.aggregate([
      { $match: { eventId: oid } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    ReadFeedback.find({ eventId: oid }).select('rating').lean(),
  ]);
  const byStatus = Object.fromEntries(statusRows.map((r) => [r._id, r.n]));
  return {
    event: {
      id: String(event._id),
      title: event.title,
      status: event.status,
      capacity: event.capacity,
      seatsTaken: event.seatsTaken,
      startAt: event.startAt,
    },
    ...computeMetrics(
      event,
      byStatus,
      feedback.map((f) => f.rating),
    ),
    registrationsPerDay: perDay.map((d) => ({ date: d._id, count: d.count })),
  };
};

const CSV_COLUMNS = [
  { key: 'name', header: 'Name' },
  { key: 'email', header: 'Email' },
  { key: 'status', header: 'Status' },
  { key: 'waitlistPosition', header: 'Waitlist position' },
  { key: 'ticketCode', header: 'Ticket code' },
  { key: 'registeredAt', header: 'Registered at' },
  { key: 'checkedInAt', header: 'Checked in at' },
];

/**
 * Attendee list as CSV. User-controlled cells (names!) go through the CSV-injection guard, so a
 * name like `=HYPERLINK(...)` is exported as text, never as a formula.
 */
const buildCsv = async (user, eventId) => {
  await requireOwnedEvent(user, eventId);
  const regs = await ReadRegistration.find({ eventId }).sort({ createdAt: 1 }).limit(10000).lean();
  return toCsv(
    regs.map((r) => ({
      name: r.userName,
      email: r.userEmail,
      status: r.status,
      waitlistPosition: r.status === 'waitlisted' ? r.waitlistPosition : '',
      ticketCode: r.status === 'cancelled' || r.status === 'waitlisted' ? '' : r.ticketCode,
      registeredAt: r.createdAt,
      checkedInAt: r.checkedInAt,
    })),
    CSV_COLUMNS,
  );
};

module.exports = { buildReport, buildCsv, computeMetrics, CSV_COLUMNS };
