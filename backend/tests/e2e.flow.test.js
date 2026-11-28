const t = require('./setup');
const fs = require('fs');
const path = require('path');
const eventService = require('../services/eventService');
const { seed } = require('../scripts/seed');
const { loadEnv } = require('../config/env');
const { baseConfig, s3Config } = require('../config/aws');
const dates = require('../utils/dateTime');

const { api, day, expectError, mocks, PASSWORD } = t;
const { User, Venue, Event, Registration, Feedback, Notification } = t.models;
const it = t.suite('E2E');

// These steps build on each other, so the database is kept between them.
describe('Full event lifecycle', () => {
  const state = {};

  beforeAll(() => {
    t.options.clearBetweenTests = false;
  });

  afterAll(async () => {
    t.options.clearBetweenTests = true;
    await t.clearDatabase();
  });

  const signup = async (name, role) => {
    const res = await api('post', '/api/auth/signup').send({
      name,
      email: `${name.toLowerCase()}@flow.test`,
      password: PASSWORD,
      role,
    });
    expect(res.status).toBe(201);
    return { id: res.body.data.user._id, token: res.body.data.token };
  };

  it('Organizer signs up and creates a venue', 'venue saved with geocoded coordinates', async () => {
    state.organizer = await signup('Organizer', 'organizer');
    const res = await api('post', '/api/venues', state.organizer).send({
      name: 'Flow Hall',
      address: '5 Nile Street',
      city: 'Cairo',
      maxCapacity: 50,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.latitude).toBe(30.0444);
    state.venueId = res.body.data._id;
  });

  it('Organizer creates and publishes an event with 2 seats', 'draft then published', async () => {
    const created = await api('post', '/api/events', state.organizer).send({
      title: 'Flow Workshop',
      description: 'End to end',
      category: 'workshop',
      date: day(2),
      startTime: '10:00',
      endTime: '12:00',
      venueId: state.venueId,
      capacity: 2,
    });
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe('draft');
    state.eventId = created.body.data._id;

    const published = await api('patch', `/api/events/${state.eventId}/publish`, state.organizer);
    expect(published.body.data.status).toBe('published');
  });

  it('Three attendees register', '2 confirmed and 1 waiting', async () => {
    state.attendees = [];
    state.registrations = [];
    for (const name of ['Amal', 'Basma', 'Celine']) {
      const attendee = await signup(name, 'attendee');
      state.attendees.push(attendee);
      const res = await api('post', '/api/registrations', attendee).send({
        eventId: state.eventId,
      });
      expect(res.status).toBe(201);
      state.registrations.push(res.body.data);
    }
    expect(state.registrations.map((r) => r.status)).toEqual([
      'confirmed',
      'confirmed',
      'waiting',
    ]);
  });

  it('A confirmed attendee cancels', 'the waiting attendee is promoted', async () => {
    const [first] = state.registrations;
    await api('patch', `/api/registrations/${first._id}/cancel`, state.attendees[0]).expect(200);

    const mine = await api('get', '/api/registrations/me', state.attendees[2]);
    expect(mine.body.data[0]).toMatchObject({ status: 'confirmed', waitlistPosition: null });
    state.registrations[2] = mine.body.data[0];
    expect(await Notification.countDocuments({ type: 'promoted' })).toBe(1);
  });

  it('Organizer checks the attendees in', '200 for both', async () => {
    t.env.allowCheckinAnyDay = true;
    for (const registration of [state.registrations[1], state.registrations[2]]) {
      const res = await api(
        'patch',
        `/api/registrations/${registration._id}/check-in`,
        state.organizer
      );
      expect(res.status).toBe(200);
    }
  });

  it('The event completes', 'status becomes completed after the end time', async () => {
    const afterTheEnd = new Date(`${day(2)}T12:01:00Z`);
    expect(await eventService.markCompletedEvents(afterTheEnd)).toBe(1);
    const res = await api('get', `/api/events/${state.eventId}`, state.organizer);
    expect(res.body.data.status).toBe('completed');
  });

  it('Checked-in attendees send feedback', '201 for them, 403 for the one who cancelled', async () => {
    for (const [index, rating] of [
      [1, 5],
      [2, 4],
    ]) {
      await api('post', '/api/feedback', state.attendees[index])
        .send({ eventId: state.eventId, rating })
        .expect(201);
    }
    const res = await api('post', '/api/feedback', state.attendees[0]).send({
      eventId: state.eventId,
      rating: 1,
    });
    expectError(res, 403);
  });

  it('Organizer reads the report', 'numbers match the flow', async () => {
    const res = await api('get', `/api/reports/event/${state.eventId}`, state.organizer);
    expect(res.body.data).toMatchObject({
      capacity: 2,
      confirmed: 0,
      waiting: 0,
      cancelled: 1,
      checkedIn: 2,
      capacityUsagePercent: 100,
      attendanceRatePercent: 100,
      averageRating: 4.5,
      feedbackCount: 2,
    });
  });

  it('Organizer exports the CSV', '3 rows and a copy in S3', async () => {
    const res = await api('get', `/api/reports/event/${state.eventId}/csv`, state.organizer);
    expect(res.status).toBe(200);
    const lines = res.text.trim().split('\r\n');
    expect(lines).toHaveLength(4);
    expect(res.text).toContain('amal@flow.test');
    expect(lines.filter((line) => line.includes('checked-in'))).toHaveLength(2);
    expect(res.headers['x-export-key']).toBeDefined();
  });
});

describe('Lambda entry points', () => {
  // A minimal API Gateway (REST proxy) event.
  const invoke = (name, urlPath, headers = {}) =>
    require(`../lambda/${name}`).handler(
      {
        httpMethod: 'GET',
        path: urlPath,
        headers,
        queryStringParameters: null,
        requestContext: { identity: { sourceIp: '127.0.0.1' } },
        body: null,
        isBase64Encoded: false,
      },
      {}
    );

  const OWN = {
    auth: '/api/auth/me',
    event: '/api/events',
    registration: '/api/registrations/me',
    notification: '/api/reports/admin/stats',
  };

  it.each(
    Object.keys(OWN).map((name) => [
      `lambda/${name}.js handler`,
      'serves its own routes (401 without token) and 404 for other components',
      name,
    ]),
    async (name) => {
      const own = await invoke(name, OWN[name]);
      expect(own.statusCode).toBe(401);
      expect(JSON.parse(own.body).success).toBe(false);
      for (const [other, urlPath] of Object.entries(OWN)) {
        if (other !== name) expect((await invoke(name, urlPath)).statusCode).toBe(404);
      }
    }
  );

  it('Authenticated request through a Lambda handler', '200, the JWT is verified inside the bundle', async () => {
    const user = await t.createUser('attendee');
    const res = await invoke('event', '/api/events', { Authorization: `Bearer ${user.token}` });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).success).toBe(true);
  });
});

