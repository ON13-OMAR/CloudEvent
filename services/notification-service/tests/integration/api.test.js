process.env.SQS_QUEUE_URL = 'http://sqs.test/000000000000/cloudevents-notifications';

const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');
const {
  CognitoIdentityProviderClient,
  AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminUserGlobalSignOutCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const { User, recordAudit } = require('@cloudevents/shared');
const { createApp } = require('../../src/app');
const Announcement = require('../../src/models/announcement.model');
const Event = require('../../../event-service/src/models/event.model');
const Venue = require('../../../event-service/src/models/venue.model');
const Registration = require('../../../registration-service/src/models/registration.model');
const Feedback = require('../../../registration-service/src/models/feedback.model');
const { createTestAuth } = require('../../../../tests/helpers/jwt');
const { installFakeTables } = require('../../../../tests/helpers/fakeDynamo');

const ddb = mockClient(DynamoDBDocumentClient);
const sqs = mockClient(SQSClient);
const cognito = mockClient(CognitoIdentityProviderClient);

let mongod;
let app;
let auth;
let venue;
let tables;
const cache = {};
const HOUR = 36e5;
const H = (t) => ({ Authorization: `Bearer ${t}` });
const tok = async (sub, group = 'attendee') => {
  cache[sub] ||= await auth.sign({ sub, groups: [group] });
  return cache[sub];
};
const queued = () =>
  sqs.commandCalls(SendMessageCommand).map((c) => JSON.parse(c.args[0].input.MessageBody));

const mkEvent = (o = {}) =>
  Event.create({
    title: 'Cloud Day',
    category: 'meetup',
    startAt: new Date(Date.now() + 48 * HOUR),
    endAt: new Date(Date.now() + 50 * HOUR),
    venueId: venue._id,
    organizerId: 'org-1',
    capacity: 10,
    seatsTaken: 0,
    status: 'published',
    ...o,
  });
const mkReg = (eventId, userId, status, o = {}) =>
  Registration.create({
    eventId,
    userId,
    userName: `User ${userId}`,
    userEmail: `${userId}@example.com`,
    eventTitle: 'Cloud Day',
    eventStartAt: new Date(Date.now() + 48 * HOUR),
    eventEndAt: new Date(Date.now() + 50 * HOUR),
    status,
    ...(status === 'confirmed' || status === 'checked_in'
      ? { ticketCode: `CE-${userId.toUpperCase().padEnd(4, 'X').slice(0, 4)}-ZZZZ` }
      : {}),
    ...o,
  });

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([
    Event.init(),
    Venue.init(),
    Registration.init(),
    Feedback.init(),
    User.init(),
    Announcement.init(),
  ]);
  auth = await createTestAuth();
  app = createApp({
    verifyToken: auth.verifyToken,
    connectDb: async () => {},
    origins: ['http://allowed.test'],
    limits: { write: { limit: 100000 }, announcement: { limit: 100000 } },
  });
  venue = await Venue.create({
    name: 'Hall',
    address: 'x',
    city: 'Cairo',
    location: { lat: 1, lng: 2 },
    maxCapacity: 100,
    createdBy: 'org-1',
  });
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  ddb.reset();
  sqs.reset();
  cognito.reset();
  tables = installFakeTables(ddb);
  sqs.on(SendMessageCommand).resolves({});
  cognito.onAnyCommand().resolves({});
  await Promise.all([
    Event.deleteMany({}),
    Registration.deleteMany({}),
    Feedback.deleteMany({}),
    User.deleteMany({}),
    Announcement.deleteMany({}),
  ]);
});

describe('authentication', () => {
  const id = 'a'.repeat(24);
  test.each([
    ['post', `/api/events/${id}/announcements`],
    ['get', `/api/events/${id}/report`],
    ['get', '/api/notifications/me'],
    ['get', '/api/admin/stats'],
    ['get', '/api/admin/users'],
    ['patch', `/api/admin/users/${id}/role`],
    ['patch', `/api/admin/users/${id}/status`],
    ['get', '/api/admin/audit'],
  ])('%s %s without token -> 401', async (m, p) => {
    expect((await request(app)[m](p)).status).toBe(401);
  });
});

