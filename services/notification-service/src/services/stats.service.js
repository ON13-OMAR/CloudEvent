const { User, countAudit } = require('@cloudevents/shared');
const { ReadEvent, ReadRegistration } = require('../readModels');

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (d) => d.toISOString().slice(0, 10);
const toMap = (rows) => Object.fromEntries(rows.map((r) => [r._id, r.n]));
const group = (field) => [{ $group: { _id: field, n: { $sum: 1 } } }];

/**
 * Platform statistics for admins: users by role, events by status, registrations, average fill
 * rate, top 5 events and security signals (failed logins + 403s in the last 24 h) from the audit log.
 * @param {Date} [now]
 */
const getStats = async (now = new Date()) => {
  const since = new Date(now.getTime() - DAY_MS).toISOString();
  // audit rows are partitioned by UTC date: the last 24 h touch today and yesterday
  const dates = [...new Set([day(now), day(new Date(now.getTime() - DAY_MS))])];

  const [users, events, registrations, fill, top, failedLogins, forbidden] = await Promise.all([
    User.aggregate(group('$role')),
    ReadEvent.aggregate(group('$status')),
    ReadRegistration.aggregate(group('$status')),
    ReadEvent.aggregate([
      { $match: { status: { $in: ['published', 'completed'] }, capacity: { $gt: 0 } } },
      { $group: { _id: null, avg: { $avg: { $divide: ['$seatsTaken', '$capacity'] } } } },
    ]),
    ReadEvent.find({ status: { $ne: 'draft' } })
      .sort({ seatsTaken: -1 })
      .limit(5)
      .select('title seatsTaken capacity status')
      .lean(),
    Promise.all(dates.map((d) => countAudit(d, { action: 'login', result: 'failed', since }))),
    Promise.all(dates.map((d) => countAudit(d, { result: 'denied', statusCode: 403, since }))),
  ]);

  const sum = (a) => a.reduce((x, y) => x + y, 0);
  return {
    usersByRole: toMap(users),
    eventsByStatus: toMap(events),
    registrations: {
      total: sum(Object.values(toMap(registrations))),
      byStatus: toMap(registrations),
    },
    averageFillRate: fill[0] ? Math.round(fill[0].avg * 10000) / 10000 : null,
    topEvents: top.map((e) => ({
      id: String(e._id),
      title: e.title,
      seatsTaken: e.seatsTaken,
      capacity: e.capacity,
      status: e.status,
    })),
    last24h: { failedLogins: sum(failedLogins), forbiddenResponses: sum(forbidden) },
  };
};

module.exports = { getStats };
