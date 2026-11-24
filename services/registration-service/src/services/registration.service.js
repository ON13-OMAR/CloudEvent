const mongoose = require('mongoose');
const {
  AppError,
  ROLES,
  User,
  MESSAGE_TYPES,
  publishBestEffort,
  getPagination,
  paginated,
  logger,
} = require('@cloudevents/shared');
const Registration = require('../models/registration.model');
const { ACTIVE_STATUSES } = require('../models/registration.model');
const events = require('../clients/eventService.client');
const { withUniqueTicket, toRegistrationDto } = require('./ticket.service');
const { renumberWaitlist, promoteNext } = require('./waitlist.service');
const { MAX_ACTIVE_FUTURE_REGISTRATIONS } = require('../utils/rules');

const notFound = () => new AppError(404, 'EVENT_NOT_FOUND', 'Event not found');

/** Loads the event summary or throws 404. Drafts are indistinguishable from missing events. */
const requireVisibleEvent = async (eventId) => {
  const ev = await events.getEventSummary(eventId);
  if (!ev || ev.status === 'draft') throw notFound();
  return ev;
};

const notificationPayload = (reg, ev) => ({
  registrationId: String(reg._id),
  eventId: String(reg.eventId),
  eventTitle: reg.eventTitle,
  startAt: reg.eventStartAt,
  endAt: reg.eventEndAt,
  venue: ev?.venue ? { name: ev.venue.name, address: ev.venue.address, city: ev.venue.city } : null,
  userId: reg.userId,
  userName: reg.userName,
  userEmail: reg.userEmail,
  ticketCode: reg.ticketCode,
  waitlistPosition: reg.waitlistPosition,
});

/**
 * Registers the caller for an event.
 *
 * Rules: event must exist, be published and not have started; one active registration per event;
 * at most 10 active future registrations per attendee. A seat is reserved atomically through the
 * event service (Lambda Invoke): reserved -> confirmed + ticket; full -> waitlisted.
 * If saving fails after a seat was taken, the seat is released again (compensation).
 *
 * @param {{sub: string, email?: string}} user authenticated attendee
 * @param {string} eventId
 * @param {Date} [now]
 * @returns {Promise<object>} registration DTO with `outcome`: 'confirmed' | 'waitlisted'
 */
const register = async (user, eventId, now = new Date()) => {
  const ev = await requireVisibleEvent(eventId);
  if (ev.status !== 'published') {
    throw new AppError(409, 'EVENT_NOT_OPEN', `Registration is closed: the event is ${ev.status}`);
  }
  if (new Date(ev.startAt) <= now) {
    throw new AppError(409, 'EVENT_STARTED', 'This event has already started');
  }
  if (await Registration.exists({ eventId, userId: user.sub, status: { $in: ACTIVE_STATUSES } })) {
    throw new AppError(409, 'ALREADY_REGISTERED', 'You are already registered for this event');
  }
  const activeFuture = await Registration.countDocuments({
    userId: user.sub,
    status: { $in: ['confirmed', 'waitlisted'] },
    eventStartAt: { $gt: now },
  });
  if (activeFuture >= MAX_ACTIVE_FUTURE_REGISTRATIONS) {
    throw new AppError(
      409,
      'REGISTRATION_LIMIT',
      `You can hold at most ${MAX_ACTIVE_FUTURE_REGISTRATIONS} upcoming registrations`,
    );
  }

  const profile = await User.findOne({ cognitoSub: user.sub }).lean();
  const base = {
    eventId,
    userId: user.sub,
    userName: profile?.name || (user.email || 'Attendee').split('@')[0],
    userEmail: profile?.email || user.email,
    eventTitle: ev.title,
    eventStartAt: ev.startAt,
    eventEndAt: ev.endAt,
  };
  if (!base.userEmail) {
    throw new AppError(409, 'PROFILE_INCOMPLETE', 'Your profile has no e-mail address');
  }

  const seat = await events.reserveSeat(eventId);
  if (!seat.reserved && seat.reason === 'NOT_FOUND') throw notFound();
  if (!seat.reserved && seat.reason !== 'FULL') {
    throw new AppError(409, 'EVENT_NOT_OPEN', 'This event is not open for registration');
  }

  let reg;
  try {
    reg = seat.reserved
      ? await withUniqueTicket((ticketCode) =>
          Registration.create({ ...base, status: 'confirmed', ticketCode }),
        )
      : await Registration.create({ ...base, status: 'waitlisted' });
  } catch (err) {
    if (seat.reserved) {
      await events
        .releaseSeat(eventId)
        .catch((e) => logger.error({ eventId, err: e.message }, 'compensation releaseSeat failed'));
    }
    if (err.code === 11000) {
      throw new AppError(409, 'ALREADY_REGISTERED', 'You are already registered for this event');
    }
    throw err;
  }

  if (reg.status === 'waitlisted') {
    await renumberWaitlist(eventId);
    reg = await Registration.findById(reg._id);
    await publishBestEffort(MESSAGE_TYPES.WAITLISTED, notificationPayload(reg, ev));
    // closes the race where a seat was freed between our FULL answer and joining the queue
    const promoted = await promoteNext(eventId, ev, now);
    if (promoted && String(promoted._id) === String(reg._id))
      reg = await Registration.findById(reg._id);
  } else {
    await publishBestEffort(MESSAGE_TYPES.REGISTRATION_CONFIRMED, notificationPayload(reg, ev));
  }
  return { ...toRegistrationDto(reg), outcome: reg.status };
};

