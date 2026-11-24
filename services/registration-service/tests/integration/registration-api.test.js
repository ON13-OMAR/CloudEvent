process.env.SQS_QUEUE_URL = 'http://sqs.test/000000000000/cloudevents-notifications';

const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');
const { User, AppError } = require('@cloudevents/shared');
const { createApp } = require('../../src/app');
const Registration = require('../../src/models/registration.model');
const Feedback = require('../../src/models/feedback.model');
const Event = require('../../../event-service/src/models/event.model');
const Venue = require('../../../event-service/src/models/venue.model');
const { createTestAuth } = require('../../../../tests/helpers/jwt');

// Stand-in for the Lambda Invoke: runs the REAL event-service seat logic on the same database.
jest.mock('../../src/clients/eventService.client', () => {
  const seats = require('../../../event-service/src/services/seat.service');
  return {
    reserveSeat: (id) => seats.reserveSeat(id),
    releaseSeat: (id) => seats.releaseSeat(id),
    getEventSummary: async (id) => JSON.parse(JSON.stringify(await seats.getEventSummary(id))),
  };
});
const eventClient = require('../../src/clients/eventService.client');

const ddb = mockClient(DynamoDBDocumentClient);
const sqs = mockClient(SQSClient);

let mongod;
let app;
let auth;
let venue;
const tokenCache = {};

const H = (t) => ({ Authorization: `Bearer ${t}` });
const tok = async (sub, group = 'attendee') => {
  tokenCache[sub] ||= await auth.sign({ sub, groups: [group] });
  return tokenCache[sub];
};
const sent = () =>
  sqs.commandCalls(SendMessageCommand).map((c) => JSON.parse(c.args[0].input.MessageBody));
const sentTypes = () => sent().map((m) => m.type);
const HOUR = 36e5;

const mkEvent = (o = {}) =>
  Event.create({
    title: 'Cloud Day',
    category: 'meetup',
    startAt: new Date(Date.now() + 5 * 24 * HOUR),
    endAt: new Date(Date.now() + 5 * 24 * HOUR + 2 * HOUR),
    venueId: venue._id,
    organizerId: 'org-1',
    capacity: 5,
    status: 'published',
    ...o,
  });
const register = async (sub, ev) =>
  request(app)
    .post(`/api/events/${ev._id}/registrations`)
    .set(H(await tok(sub)));
const seatsTaken = async (ev) => (await Event.findById(ev._id)).seatsTaken;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([
    Registration.init(),
    Feedback.init(),
    Event.init(),
    Venue.init(),
    User.init(),
  ]);
  auth = await createTestAuth();
  app = createApp({
    verifyToken: auth.verifyToken,
    connectDb: async () => {},
    origins: ['http://allowed.test'],
    limits: { write: { limit: 100000 } },
  });
  venue = await Venue.create({
    name: 'Hall',
    address: '1 Street',
    city: 'Cairo',
    location: { lat: 1, lng: 2 },
    maxCapacity: 1000,
    createdBy: 'org-1',
  });
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  jest.restoreAllMocks();
  ddb.reset();
  sqs.reset();
  ddb.on(PutCommand).resolves({});
  sqs.on(SendMessageCommand).resolves({});
  await Promise.all([
    Registration.deleteMany({}),
    Feedback.deleteMany({}),
    Event.deleteMany({}),
    User.deleteMany({}),
  ]);
});

describe('authentication and roles', () => {
  const id = 'a'.repeat(24);
  test.each([
    ['post', `/api/events/${id}/registrations`],
    ['get', `/api/events/${id}/registrations`],
    ['post', `/api/events/${id}/feedback`],
    ['get', `/api/events/${id}/feedback`],
    ['get', '/api/registrations/me'],
    ['patch', '/api/registrations/checkin'],
    ['get', `/api/registrations/${id}`],
    ['delete', `/api/registrations/${id}`],
  ])('%s %s without token -> 401', async (method, path) => {
    expect((await request(app)[method](path)).status).toBe(401);
  });
  test('organizer and admin cannot register for events', async () => {
    const ev = await mkEvent();
    for (const [sub, group] of [
      ['org-1', 'organizer'],
      ['adm', 'admin'],
    ]) {
      const res = await request(app)
        .post(`/api/events/${ev._id}/registrations`)
        .set(H(await tok(sub, group)));
      expect(res.status).toBe(403);
    }
    expect(await seatsTaken(ev)).toBe(0);
  });
});