describe('POST /api/events/:id/announcements', () => {
  const post = async (id, body, sub = 'org-1', group = 'organizer') =>
    request(app)
      .post(`/api/events/${id}/announcements`)
      .set(H(await tok(sub, group)))
      .send(body);
  const ann = { subject: 'Room change', body: 'We moved to room B.' };

  test('202: queued asynchronously with the recipient count; message carries the event', async () => {
    const ev = await mkEvent();
    await mkReg(ev._id, 'a1', 'confirmed');
    await mkReg(ev._id, 'a2', 'waitlisted', { waitlistPosition: 1 });
    await mkReg(ev._id, 'a3', 'cancelled');
    const res = await post(ev._id, ann);
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ status: 'queued', recipients: 2 });
    expect(queued()).toHaveLength(1);
    expect(queued()[0]).toMatchObject({
      type: 'ANNOUNCEMENT',
      payload: { eventId: String(ev._id), eventTitle: 'Cloud Day', subject: 'Room change' },
    });
    expect(await Announcement.countDocuments({})).toBe(1);
    expect(tables.audit.some((a) => a.action === 'announcement_queued')).toBe(true);
  });
  test('429 on the 4th announcement within 24 h; older ones do not count; rolled back', async () => {
    const ev = await mkEvent();
    for (let i = 0; i < 3; i += 1) expect((await post(ev._id, ann)).status).toBe(202);
    const blocked = await post(ev._id, ann);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('ANNOUNCEMENT_LIMIT');
    expect(await Announcement.countDocuments({})).toBe(3);
    expect(queued()).toHaveLength(3);
    // createdAt is immutable in Mongoose, so age the rows through the raw collection
    await Announcement.collection.updateMany(
      {},
      { $set: { createdAt: new Date(Date.now() - 25 * HOUR) } },
    );
    expect((await post(ev._id, ann)).status).toBe(202);
  });
  test('the limit is per event', async () => {
    const a = await mkEvent();
    const b = await mkEvent({
      title: 'Other',
      startAt: new Date(Date.now() + 72 * HOUR),
      endAt: new Date(Date.now() + 74 * HOUR),
    });
    for (let i = 0; i < 3; i += 1) await post(a._id, ann);
    expect((await post(b._id, ann)).status).toBe(202);
  });
  test('403 for another organizer and attendees, admin allowed, 404 unknown event', async () => {
    const ev = await mkEvent();
    expect((await post(ev._id, ann, 'org-2')).status).toBe(403);
    expect((await post(ev._id, ann, 'a1', 'attendee')).status).toBe(403);
    expect((await post(ev._id, ann, 'adm', 'admin')).status).toBe(202);
    expect((await post('b'.repeat(24), ann)).status).toBe(404);
    expect((await post('nope', ann)).status).toBe(400);
  });
  test('409 for unpublished events; 400 for invalid or hostile content', async () => {
    const draft = await mkEvent({ status: 'draft' });
    expect((await post(draft._id, ann)).body.error.code).toBe('EVENT_NOT_PUBLISHED');
    const ev = await mkEvent({ title: 'Live' });
    for (const bad of [
      { subject: 'x'.repeat(121), body: 'b' },
      { subject: 'ok subject', body: 'x'.repeat(2001) },
      { subject: 'ok subject', body: '<img src=x onerror=1>' },
      {},
      { ...ann, extra: 1 },
    ]) {
      expect((await post(ev._id, bad)).status).toBe(400);
    }
  });
  test('502 and no stored announcement when the queue is down', async () => {
    const ev = await mkEvent();
    sqs.on(SendMessageCommand).rejects(new Error('queue down'));
    expect((await post(ev._id, ann)).status).toBe(502);
    expect(await Announcement.countDocuments({})).toBe(0);
  });
});

