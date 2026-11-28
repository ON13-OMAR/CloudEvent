// Registration & Ticketing component: seats, waitlist, tickets and check-in.
const Registration = require('../models/Registration');
const eventService = require('./eventService');
const userService = require('./userService');
const queueService = require('./queueService');
const metricsService = require('./metricsService');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const { todayString } = require('../utils/dateTime');
const { generateTicketCode } = require('../utils/ticketCode');
const { getPagination, buildMeta } = require('../utils/pagination');

const ACTIVE = ['confirmed', 'waiting', 'checked-in'];
const SEATED = ['confirmed', 'checked-in'];
const FIFO = { registeredAt: 1, _id: 1 };
const ALREADY_REGISTERED = 'You are already registered for this event';

// ---- Waitlist helpers ----

// Runs waitlist changes for one event one after another (within this server process).
// Seats themselves are protected by the atomic update in eventService.reserveSeat.
const locks = new Map();

function withEventLock(eventId, task) {
  const key = String(eventId);
  const run = (locks.get(key) || Promise.resolve()).then(task);
  const tail = run
    .catch(() => {})
    .finally(() => {
      if (locks.get(key) === tail) locks.delete(key);
    });
  locks.set(key, tail);
  return run;
}

// Gives waiting registrations the positions 1, 2, 3... in the order they joined.
async function renumberWaitlist(eventId) {
  const waiting = await Registration.find({ eventId, status: 'waiting' })
    .sort(FIFO)
    .select('waitlistPosition')
    .lean();

  const updates = waiting
    .map((reg, index) => ({ reg, position: index + 1 }))
    .filter(({ reg, position }) => reg.waitlistPosition !== position)
    .map(({ reg, position }) => ({
      updateOne: {
        filter: { _id: reg._id, status: 'waiting' },
        update: { waitlistPosition: position },
      },
    }));
  if (updates.length) await Registration.bulkWrite(updates);
}

const notify = (type, reg) =>
  queueService.publish(type, {
    eventId: String(reg.eventId),
    userId: String(reg.userId),
    ticketCode: reg.ticketCode,
    waitlistPosition: reg.waitlistPosition,
  });

// Fills free seats from the front of the waitlist. Returns how many were promoted.
async function promoteWaitlist(eventId) {
  const event = await eventService.getEvent(eventId);
  const open = event.status === 'published' && !eventService.hasEnded(event);

  const promoted = await withEventLock(eventId, async () => {
    const moved = [];
    while (open) {
      const next = await Registration.findOne({ eventId, status: 'waiting' }).sort(FIFO).lean();
      if (!next || !(await eventService.reserveSeat(eventId))) break;

      const updated = await Registration.findOneAndUpdate(
        { _id: next._id, status: 'waiting' },
        { status: 'confirmed', ticketCode: generateTicketCode(), waitlistPosition: null },
        { new: true }
      ).lean();
      // The person cancelled in the meantime: give the seat back and try the next one.
      if (updated) moved.push(updated);
      else await eventService.releaseSeat(eventId);
    }
    await renumberWaitlist(eventId);
    return moved;
  });

  for (const reg of promoted) {
    await notify('promoted', reg);
  }
  return promoted.length;
}

// ---- Registering ----

// Creates the registration, or revives the user's cancelled one (unique index).
async function saveRegistration(existing, base, fields) {
  const fresh = { ...fields, registeredAt: new Date() };

  if (!existing) {
    try {
      return await Registration.create({ ...base, ...fresh });
    } catch (err) {
      if (err.code === 11000) throw ApiError.conflict(ALREADY_REGISTERED);
      throw err;
    }
  }

  const update = { $set: { ...fresh, checkedInAt: null, cancelledAt: null } };
  if (!fields.ticketCode) update.$unset = { ticketCode: 1 };
  const revived = await Registration.findOneAndUpdate(
    { _id: existing._id, status: 'cancelled' },
    update,
    { new: true }
  );
  if (!revived) throw ApiError.conflict(ALREADY_REGISTERED);
  return revived;
}

