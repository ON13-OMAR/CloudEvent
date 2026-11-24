const { AppError, ROLES, asyncHandler } = require('@cloudevents/shared');
const Event = require('../models/event.model');

/**
 * Loads the event in req.params.id into req.event and allows only its organizer or an admin.
 * 404 for unknown events, 403 for everybody else (the 403 is audited by the error handler).
 * The ownership comparison uses the Cognito sub from the verified token - never client input.
 */
const requireEventOwner = asyncHandler(async (req, _res, next) => {
  const event = await Event.findById(req.params.id);
  if (!event) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found');
  if (req.user.role !== ROLES.ADMIN && event.organizerId !== req.user.sub) {
    throw new AppError(403, 'FORBIDDEN', 'You do not own this event');
  }
  req.event = event;
  next();
});

module.exports = { requireEventOwner };
