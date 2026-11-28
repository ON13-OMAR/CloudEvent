// Shared test setup. Every test file requires this FIRST.
// It provides an in-memory MongoDB, fakes for all external services and small helpers.
const fs = require('fs');
const os = require('os');
const path = require('path');

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGO_URI: 'mongodb://127.0.0.1:27017/replaced-by-memory-server',
  JWT_SECRET: 'jest-only-secret-value-123456',
  JWT_EXPIRES_IN: '1h',
  APP_TIMEZONE: 'UTC',
  QUEUE_MODE: 'direct',
  EMAIL_TRANSPORT: 'console',
  ALLOW_CHECKIN_ANY_DAY: 'false',
  ENABLE_CLOUDWATCH_METRICS: 'false',
  AWS_REGION: 'us-east-1',
});
delete process.env.AWS_ENDPOINT_URL;
delete process.env.AWS_LAMBDA_FUNCTION_NAME;

const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const request = require('supertest');
const axios = require('axios');

const env = require('../config/env');
const aws = require('../config/aws');
const { createApp } = require('../app');
const { signToken, hashPassword } = require('../services/authService');
const User = require('../models/User');
const Venue = require('../models/Venue');
const Event = require('../models/Event');
const Registration = require('../models/Registration');
const Feedback = require('../models/Feedback');
const Notification = require('../models/Notification');
const { addDays, todayString, parseDateOnly } = require('../utils/dateTime');

const OBSERVATIONS = path.join(os.tmpdir(), 'cloudevents-test-observations.jsonl');
const PASSWORD = 'Passw0rd123';
const MISSING_ID = '000000000000000000000000';

const app = createApp();
const originalEnv = { ...env };
const options = { clearBetweenTests: true };
let mongod;
let passwordHash;
let calls = [];
let sequence = 0;

// ---- Fakes for external services ----

const fakeCoordinates = [{ lat: '30.0444', lon: '31.2357' }];
const fakeForecast = {
  daily: {
    temperature_2m_max: [28.4],
    temperature_2m_min: [18.1],
    precipitation_probability_max: [10],
    weather_code: [1],
  },
};

const mocks = {};

function installMocks() {
  mocks.axios = jest.spyOn(axios, 'get').mockImplementation(async (url) => {
    if (url.endsWith('/search')) return { data: fakeCoordinates };
    if (url.endsWith('/v1/forecast')) return { data: fakeForecast };
    throw new Error(`Unexpected external request: ${url}`);
  });
  mocks.s3 = jest.spyOn(aws.s3, 'send').mockResolvedValue({});
  mocks.ses = jest.spyOn(aws.ses, 'send').mockResolvedValue({ MessageId: 'test' });
  mocks.sqs = jest.spyOn(aws.sqs, 'send').mockResolvedValue({ MessageId: 'test' });
  mocks.cloudwatch = jest.spyOn(aws.cloudwatch, 'send').mockResolvedValue({});
}

// ---- Lifecycle ----

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('cloudevents-test'));
  // Build the unique and text indexes before any test relies on them.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  passwordHash = await hashPassword(PASSWORD);
}, 180000);

beforeEach(() => {
  calls = [];
  installMocks();
});