describe('POST /api/events/:id/registrations', () => {
  test('201 confirmed: seat taken, ticket issued, snapshot saved, REGISTRATION_CONFIRMED queued', async () => {
    await User.create({ cognitoSub: 'a1', name: 'Alice A', email: 'alice@example.com' });
    const ev = await mkEvent();
    const res = await register('a1', ev);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      outcome: 'confirmed',
      status: 'confirmed',
      eventTitle: 'Cloud Day',
    });
    expect(res.body.ticketCode).toMatch(/^CE-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(await seatsTaken(ev)).toBe(1);
    const doc = await Registration.findOne({ userId: 'a1' });
    expect(doc).toMatchObject({ userName: 'Alice A', userEmail: 'alice@example.com' });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
      type: 'REGISTRATION_CONFIRMED',
      payload: {
        userEmail: 'alice@example.com',
        ticketCode: res.body.ticketCode,
        eventTitle: 'Cloud Day',
        venue: { name: 'Hall' },
      },
    });
  });
  test('userId comes from the token; body fields are ignored', async () => {
    const ev = await mkEvent();
    const res = await request(app)
      .post(`/api/events/${ev._id}/registrations`)
      .set(H(await tok('a1')))
      .send({ userId: 'someone-else', status: 'checked_in' });
    expect(res.status).toBe(201);
    expect(await Registration.countDocuments({ userId: 'someone-else' })).toBe(0);
    expect((await Registration.findOne({ userId: 'a1' })).status).toBe('confirmed');
  });
  test('409 ALREADY_REGISTERED (also for waitlisted)', async () => {
    const ev = await mkEvent({ capacity: 1 });
    await register('a1', ev);
    const dup = await register('a1', ev);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_REGISTERED');
    await register('a2', ev); // waitlisted
    expect((await register('a2', ev)).body.error.code).toBe('ALREADY_REGISTERED');
    expect(await seatsTaken(ev)).toBe(1);
  });
  test('full event -> 201 waitlisted with ascending positions, no ticket, WAITLISTED queued', async () => {
    const ev = await mkEvent({ capacity: 1 });
    await register('a1', ev);
    const w1 = await register('a2', ev);
    const w2 = await register('a3', ev);
    expect(w1.status).toBe(201);
    expect(w1.body).toMatchObject({
      outcome: 'waitlisted',
      status: 'waitlisted',
      waitlistPosition: 1,
    });
    expect(w1.body.ticketCode).toBeUndefined();
    expect(w2.body.waitlistPosition).toBe(2);
    expect(await seatsTaken(ev)).toBe(1);
    expect(sentTypes()).toEqual(['REGISTRATION_CONFIRMED', 'WAITLISTED', 'WAITLISTED']);
  });
  test('404 unknown or draft event, 400 malformed id, 409 cancelled / started / completed', async () => {
    expect((await register('a1', { _id: 'b'.repeat(24) })).status).toBe(404);
    expect((await register('a1', await mkEvent({ status: 'draft' }))).status).toBe(404);
    expect(
      (
        await request(app)
          .post('/api/events/xyz/registrations')
          .set(H(await tok('a1')))
      ).status,
    ).toBe(400);
    const cancelled = await register('a1', await mkEvent({ status: 'cancelled' }));
    expect(cancelled.status).toBe(409);
    expect(cancelled.body.error.code).toBe('EVENT_NOT_OPEN');
    const started = await register(
      'a1',
      await mkEvent({ startAt: new Date(Date.now() - HOUR), endAt: new Date(Date.now() + HOUR) }),
    );
    expect(started.body.error.code).toBe('EVENT_STARTED');
  });
  test('409 REGISTRATION_LIMIT after 10 upcoming registrations; cancelled ones do not count', async () => {
    const evs = [];
    for (let i = 0; i < 11; i += 1) {
      evs.push(
        await mkEvent({
          title: `E${i}`,
          startAt: new Date(Date.now() + (i + 2) * 24 * HOUR),
          endAt: new Date(Date.now() + (i + 2) * 24 * HOUR + HOUR),
        }),
      );
    }
    const ids = [];
    for (let i = 0; i < 10; i += 1) ids.push((await register('a1', evs[i])).body.id);
    const over = await register('a1', evs[10]);
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('REGISTRATION_LIMIT');
    await request(app)
      .delete(`/api/registrations/${ids[0]}`)
      .set(H(await tok('a1')));
    expect((await register('a1', evs[10])).status).toBe(201);
  });
  test('compensation: if saving fails after the seat was taken, the seat is released', async () => {
    const ev = await mkEvent();
    jest.spyOn(Registration, 'create').mockRejectedValueOnce(new Error('db down'));
    const res = await register('a1', ev);
    expect(res.status).toBe(500);
    expect(await seatsTaken(ev)).toBe(0);
  });
  test('502 when the event service cannot be reached; nothing is saved', async () => {
    const ev = await mkEvent();
    jest
      .spyOn(eventClient, 'reserveSeat')
      .mockRejectedValueOnce(new AppError(502, 'UPSTREAM_ERROR', 'down'));
    expect((await register('a1', ev)).status).toBe(502);
    expect(await Registration.countDocuments({})).toBe(0);
  });
  test('regression: a registrant who re-joins after cancelling gets a fresh registration', async () => {
    const ev = await mkEvent();
    const first = await register('a1', ev);
    await request(app)
      .delete(`/api/registrations/${first.body.id}`)
      .set(H(await tok('a1')));
    const again = await register('a1', ev);
    expect(again.status).toBe(201);
    expect(again.body.ticketCode).not.toBe(first.body.ticketCode);
    expect(await seatsTaken(ev)).toBe(1);
  });
});