/** The caller's own registrations (`?status`, `?upcoming`), newest event first. */
const listMine = async (user, query, now = new Date()) => {
  const filter = { userId: user.sub };
  if (query.status) filter.status = query.status;
  if (query.upcoming !== undefined) {
    filter.eventStartAt = query.upcoming ? { $gt: now } : { $lte: now };
  }
  const { skip, limit } = getPagination(query);
  const [items, total] = await Promise.all([
    Registration.find(filter)
      .sort({ eventStartAt: query.upcoming === false ? -1 : 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Registration.countDocuments(filter),
  ]);
  return paginated(
    items.map((r) => toRegistrationDto(r)),
    total,
    query,
  );
};

/**
 * A single ticket. Allowed for its owner, the organizer of the event and admins; everybody else
 * gets 403 (changing the id in the URL must not expose another user's ticket).
 */
const getRegistration = async (user, id) => {
  const reg = await Registration.findById(id);
  if (!reg) throw new AppError(404, 'REGISTRATION_NOT_FOUND', 'Registration not found');
  const isOwner = reg.userId === user.sub;
  let isOrganizer = false;
  if (!isOwner && user.role === ROLES.ORGANIZER) {
    const ev = await events.getEventSummary(reg.eventId);
    isOrganizer = ev?.organizerId === user.sub;
  }
  if (!isOwner && !isOrganizer && user.role !== ROLES.ADMIN) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have access to this registration');
  }
  return toRegistrationDto(reg, { includeAttendee: !isOwner });
};

/**
 * Cancels a registration (owner or admin) until the event starts.
 * A cancelled confirmed seat is released and the earliest waitlisted attendee is promoted
 * automatically (new ticket + WAITLIST_PROMOTED); the waiting list is renumbered.
 */
const cancelRegistration = async (user, id, now = new Date()) => {
  const reg = await Registration.findById(id);
  if (!reg) throw new AppError(404, 'REGISTRATION_NOT_FOUND', 'Registration not found');
  if (user.role !== ROLES.ADMIN && reg.userId !== user.sub) {
    throw new AppError(403, 'FORBIDDEN', 'You can only cancel your own registration');
  }
  if (reg.status === 'cancelled') {
    throw new AppError(409, 'ALREADY_CANCELLED', 'This registration is already cancelled');
  }
  if (reg.status === 'checked_in') {
    throw new AppError(409, 'ALREADY_CHECKED_IN', 'A checked-in registration cannot be cancelled');
  }
  if (reg.eventStartAt <= now) {
    throw new AppError(409, 'EVENT_STARTED', 'The event has already started');
  }

  const wasConfirmed = reg.status === 'confirmed';
  // atomic: two parallel cancellations cannot both release the seat
  const updated = await Registration.findOneAndUpdate(
    { _id: reg._id, status: { $in: ['confirmed', 'waitlisted'] } },
    { $set: { status: 'cancelled', cancelledAt: now }, $unset: { waitlistPosition: 1 } },
    { new: true },
  );
  if (!updated)
    throw new AppError(409, 'ALREADY_CANCELLED', 'This registration is already cancelled');

  const ev = await events.getEventSummary(reg.eventId).catch(() => null);
  if (wasConfirmed) {
    await events.releaseSeat(reg.eventId);
    // only bother the event service again when somebody is actually waiting
    if (await Registration.exists({ eventId: reg.eventId, status: 'waitlisted' })) {
      await promoteNext(reg.eventId, ev, now);
    }
  } else {
    await renumberWaitlist(reg.eventId);
  }
  await publishBestEffort(MESSAGE_TYPES.REGISTRATION_CANCELLED, notificationPayload(updated, ev));
  return updated;
};

/**
 * Attendee + waiting list of an event for its organizer (or admin), with per-status counts.
 */
const listForEvent = async (user, eventId, query) => {
  const ev = await requireVisibleEvent(eventId);
  if (user.role !== ROLES.ADMIN && ev.organizerId !== user.sub) {
    throw new AppError(403, 'FORBIDDEN', 'You do not own this event');
  }
  const filter = { eventId };
  if (query.status) filter.status = query.status;
  const { skip, limit } = getPagination(query);
  const [items, total, counts] = await Promise.all([
    Registration.find(filter)
      .sort({ status: 1, waitlistPosition: 1, createdAt: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Registration.countDocuments(filter),
    Registration.aggregate([
      { $match: { eventId: new mongoose.Types.ObjectId(eventId) } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]),
  ]);
  return {
    ...paginated(
      items.map((r) => toRegistrationDto(r, { includeAttendee: true })),
      total,
      query,
    ),
    counts: Object.fromEntries(counts.map((c) => [c._id, c.n])),
  };
};

module.exports = {
  register,
  listMine,
  getRegistration,
  cancelRegistration,
  listForEvent,
  requireVisibleEvent,
};