afterEach(async () => {
  // Remember which requests the test made; tests/reporter.js turns this into the log.
  const test = expect.getState().currentTestName;
  fs.appendFileSync(OBSERVATIONS, `${JSON.stringify({ test, calls })}\n`);

  jest.restoreAllMocks();
  Object.assign(env, originalEnv);
  if (options.clearBetweenTests) await clearDatabase();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

async function clearDatabase() {
  await Promise.all(Object.values(mongoose.models).map((model) => model.deleteMany({})));
}

// ---- Helpers ----

// test names: "<ID> | <scenario> | <expected result>"
function suite(prefix) {
  let count = 0;
  const testCase = (scenario, expected, fn) => {
    count += 1;
    const id = `${prefix}-${String(count).padStart(2, '0')}`;
    test(`${id} | ${scenario} | ${expected}`, fn);
  };
  // rows: [scenario, expected, ...arguments]
  testCase.each = (rows, fn) =>
    rows.forEach(([scenario, expected, ...args]) =>
      testCase(scenario, expected, () => fn(...args))
    );
  return testCase;
}

// supertest request that records the status it received.
function api(method, url, user, target = app) {
  const req = request(target)[method](url);
  if (user) req.set('Authorization', `Bearer ${user.token || user}`);
  req.on('response', (res) => calls.push(`${res.status} ${method.toUpperCase()} ${url}`));
  return req;
}

const next = () => {
  sequence += 1;
  return sequence;
};

async function createUser(role = 'attendee', overrides = {}) {
  const n = next();
  const user = await User.create({
    name: `Test ${role} ${n}`,
    email: `${role}${n}@example.test`,
    role,
    passwordHash,
    ...overrides,
  });
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role,
    token: signToken(user),
  };
}

const createUsers = (count, role = 'attendee') =>
  Promise.all(Array.from({ length: count }, () => createUser(role)));

// Calendar day relative to today, e.g. day(3).
const day = (offset) => addDays(todayString('UTC'), offset);

async function createVenue(overrides = {}) {
  const n = next();
  return Venue.create({
    name: `Hall ${n}`,
    address: `${n} Test Street`,
    city: 'Cairo',
    latitude: 30.04,
    longitude: 31.23,
    maxCapacity: 100,
    createdBy: new mongoose.Types.ObjectId(),
    ...overrides,
  });
}

// Inserts directly, so tests can also create past, completed or cancelled events.
async function createEvent(organizer, overrides = {}) {
  const venue = overrides.venue || (await createVenue());
  const { date = day(5), venue: ignored, ...rest } = overrides;
  const event = await Event.create({
    title: `Event ${next()}`,
    description: 'A test event',
    category: 'academic',
    date: parseDateOnly(date),
    startTime: '10:00',
    endTime: '12:00',
    venueId: venue._id,
    city: venue.city,
    capacity: 10,
    status: 'published',
    organizerId: organizer.id,
    ...rest,
  });
  event.id_ = String(event._id);
  return event;
}

// Inserts a registration and keeps the event's seat counter consistent.
async function createRegistration(event, user, status = 'confirmed', overrides = {}) {
  const seated = status === 'confirmed' || status === 'checked-in';
  const registration = await Registration.create({
    eventId: event._id,
    userId: user.id,
    status,
    ticketCode: seated ? `CE-TEST${String(next()).padStart(4, '0')}` : undefined,
    ...overrides,
  });
  if (seated) await Event.updateOne({ _id: event._id }, { $inc: { confirmedCount: 1 } });
  return registration;
}

// Registers through the API and returns the created registration.
async function register(event, user) {
  const res = await api('post', '/api/registrations', user).send({ eventId: String(event._id) });
  expect(res.status).toBe(201);
  return res.body.data;
}

// A start time a few hours from now, for the reminder job.
function soon(hours = 5) {
  const target = new Date(Date.now() + hours * 60 * 60 * 1000);
  const hour = String(Math.min(target.getUTCHours(), 22)).padStart(2, '0');
  return {
    date: target.toISOString().slice(0, 10),
    startTime: `${hour}:00`,
    endTime: `${hour}:59`,
  };
}

// Checks the standard error envelope.
function expectError(res, status) {
  expect(res.status).toBe(status);
  expect(res.body.success).toBe(false);
  expect(typeof res.body.message).toBe('string');
  expect(res.body.stack).toBeUndefined();
}

module.exports = {
  app,
  env,
  aws,
  mocks,
  options,
  api,
  suite,
  clearDatabase,
  createUser,
  createUsers,
  createVenue,
  createEvent,
  createRegistration,
  register,
  expectError,
  day,
  soon,
  PASSWORD,
  MISSING_ID,
  models: { User, Venue, Event, Registration, Feedback, Notification },
};