async function register(user, eventId) {
  const event = await eventService.getPublishedEventOrThrow(eventId);
  if (eventService.hasEnded(event)) throw ApiError.conflict('This event is already over');

  const base = { eventId, userId: user.id };
  const existing = await Registration.findOne(base).lean();
  if (existing && existing.status !== 'cancelled') throw ApiError.conflict(ALREADY_REGISTERED);

  // Nobody may jump the queue: if people are waiting, join the back of the line.
  const queueExists = await Registration.exists({ eventId, status: 'waiting' });
  const gotSeat = !queueExists && (await eventService.reserveSeat(eventId));

  let registration;
  if (gotSeat) {
    try {
      registration = await saveRegistration(existing, base, {
        status: 'confirmed',
        ticketCode: generateTicketCode(),
        waitlistPosition: null,
      });
    } catch (err) {
      // Never leak a seat when the registration could not be stored.
      await eventService.releaseSeat(eventId);
      await promoteWaitlist(eventId);
      throw err;
    }
    await notify('confirmation', registration);
    await metricsService.record('RegistrationConfirmed');
  } else {
    // The event may have been cancelled while we were trying.
    await eventService.getPublishedEventOrThrow(eventId);

    registration = await withEventLock(eventId, async () => {
      const ahead = await Registration.countDocuments({ eventId, status: 'waiting' });
      const saved = await saveRegistration(existing, base, {
        status: 'waiting',
        waitlistPosition: ahead + 1,
      });
      await renumberWaitlist(eventId);
      return Registration.findById(saved._id);
    });
    await notify('waitlist', registration);
    await metricsService.record('RegistrationWaitlisted');
    // A seat may have been freed while we were queueing.
    await promoteWaitlist(eventId);
  }

  return Registration.findById(registration._id).lean();
}

// ---- Cancel and check-in ----

async function findOrThrow(registrationId) {
  const registration = await Registration.findById(registrationId).lean();
  if (!registration) throw ApiError.notFound('Registration not found');
  return registration;
}

async function cancelRegistration(user, registrationId) {
  const registration = await findOrThrow(registrationId);
  if (user.role !== 'admin' && String(registration.userId) !== user.id) {
    throw ApiError.forbidden('You can only cancel your own registration');
  }

  // Returns the document as it was before, which tells us whether a seat was freed.
  const before = await Registration.findOneAndUpdate(
    { _id: registrationId, status: { $in: ['confirmed', 'waiting'] } },
    { status: 'cancelled', cancelledAt: new Date(), waitlistPosition: null },
    { new: false }
  ).lean();
  if (!before) {
    const { status } = await findOrThrow(registrationId);
    throw ApiError.conflict(`A ${status} registration cannot be cancelled`);
  }

  await notify('cancellation', before);

  if (before.status === 'confirmed') {
    await eventService.releaseSeat(before.eventId);
    await promoteWaitlist(before.eventId);
  } else {
    await withEventLock(before.eventId, () => renumberWaitlist(before.eventId));
  }

  return findOrThrow(registrationId);
}

async function checkIn(user, registrationId) {
  const registration = await findOrThrow(registrationId);
  const event = await eventService.getManagedEvent(user, registration.eventId);

  if (registration.status !== 'confirmed') {
    throw ApiError.conflict(`A ${registration.status} registration cannot be checked in`);
  }
  if (!env.allowCheckinAnyDay && todayString(env.timeZone) !== event.date) {
    throw ApiError.conflict(`Check-in is only possible on the event date (${event.date})`);
  }

  const updated = await Registration.findOneAndUpdate(
    { _id: registrationId, status: 'confirmed' },
    { status: 'checked-in', checkedInAt: new Date() },
    { new: true }
  ).lean();
  if (!updated) throw ApiError.conflict('The registration changed, please try again');
  return updated;
}

// ---- Queries ----

// Adds { user: { name, email } } to each registration.
async function attachUsers(items) {
  const users = await userService.getUsersByIds(items.map((r) => r.userId));
  return items.map((r) => ({ ...r, user: users.get(String(r.userId)) || null }));
}

async function findPage(filter, query, sort) {
  const page = getPagination(query);
  const [items, total] = await Promise.all([
    Registration.find(filter).sort(sort).skip(page.skip).limit(page.limit).lean(),
    Registration.countDocuments(filter),
  ]);
  return { items, pagination: buildMeta(page, total) };
}

async function listMine(user, query) {
  const filter = { userId: user.id };
  if (query.status) filter.status = query.status;

  const { items, pagination } = await findPage(filter, query, { registeredAt: -1, _id: -1 });
  const events = await eventService.getEventSummaries(items.map((r) => r.eventId));
  return {
    items: items.map((r) => ({ ...r, event: events.get(String(r.eventId)) || null })),
    pagination,
  };
}