describe('GET /api/events/:id/report', () => {
  let ev;
  beforeEach(async () => {
    ev = await mkEvent({ capacity: 10, seatsTaken: 8 });
    await mkReg(ev._id, 'a1', 'confirmed');
    await mkReg(ev._id, 'a2', 'confirmed');
    await mkReg(ev._id, 'a3', 'checked_in', { checkedInAt: new Date() });
    await mkReg(ev._id, 'a4', 'checked_in', { checkedInAt: new Date() });
    await mkReg(ev._id, 'a5', 'waitlisted', { waitlistPosition: 1 });
    await mkReg(ev._id, 'a6', 'cancelled');
    await Feedback.create({
      eventId: ev._id,
      userId: 'a3',
      userName: 'U',
      registrationId: new mongoose.Types.ObjectId(),
      rating: 5,
    });
    await Feedback.create({
      eventId: ev._id,
      userId: 'a4',
      userName: 'U',
      registrationId: new mongoose.Types.ObjectId(),
      rating: 4,
    });
  });
  const get = async (qs = '', sub = 'org-1', group = 'organizer') =>
    request(app)
      .get(`/api/events/${ev._id}/report${qs}`)
      .set(H(await tok(sub, group)));

  test('JSON report: correct figures', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      event: { title: 'Cloud Day', capacity: 10, seatsTaken: 8 },
      registrationsByStatus: { confirmed: 2, checked_in: 2, waitlisted: 1, cancelled: 1 },
      seatHolders: 4,
      checkInRate: 0.5,
      fillRate: 0.8,
      waitingListLength: 1,
      averageRating: 4.5,
      feedbackCount: 2,
    });
    expect(res.body.registrationsPerDay).toEqual([
      { date: new Date().toISOString().slice(0, 10), count: 6 },
    ]);
  });
  test('CSV report: text/csv attachment, tickets hidden for waitlisted/cancelled', async () => {
    const res = await get('?format=csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toContain(`report-${ev._id}.csv`);
    const lines = res.text.trim().split('\r\n');
    expect(lines[0]).toBe(
      'Name,Email,Status,Waitlist position,Ticket code,Registered at,Checked in at',
    );
    expect(lines).toHaveLength(7);
    expect(lines.find((l) => l.includes('a5@example.com'))).toMatch(/waitlisted,1,,/);
  });
  test('CSV injection: malicious names are exported as text', async () => {
    await mkReg(ev._id, 'evil', 'confirmed', {
      userName: '=HYPERLINK("http://evil.test","click")',
    });
    const res = await get('?format=csv');
    const row = res.text.split('\r\n').find((l) => l.includes('evil@example.com'));
    expect(row.startsWith(`"'=HYPERLINK(`)).toBe(true);
  });
  test('403 for other organizers and attendees; admin ok; 404; 400 for bad format', async () => {
    expect((await get('', 'org-2')).status).toBe(403);
    expect((await get('', 'a1', 'attendee')).status).toBe(403);
    expect((await get('', 'adm', 'admin')).status).toBe(200);
    expect((await get('?format=xml')).status).toBe(400);
    expect(
      (
        await request(app)
          .get(`/api/events/${'c'.repeat(24)}/report`)
          .set(H(await tok('org-1', 'organizer')))
      ).status,
    ).toBe(404);
  });
});

