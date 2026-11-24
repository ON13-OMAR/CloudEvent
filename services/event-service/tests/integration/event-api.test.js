process.env.SQS_QUEUE_URL = 'http://sqs.test/000000000000/cloudevents-notifications';
process.env.S3_PUBLIC_ENDPOINT = 'http://localhost:4566';

const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');
const {
  SchedulerClient,
  CreateScheduleCommand,
  DeleteScheduleCommand,
} = require('@aws-sdk/client-scheduler');
const { S3Client, HeadObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { AppError } = require('@cloudevents/shared');
const { createApp } = require('../../src/app');
const Event = require('../../src/models/event.model');
const Venue = require('../../src/models/venue.model');
const { createTestAuth } = require('../../../../tests/helpers/jwt');

jest.mock('../../src/clients/nominatim.client');
jest.mock('../../src/clients/openWeather.client');
const { geocode } = require('../../src/clients/nominatim.client');
const { fetchForecast } = require('../../src/clients/openWeather.client');

const ddb = mockClient(DynamoDBDocumentClient);
const sqs = mockClient(SQSClient);
const scheduler = mockClient(SchedulerClient);
const s3 = mockClient(S3Client);

let mongod;
let app;
let tokens;

const iso = (days, hours = 0) => new Date(Date.now() + days * 864e5 + hours * 36e5).toISOString();
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const sent = () =>
  sqs.commandCalls(SendMessageCommand).map((c) => JSON.parse(c.args[0].input.MessageBody));
const audits = () => ddb.commandCalls(PutCommand).map((c) => c.args[0].input.Item);

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Event.init(), Venue.init()]);
  const auth = await createTestAuth();
  tokens = {
    org1: await auth.sign({ sub: 'org-1', groups: ['organizer'] }),
    org2: await auth.sign({ sub: 'org-2', groups: ['organizer'] }),
    att: await auth.sign({ sub: 'att-1', groups: ['attendee'] }),
    admin: await auth.sign({ sub: 'admin-1', groups: ['admin'] }),
  };
  app = createApp({
    verifyToken: auth.verifyToken,
    connectDb: async () => {},
    origins: ['http://allowed.test'],
    limits: { write: { limit: 10000 } },
  });
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  ddb.reset();
  sqs.reset();
  scheduler.reset();
  s3.reset();
  ddb.on(PutCommand).resolves({});
  sqs.on(SendMessageCommand).resolves({});
  scheduler.on(CreateScheduleCommand).resolves({});
  scheduler.on(DeleteScheduleCommand).resolves({});
  geocode.mockReset();
  geocode.mockResolvedValue({ lat: 30.0444, lng: 31.2357, city: 'Cairo', displayName: 'Cairo' });
  fetchForecast.mockReset();
  await Promise.all([Event.deleteMany({}), Venue.deleteMany({})]);
});

const venueBody = (o = {}) => ({
  name: 'Grand Hall',
  address: '1 Tahrir Square, Cairo',
  maxCapacity: 100,
  isOutdoor: false,
  ...o,
});
const mkVenue = async (token = tokens.org1, o = {}) => {
  const res = await request(app).post('/api/venues').set(bearer(token)).send(venueBody(o));
  expect(res.status).toBe(201);
  return res.body;
};
const eventBody = (venueId, o = {}) => ({
  title: 'Cloud Day',
  description: 'All about the cloud',
  category: 'conference',
  startAt: iso(10),
  endAt: iso(10, 2),
  venueId,
  capacity: 10,
  ...o,
});
const mkEvent = async (venueId, token = tokens.org1, o = {}) => {
  const res = await request(app).post('/api/events').set(bearer(token)).send(eventBody(venueId, o));
  expect(res.status).toBe(201);
  return res.body;
};
const publish = (id, token = tokens.org1) =>
  request(app).patch(`/api/events/${id}/status`).set(bearer(token)).send({ status: 'published' });

describe('authentication on every route', () => {
  test.each([
    ['get', '/api/events'],
    ['get', '/api/events/mine'],
    ['post', '/api/events'],
    ['get', `/api/events/${'a'.repeat(24)}`],
    ['put', `/api/events/${'a'.repeat(24)}`],
    ['patch', `/api/events/${'a'.repeat(24)}/status`],
    ['delete', `/api/events/${'a'.repeat(24)}`],
    ['get', `/api/events/${'a'.repeat(24)}/weather`],
    ['post', `/api/events/${'a'.repeat(24)}/banner/upload-url`],
    ['patch', `/api/events/${'a'.repeat(24)}/banner`],
    ['get', '/api/venues'],
    ['post', '/api/venues'],
    ['put', `/api/venues/${'a'.repeat(24)}`],
    ['delete', `/api/venues/${'a'.repeat(24)}`],
  ])('%s %s without a token -> 401', async (method, path) => {
    expect((await request(app)[method](path)).status).toBe(401);
  });
});