describe('Architecture rules', () => {
  const root = path.join(__dirname, '..');
  const sources = (folder) =>
    fs
      .readdirSync(path.join(root, folder))
      .filter((file) => file.endsWith('.js'))
      .map((file) => ({
        file: `${folder}/${file}`,
        code: fs.readFileSync(path.join(root, folder, file), 'utf8'),
      }));
  const modelsOf = (code) =>
    [...code.matchAll(/require\('\.\.\/models\/(\w+)'\)/g)].map((m) => m[1]).sort();

  // Which models each service may touch (its own component's data only).
  const OWNERSHIP = {
    'authService.js': ['User'],
    'userService.js': ['User'],
    'venueService.js': ['Venue'],
    'eventService.js': ['Event'],
    'registrationService.js': ['Registration'],
    'feedbackService.js': ['Feedback', 'Registration'],
    'notificationService.js': ['Notification'],
  };

  it('Services import only models of their own component', 'no cross-component model access', async () => {
    for (const { file, code } of sources('services')) {
      expect([file, modelsOf(code)]).toEqual([file, OWNERSHIP[path.basename(file)] || []]);
    }
  });

  it('Controllers, routes and jobs never touch models', 'no model imports', async () => {
    for (const folder of ['controllers', 'routes', 'jobs', 'middlewares', 'mails']) {
      for (const { file, code } of sources(folder)) {
        expect([file, modelsOf(code)]).toEqual([file, []]);
      }
    }
  });

  it('Services never use the HTTP request or response', 'no req or res in services', async () => {
    for (const { file, code } of sources('services')) {
      expect([file, /\b(req|res)\.\w/.test(code)]).toEqual([file, false]);
    }
  });
});

