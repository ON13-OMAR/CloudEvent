// "npm run seed": demo data. Safe to run again: users and venues are updated in place,
// and the six demo events (with their registrations and feedback) are reset.
// Makes no external HTTP calls (venue coordinates are hard-coded).
const env = require('../config/env');
const { connectDb, disconnectDb } = require('../config/db');
const User = require('../models/User');
const Venue = require('../models/Venue');
const Event = require('../models/Event');
const Registration = require('../models/Registration');
const Feedback = require('../models/Feedback');
const Notification = require('../models/Notification');
const { hashPassword } = require('../services/authService');
const dates = require('../utils/dateTime');

const ORGANIZERS = [
  { name: 'Olivia Organizer', email: 'organizer1@cloudevents.test' },
  { name: 'Omar Organizer', email: 'organizer2@cloudevents.test' },
];

const ATTENDEES = ['Aya', 'Bilal', 'Carla', 'Dina', 'Eslam'].map((first, i) => ({
  name: `${first} Attendee`,
  email: `attendee${i + 1}@cloudevents.test`,
}));

const VENUES = [
  {
    name: 'Main Campus Auditorium',
    address: '26 July Corridor, Sheikh Zayed',
    city: 'Giza',
    latitude: 30.0444,
    longitude: 30.9757,
    maxCapacity: 300,
  },
  {
    name: 'Downtown Innovation Lab',
    address: '15 Tahrir Street, Downtown',
    city: 'Cairo',
    latitude: 30.0459,
    longitude: 31.2243,
    maxCapacity: 60,
  },
  {
    name: 'Seaside Sports Hall',
    address: '40 Corniche Road, Stanley',
    city: 'Alexandria',
    latitude: 31.2357,
    longitude: 29.9486,
    maxCapacity: 500,
  },
];

// An event starting about 20 hours from now, so the reminder job has something to send.
function startingSoon(now) {
  const wallClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: env.timeZone,
    hour: '2-digit',
    hourCycle: 'h23',
  });
  const target = new Date(now.getTime() + 20 * 60 * 60 * 1000);
  const hour = Math.min(Number(wallClock.format(target)), 21);
  const pad = (n) => String(n).padStart(2, '0');
  return {
    date: dates.todayString(env.timeZone, target),
    startTime: `${pad(hour)}:00`,
    endTime: `${pad(hour + 2)}:00`,
  };
}

// venue and organizer are indexes into the lists above; days is relative to today.
// confirmed / waiting / attended list attendee indexes.
function demoEvents(now) {
  const day = (offset) => dates.addDays(dates.todayString(env.timeZone, now), offset);
  return [
    {
      title: 'Hands-on Docker Workshop',
      description: 'Containers from zero to a running service. Only two seats: try the waitlist.',
      category: 'workshop',
      date: day(3),
      startTime: '10:00',
      endTime: '13:00',
      venue: 1,
      organizer: 0,
      capacity: 2,
      status: 'published',
      confirmed: [0, 1],
      waiting: [2, 3],
    },
    {
      title: 'AI in Education Seminar',
      description: 'Talks and discussion about artificial intelligence in teaching.',
      category: 'academic',
      date: day(7),
      startTime: '12:00',
      endTime: '15:00',
      venue: 0,
      organizer: 0,
      capacity: 100,
      status: 'published',
      confirmed: [0, 2, 4],
    },
    {
      title: 'Photography Walk',
      description: 'A guided photo walk. Starts soon, so it receives a reminder email.',
      category: 'other',
      ...startingSoon(now),
      venue: 1,
      organizer: 1,
      capacity: 20,
      status: 'published',
      confirmed: [1, 3],
    },
    {
      title: 'Campus Football Tournament',
      description: 'Five-a-side tournament. Still a draft.',
      category: 'sports',
      date: day(14),
      startTime: '09:00',
      endTime: '17:00',
      venue: 2,
      organizer: 1,
      capacity: 120,
      status: 'draft',
    },
    {
      title: 'Welcome Social Night',
      description: 'An evening to meet new people.',
      category: 'social',
      date: day(10),
      startTime: '18:00',
      endTime: '21:00',
      venue: 0,
      organizer: 1,
      capacity: 150,
      status: 'cancelled',
      cancelled: [0, 4],
    },
    {
      title: 'Career Fair',
      description: 'Meet employers and bring your CV.',
      category: 'career',
      date: day(-7),
      startTime: '10:00',
      endTime: '16:00',
      venue: 0,
      organizer: 0,
      capacity: 200,
      status: 'completed',
      attended: [0, 1, 2],
      confirmed: [3],
    },
  ];
}