describe('venues', () => {
  test('201: geocodes the address; lat/lng/city come from Nominatim, not the client', async () => {
    const res = await request(app).post('/api/venues').set(bearer(tokens.org1)).send(venueBody());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      city: 'Cairo',
      location: { lat: 30.0444, lng: 31.2357 },
      createdBy: 'org-1',
    });
    expect(geocode).toHaveBeenCalledWith('1 Tahrir Square, Cairo');
  });
  test('400: client-supplied location / createdBy / unknown fields are rejected', async () => {
    for (const extra of [{ location: { lat: 1, lng: 1 } }, { createdBy: 'x' }, { city: 'Paris' }]) {
      const res = await request(app)
        .post('/api/venues')
        .set(bearer(tokens.org1))
        .send(venueBody(extra));
      expect(res.status).toBe(400);
    }
  });
  test('400 ADDRESS_NOT_FOUND when geocoding finds nothing', async () => {
    geocode.mockResolvedValue(null);
    const res = await request(app).post('/api/venues').set(bearer(tokens.org1)).send(venueBody());
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ADDRESS_NOT_FOUND');
  });
  test('502 when Nominatim is down', async () => {
    geocode.mockRejectedValue(new AppError(502, 'UPSTREAM_ERROR', 'down'));
    const res = await request(app).post('/api/venues').set(bearer(tokens.org1)).send(venueBody());
    expect(res.status).toBe(502);
  });
  test('403: attendee cannot create; 400 for invalid capacity', async () => {
    expect(
      (await request(app).post('/api/venues').set(bearer(tokens.att)).send(venueBody())).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/venues')
          .set(bearer(tokens.org1))
          .send(venueBody({ maxCapacity: 0 }))
      ).status,
    ).toBe(400);
  });
  test('GET list: filter by city (case-insensitive, regex-safe), q and pagination', async () => {
    await mkVenue();
    geocode.mockResolvedValue({ lat: 1, lng: 1, city: 'Alexandria', displayName: 'x' });
    await mkVenue(tokens.org1, { name: 'Sea Pavilion', address: '5 Corniche Road, Alexandria' });
    const all = await request(app).get('/api/venues').set(bearer(tokens.att));
    expect(all.body).toMatchObject({ total: 2, page: 1, pageSize: 20 });
    const city = await request(app).get('/api/venues?city=cairo').set(bearer(tokens.att));
    expect(city.body.items.map((v) => v.city)).toEqual(['Cairo']);
    expect((await request(app).get('/api/venues?city=.*').set(bearer(tokens.att))).body.total).toBe(
      0,
    );
    const q = await request(app).get('/api/venues?q=Pavilion').set(bearer(tokens.att));
    expect(q.body.total).toBe(1);
    const page = await request(app).get('/api/venues?pageSize=1&page=2').set(bearer(tokens.att));
    expect(page.body.items).toHaveLength(1);
    expect(
      (await request(app).get('/api/venues?pageSize=500').set(bearer(tokens.att))).status,
    ).toBe(400);
  });
  test('GET by id: 200, 404, 400 for malformed id', async () => {
    const v = await mkVenue();
    expect((await request(app).get(`/api/venues/${v.id}`).set(bearer(tokens.att))).status).toBe(
      200,
    );
    expect(
      (
        await request(app)
          .get(`/api/venues/${'b'.repeat(24)}`)
          .set(bearer(tokens.att))
      ).status,
    ).toBe(404);
    expect((await request(app).get('/api/venues/not-an-id').set(bearer(tokens.att))).status).toBe(
      400,
    );
  });
  test('PUT: creator and admin may update; another organizer gets 403', async () => {
    const v = await mkVenue();
    const body = venueBody({ name: 'Renamed', maxCapacity: 200 });
    expect(
      (await request(app).put(`/api/venues/${v.id}`).set(bearer(tokens.org2)).send(body)).status,
    ).toBe(403);
    expect(audits().some((a) => a.action === 'forbidden' && a.statusCode === 403)).toBe(true);
    const ok = await request(app).put(`/api/venues/${v.id}`).set(bearer(tokens.org1)).send(body);
    expect(ok.status).toBe(200);
    expect(ok.body.name).toBe('Renamed');
    expect(geocode).toHaveBeenCalledTimes(1); // address unchanged -> no re-geocode
    expect(
      (await request(app).put(`/api/venues/${v.id}`).set(bearer(tokens.admin)).send(body)).status,
    ).toBe(200);
  });
  test('PUT: re-geocodes when the address changes', async () => {
    const v = await mkVenue();
    geocode.mockResolvedValue({ lat: 9, lng: 8, city: 'Giza', displayName: 'x' });
    const res = await request(app)
      .put(`/api/venues/${v.id}`)
      .set(bearer(tokens.org1))
      .send(venueBody({ address: '9 Pyramids Road, Giza' }));
    expect(res.body).toMatchObject({ city: 'Giza', location: { lat: 9, lng: 8 } });
  });
  test('PUT 409: cannot reduce capacity below an upcoming event', async () => {
    const v = await mkVenue();
    await mkEvent(v.id, tokens.org1, { capacity: 80 });
    const res = await request(app)
      .put(`/api/venues/${v.id}`)
      .set(bearer(tokens.org1))
      .send(venueBody({ maxCapacity: 50 }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CAPACITY_BELOW_EVENTS');
    expect(res.body.error.details[0]).toMatchObject({ title: 'Cloud Day', capacity: 80 });
  });
  test('DELETE: 409 when in use, 204 when free, 403 for non-owner', async () => {
    const v = await mkVenue();
    const e = await mkEvent(v.id);
    expect((await request(app).delete(`/api/venues/${v.id}`).set(bearer(tokens.org1))).status).toBe(
      409,
    );
    await request(app).delete(`/api/events/${e.id}`).set(bearer(tokens.org1));
    expect((await request(app).delete(`/api/venues/${v.id}`).set(bearer(tokens.org2))).status).toBe(
      403,
    );
    expect((await request(app).delete(`/api/venues/${v.id}`).set(bearer(tokens.org1))).status).toBe(
      204,
    );
  });
});

