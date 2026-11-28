// Event component: lifecycle (draft -> published -> completed / cancelled), venue
// conflicts, capacity and seats, banners and weather.
const Event = require('../models/Event');
const venueService = require('./venueService');
const storageService = require('./storageService');
const weatherService = require('./weatherService');
const metricsService = require('./metricsService');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const dates = require('../utils/dateTime');
const { getPagination, buildMeta, escapeRegex } = require('../utils/pagination');

// Lazy requires: those services also call this one.
const registrations = () => require('./registrationService');
const notifications = () => require('./notificationService');

// Statuses of events that can still change.
const OPEN_STATUSES = ['draft', 'published'];
// Open-Meteo serves 16 days counting today, so the furthest day is today + 15.
const MAX_FORECAST_OFFSET_DAYS = 15;
const REMINDER_WINDOW_HOURS = 24;

const SORTS = {
  date: { date: 1, startTime: 1, _id: 1 },
  '-date': { date: -1, startTime: -1, _id: -1 },
  title: { title: 1, _id: 1 },
};

// ---- Helpers ----

const startsAt = (event) => dates.combine(event.date, event.startTime, env.timeZone);
const endsAt = (event) => dates.combine(event.date, event.endTime, env.timeZone);
const hasEnded = (event, now = new Date()) => dates.isPast(endsAt(event), now);
const today = (now = new Date()) => dates.todayString(env.timeZone, now);

const canManage = (event, user) =>
  user.role === 'admin' || String(event.organizerId) === user.id;

// What the API returns: plain date, free seats and banner URL added.
function toView(event, extra = {}) {
  return {
    ...event,
    date: dates.formatDateOnly(event.date),
    seatsLeft: Math.max(event.capacity - event.confirmedCount, 0),
    bannerUrl: storageService.getBannerUrl(event.bannerKey),
    ...extra,
  };
}

async function findOrThrow(eventId) {
  const event = await Event.findById(eventId).lean();
  if (!event) throw ApiError.notFound('Event not found');
  return event;
}

// Drafts exist only for their owner and admins; everyone else gets 404.
async function findVisible(user, eventId) {
  const event = await findOrThrow(eventId);
  if (event.status === 'draft' && !canManage(event, user)) {
    throw ApiError.notFound('Event not found');
  }
  return event;
}

// ---- Business rules ----

function assertSchedule(schedule) {
  if (schedule.endTime <= schedule.startTime) {
    throw ApiError.badRequest('endTime must be later than startTime', [
      { field: 'endTime', message: 'endTime must be later than startTime' },
    ]);
  }
}

function assertFuture(schedule) {
  if (dates.isPast(startsAt(schedule))) {
    throw ApiError.badRequest('The event must start in the future', [
      { field: 'date', message: 'date and startTime must be in the future' },
    ]);
  }
}

function assertFitsVenue(venue, capacity) {
  if (capacity > venue.maxCapacity) {
    throw ApiError.badRequest(`capacity exceeds the venue maximum of ${venue.maxCapacity}`, [
      { field: 'capacity', message: `capacity must be at most ${venue.maxCapacity}` },
    ]);
  }
}

// No two non-cancelled events may share a venue at overlapping times.
async function assertNoConflict({ venueId, date, startTime, endTime }, excludeId) {
  const filter = { venueId, date, status: { $ne: 'cancelled' } };
  if (excludeId) filter._id = { $ne: excludeId };

  const sameDay = await Event.find(filter).select('title startTime endTime').lean();
  const clash = sameDay.find((other) =>
    dates.timesOverlap(startTime, endTime, other.startTime, other.endTime)
  );
  if (clash) {
    throw ApiError.conflict(
      `The venue is already booked by "${clash.title}" from ${clash.startTime} to ${clash.endTime}`
    );
  }
}

// ---- API operations ----

async function createEvent(user, data) {
  const venue = await venueService.getVenueOrThrow(data.venueId);
  const draft = { ...data, date: dates.parseDateOnly(data.date) };

  assertSchedule(draft);
  assertFuture(draft);
  assertFitsVenue(venue, draft.capacity);
  await assertNoConflict(draft);

  const event = await Event.create({
    ...draft,
    city: venue.city,
    status: 'draft',
    organizerId: user.id,
  });
  return toView(event.toObject());
}

