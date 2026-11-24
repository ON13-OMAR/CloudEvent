const {
  AppError,
  ROLES,
  EVENT_STATUS,
  MESSAGE_TYPES,
  canTransition,
  ALLOWED_TRANSITIONS,
  getPagination,
  paginated,
  publish,
  logger,
} = require('@cloudevents/shared');
const Event = require('../models/event.model');
const Venue = require('../models/venue.model');
const { loadVenue, toVenueDto } = require('./venue.service');
const { presignBannerUrl } = require('./banner.service');
const { scheduleReminder, cancelReminder } = require('./reminder.service');
const { getWeather } = require('./weather.service');
const {
  overlaps,
  validateTimes,
  assertCapacityFitsVenue,
  escapeRegex,
} = require('../utils/timeRules');

const NON_BLOCKING = [EVENT_STATUS.CANCELLED];

/**
 * Public representation of an event. Internal fields (weather cache, reminder flag) are never exposed.
 * @param {object} ev event document or lean object
 * @param {object|null} venue venue document/lean object
 * @param {object} [extra]
 */
const toEventDto = (ev, venue, extra = {}) => ({
  id: String(ev._id),
  title: ev.title,
  description: ev.description,
  category: ev.category,
  startAt: ev.startAt,
  endAt: ev.endAt,
  status: ev.status,
  capacity: ev.capacity,
  seatsTaken: ev.seatsTaken,
  seatsLeft: Math.max(ev.capacity - ev.seatsTaken, 0),
  organizerId: ev.organizerId,
  venueId: String(ev.venueId),
  venue: venue ? toVenueDto(venue) : null,
  hasBanner: Boolean(ev.bannerKey),
  createdAt: ev.createdAt,
  ...extra,
});

/**
 * Finds a non-cancelled event at the same venue whose time range overlaps [startAt, endAt).
 * @returns {Promise<object|null>} the clashing event or null
 */
const findClash = async ({ venueId, startAt, endAt, excludeId }) => {
  const filter = {
    venueId,
    status: { $nin: NON_BLOCKING },
    startAt: { $lt: endAt },
    endAt: { $gt: startAt },
  };
  if (excludeId) filter._id = { $ne: excludeId };
  const candidate = await Event.findOne(filter).select('title startAt endAt').lean();
  // the query already applies the overlap rule; the explicit check keeps the rule in one tested place
  return candidate && overlaps({ startAt, endAt }, candidate) ? candidate : null;
};

const assertNoClash = async (args) => {
  const clash = await findClash(args);
  if (clash) {
    throw new AppError(409, 'VENUE_CLASH', 'The venue is already booked for an overlapping time', {
      eventId: String(clash._id),
      title: clash.title,
      startAt: clash.startAt,
      endAt: clash.endAt,
    });
  }
};

/** Best-effort notification: the DB change is already committed, so a queue failure is logged, not fatal. */
const notify = async (type, payload) => {
  try {
    await publish(type, payload);
  } catch (err) {
    logger.error({ type, err: err.message }, 'failed to enqueue notification');
  }
};

const notificationPayload = (ev, venue) => ({
  eventId: String(ev._id),
  title: ev.title,
  startAt: ev.startAt,
  endAt: ev.endAt,
  venue: venue ? { name: venue.name, address: venue.address, city: venue.city } : null,
});

/**
 * Creates a draft event after checking timing, venue capacity and venue clashes.
 * organizerId always comes from the authenticated user, never from the request body.
 */
const createEvent = async (user, input, now = new Date()) => {
  const venue = await loadVenue(input.venueId);
  validateTimes(input, now);
  assertCapacityFitsVenue(input.capacity, venue);
  await assertNoClash({ venueId: venue._id, startAt: input.startAt, endAt: input.endAt });

  const ev = await Event.create({
    title: input.title,
    description: input.description,
    category: input.category,
    startAt: input.startAt,
    endAt: input.endAt,
    venueId: venue._id,
    capacity: input.capacity,
    organizerId: user.sub,
    status: EVENT_STATUS.DRAFT,
  });
  return toEventDto(ev, venue);
};