describe('POST /api/events (create + business rules)', () => {
  let venue;
  beforeEach(async () => {
    venue = await mkVenue();
  });
  const post = (body, token = tokens.org1) =>
    request(app).post('/api/events').set(bearer(token)).send(body);

  test('201: created as draft; organizerId taken from the token', async () => {
    const res = await post(eventBody(venue.id));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: 'draft',
      organizerId: 'org-1',
      seatsTaken: 0,
      seatsLeft: 10,
    });
    expect(audits().some((a) => a.action === 'event_create')).toBe(true);
  });
  test('400: client cannot set organizerId, status or seatsTaken', async () => {
    for (const extra of [{ organizerId: 'org-2' }, { status: 'published' }, { seatsTaken: 5 }]) {
      expect((await post(eventBody(venue.id, extra))).status).toBe(400);
    }
  });
  test.each([
    ['start in the past', { startAt: iso(-1), endAt: iso(-1, 2) }, 'START_IN_PAST'],
    ['end before start', { startAt: iso(5), endAt: iso(4) }, 'END_BEFORE_START'],
    ['longer than 12h', { startAt: iso(5), endAt: iso(5, 13) }, 'DURATION_TOO_LONG'],
    ['capacity above the venue maximum', { capacity: 101 }, 'CAPACITY_EXCEEDS_VENUE'],
  ])('400 %s', async (_n, patch, code) => {
    const res = await post(eventBody(venue.id, patch));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(code);
  });
  test.each([
    ['capacity 0', { capacity: 0 }],
    ['XSS in title', { title: '<img src=x onerror=alert(1)>' }],
    ['malformed venue id', { venueId: 'xyz' }],
    ['NoSQL operator as venue id', { venueId: { $ne: null } }],
  ])('400 validation: %s', async (_n, patch) => {
    expect((await post({ ...eventBody(venue.id), ...patch })).status).toBe(400);
  });
  test('404 unknown venue; 403 for attendee', async () => {
    expect((await post(eventBody('c'.repeat(24)))).status).toBe(404);
    expect((await post(eventBody(venue.id), tokens.att)).status).toBe(403);
  });
  test('409 VENUE_CLASH with the clashing event in details', async () => {
    await mkEvent(venue.id, tokens.org1, { title: 'First', startAt: iso(10), endAt: iso(10, 3) });
    const res = await post(
      eventBody(venue.id, { title: 'Second', startAt: iso(10, 2), endAt: iso(10, 5) }),
      tokens.org2,
    );
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VENUE_CLASH');
    expect(res.body.error.details).toMatchObject({ title: 'First' });
  });
  test('touching times do not clash; a cancelled event does not block the venue', async () => {
    const base = Date.now() + 10 * 864e5; // fixed instants so "touching" is exact
    const at = (h) => new Date(base + h * 36e5).toISOString();
    const first = await mkEvent(venue.id, tokens.org1, { startAt: at(0), endAt: at(2) });
    expect((await post(eventBody(venue.id, { startAt: at(2), endAt: at(4) }))).status).toBe(201);
    expect((await post(eventBody(venue.id, { startAt: at(1), endAt: at(3) }))).status).toBe(409);
    await request(app)
      .patch(`/api/events/${first.id}/status`)
      .set(bearer(tokens.org1))
      .send({ status: 'cancelled' });
    expect((await post(eventBody(venue.id, { startAt: at(0), endAt: at(2) }))).status).toBe(201);
  });
  test('a different venue at the same time is fine', async () => {
    const other = await mkVenue(tokens.org1, {
      name: 'Other Hall',
      address: '2 Other Street, Cairo',
    });
    await mkEvent(venue.id);
    expect((await post(eventBody(other.id))).status).toBe(201);
  });
});