// Who may see which statuses.
function listFilter(user, query) {
  const filter = {};
  if (query.mine) {
    filter.organizerId = user.id;
    if (query.status) filter.status = query.status;
  } else if (user.role === 'admin') {
    filter.status = query.status || 'published';
  } else {
    if (query.status && query.status !== 'published') {
      throw ApiError.forbidden('The status filter is only available to admins or with mine=true');
    }
    filter.status = 'published';
  }

  if (query.q) filter.$text = { $search: query.q };
  if (query.category) filter.category = query.category;
  if (query.city) filter.city = new RegExp(`^${escapeRegex(query.city)}$`, 'i');
  if (query.dateFrom || query.dateTo) {
    filter.date = {};
    if (query.dateFrom) filter.date.$gte = dates.parseDateOnly(query.dateFrom);
    if (query.dateTo) filter.date.$lte = dates.parseDateOnly(query.dateTo);
  }
  return filter;
}

async function listEvents(user, query) {
  const filter = listFilter(user, query);
  const page = getPagination(query);
  const [events, total] = await Promise.all([
    Event.find(filter).sort(SORTS[query.sort]).skip(page.skip).limit(page.limit).lean(),
    Event.countDocuments(filter),
  ]);
  return { items: events.map((e) => toView(e)), pagination: buildMeta(page, total) };
}

async function getEventDetails(user, eventId) {
  const event = await findVisible(user, eventId);
  const venue = await venueService.findVenue(event.venueId);
  return toView(event, { venue });
}

async function updateEvent(user, eventId, changes) {
  const event = await getManagedEvent(user, eventId);
  if (!OPEN_STATUSES.includes(event.status)) {
    throw ApiError.conflict(`A ${event.status} event cannot be changed`);
  }

  const next = {
    date: changes.date ? dates.parseDateOnly(changes.date) : dates.parseDateOnly(event.date),
    startTime: changes.startTime ?? event.startTime,
    endTime: changes.endTime ?? event.endTime,
    venueId: changes.venueId ?? String(event.venueId),
    capacity: changes.capacity ?? event.capacity,
  };

  const timeChanged =
    dates.formatDateOnly(next.date) !== event.date ||
    next.startTime !== event.startTime ||
    next.endTime !== event.endTime;
  const venueChanged = next.venueId !== String(event.venueId);
  const capacityChanged = next.capacity !== event.capacity;

  if (timeChanged) {
    assertSchedule(next);
    assertFuture(next);
  }

  let venue;
  if (venueChanged || capacityChanged) {
    venue = await venueService.getVenueOrThrow(next.venueId);
    assertFitsVenue(venue, next.capacity);
  }
  if (capacityChanged) {
    const seated = await registrations().countConfirmed(eventId);
    const taken = Math.max(seated, event.confirmedCount);
    if (next.capacity < taken) {
      throw ApiError.conflict(`capacity cannot be lower than the ${taken} confirmed seats`);
    }
  }
  if (timeChanged || venueChanged) await assertNoConflict(next, eventId);

  const update = { ...changes };
  if (changes.date) update.date = next.date;
  if (venueChanged) update.city = venue.city;
  // A new time needs a new reminder.
  if (timeChanged) update.reminderSentAt = null;

  // The filter re-checks status and seats in the same atomic step as the write.
  const updated = await Event.findOneAndUpdate(
    { _id: eventId, status: { $in: OPEN_STATUSES }, confirmedCount: { $lte: next.capacity } },
    update,
    { new: true, runValidators: true }
  ).lean();
  if (!updated) throw ApiError.conflict('The event changed while updating, please try again');

  if (next.capacity > event.capacity) await registrations().promoteWaitlist(eventId);

  if ((timeChanged || venueChanged) && (await registrations().registrationsExist(eventId, true))) {
    const changed = [];
    if (timeChanged) changed.push('date or time');
    if (venueChanged) changed.push('venue');
    await notifications().eventUpdated({ eventId, changes: changed });
  }

  return toView(await findOrThrow(eventId));
}