describe('concurrency: no overbooking', () => {
  test('20 parallel registrations on a 5-seat event -> exactly 5 confirmed, 15 waitlisted', async () => {
    const ev = await mkEvent({ capacity: 5 });
    const tokens = await Promise.all(Array.from({ length: 20 }, (_, i) => tok(`c${i}`)));
    const results = await Promise.all(
      tokens.map((t) => request(app).post(`/api/events/${ev._id}/registrations`).set(H(t))),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(results.filter((r) => r.body.outcome === 'confirmed')).toHaveLength(5);
    expect(results.filter((r) => r.body.outcome === 'waitlisted')).toHaveLength(15);
    expect(await seatsTaken(ev)).toBe(5);
    expect(await Registration.countDocuments({ eventId: ev._id, status: 'confirmed' })).toBe(5);
    const codes = (await Registration.find({ status: 'confirmed' })).map((r) => r.ticketCode);
    expect(new Set(codes).size).toBe(5);
  });
  test('the same attendee double-clicking registers only once', async () => {
    const ev = await mkEvent();
    const t = await tok('dbl');
    const rs = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(app).post(`/api/events/${ev._id}/registrations`).set(H(t)),
      ),
    );
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(5);
    expect(await seatsTaken(ev)).toBe(1);
  });
  test('5 simultaneous cancellations with 5 waiting -> everybody promoted, seats stay at capacity', async () => {
    const ev = await mkEvent({ capacity: 5 });
    const confirmed = [];
    for (let i = 0; i < 5; i += 1) confirmed.push((await register(`k${i}`, ev)).body.id);
    for (let i = 0; i < 5; i += 1) await register(`w${i}`, ev);
    await Promise.all(
      confirmed.map(async (id, i) =>
        request(app)
          .delete(`/api/registrations/${id}`)
          .set(H(await tok(`k${i}`))),
      ),
    );
    expect(await Registration.countDocuments({ eventId: ev._id, status: 'confirmed' })).toBe(5);
    expect(await Registration.countDocuments({ eventId: ev._id, status: 'waitlisted' })).toBe(0);
    expect(await seatsTaken(ev)).toBe(5);
  });
});