describe('listing, search and visibility', () => {
  let venue;
  let pub;
  let draft;
  beforeEach(async () => {
    venue = await mkVenue();
    pub = await mkEvent(venue.id, tokens.org1, {
      title: 'Node Workshop',
      category: 'workshop',
      startAt: iso(3),
      endAt: iso(3, 2),
    });
    await publish(pub.id);
    draft = await mkEvent(venue.id, tokens.org1, {
      title: 'Secret Draft',
      startAt: iso(5),
      endAt: iso(5, 2),
    });
    const other = await mkEvent(venue.id, tokens.org2, {
      title: 'Jazz Night',
      category: 'concert',
      startAt: iso(7),
      endAt: iso(7, 2),
    });
    await publish(other.id, tokens.org2);
  });
  const list = (qs = '', token = tokens.att) =>
    request(app).get(`/api/events${qs}`).set(bearer(token));

  test('attendee sees published events only', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.items.map((e) => e.title).sort()).toEqual(['Jazz Night', 'Node Workshop']);
    expect(res.body.items.every((e) => e.venue.city === 'Cairo')).toBe(true);
    expect((await list('?status=draft')).body.total).toBe(2); // attendees cannot widen visibility
  });
  test("organizer sees published + own drafts, not other organizers' drafts", async () => {
    const titles = (await list('', tokens.org1)).body.items.map((e) => e.title);
    expect(titles).toContain('Secret Draft');
    expect((await list('', tokens.org2)).body.items.map((e) => e.title)).not.toContain(
      'Secret Draft',
    );
  });
  test('admin sees everything and can filter by status', async () => {
    expect((await list('', tokens.admin)).body.total).toBe(3);
    expect((await list('?status=draft', tokens.admin)).body.total).toBe(1);
  });
  test('search, category, city, date range, sort and pagination', async () => {
    expect((await list('?q=Jazz')).body.items.map((e) => e.title)).toEqual(['Jazz Night']);
    expect((await list('?category=workshop')).body.total).toBe(1);
    expect((await list('?city=Cairo')).body.total).toBe(2);
    expect((await list('?city=Paris')).body.total).toBe(0);
    expect(
      (await list(`?from=${encodeURIComponent(iso(6))}`)).body.items.map((e) => e.title),
    ).toEqual(['Jazz Night']);
    expect((await list('?sort=-startAt')).body.items[0].title).toBe('Jazz Night');
    const p = await list('?pageSize=1&page=2');
    expect(p.body).toMatchObject({ page: 2, pageSize: 1, total: 2 });
  });
  test('400 for bad query values', async () => {
    for (const qs of [
      '?pageSize=51',
      '?page=0',
      '?category=party',
      '?sort=title',
      '?from=yesterday',
    ]) {
      expect((await list(qs)).status).toBe(400);
    }
  });
  test('GET /mine: organizer sees own events of any status; attendee gets 403', async () => {
    const res = await request(app).get('/api/events/mine').set(bearer(tokens.org1));
    expect(res.body.items.map((e) => e.title).sort()).toEqual(['Node Workshop', 'Secret Draft']);
    expect((await request(app).get('/api/events/mine').set(bearer(tokens.att))).status).toBe(403);
  });
  test('GET /:id: drafts are 404 for others, 200 for owner and admin; seatsLeft present', async () => {
    expect((await request(app).get(`/api/events/${draft.id}`).set(bearer(tokens.att))).status).toBe(
      404,
    );
    expect(
      (await request(app).get(`/api/events/${draft.id}`).set(bearer(tokens.org2))).status,
    ).toBe(404);
    const owner = await request(app).get(`/api/events/${draft.id}`).set(bearer(tokens.org1));
    expect(owner.status).toBe(200);
    expect(owner.body).toMatchObject({ seatsLeft: 10, venue: { name: 'Grand Hall' } });
    expect(owner.body.weatherCache).toBeUndefined();
    expect(
      (await request(app).get(`/api/events/${draft.id}`).set(bearer(tokens.admin))).status,
    ).toBe(200);
    expect((await request(app).get(`/api/events/${pub.id}`).set(bearer(tokens.att))).status).toBe(
      200,
    );
    expect(
      (
        await request(app)
          .get(`/api/events/${'d'.repeat(24)}`)
          .set(bearer(tokens.att))
      ).status,
    ).toBe(404);
    expect((await request(app).get('/api/events/123').set(bearer(tokens.att))).status).toBe(400);
  });
});

