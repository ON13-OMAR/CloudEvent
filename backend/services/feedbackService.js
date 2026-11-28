// Registration & Ticketing component: feedback from people who actually attended.
const Feedback = require('../models/Feedback');
const Registration = require('../models/Registration');
const eventService = require('./eventService');
const userService = require('./userService');
const ApiError = require('../utils/ApiError');
const { getPagination, buildMeta } = require('../utils/pagination');

const DUPLICATE = 'You have already given feedback for this event';

async function submitFeedback(user, { eventId, rating, comment }) {
  const event = await eventService.getEvent(eventId);

  const attended = await Registration.findOne({
    eventId,
    userId: user.id,
    status: 'checked-in',
  }).lean();
  if (!attended) {
    throw ApiError.forbidden('Only attendees who were checked in can give feedback');
  }
  if (event.status !== 'completed' && !eventService.hasEnded(event)) {
    throw ApiError.conflict('Feedback opens after the event is over');
  }
  if (await Feedback.exists({ eventId, userId: user.id })) throw ApiError.conflict(DUPLICATE);

  // A simultaneous duplicate is stopped by the unique index (409).
  const feedback = await Feedback.create({
    eventId,
    userId: user.id,
    registrationId: attended._id,
    rating,
    comment,
  });
  return feedback.toObject();
}

// { averageRating, count } — averageRating is null when there is no feedback.
async function getSummary(eventId) {
  const match = Feedback.find({ eventId }).cast(Feedback);
  const [row] = await Feedback.aggregate([
    { $match: match },
    { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  if (!row) return { averageRating: null, count: 0 };
  return { averageRating: Math.round(row.average * 100) / 100, count: row.count };
}

async function listForEvent(user, eventId, query) {
  await eventService.getManagedEvent(user, eventId);

  const page = getPagination(query);
  const [summary, items] = await Promise.all([
    getSummary(eventId),
    Feedback.find({ eventId })
      .sort({ createdAt: -1, _id: -1 })
      .skip(page.skip)
      .limit(page.limit)
      .lean(),
  ]);
  const users = await userService.getUsersByIds(items.map((f) => f.userId));

  return {
    data: {
      ...summary,
      items: items.map((f) => ({ ...f, userName: users.get(String(f.userId))?.name || null })),
    },
    pagination: buildMeta(page, summary.count),
  };
}

module.exports = { submitFeedback, getSummary, listForEvent };