async function publishEvent(user, eventId) {
  const event = await getManagedEvent(user, eventId);
  if (event.status !== 'draft') throw ApiError.conflict('Only draft events can be published');
  if (dates.isPast(startsAt(event))) {
    throw ApiError.conflict('An event that has already started cannot be published');
  }

  const published = await Event.findOneAndUpdate(
    { _id: eventId, status: 'draft' },
    { status: 'published' },
    { new: true }
  ).lean();
  if (!published) throw ApiError.conflict('Only draft events can be published');

  await metricsService.record('EventPublished');
  return toView(published);
}

async function cancelEvent(user, eventId, reason) {
  const event = await getManagedEvent(user, eventId);
  if (!OPEN_STATUSES.includes(event.status)) {
    throw ApiError.conflict(`A ${event.status} event cannot be cancelled`);
  }

  // Flip the status first so that no new seat can be reserved from here on.
  const cancelled = await Event.findOneAndUpdate(
    { _id: eventId, status: { $in: OPEN_STATUSES } },
    { status: 'cancelled' },
    { new: true }
  ).lean();
  if (!cancelled) throw ApiError.conflict('The event can no longer be cancelled');

  const userIds = await registrations().cancelAllForEvent(eventId);
  await Event.updateOne({ _id: eventId }, { confirmedCount: 0 });
  await notifications().eventCancelled({ eventId, userIds, reason });

  return toView(await findOrThrow(eventId));
}

async function deleteEvent(user, eventId) {
  const event = await getManagedEvent(user, eventId);
  if (event.status !== 'draft' && (await registrations().registrationsExist(eventId))) {
    throw ApiError.conflict('An event with registrations cannot be deleted; cancel it instead');
  }
  await Event.deleteOne({ _id: eventId });
}

async function uploadBanner(user, eventId, file) {
  await getManagedEvent(user, eventId);
  const bannerKey = await storageService.uploadBanner(eventId, file);
  await Event.updateOne({ _id: eventId }, { bannerKey });
  return { bannerKey, bannerUrl: storageService.getBannerUrl(bannerKey) };
}

async function forecastFor(event) {
  const date = dates.formatDateOnly(event.date);
  if (!dates.isWithinDays(date, MAX_FORECAST_OFFSET_DAYS, today())) {
    throw ApiError.badRequest(
      `A forecast is only available from today up to ${MAX_FORECAST_OFFSET_DAYS} days ahead`
    );
  }
  const venue = await venueService.findVenue(event.venueId);
  if (!venue || venue.latitude === null || venue.longitude === null) {
    throw ApiError.unprocessable('The venue has no coordinates, so no forecast is available');
  }
  return weatherService.getForecast(venue.latitude, venue.longitude, date);
}

async function getWeather(user, eventId) {
  return forecastFor(await findVisible(user, eventId));
}

// ---- Used by other components ----

// The event with its venue, for emails and checks. 404 when missing.
async function getEvent(eventId) {
  const event = await findOrThrow(eventId);
  const venue = await venueService.findVenue(event.venueId);
  return toView(event, { venue });
}

// 404 when missing, 403 when the user is neither the owner nor an admin.
async function getManagedEvent(user, eventId) {
  const event = await findOrThrow(eventId);
  if (!canManage(event, user)) {
    throw ApiError.forbidden('Only the event owner or an admin can do this');
  }
  return toView(event);
}

async function getPublishedEventOrThrow(eventId) {
  const event = await findOrThrow(eventId);
  if (event.status !== 'published') throw ApiError.conflict('This event is not open');
  return toView(event);
}

// Race-safe: the capacity check and the increment are one atomic database operation.
async function reserveSeat(eventId) {
  const reserved = await Event.findOneAndUpdate(
    { _id: eventId, status: 'published', $expr: { $lt: ['$confirmedCount', '$capacity'] } },
    { $inc: { confirmedCount: 1 } },
    { new: true }
  ).lean();
  return Boolean(reserved);
}

async function releaseSeat(eventId) {
  await Event.updateOne(
    { _id: eventId, confirmedCount: { $gt: 0 } },
    { $inc: { confirmedCount: -1 } }
  );
}