describe('PUT /api/events/:id', () => {
  let venue;
  let ev;
  beforeEach(async () => {
    venue = await mkVenue();
    ev = await mkEvent(venue.id);
  });
  const put = (id, body, token = tokens.org1) =>
    request(app).put(`/api/events/${id}`).set(bearer(token)).send(body);

  test('owner and admin can update; another organizer gets 403 (IDOR); attendee 403', async () => {
    const body = eventBody(venue.id, { title: 'Renamed', startAt: ev.startAt, endAt: ev.endAt });
    expect((await put(ev.id, body)).body.title).toBe('Renamed');
    expect((await put(ev.id, body, tokens.admin)).status).toBe(200);
    expect((await put(ev.id, body, tokens.org2)).status).toBe(403);
    expect((await put(ev.id, body, tokens.att)).status).toBe(403);
    expect((await put('e'.repeat(24), body)).status).toBe(404);
    expect((await put(ev.id, { ...body, organizerId: 'org-2' })).status).toBe(400);
  });
  test('409 EVENT_LOCKED for cancelled and completed events', async () => {
    await Event.updateOne({ _id: ev.id }, { status: 'cancelled' });
    const res = await put(ev.id, eventBody(venue.id, { startAt: ev.startAt, endAt: ev.endAt }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EVENT_LOCKED');
  });
  test('409 when capacity is lowered below the seats already taken', async () => {
    await Event.updateOne({ _id: ev.id }, { seatsTaken: 6 });
    const res = await put(
      ev.id,
      eventBody(venue.id, { capacity: 5, startAt: ev.startAt, endAt: ev.endAt }),
    );
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CAPACITY_BELOW_SEATS_TAKEN');
  });
  test('clash re-check on time change excludes the event itself', async () => {
    await mkEvent(venue.id, tokens.org2, { title: 'Other', startAt: iso(20), endAt: iso(20, 2) });
    const clash = await put(ev.id, eventBody(venue.id, { startAt: iso(20, 1), endAt: iso(20, 3) }));
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('VENUE_CLASH');
    const shifted = await put(
      ev.id,
      eventBody(venue.id, { startAt: iso(10, 1), endAt: iso(10, 3) }),
    ); // overlaps only itself
    expect(shifted.status).toBe(200);
  });
  test('published event with a time change -> EVENT_UPDATED message and reminder rescheduled', async () => {
    await publish(ev.id);
    scheduler.resetHistory();
    sqs.resetHistory();
    const res = await put(ev.id, eventBody(venue.id, { startAt: iso(12), endAt: iso(12, 2) }));
    expect(res.status).toBe(200);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
      type: 'EVENT_UPDATED',
      payload: { eventId: ev.id, changes: ['time'] },
    });
    expect(scheduler.commandCalls(CreateScheduleCommand)).toHaveLength(1);
  });
  test('draft edits do not notify anyone', async () => {
    await put(ev.id, eventBody(venue.id, { startAt: iso(12), endAt: iso(12, 2) }));
    expect(sent()).toHaveLength(0);
  });
  test('400: past start when moving the event', async () => {
    expect(
      (await put(ev.id, eventBody(venue.id, { startAt: iso(-2), endAt: iso(-2, 1) }))).status,
    ).toBe(400);
  });
});