async function listForEvent(user, eventId, query) {
  await eventService.getManagedEvent(user, eventId);

  const filter = { eventId };
  if (query.status) filter.status = query.status;
  if (query.q) filter.userId = { $in: await userService.findIdsByNameOrEmail(query.q) };

  const { items, pagination } = await findPage(filter, query, FIFO);
  return { items: await attachUsers(items), pagination };
}

async function getWaitlist(user, eventId) {
  await eventService.getManagedEvent(user, eventId);
  const items = await Registration.find({ eventId, status: 'waiting' })
    .sort({ waitlistPosition: 1, ...FIFO })
    .lean();
  return attachUsers(items);
}

async function getByTicket(user, ticketCode) {
  const registration = await Registration.findOne({ ticketCode }).lean();
  if (!registration) throw ApiError.notFound('Ticket not found');

  const event = await eventService.getManagedEvent(user, registration.eventId);
  const [withUser] = await attachUsers([registration]);
  return { ...withUser, event: { _id: event._id, title: event.title, date: event.date } };
}

// ---- Used by other components ----

// Cancels everything still active and returns the affected user ids.
async function cancelAllForEvent(eventId) {
  return withEventLock(eventId, async () => {
    const active = await Registration.find({ eventId, status: { $in: ACTIVE } })
      .select('userId')
      .lean();
    await Registration.updateMany(
      { _id: { $in: active.map((r) => r._id) } },
      { status: 'cancelled', cancelledAt: new Date(), waitlistPosition: null }
    );
    return active.map((r) => String(r.userId));
  });
}

// Seats taken (confirmed and already checked in).
const countConfirmed = (eventId) =>
  Registration.countDocuments({ eventId, status: { $in: SEATED } });

async function registrationsExist(eventId, activeOnly = false) {
  const filter = activeOnly ? { eventId, status: { $in: ACTIVE } } : { eventId };
  return Boolean(await Registration.exists(filter));
}

// People to email: [{ userId, name, email, ticketCode }]
async function getRecipients(eventId, statuses = SEATED) {
  const items = await Registration.find({ eventId, status: { $in: statuses } })
    .sort(FIFO)
    .lean();
  const withUsers = await attachUsers(items);
  return withUsers
    .filter((r) => r.user)
    .map((r) => ({
      userId: String(r.userId),
      name: r.user.name,
      email: r.user.email,
      ticketCode: r.ticketCode,
    }));
}

// Counts per status for one event or (without eventId) for the whole system.
async function countByStatus(eventId) {
  const query = Registration.find(eventId ? { eventId } : {});
  const pipeline = [
    // cast() turns the string id into an ObjectId, which aggregate() does not do itself.
    { $match: query.cast(Registration) },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ];
  const rows = await Registration.aggregate(pipeline);
  const counts = Object.fromEntries(Registration.STATUSES.map((status) => [status, 0]));
  rows.forEach((row) => {
    counts[row._id] = row.count;
  });
  return counts;
}

// Events with the most non-cancelled registrations.
async function topEvents(limit) {
  const rows = await Registration.aggregate([
    { $match: { status: { $in: ACTIVE } } },
    { $group: { _id: '$eventId', registrations: { $sum: 1 } } },
    { $sort: { registrations: -1, _id: 1 } },
    { $limit: limit },
  ]);
  return rows.map((r) => ({ eventId: String(r._id), registrations: r.registrations }));
}

// Map of "YYYY-MM-DD" -> registrations made that day, from the given instant on.
async function countByDay(since) {
  const rows = await Registration.aggregate([
    { $match: { registeredAt: { $gte: since } } },
    {
      $group: {
        _id: {
          $dateToString: { format: '%Y-%m-%d', date: '$registeredAt', timezone: env.timeZone },
        },
        count: { $sum: 1 },
      },
    },
  ]);
  return new Map(rows.map((r) => [r._id, r.count]));
}

// Every registration of an event with attendee details, for the CSV export.
async function listForExport(eventId) {
  const items = await Registration.find({ eventId }).sort(FIFO).lean();
  return attachUsers(items);
}

module.exports = {
  // API operations
  register,
  cancelRegistration,
  checkIn,
  listMine,
  listForEvent,
  getWaitlist,
  getByTicket,
  // Cross-component
  promoteWaitlist,
  cancelAllForEvent,
  countConfirmed,
  registrationsExist,
  getRecipients,
  countByStatus,
  topEvents,
  countByDay,
  listForExport,
};