async function upsertUser(profile, role, password) {
  return User.findOneAndUpdate(
    { email: profile.email.toLowerCase() },
    { name: profile.name, role, isActive: true, passwordHash: await hashPassword(password) },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
  );
}

async function resetRegistrations(event, plan, attendees, now) {
  await Promise.all([
    Registration.deleteMany({ eventId: event._id }),
    Feedback.deleteMany({ eventId: event._id }),
    Notification.deleteMany({ eventId: event._id }),
  ]);

  const rows = [
    ...(plan.attended || []).map((i) => ({ i, status: 'checked-in' })),
    ...(plan.confirmed || []).map((i) => ({ i, status: 'confirmed' })),
    ...(plan.waiting || []).map((i, n) => ({ i, status: 'waiting', waitlistPosition: n + 1 })),
    ...(plan.cancelled || []).map((i) => ({ i, status: 'cancelled' })),
  ];

  for (const [order, { i, status, waitlistPosition }] of rows.entries()) {
    const hasTicket = status === 'confirmed' || status === 'checked-in';
    const registration = await Registration.create({
      eventId: event._id,
      userId: attendees[i]._id,
      status,
      waitlistPosition,
      // Stable codes such as CE-DEMO0101 make the demo repeatable.
      ticketCode: hasTicket
        ? `CE-DEMO${String(plan.number).padStart(2, '0')}${String(order + 1).padStart(2, '0')}`
        : undefined,
      // Spread over the last days (for the statistics chart) while keeping queue order.
      registeredAt: new Date(now.getTime() - (rows.length - order) * 20 * 60 * 60 * 1000),
      checkedInAt: status === 'checked-in' ? event.date : null,
      cancelledAt: status === 'cancelled' ? now : null,
    });

    if (status === 'checked-in') {
      await Feedback.create({
        eventId: event._id,
        userId: attendees[i]._id,
        registrationId: registration._id,
        rating: 5 - (order % 3),
        comment: 'Well organised, thank you.',
      });
    }
  }
}

async function seed(now = new Date()) {
  const { adminEmail, adminPassword, demoPassword } = env.seed;
  if (!adminEmail || !adminPassword) {
    throw new Error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in backend/.env');
  }

  const admin = await upsertUser({ name: 'System Admin', email: adminEmail }, 'admin', adminPassword);
  const organizers = [];
  for (const profile of ORGANIZERS) {
    organizers.push(await upsertUser(profile, 'organizer', demoPassword));
  }
  const attendees = [];
  for (const profile of ATTENDEES) {
    attendees.push(await upsertUser(profile, 'attendee', demoPassword));
  }

  const venues = [];
  for (const venue of VENUES) {
    venues.push(
      await Venue.findOneAndUpdate(
        { name: venue.name, address: venue.address },
        { ...venue, createdBy: organizers[0]._id },
        { upsert: true, new: true, runValidators: true }
      )
    );
  }

  const plans = demoEvents(now);
  for (const [index, plan] of plans.entries()) {
    const { venue, organizer, confirmed, waiting, cancelled, attended, ...fields } = plan;
    const organizerId = organizers[organizer]._id;
    const event = await Event.findOneAndUpdate(
      { title: fields.title, organizerId },
      {
        ...fields,
        date: dates.parseDateOnly(fields.date),
        organizerId,
        venueId: venues[venue]._id,
        city: venues[venue].city,
        confirmedCount: (confirmed?.length || 0) + (attended?.length || 0),
        reminderSentAt: null,
      },
      { upsert: true, new: true, runValidators: true }
    );
    await resetRegistrations(event, { ...plan, number: index + 1 }, attendees, now);
  }

  return { admin, organizers, attendees, venues: venues.length, events: plans.length };
}

async function main() {
  if (env.nodeEnv === 'production') {
    throw new Error('The seed script creates demo accounts and refuses to run in production');
  }
  await connectDb();
  await Promise.all([User, Venue, Event, Registration, Feedback].map((model) => model.init()));
  const result = await seed();
  await disconnectDb();

  const line = (role, user, password) => `  ${role.padEnd(10)} ${user.email.padEnd(32)} ${password}`;
  console.log(`\nSeeded ${result.venues} venues and ${result.events} events.\n\nDemo logins:`);
  console.log(line('admin', result.admin, env.seed.adminPassword));
  result.organizers.forEach((u) => console.log(line('organizer', u, env.seed.demoPassword)));
  result.attendees.forEach((u) => console.log(line('attendee', u, env.seed.demoPassword)));
}

if (require.main === module) {
  main().catch(async (err) => {
    console.error(`Seed failed: ${err.message}`);
    await disconnectDb();
    process.exit(1);
  });
}

module.exports = { seed };