describe('PATCH /api/events/:id/status (workflow)', () => {
  let venue;
  let ev;
  beforeEach(async () => {
    venue = await mkVenue();
    ev = await mkEvent(venue.id);
  });
  const patch = (id, status, token = tokens.org1) =>
    request(app).patch(`/api/events/${id}/status`).set(bearer(token)).send({ status });

  test('draft -> published schedules the 24h reminder and audits the change', async () => {
    const res = await patch(ev.id, 'published');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('published');
    const create = scheduler.commandCalls(CreateScheduleCommand)[0].args[0].input;
    expect(create.Name).toBe(`cloudevents-reminder-${ev.id}`);
    expect(create.ScheduleExpression).toMatch(/^at\(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\)$/);
    expect(JSON.parse(create.Target.Input)).toEqual({ eventId: ev.id });
    expect((await Event.findById(ev.id)).reminderScheduled).toBe(true);
    expect(audits().some((a) => a.action === 'event_status_draft_to_published')).toBe(true);
  });
  test('no reminder schedule when the event is less than 24h away', async () => {
    const soon = await mkEvent(venue.id, tokens.org1, { startAt: iso(0, 5), endAt: iso(0, 7) });
    await patch(soon.id, 'published');
    expect(scheduler.commandCalls(CreateScheduleCommand)).toHaveLength(0);
    expect((await Event.findById(soon.id)).reminderScheduled).toBe(false);
  });
  test('409 INVALID_TRANSITION for forbidden moves', async () => {
    expect((await patch(ev.id, 'completed')).body.error.code).toBe('INVALID_TRANSITION');
    await patch(ev.id, 'cancelled');
    const res = await patch(ev.id, 'published');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { from: 'cancelled', allowed: [] },
    });
  });
  test('400 for an unknown or "draft" target status', async () => {
    expect((await patch(ev.id, 'draft')).status).toBe(400);
    expect((await patch(ev.id, 'archived')).status).toBe(400);
  });
  test('published -> completed only after the event has ended', async () => {
    await patch(ev.id, 'published');
    const early = await patch(ev.id, 'completed');
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('EVENT_NOT_ENDED');
    await Event.updateOne(
      { _id: ev.id },
      { startAt: new Date(Date.now() - 4 * 36e5), endAt: new Date(Date.now() - 2 * 36e5) },
    );
    expect((await patch(ev.id, 'completed')).body.status).toBe('completed');
  });
  test('cannot publish an event that has already started', async () => {
    await Event.updateOne(
      { _id: ev.id },
      { startAt: new Date(Date.now() - 36e5), endAt: new Date(Date.now() + 36e5) },
    );
    expect((await patch(ev.id, 'published')).body.error.code).toBe('EVENT_IN_PAST');
  });
  test('cancelling a published event notifies registrants and deletes the reminder', async () => {
    await patch(ev.id, 'published');
    sqs.resetHistory();
    const res = await patch(ev.id, 'cancelled');
    expect(res.status).toBe(200);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
      type: 'EVENT_CANCELLED',
      payload: { eventId: ev.id, title: 'Cloud Day' },
    });
    expect(scheduler.commandCalls(DeleteScheduleCommand)).toHaveLength(1);
  });
  test('cancelling a draft sends no notification', async () => {
    await patch(ev.id, 'cancelled');
    expect(sent()).toHaveLength(0);
  });
  test('a queue failure does not fail the status change', async () => {
    await patch(ev.id, 'published');
    sqs.on(SendMessageCommand).rejects(new Error('queue down'));
    const res = await patch(ev.id, 'cancelled');
    expect(res.status).toBe(200);
    expect((await Event.findById(ev.id)).status).toBe('cancelled');
  });
  test('a scheduler failure keeps reminderScheduled=false (fallback sweep) but still publishes', async () => {
    scheduler.on(CreateScheduleCommand).rejects(new Error('scheduler down'));
    expect((await patch(ev.id, 'published')).status).toBe(200);
    expect((await Event.findById(ev.id)).reminderScheduled).toBe(false);
  });
  test('403 for another organizer / attendee; 404 unknown', async () => {
    expect((await patch(ev.id, 'published', tokens.org2)).status).toBe(403);
    expect((await patch(ev.id, 'published', tokens.att)).status).toBe(403);
    expect((await patch('f'.repeat(24), 'published')).status).toBe(404);
    expect((await Event.findById(ev.id)).status).toBe('draft');
  });
  test('admin can change status of any event', async () => {
    expect((await patch(ev.id, 'published', tokens.admin)).status).toBe(200);
  });
});