const attachVenues = async (events) => {
  const ids = [...new Set(events.map((e) => String(e.venueId)))];
  const venues = await Venue.find({ _id: { $in: ids } }).lean();
  const byId = new Map(venues.map((v) => [String(v._id), v]));
  return events.map((e) => toEventDto(e, byId.get(String(e.venueId))));
};

/**
 * Searchable, filterable, paginated list.
 * Attendees see published events only; organizers see published + their own; admins see everything.
 */
const listEvents = async (user, query, { mineOnly = false } = {}) => {
  const filter = {};
  if (mineOnly) {
    filter.organizerId = user.sub;
  } else if (user.role === ROLES.ATTENDEE) {
    filter.status = EVENT_STATUS.PUBLISHED;
  } else if (user.role === ROLES.ORGANIZER) {
    filter.$or = [{ status: EVENT_STATUS.PUBLISHED }, { organizerId: user.sub }];
  }
  if (query.status && (mineOnly || user.role === ROLES.ADMIN)) filter.status = query.status;
  if (query.q) filter.$text = { $search: query.q };
  if (query.category) filter.category = query.category;
  if (query.from || query.to) {
    filter.startAt = {
      ...(query.from ? { $gte: query.from } : {}),
      ...(query.to ? { $lte: query.to } : {}),
    };
  }
  if (query.city) {
    const ids = await Venue.find({
      city: new RegExp(`^${escapeRegex(query.city)}$`, 'i'),
    }).distinct('_id');
    filter.venueId = { $in: ids };
  }

  const sortField = query.sort.replace('-', '');
  const sort = { [sortField]: query.sort.startsWith('-') ? -1 : 1 };
  const { skip, limit } = getPagination(query);
  const [events, total] = await Promise.all([
    Event.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Event.countDocuments(filter),
  ]);
  return paginated(await attachVenues(events), total, query);
};

/** Drafts are visible only to their organizer and admins; everyone else gets a 404 (no existence leak). */
const canSee = (user, ev) =>
  ev.status !== EVENT_STATUS.DRAFT || user.role === ROLES.ADMIN || ev.organizerId === user.sub;

const getEvent = async (user, id) => {
  const ev = await Event.findById(id);
  if (!ev || !canSee(user, ev)) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found');
  const venue = await Venue.findById(ev.venueId).lean();
  const bannerUrl = ev.bannerKey ? await presignBannerUrl(ev.bannerKey) : null;
  return toEventDto(ev, venue, { bannerUrl });
};

/**
 * Full update (PUT). Cancelled/completed events are locked. Capacity cannot fall below the seats
 * already taken. Timing and clash rules are re-run when time or venue change; a published event
 * with changed time/venue notifies registrants (EVENT_UPDATED) and gets a new reminder schedule.
 */