describe('DELETE /api/registrations/:id (cancel + auto promotion)', () => {
  test('cancelling a confirmed seat promotes the earliest waitlisted attendee and renumbers the queue', async () => {
    const ev = await mkEvent({ capacity: 2 });
    const a = await register('a1', ev);
    await register('a2', ev);
    await register('w1', ev);
    await register('w2', ev);
    await register('w3', ev);
    sqs.resetHistory();

    const res = await request(app)
      .delete(`/api/registrations/${a.body.id}`)
      .set(H(await tok('a1')));
    expect(res.status).toBe(204);

    const w1 = await Registration.findOne({ userId: 'w1' });
    expect(w1).toMatchObject({ status: 'confirmed' });
    expect(w1.ticketCode).toMatch(/^CE-/);
    expect(w1.waitlistPosition).toBeUndefined();
    expect((await Registration.findOne({ userId: 'w2' })).waitlistPosition).toBe(1);
    expect((await Registration.findOne({ userId: 'w3' })).waitlistPosition).toBe(2);
    expect(await seatsTaken(ev)).toBe(2);
    expect((await Registration.findById(a.body.id)).status).toBe('cancelled');
    expect(sentTypes().sort()).toEqual(['REGISTRATION_CANCELLED', 'WAITLIST_PROMOTED']);
    expect(sent().find((m) => m.type === 'WAITLIST_PROMOTED').payload).toMatchObject({
      userId: 'w1',
      ticketCode: w1.ticketCode,
    });
  });
  test('cancelling with nobody waiting releases the seat', async () => {
    const ev = await mkEvent();
    const a = await register('a1', ev);
    await request(app)
      .delete(`/api/registrations/${a.body.id}`)
      .set(H(await tok('a1')));
    expect(await seatsTaken(ev)).toBe(0);
    expect(sentTypes()).toContain('REGISTRATION_CANCELLED');
  });
  test('cancelling a waitlisted registration does not touch seats and renumbers', async () => {
    const ev = await mkEvent({ capacity: 1 });
    await register('a1', ev);
    const w1 = await register('w1', ev);
    await register('w2', ev);
    expect(
      (
        await request(app)
          .delete(`/api/registrations/${w1.body.id}`)
          .set(H(await tok('w1')))
      ).status,
    ).toBe(204);
    expect(await seatsTaken(ev)).toBe(1);
    expect((await Registration.findOne({ userId: 'w2' })).waitlistPosition).toBe(1);
  });
  test('if the promoted seat cannot be reserved the waitlisted person keeps their place', async () => {
    const ev = await mkEvent({ capacity: 1 });
    const a = await register('a1', ev);
    await register('w1', ev);
    jest
      .spyOn(eventClient, 'reserveSeat')
      .mockResolvedValueOnce({ reserved: false, reason: 'FULL' });
    await request(app)
      .delete(`/api/registrations/${a.body.id}`)
      .set(H(await tok('a1')));
    const w1 = await Registration.findOne({ userId: 'w1' });
    expect(w1).toMatchObject({ status: 'waitlisted', waitlistPosition: 1 });
    expect(w1.ticketCode).toBeUndefined();
  });
  test('403 for another attendee, admin may cancel any, 404/400 for bad ids', async () => {
    const ev = await mkEvent();
    const a = await register('a1', ev);
    expect(
      (
        await request(app)
          .delete(`/api/registrations/${a.body.id}`)
          .set(H(await tok('a2')))
      ).status,
    ).toBe(403);
    expect((await Registration.findById(a.body.id)).status).toBe('confirmed');
    expect(
      (
        await request(app)
          .delete(`/api/registrations/${a.body.id}`)
          .set(H(await tok('adm', 'admin')))
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .delete(`/api/registrations/${'c'.repeat(24)}`)
          .set(H(await tok('a1')))
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete('/api/registrations/12')
          .set(H(await tok('a1')))
      ).status,
    ).toBe(400);
  });
  test('organizers cannot cancel attendee registrations', async () => {
    const ev = await mkEvent();
    const a = await register('a1', ev);
    expect(
      (
        await request(app)
          .delete(`/api/registrations/${a.body.id}`)
          .set(H(await tok('org-1', 'organizer')))
      ).status,
    ).toBe(403);
  });
  test('409 when already cancelled, checked in, or the event has started', async () => {
    const ev = await mkEvent();
    const a = await register('a1', ev);
    await request(app)
      .delete(`/api/registrations/${a.body.id}`)
      .set(H(await tok('a1')));
    expect(
      (
        await request(app)
          .delete(`/api/registrations/${a.body.id}`)
          .set(H(await tok('a1')))
      ).body.error.code,
    ).toBe('ALREADY_CANCELLED');

    const b = await register('a2', ev);
    await Registration.updateOne({ _id: b.body.id }, { status: 'checked_in' });
    expect(
      (
        await request(app)
          .delete(`/api/registrations/${b.body.id}`)
          .set(H(await tok('a2')))
      ).body.error.code,
    ).toBe('ALREADY_CHECKED_IN');

    const c = await register('a3', ev);
    await Registration.updateOne({ _id: c.body.id }, { eventStartAt: new Date(Date.now() - HOUR) });
    expect(
      (
        await request(app)
          .delete(`/api/registrations/${c.body.id}`)
          .set(H(await tok('a3')))
      ).body.error.code,
    ).toBe('EVENT_STARTED');
  });
});