describe('DELETE /api/events/:id', () => {
  test('204 for a draft; 409 once published; 403 for non-owner; 404 afterwards', async () => {
    const v = await mkVenue();
    const draft = await mkEvent(v.id);
    expect(
      (await request(app).delete(`/api/events/${draft.id}`).set(bearer(tokens.org2))).status,
    ).toBe(403);
    expect(
      (await request(app).delete(`/api/events/${draft.id}`).set(bearer(tokens.org1))).status,
    ).toBe(204);
    expect(
      (await request(app).get(`/api/events/${draft.id}`).set(bearer(tokens.org1))).status,
    ).toBe(404);

    const live = await mkEvent(v.id);
    await publish(live.id);
    const res = await request(app).delete(`/api/events/${live.id}`).set(bearer(tokens.org1));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EVENT_NOT_DELETABLE');
  });
});

describe('banners (S3 presigned upload)', () => {
  let ev;
  beforeEach(async () => {
    const v = await mkVenue();
    ev = await mkEvent(v.id);
  });
  const uploadUrl = (id, body, token = tokens.org1) =>
    request(app).post(`/api/events/${id}/banner/upload-url`).set(bearer(token)).send(body);
  const confirm = (id, key, token = tokens.org1) =>
    request(app).patch(`/api/events/${id}/banner`).set(bearer(token)).send({ key });

  test('presigned POST pins key prefix, content type and the 2 MB size limit', async () => {
    const res = await uploadUrl(ev.id, { contentType: 'image/png' });
    expect(res.status).toBe(200);
    expect(res.body.key).toMatch(new RegExp(`^banners/${ev.id}/[0-9a-f-]{36}$`));
    expect(res.body.url).toContain('cloudevents-banners');
    expect(res.body.fields['Content-Type']).toBe('image/png');
    const policy = JSON.parse(Buffer.from(res.body.fields.Policy, 'base64').toString());
    expect(policy.conditions).toEqual(
      expect.arrayContaining([
        ['content-length-range', 1, 2 * 1024 * 1024],
        ['eq', '$Content-Type', 'image/png'],
      ]),
    );
    expect(res.body.maxBytes).toBe(2097152);
  });
  test('400 for disallowed content types; 403 for non-owner', async () => {
    for (const contentType of ['image/gif', 'text/html', 'application/x-sh', 'image/svg+xml']) {
      expect((await uploadUrl(ev.id, { contentType })).status).toBe(400);
    }
    expect((await uploadUrl(ev.id, { contentType: 'image/png' }, tokens.org2)).status).toBe(403);
  });
  test('confirm: stores the key and returns a presigned GET url', async () => {
    const key = `banners/${ev.id}/abc-123-uuid`;
    s3.on(HeadObjectCommand).resolves({ ContentType: 'image/webp', ContentLength: 1000 });
    const res = await confirm(ev.id, key);
    expect(res.status).toBe(200);
    expect(res.body.bannerUrl).toContain('X-Amz-Signature');
    expect((await Event.findById(ev.id)).bannerKey).toBe(key);
    const detail = await request(app).get(`/api/events/${ev.id}`).set(bearer(tokens.att));
    expect(detail.status).toBe(404); // still a draft for attendees
    expect(
      (await request(app).get(`/api/events/${ev.id}`).set(bearer(tokens.org1))).body.bannerUrl,
    ).toContain('X-Amz-Signature');
  });
  test('confirm rejects keys outside the event prefix and path traversal', async () => {
    for (const key of [
      `banners/${'0'.repeat(24)}/abc-123-uuid`,
      `banners/${ev.id}/../x`,
      'other/file.png',
    ]) {
      expect((await confirm(ev.id, key)).status).toBe(400);
    }
    expect(s3.commandCalls(HeadObjectCommand)).toHaveLength(0);
  });
  test('confirm: 400 when nothing was uploaded', async () => {
    s3.on(HeadObjectCommand).rejects(
      Object.assign(new Error('nf'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } }),
    );
    const res = await confirm(ev.id, `banners/${ev.id}/missing-key-uuid`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BANNER_NOT_FOUND');
  });
  test('confirm: wrong content type or oversize objects are rejected and deleted', async () => {
    s3.on(DeleteObjectCommand).resolves({});
    s3.on(HeadObjectCommand).resolves({ ContentType: 'text/html', ContentLength: 10 });
    expect((await confirm(ev.id, `banners/${ev.id}/html-uuid-key`)).body.error.code).toBe(
      'INVALID_BANNER_TYPE',
    );
    s3.on(HeadObjectCommand).resolves({ ContentType: 'image/png', ContentLength: 3 * 1024 * 1024 });
    const big = await confirm(ev.id, `banners/${ev.id}/big-uuid-key1`);
    expect(big.status).toBe(413);
    expect(s3.commandCalls(DeleteObjectCommand)).toHaveLength(2);
    expect((await Event.findById(ev.id)).bannerKey).toBeUndefined();
  });
  test('confirm: 403 for non-owner', async () => {
    expect((await confirm(ev.id, `banners/${ev.id}/abc-123-uuid`, tokens.org2)).status).toBe(403);
  });
});