describe('GET /api/notifications/me', () => {
  const seed = async (userId, n) => {
    for (let i = 0; i < n; i += 1) {
      tables.notifications.set(`${userId}|2030-01-01T10:00:0${i}.000Z#m${i}`, {
        userId,
        sk: `2030-01-01T10:00:0${i}.000Z#m${i}`,
        type: 'WAITLISTED',
        eventId: 'e1',
        subject: `Subject ${i}`,
        status: 'sent',
        createdAt: `2030-01-01T10:00:0${i}.000Z`,
        messageId: 'secret-ses-id',
      });
    }
  };
  test("returns only the caller's notifications, newest first, without internal fields", async () => {
    await seed('a1', 3);
    await seed('a2', 2);
    const res = await request(app)
      .get('/api/notifications/me')
      .set(H(await tok('a1')));
    expect(res.status).toBe(200);
    expect(res.body.items.map((n) => n.subject)).toEqual(['Subject 2', 'Subject 1', 'Subject 0']);
    expect(JSON.stringify(res.body)).not.toMatch(/secret-ses-id|a2/);
  });
  test('cursor pagination; a token for another user is rejected', async () => {
    await seed('a1', 3);
    await seed('a2', 3);
    const first = await request(app)
      .get('/api/notifications/me?limit=2')
      .set(H(await tok('a1')));
    expect(first.body.items).toHaveLength(2);
    expect(first.body.nextToken).toBeTruthy();
    const second = await request(app)
      .get(`/api/notifications/me?limit=2&nextToken=${first.body.nextToken}`)
      .set(H(await tok('a1')));
    expect(second.body.items.map((n) => n.subject)).toEqual(['Subject 0']);
    expect(second.body.nextToken).toBeNull();
    const stolen = await request(app)
      .get(`/api/notifications/me?limit=2&nextToken=${first.body.nextToken}`)
      .set(H(await tok('a2')));
    expect(stolen.status).toBe(400);
    expect(
      (
        await request(app)
          .get('/api/notifications/me?nextToken=garbage')
          .set(H(await tok('a1')))
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .get('/api/notifications/me?limit=500')
          .set(H(await tok('a1')))
      ).status,
    ).toBe(400);
  });
});

