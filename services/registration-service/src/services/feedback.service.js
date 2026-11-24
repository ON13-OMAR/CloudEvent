const { AppError, ROLES, User, getPagination, paginated } = require('@cloudevents/shared');
const Registration = require('../models/registration.model');
const Feedback = require('../models/feedback.model');
const events = require('../clients/eventService.client');
const { hasEnded, averageRating } = require('../utils/rules');
const { requireVisibleEvent } = require('./registration.service');

const toFeedbackDto = (f) => ({
  id: String(f._id),
  eventId: String(f.eventId),
  userName: f.userName,
  rating: f.rating,
  comment: f.comment,
  createdAt: f.createdAt,
});

/**
 * Leaves feedback. Eligibility: the event has ended AND the caller was actually checked in
 * (403 otherwise); one feedback per attendee per event (409).
 */
const leaveFeedback = async (user, eventId, { rating, comment }, now = new Date()) => {
  const ev = await requireVisibleEvent(eventId);
  if (!hasEnded(ev, now)) {
    throw new AppError(409, 'EVENT_NOT_ENDED', 'Feedback opens once the event has ended');
  }
  const reg = await Registration.findOne({ eventId, userId: user.sub, status: 'checked_in' });
  if (!reg) {
    throw new AppError(403, 'NOT_ATTENDED', 'Only attendees who checked in can leave feedback');
  }
  const profile = await User.findOne({ cognitoSub: user.sub }).lean();
  try {
    const fb = await Feedback.create({
      eventId,
      userId: user.sub,
      userName: profile?.name || reg.userName,
      registrationId: reg._id,
      rating,
      comment,
    });
    return toFeedbackDto(fb);
  } catch (err) {
    if (err.code === 11000) {
      throw new AppError(409, 'FEEDBACK_EXISTS', 'You have already left feedback for this event');
    }
    throw err;
  }
};

/** Feedback list + average rating for the event organizer (or admin). */
const listFeedback = async (user, eventId, query) => {
  const ev = await events.getEventSummary(eventId);
  if (!ev || (ev.status === 'draft' && user.role !== ROLES.ADMIN && ev.organizerId !== user.sub)) {
    throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found');
  }
  if (user.role !== ROLES.ADMIN && ev.organizerId !== user.sub) {
    throw new AppError(403, 'FORBIDDEN', 'You do not own this event');
  }
  const { skip, limit } = getPagination(query);
  const [items, total, all] = await Promise.all([
    Feedback.find({ eventId }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Feedback.countDocuments({ eventId }),
    Feedback.find({ eventId }).select('rating').lean(),
  ]);
  return {
    ...paginated(items.map(toFeedbackDto), total, query),
    averageRating: averageRating(all.map((f) => f.rating)),
  };
};

module.exports = { leaveFeedback, listFeedback };