describe('GET /api/events/:id/weather (OpenWeatherMap)', () => {
  const slotAt = (iso, over = {}) => ({
    at: new Date(iso),
    temp: 21,
    description: 'light rain',
    conditionId: 500,
    pop: 0.7,
    windSpeed: 3,
    rainMm: 1.2,
    ...over,
  });

  test('outdoor venue + rain -> OUTDOOR_RAIN_RISK warning; second call is served from cache', async () => {
    const v = await mkVenue(tokens.org1, { isOutdoor: true });
    const start = iso(2);
    const ev = await mkEvent(v.id, tokens.org1, { startAt: start, endAt: iso(2, 2) });
    await publish(ev.id);
    fetchForecast.mockResolvedValue([slotAt(start)]);
    const first = await request(app).get(`/api/events/${ev.id}/weather`).set(bearer(tokens.att));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      available: true,
      warning: 'OUTDOOR_RAIN_RISK',
      description: 'light rain',
      cached: false,
    });
    expect(fetchForecast).toHaveBeenCalledWith(30.0444, 31.2357);
    const second = await request(app).get(`/api/events/${ev.id}/weather`).set(bearer(tokens.att));
    expect(second.body.cached).toBe(true);
    expect(fetchForecast).toHaveBeenCalledTimes(1);
  });
  test('indoor venue never gets the rain warning', async () => {
    const v = await mkVenue();
    const start = iso(2);
    const ev = await mkEvent(v.id, tokens.org1, { startAt: start, endAt: iso(2, 2) });
    await publish(ev.id);
    fetchForecast.mockResolvedValue([slotAt(start)]);
    const res = await request(app).get(`/api/events/${ev.id}/weather`).set(bearer(tokens.att));
    expect(res.body.warning).toBeNull();
  });
  test('event beyond the 5-day window -> 200 available:false', async () => {
    const v = await mkVenue();
    const ev = await mkEvent(v.id);
    await publish(ev.id);
    const res = await request(app).get(`/api/events/${ev.id}/weather`).set(bearer(tokens.att));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ available: false, reason: 'BEYOND_FORECAST_WINDOW' });
    expect(fetchForecast).not.toHaveBeenCalled();
  });
  test('upstream failure -> 502; missing API key -> 503', async () => {
    const v = await mkVenue();
    const ev = await mkEvent(v.id, tokens.org1, { startAt: iso(2), endAt: iso(2, 2) });
    await publish(ev.id);
    fetchForecast.mockRejectedValue(
      new AppError(502, 'UPSTREAM_ERROR', 'Weather service is unavailable'),
    );
    expect(
      (await request(app).get(`/api/events/${ev.id}/weather`).set(bearer(tokens.att))).status,
    ).toBe(502);
    fetchForecast.mockRejectedValue(new AppError(503, 'WEATHER_NOT_CONFIGURED', 'x'));
    expect(
      (await request(app).get(`/api/events/${ev.id}/weather`).set(bearer(tokens.att))).status,
    ).toBe(503);
  });
  test('draft weather is hidden from other users (404)', async () => {
    const v = await mkVenue();
    const ev = await mkEvent(v.id, tokens.org1, { startAt: iso(2), endAt: iso(2, 2) });
    expect(
      (await request(app).get(`/api/events/${ev.id}/weather`).set(bearer(tokens.att))).status,
    ).toBe(404);
  });
});

describe('platform behaviour', () => {
  test('unknown route -> JSON 404; malformed JSON -> 400; oversize -> 413', async () => {
    expect((await request(app).get('/api/nope').set(bearer(tokens.att))).status).toBe(404);
    const bad = await request(app)
      .post('/api/events')
      .set(bearer(tokens.org1))
      .set('Content-Type', 'application/json')
      .send('{x');
    expect(bad.status).toBe(400);
    const big = await request(app)
      .post('/api/events')
      .set(bearer(tokens.org1))
      .send({ title: 'x'.repeat(200 * 1024) });
    expect(big.status).toBe(413);
  });
  test('regex injection in ?city is neutralised', async () => {
    const v = await mkVenue();
    await mkEvent(v.id);
    const res = await request(app).get('/api/events?city=(.*)').set(bearer(tokens.admin));
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(0);
  });
});