const updateEvent = async (event, input, now = new Date()) => {
  if ([EVENT_STATUS.CANCELLED, EVENT_STATUS.COMPLETED].includes(event.status)) {
    throw new AppError(409, 'EVENT_LOCKED', `A ${event.status} event cannot be edited`);
  }
  const venue = await loadVenue(input.venueId);
  const timeChanged =
    input.startAt.getTime() !== event.startAt.getTime() ||
    input.endAt.getTime() !== event.endAt.getTime();
  const venueChanged = String(venue._id) !== String(event.venueId);

  validateTimes(input, now, { requireFuture: timeChanged });
  assertCapacityFitsVenue(input.capacity, venue);
  if (input.capacity < event.seatsTaken) {
    throw new AppError(
      409,
      'CAPACITY_BELOW_SEATS_TAKEN',
      `Capacity cannot be lower than the ${event.seatsTaken} seats already taken`,
    );
  }
  if (timeChanged || venueChanged) {
    await assertNoClash({
      venueId: venue._id,
      startAt: input.startAt,
      endAt: input.endAt,
      excludeId: event._id,
    });
  }

  Object.assign(event, {
    title: input.title,
    description: input.description,
    category: input.category,
    startAt: input.startAt,
    endAt: input.endAt,
    venueId: venue._id,
    capacity: input.capacity,
  });
  if (timeChanged || venueChanged) event.weatherCache = undefined;
  await event.save();

  if (event.status === EVENT_STATUS.PUBLISHED && (timeChanged || venueChanged)) {
    await notify(MESSAGE_TYPES.EVENT_UPDATED, {
      ...notificationPayload(event, venue),
      changes: [timeChanged && 'time', venueChanged && 'venue'].filter(Boolean),
    });
    if (timeChanged) {
      event.reminderScheduled = await scheduleReminder(event, now);
      await event.save();
    }
  }
  return toEventDto(event, venue);
};

/**
 * Status workflow: draft->published|cancelled, published->cancelled|completed (only after endAt).
 * Publishing schedules the 24h reminder; cancelling a published event notifies registrants and
 * removes the reminder.
 */
const changeStatus = async (event, target, now = new Date()) => {
  if (!canTransition(event.status, target)) {
    throw new AppError(
      409,
      'INVALID_TRANSITION',
      `Cannot change status from ${event.status} to ${target}`,
      { from: event.status, to: target, allowed: ALLOWED_TRANSITIONS[event.status] },
    );
  }
  if (target === EVENT_STATUS.COMPLETED && now < event.endAt) {
    throw new AppError(409, 'EVENT_NOT_ENDED', 'An event can only be completed after it has ended');
  }
  if (target === EVENT_STATUS.PUBLISHED && event.startAt <= now) {
    throw new AppError(
      409,
      'EVENT_IN_PAST',
      'An event that has already started cannot be published',
    );
  }

  const previous = event.status;
  event.status = target;
  await event.save();
  const venue = await Venue.findById(event.venueId).lean();

  if (target === EVENT_STATUS.PUBLISHED) {
    event.reminderScheduled = await scheduleReminder(event, now);
    await event.save();
  }
  if (target === EVENT_STATUS.CANCELLED) {
    await cancelReminder(event._id);
    if (previous === EVENT_STATUS.PUBLISHED) {
      await notify(MESSAGE_TYPES.EVENT_CANCELLED, notificationPayload(event, venue));
    }
  }
  return toEventDto(event, venue);
};

/**
 * Deletes a draft. A draft has never been published, so it cannot hold registrations; seatsTaken is
 * checked as a second guard. Anything else must be cancelled instead (409).
 */
const deleteEvent = async (event) => {
  if (event.status !== EVENT_STATUS.DRAFT || event.seatsTaken > 0) {
    throw new AppError(
      409,
      'EVENT_NOT_DELETABLE',
      'Only draft events without registrations can be deleted; cancel the event instead',
    );
  }
  await event.deleteOne();
};

/** Weather forecast for an event the caller is allowed to see. */
const getEventWeather = async (user, id) => {
  const ev = await Event.findById(id);
  if (!ev || !canSee(user, ev)) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found');
  const venue = await Venue.findById(ev.venueId).lean();
  return getWeather(ev, venue);
};

/** Stores a confirmed banner key. */
const setBanner = async (event, key) => {
  event.bannerKey = key;
  await event.save();
  const venue = await Venue.findById(event.venueId).lean();
  return toEventDto(event, venue, { bannerUrl: await presignBannerUrl(key) });
};

module.exports = {
  createEvent,
  listEvents,
  getEvent,
  updateEvent,
  changeStatus,
  deleteEvent,
  setBanner,
  getEventWeather,
  findClash,
  toEventDto,
  canSee,
};