describe('GET /api/registrations/me', () => {
  test("returns only the caller's registrations, filters by status and upcoming, paginates", async () => {
    const e1 = await mkEvent({ title: 'Soon' });
    const e2 = await mkEvent({
      title: 'Later',
      startAt: new Date(Date.now() + 9 * 24 * HOUR),
      endAt: new Date(Date.now() + 9 * 24 * HOUR + HOUR),
    });
    const r1 = await register('a1', e1);
    await register('a1', e2);
    await register('a2', e1);
    await request(app)
      .delete(`/api/registrations/${r1.body.id}`)
      .set(H(await tok('a1')));
    await Registration.create({
      eventId: e1._id,
      userId: 'a1',
      userName: 'A',
      userEmail: 'a@b.c',
      eventTitle: 'Old',
      eventStartAt: new Date(Date.now() - 48 * HOUR),
      eventEndAt: new Date(Date.now() - 46 * HOUR),
      status: 'checked_in',
      ticketCode: 'CE-OLDD-OLDD',
    });
    const get = async (qs = '') =>
      (
        await request(app)
          .get(`/api/registrations/me${qs}`)
          .set(H(await tok('a1')))
      ).body;
    expect((await get()).total).toBe(3);
    expect((await get('?status=cancelled')).items.map((r) => r.eventTitle)).toEqual(['Soon']);
    expect((await get('?upcoming=true')).items.map((r) => r.eventTitle)).toEqual(['Soon', 'Later']);
    expect((await get('?upcoming=false')).items.map((r) => r.eventTitle)).toEqual(['Old']);
    expect((await get('?pageSize=1&page=2')).items).toHaveLength(1);
    expect((await get()).items.every((r) => r.userEmail === undefined)).toBe(true);
  });
  test('400 for invalid filters; 403 for organizers', async () => {
    const t = await tok('a1');
    expect((await request(app).get('/api/registrations/me?status=hacked').set(H(t))).status).toBe(
      400,
    );
    expect(
      (
        await request(app)
          .get('/api/registrations/me')
          .set(H(await tok('org-1', 'organizer')))
      ).status,
    ).toBe(403);
  });
});

describe('GET /api/registrations/:id (ownership / IDOR)', () => {
  let ev;
  let reg;
  beforeEach(async () => {
    ev = await mkEvent();
    reg = (await register('a1', ev)).body;
  });
  const get = async (id, sub, group) =>
    request(app)
      .get(`/api/registrations/${id}`)
      .set(H(await tok(sub, group)));

  test('owner sees their ticket', async () => {
    const res = await get(reg.id, 'a1');
    expect(res.status).toBe(200);
    expect(res.body.ticketCode).toBe(reg.ticketCode);
    expect(res.body.userEmail).toBeUndefined();
  });
  test('another attendee gets 403 and the ticket code is not leaked', async () => {
    const res = await get(reg.id, 'a2');
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain(reg.ticketCode);
  });
  test("the event's organizer and admins can view it (with attendee details); other organizers cannot", async () => {
    const own = await get(reg.id, 'org-1', 'organizer');
    expect(own.status).toBe(200);
    expect(own.body.userId).toBe('a1');
    expect((await get(reg.id, 'adm', 'admin')).status).toBe(200);
    expect((await get(reg.id, 'org-2', 'organizer')).status).toBe(403);
  });
  test('404 for unknown id, 400 for malformed id', async () => {
    expect((await get('d'.repeat(24), 'a1')).status).toBe(404);
    expect((await get('nope', 'a1')).status).toBe(400);
  });
});