describe('Configuration', () => {
  const valid = { MONGO_URI: 'mongodb://localhost/x', JWT_SECRET: 'a-long-enough-secret' };

  it('Missing required environment variables', 'fails fast naming each variable', async () => {
    expect(() => loadEnv({})).toThrow(/MONGO_URI[\s\S]*JWT_SECRET/);
  });

  it.each(
    [
      ['Short JWT secret', 'rejected', { JWT_SECRET: 'short' }, /JWT_SECRET/],
      ['QUEUE_MODE=sqs without a queue URL', 'rejected', { QUEUE_MODE: 'sqs' }, /SQS_QUEUE_URL/],
      ['Unknown time zone', 'rejected', { APP_TIMEZONE: 'Mars/Base' }, /APP_TIMEZONE/],
      ['Unknown email transport', 'rejected', { EMAIL_TRANSPORT: 'pigeon' }, /EMAIL_TRANSPORT/],
    ],
    async (change, pattern) => {
      expect(() => loadEnv({ ...valid, ...change })).toThrow(pattern);
    }
  );

  it('Defaults for development and production', 'console email in dev, SES in production', async () => {
    expect(loadEnv(valid)).toMatchObject({
      port: 4000,
      queueMode: 'direct',
      emailTransport: 'console',
      allowCheckinAnyDay: false,
    });
    expect(loadEnv({ ...valid, NODE_ENV: 'production' }).emailTransport).toBe('ses');
    expect(loadEnv({ ...valid, AWS_ENDPOINT_URL: '', SQS_QUEUE_URL: '' }).aws.endpointUrl).toBeNull();
  });

  it('AWS clients with and without an emulator endpoint', 'endpoint, dummy credentials and path style only when set', async () => {
    const emulator = {
      region: 'us-east-1',
      endpointUrl: 'http://localhost:4566',
      accessKeyId: 'test',
      secretAccessKey: 'test',
    };
    expect(s3Config(emulator)).toMatchObject({
      endpoint: 'http://localhost:4566',
      forcePathStyle: true,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    });
    const real = baseConfig({ ...emulator, endpointUrl: null });
    expect(real.endpoint).toBeUndefined();
    expect(real.credentials).toBeUndefined();
  });

  it('Wall clock times in Africa/Cairo', 'daylight saving handled', async () => {
    const at = (date) => dates.combine(date, '12:00', 'Africa/Cairo').toISOString();
    expect(at('2026-01-15')).toBe('2026-01-15T10:00:00.000Z');
    expect(at('2026-07-15')).toBe('2026-07-15T09:00:00.000Z');
    expect(dates.todayString('Africa/Cairo', new Date('2026-01-15T23:30:00Z'))).toBe('2026-01-16');
    expect(dates.isWithinDays('2026-01-17', 2, '2026-01-15')).toBe(true);
    expect(dates.isWithinDays('2026-01-14', 2, '2026-01-15')).toBe(false);
  });
});

describe('Seed script', () => {
  const counts = async () => ({
    users: await User.countDocuments(),
    venues: await Venue.countDocuments(),
    events: await Event.countDocuments(),
    registrations: await Registration.countDocuments(),
    feedback: await Feedback.countDocuments(),
  });

  beforeEach(() => {
    t.env.seed = {
      adminEmail: 'admin@seed.test',
      adminPassword: PASSWORD,
      demoPassword: PASSWORD,
    };
  });

  it('Run the seed twice', 'same data both times and no external HTTP calls', async () => {
    await seed();
    const first = await counts();
    await seed();
    expect(await counts()).toEqual(first);
    expect(first).toEqual({ users: 8, venues: 3, events: 6, registrations: 15, feedback: 3 });
    expect(mocks.axios).not.toHaveBeenCalled();
  });

  it('Check the seeded data', 'consistent seat counts, all statuses, a waitlist and a due reminder', async () => {
    await seed();
    const events = await Event.find();
    for (const event of events) {
      const seated = await Registration.countDocuments({
        eventId: event._id,
        status: { $in: ['confirmed', 'checked-in'] },
      });
      expect([event.title, event.confirmedCount]).toEqual([event.title, seated]);
      expect(seated).toBeLessThanOrEqual(event.capacity);
    }
    expect(new Set(events.map((e) => e.status))).toEqual(
      new Set(['draft', 'published', 'cancelled', 'completed'])
    );
    expect(await Registration.countDocuments({ status: 'waiting' })).toBe(2);
    expect(await eventService.findEventsDueForReminder()).toHaveLength(1);

    const login = await api('post', '/api/auth/login').send({
      email: 'organizer1@cloudevents.test',
      password: PASSWORD,
    });
    expect(login.status).toBe(200);
  });

  it('Run the seed without admin credentials', 'clear error', async () => {
    t.env.seed = {};
    await expect(seed()).rejects.toThrow('SEED_ADMIN_EMAIL');
  });
});