describe('admin endpoints', () => {
  const as = async (method, path, body, sub = 'adm', group = 'admin') => {
    const t = await tok(sub, group);
    return request(app)[method](path).set(H(t)).send(body);
  };

  test('every admin route is 403 for attendees and organizers', async () => {
    const id = 'a'.repeat(24);
    for (const [sub, group] of [
      ['a1', 'attendee'],
      ['org-1', 'organizer'],
    ]) {
      for (const [m, p, b] of [
        ['get', '/api/admin/stats'],
        ['get', '/api/admin/users'],
        ['patch', `/api/admin/users/${id}/role`, { role: 'admin' }],
        ['patch', `/api/admin/users/${id}/status`, { status: 'disabled' }],
        ['get', '/api/admin/audit'],
      ]) {
        expect((await as(m, p, b, sub, group)).status).toBe(403);
      }
    }
  });

  test('GET /users: filters, search (regex-safe) and pagination', async () => {
    await User.create({
      cognitoSub: 's1',
      name: 'Alice Admin',
      email: 'alice@example.com',
      role: 'admin',
    });
    await User.create({
      cognitoSub: 's2',
      name: 'Bob Builder',
      email: 'bob@example.com',
      role: 'organizer',
    });
    await User.create({
      cognitoSub: 's3',
      name: 'Carol C',
      email: 'carol@example.com',
      status: 'disabled',
    });
    expect((await as('get', '/api/admin/users')).body.total).toBe(3);
    expect(
      (await as('get', '/api/admin/users?role=organizer')).body.items.map((u) => u.name),
    ).toEqual(['Bob Builder']);
    expect((await as('get', '/api/admin/users?status=disabled')).body.total).toBe(1);
    expect((await as('get', '/api/admin/users?q=ALICE')).body.total).toBe(1);
    expect((await as('get', '/api/admin/users?q=.*')).body.total).toBe(0);
    expect((await as('get', '/api/admin/users?pageSize=2&page=2')).body.items).toHaveLength(1);
    expect((await as('get', '/api/admin/users?role=root')).status).toBe(400);
    expect(JSON.stringify((await as('get', '/api/admin/users')).body)).not.toMatch(/cognitoSub|s1/);
  });

  test('PATCH role: Cognito groups + mirror updated, sessions revoked, audited', async () => {
    const u = await User.create({
      cognitoSub: 's2',
      name: 'Bob',
      email: 'bob@example.com',
      role: 'attendee',
    });
    const res = await as('patch', `/api/admin/users/${u._id}/role`, { role: 'organizer' });
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('organizer');
    expect((await User.findById(u._id)).role).toBe('organizer');
    expect(cognito.commandCalls(AdminAddUserToGroupCommand)[0].args[0].input).toMatchObject({
      Username: 'bob@example.com',
      GroupName: 'organizer',
    });
    expect(
      cognito
        .commandCalls(AdminRemoveUserFromGroupCommand)
        .map((c) => c.args[0].input.GroupName)
        .sort(),
    ).toEqual(['admin', 'attendee']);
    expect(cognito.commandCalls(AdminUserGlobalSignOutCommand)).toHaveLength(1);
    expect(
      tables.audit.some((a) => a.action === 'role_change_to_organizer' && a.result === 'success'),
    ).toBe(true);
  });
  test('PATCH role: 409 on self, 400 for unknown role / extra fields, 404 unknown user, same role is a no-op', async () => {
    const self = await User.create({
      cognitoSub: 'adm',
      name: 'Root',
      email: 'root@example.com',
      role: 'admin',
    });
    const own = await as('patch', `/api/admin/users/${self._id}/role`, { role: 'attendee' });
    expect(own.status).toBe(409);
    expect(own.body.error.code).toBe('SELF_ROLE_CHANGE');
    expect(cognito.commandCalls(AdminAddUserToGroupCommand)).toHaveLength(0);
    const u = await User.create({
      cognitoSub: 's2',
      name: 'Bob',
      email: 'bob@example.com',
      role: 'attendee',
    });
    expect(
      (await as('patch', `/api/admin/users/${u._id}/role`, { role: 'superadmin' })).status,
    ).toBe(400);
    expect(
      (await as('patch', `/api/admin/users/${u._id}/role`, { role: 'admin', email: 'x' })).status,
    ).toBe(400);
    expect(
      (await as('patch', `/api/admin/users/${'f'.repeat(24)}/role`, { role: 'admin' })).status,
    ).toBe(404);
    expect((await as('patch', `/api/admin/users/${u._id}/role`, { role: 'attendee' })).status).toBe(
      200,
    );
    expect(cognito.commandCalls(AdminAddUserToGroupCommand)).toHaveLength(0);
  });
  test('PATCH status: disable (+ global sign-out) and enable; self-protection', async () => {
    const u = await User.create({ cognitoSub: 's2', name: 'Bob', email: 'bob@example.com' });
    const off = await as('patch', `/api/admin/users/${u._id}/status`, { status: 'disabled' });
    expect(off.body.status).toBe('disabled');
    expect(cognito.commandCalls(AdminDisableUserCommand)).toHaveLength(1);
    expect(cognito.commandCalls(AdminUserGlobalSignOutCommand)).toHaveLength(1);
    expect(
      (await as('patch', `/api/admin/users/${u._id}/status`, { status: 'active' })).body.status,
    ).toBe('active');
    expect(cognito.commandCalls(AdminEnableUserCommand)).toHaveLength(1);
    const self = await User.create({
      cognitoSub: 'adm',
      name: 'Root',
      email: 'root@example.com',
      role: 'admin',
    });
    expect(
      (await as('patch', `/api/admin/users/${self._id}/status`, { status: 'disabled' })).body.error
        .code,
    ).toBe('SELF_STATUS_CHANGE');
    expect(
      (await as('patch', `/api/admin/users/${u._id}/status`, { status: 'deleted' })).status,
    ).toBe(400);
  });
  test('a Cognito failure leaves the mirror untouched', async () => {
    const u = await User.create({
      cognitoSub: 's2',
      name: 'Bob',
      email: 'bob@example.com',
      role: 'attendee',
    });
    cognito.on(AdminAddUserToGroupCommand).rejects(new Error('cognito down'));
    expect(
      (await as('patch', `/api/admin/users/${u._id}/role`, { role: 'organizer' })).status,
    ).toBe(500);
    expect((await User.findById(u._id)).role).toBe('attendee');
  });

  test('GET /stats: totals, fill rate, top events and last-24h security counters', async () => {
    await User.create({ cognitoSub: 's1', name: 'A', email: 'a@example.com', role: 'attendee' });
    await User.create({ cognitoSub: 's2', name: 'B', email: 'b@example.com', role: 'attendee' });
    await User.create({ cognitoSub: 's3', name: 'C', email: 'c@example.com', role: 'organizer' });
    const e1 = await mkEvent({ title: 'Big', capacity: 10, seatsTaken: 10 });
    await mkEvent({
      title: 'Half',
      capacity: 10,
      seatsTaken: 5,
      startAt: new Date(Date.now() + 72 * HOUR),
      endAt: new Date(Date.now() + 74 * HOUR),
    });
    await mkEvent({
      title: 'Draft',
      status: 'draft',
      startAt: new Date(Date.now() + 96 * HOUR),
      endAt: new Date(Date.now() + 98 * HOUR),
    });
    await mkReg(e1._id, 'a1', 'confirmed');
    await mkReg(e1._id, 'a2', 'waitlisted', { waitlistPosition: 1 });
    // audit: 2 failed logins + 1 forbidden in the window, 1 old failed login outside it
    const now = new Date();
    const mk = (over) => ({
      date: now.toISOString().slice(0, 10),
      sk: `${now.toISOString()}#${Math.random()}`,
      actorSub: 'x',
      actorRole: 'none',
      ...over,
    });
    tables.audit.push(
      mk({ action: 'login', result: 'failed', statusCode: 401 }),
      mk({ action: 'login', result: 'failed', statusCode: 401 }),
      mk({ action: 'forbidden', result: 'denied', statusCode: 403 }),
      mk({ action: 'login', result: 'success', statusCode: 200 }),
    );
    tables.audit.push({
      ...mk({ action: 'login', result: 'failed', statusCode: 401 }),
      date: '2020-01-01',
      sk: '2020-01-01T00:00:00.000Z#old',
    });
    const res = await as('get', '/api/admin/stats');
    expect(res.status).toBe(200);
    expect(res.body.usersByRole).toEqual({ attendee: 2, organizer: 1 });
    expect(res.body.eventsByStatus).toEqual({ published: 2, draft: 1 });
    expect(res.body.registrations).toEqual({ total: 2, byStatus: { confirmed: 1, waitlisted: 1 } });
    expect(res.body.averageFillRate).toBe(0.75);
    expect(res.body.topEvents.map((e) => e.title)).toEqual(['Big', 'Half']);
    expect(res.body.last24h).toEqual({ failedLogins: 2, forbiddenResponses: 1 });
  });

  test('GET /audit: by date and result; validation', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const row = (sk, result, action) => ({
      date: today,
      sk,
      actorSub: 'x',
      actorRole: 'none',
      action,
      result,
      statusCode: 403,
    });
    tables.audit.push(
      row(`${today}T10:00:00.000Z#1`, 'denied', 'forbidden'),
      row(`${today}T11:00:00.000Z#2`, 'success', 'login'),
      row(`${today}T12:00:00.000Z#3`, 'denied', 'forbidden'),
    );
    const all = await as('get', '/api/admin/audit');
    expect(all.body.items).toHaveLength(3);
    expect(all.body.items[0].sk).toContain('12:00');
    expect((await as('get', '/api/admin/audit?result=denied')).body.items).toHaveLength(2);
    expect((await as('get', '/api/admin/audit?date=1999-01-01')).body.items).toHaveLength(0);
    expect((await as('get', '/api/admin/audit?date=yesterday')).status).toBe(400);
    expect((await as('get', '/api/admin/audit?result=weird')).status).toBe(400);
  });

  test('the audit endpoint sees records written by the platform itself (403 -> audit row)', async () => {
    await request(app)
      .get('/api/admin/stats')
      .set(H(await tok('a1')));
    const rows = (await as('get', '/api/admin/audit?result=denied')).body.items;
    expect(
      rows.some((r) => r.action === 'forbidden' && r.statusCode === 403 && r.actorSub === 'a1'),
    ).toBe(true);
    expect(typeof recordAudit).toBe('function');
  });
});