describe('PATCH /api/registrations/checkin', () => {
  const checkin = async (ticketCode, sub = 'org-1', group = 'organizer') =>
    request(app)
      .patch('/api/registrations/checkin')
      .set(H(await tok(sub, group)))
      .send({ ticketCode });
  let ev;
  let reg;
  beforeEach(async () => {
    ev = await mkEvent({
      startAt: new Date(Date.now() + HOUR),
      endAt: new Date(Date.now() + 3 * HOUR),
    });
    reg = (await register('a1', ev)).body;
  });

  test('inside the window: checked in, timestamp set, lower-case code accepted', async () => {
    const res = await checkin(reg.ticketCode.toLowerCase());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'checked_in', userId: 'a1' });
    expect((await Registration.findById(reg.id)).checkedInAt).toBeInstanceOf(Date);
  });
  test('409 ALREADY_CHECKED_IN on the second scan; a double scan at once succeeds only once', async () => {
    expect((await checkin(reg.ticketCode)).status).toBe(200);
    expect((await checkin(reg.ticketCode)).body.error.code).toBe('ALREADY_CHECKED_IN');
    const b = (await register('a2', ev)).body;
    const rs = await Promise.all(Array.from({ length: 5 }, () => checkin(b.ticketCode)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
  });
  test('409 CHECKIN_WINDOW_CLOSED before 2 h prior to start and after the end', async () => {
    await Event.updateOne(
      { _id: ev._id },
      { startAt: new Date(Date.now() + 3 * HOUR), endAt: new Date(Date.now() + 5 * HOUR) },
    );
    const early = await checkin(reg.ticketCode);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('CHECKIN_WINDOW_CLOSED');
    await Event.updateOne(
      { _id: ev._id },
      { startAt: new Date(Date.now() - 5 * HOUR), endAt: new Date(Date.now() - HOUR) },
    );
    expect((await checkin(reg.ticketCode)).body.error.code).toBe('CHECKIN_WINDOW_CLOSED');
  });
  test('403 for a different organizer and for attendees; admin allowed', async () => {
    expect((await checkin(reg.ticketCode, 'org-2')).status).toBe(403);
    expect((await checkin(reg.ticketCode, 'a1', 'attendee')).status).toBe(403);
    expect((await checkin(reg.ticketCode, 'adm', 'admin')).status).toBe(200);
  });
  test('404 unknown ticket, 400 malformed ticket / injection / extra fields', async () => {
    expect((await checkin('CE-ZZZZ-ZZZZ')).status).toBe(404);
    expect((await checkin('hello')).status).toBe(400);
    const inj = await request(app)
      .patch('/api/registrations/checkin')
      .set(H(await tok('org-1', 'organizer')))
      .send({ ticketCode: { $ne: null } });
    expect(inj.status).toBe(400);
  });
  test('409 for cancelled tickets and when the event is cancelled', async () => {
    await request(app)
      .delete(`/api/registrations/${reg.id}`)
      .set(H(await tok('a1')));
    expect((await checkin(reg.ticketCode)).body.error.code).toBe('NOT_CONFIRMED');
    const b = (await register('a2', ev)).body;
    await Event.updateOne({ _id: ev._id }, { status: 'cancelled' });
    expect((await checkin(b.ticketCode)).body.error.code).toBe('EVENT_NOT_OPEN');
  });
  test('waitlisted attendees have no ticket to scan', async () => {
    const small = await mkEvent({
      capacity: 1,
      startAt: new Date(Date.now() + HOUR),
      endAt: new Date(Date.now() + 3 * HOUR),
    });
    await register('x1', small);
    const w = (await register('x2', small)).body;
    expect(w.ticketCode).toBeUndefined();
  });
});