// Map of id -> short event description including the venue name.
async function getEventSummaries(eventIds) {
  const events = await Event.find({ _id: { $in: eventIds } }).lean();
  const venues = await venueService.getVenuesByIds(events.map((e) => e.venueId));

  return new Map(
    events.map((e) => {
      const venue = venues.get(String(e.venueId));
      return [
        String(e._id),
        {
          _id: e._id,
          title: e.title,
          date: dates.formatDateOnly(e.date),
          startTime: e.startTime,
          endTime: e.endTime,
          status: e.status,
          venue: venue ? { _id: venue._id, name: venue.name, city: venue.city } : null,
        },
      ];
    })
  );
}

const getForecast = async (eventId) => forecastFor(await findOrThrow(eventId));

// Published, not yet reminded, starting within the next 24 hours.
async function findEventsDueForReminder(now = new Date()) {
  const limit = new Date(now.getTime() + REMINDER_WINDOW_HOURS * 60 * 60 * 1000);
  const day = today(now);
  // Narrow by calendar day in the database, then compare exact start times.
  const candidates = await Event.find({
    status: 'published',
    reminderSentAt: null,
    date: {
      $gte: dates.parseDateOnly(day),
      $lte: dates.parseDateOnly(dates.addDays(day, 2)),
    },
  }).lean();

  const due = candidates.filter((e) => startsAt(e) > now && startsAt(e) <= limit);
  return Promise.all(due.map((e) => getEvent(e._id)));
}

// Atomically marks the reminder as sent; false when another run got there first.
async function claimReminder(eventId, now = new Date()) {
  const result = await Event.updateOne(
    { _id: eventId, reminderSentAt: null },
    { reminderSentAt: now }
  );
  return result.modifiedCount === 1;
}

async function releaseReminder(eventId) {
  await Event.updateOne({ _id: eventId }, { reminderSentAt: null });
}

// Published events whose end time has passed become "completed".
async function markCompletedEvents(now = new Date()) {
  const candidates = await Event.find({
    status: 'published',
    date: { $lte: dates.parseDateOnly(today(now)) },
  }).lean();
  const finished = candidates.filter((e) => hasEnded(e, now)).map((e) => e._id);
  if (finished.length === 0) return 0;

  const result = await Event.updateMany(
    { _id: { $in: finished }, status: 'published' },
    { status: 'completed' }
  );
  return result.modifiedCount;
}

async function countByStatus() {
  const rows = await Event.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
  const counts = Object.fromEntries(Event.STATUSES.map((status) => [status, 0]));
  rows.forEach((row) => {
    counts[row._id] = row.count;
  });
  return counts;
}

// ---- Used by venueService ----

async function findUpcomingAtVenue(venueId) {
  const events = await Event.find({
    venueId,
    status: { $in: OPEN_STATUSES },
    date: { $gte: dates.parseDateOnly(today()) },
  }).lean();
  return events.filter((e) => !hasEnded(e));
}

async function getLargestUpcomingCapacity(venueId) {
  const upcoming = await findUpcomingAtVenue(venueId);
  return Math.max(0, ...upcoming.map((e) => e.capacity));
}

const hasUpcomingEventsAtVenue = async (venueId) =>
  (await findUpcomingAtVenue(venueId)).length > 0;

async function syncVenueCity(venueId, city) {
  await Event.updateMany({ venueId }, { city });
}

module.exports = {
  // API operations
  createEvent,
  listEvents,
  getEventDetails,
  updateEvent,
  publishEvent,
  cancelEvent,
  deleteEvent,
  uploadBanner,
  getWeather,
  // Cross-component
  getEvent,
  getManagedEvent,
  getPublishedEventOrThrow,
  hasEnded,
  reserveSeat,
  releaseSeat,
  getEventSummaries,
  getForecast,
  findEventsDueForReminder,
  claimReminder,
  releaseReminder,
  markCompletedEvents,
  countByStatus,
  // Venue rules
  getLargestUpcomingCapacity,
  hasUpcomingEventsAtVenue,
  syncVenueCity,
};