describe('GET /api/events/:id/registrations', () => {
  test('organizer sees attendee + waiting list with counts; filters and paginates', async () => {
    const ev = await mkEvent({ capacity: 2 });
    await register('a1', ev);
    await register('a2', ev);
    await register('w1', ev);
    const t = await tok('org-1', 'organizer');
    const all = await request(app).get(`/api/events/${ev._id}/registrations`).set(H(t));
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(3);
    expect(all.body.counts).toEqual({ confirmed: 2, waitlisted: 1 });
    expect(all.body.items[0].userEmail).toBeDefined();
    const wl = await request(app)
      .get(`/api/events/${ev._id}/registrations?status=waitlisted`)
      .set(H(t));
    expect(wl.body.items.map((r) => r.userId)).toEqual(['w1']);
    expect(
      (await request(app).get(`/api/events/${ev._id}/registrations?pageSize=1`).set(H(t))).body
        .items,
    ).toHaveLength(1);
  });
  test('403 for another organizer and attendees; admin ok; 404 for unknown event', async () => {
    const ev = await mkEvent();
    expect(
      (
        await request(app)
          .get(`/api/events/${ev._id}/registrations`)
          .set(H(await tok('org-2', 'organizer')))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/events/${ev._id}/registrations`)
          .set(H(await tok('a1')))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/events/${ev._id}/registrations`)
          .set(H(await tok('adm', 'admin')))
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/events/${'e'.repeat(24)}/registrations`)
          .set(H(await tok('adm', 'admin')))
      ).status,
    ).toBe(404);
  });
});

describe('feedback', () => {
  let ev;
  beforeEach(async () => {
    ev = await mkEvent({
      startAt: new Date(Date.now() + HOUR),
      endAt: new Date(Date.now() + 3 * HOUR),
    });
  });
  const post = async (sub, body, group = 'attendee') =>
    request(app)
      .post(`/api/events/${ev._id}/feedback`)
      .set(H(await tok(sub, group)))
      .send(body);
  const finish = () =>
    Event.updateOne(
      { _id: ev._id },
      { startAt: new Date(Date.now() - 5 * HOUR), endAt: new Date(Date.now() - HOUR) },
    );
  const attend = async (sub) => {
    const r = (await register(sub, ev)).body;
    await Registration.updateOne({ _id: r.id }, { status: 'checked_in', checkedInAt: new Date() });
  };

  test('409 before the event ends', async () => {
    await attend('a1');
    expect((await post('a1', { rating: 5 })).body.error.code).toBe('EVENT_NOT_ENDED');
  });
  test('403 when the attendee was not checked in (registered, waitlisted, or never registered)', async () => {
    await register('a1', ev);
    await finish();
    expect((await post('a1', { rating: 5 })).status).toBe(403);
    expect((await post('stranger', { rating: 5 })).status).toBe(403);
  });
  test('201 for a checked-in attendee, once only', async () => {
    await attend('a1');
    await finish();
    const ok = await post('a1', { rating: 4, comment: 'Great talks' });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ rating: 4, comment: 'Great talks' });
    expect((await post('a1', { rating: 5 })).body.error.code).toBe('FEEDBACK_EXISTS');
  });
  test('400 for invalid rating/comment/extra fields; 403 for organizers posting', async () => {
    await attend('a1');
    await finish();
    for (const body of [
      { rating: 0 },
      { rating: 6 },
      { rating: 'x' },
      { rating: 5, comment: '<b>x</b>' },
      { rating: 5, comment: 'x'.repeat(501) },
      { rating: 5, userId: 'a2' },
    ]) {
      expect((await post('a1', body)).status).toBe(400);
    }
    expect((await post('org-1', { rating: 5 }, 'organizer')).status).toBe(403);
  });
  test('organizer reads feedback with the average; others are refused', async () => {
    await attend('a1');
    await attend('a2');
    await finish();
    await post('a1', { rating: 5 });
    await post('a2', { rating: 4, comment: 'ok' });
    const res = await request(app)
      .get(`/api/events/${ev._id}/feedback`)
      .set(H(await tok('org-1', 'organizer')));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 2, averageRating: 4.5 });
    expect(
      (
        await request(app)
          .get(`/api/events/${ev._id}/feedback`)
          .set(H(await tok('org-2', 'organizer')))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/events/${ev._id}/feedback`)
          .set(H(await tok('a1')))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/events/${ev._id}/feedback`)
          .set(H(await tok('adm', 'admin')))
      ).status,
    ).toBe(200);
  });
});
