const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
const shared = require('@cloudevents/shared');
const Event = require('../../../event-service/src/models/event.model');
const Venue = require('../../../event-service/src/models/venue.model');
const Registration = require('../../../registration-service/src/models/registration.model');
const { processEnvelope } = require('../../src/services/delivery.service');
const { sendRemindersForEvent, sweep } = require('../../src/services/reminder.service');
const { handler: consumer } = require('../../src/handlers/queueConsumer');
const { handler: reminderHandler } = require('../../src/handlers/reminder');
const { installFakeTables } = require('../../../../tests/helpers/fakeDynamo');

const ddb = mockClient(DynamoDBDocumentClient);
const ses = mockClient(SESClient);
const secrets = mockClient(SecretsManagerClient);
let mongod;
let tables;
let venue;
let indoor;
const HOUR = 36e5;

// the queue consumer / reminder handlers open the DB through Secrets Manager; tests are already connected

const envelope = (type, payload, id = 'msg-0001-abcdef') =>
  JSON.stringify({ id, type, version: 1, occurredAt: '2030-01-01T10:00:00.000Z', payload });
const emails = () => ses.commandCalls(SendEmailCommand).map((c) => c.args[0].input);

const mkEvent = (o = {}) =>
  Event.create({
    title: 'Cloud Day',
    category: 'meetup',
    startAt: new Date(Date.now() + 5 * HOUR),
    endAt: new Date(Date.now() + 7 * HOUR),
    venueId: venue._id,
    organizerId: 'org-1',
    capacity: 10,
    status: 'published',
    ...o,
  });
const mkReg = (eventId, userId, status = 'confirmed', o = {}) =>
  Registration.create({
    eventId,
    userId,
    userName: `User ${userId}`,
    userEmail: `${userId}@example.com`,
    eventTitle: 'Cloud Day',
    eventStartAt: new Date(Date.now() + 5 * HOUR),
    eventEndAt: new Date(Date.now() + 7 * HOUR),
    status,
    ...(status === 'confirmed' || status === 'checked_in'
      ? { ticketCode: `CE-${userId.toUpperCase().padEnd(4, 'X').slice(0, 4)}-AAAA` }
      : {}),
    ...o,
  });

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Event.init(), Venue.init(), Registration.init()]);
  venue = await Venue.create({
    name: 'Open Air Park',
    address: '1 Park Rd',
    city: 'Cairo',
    location: { lat: 30, lng: 31 },
    maxCapacity: 500,
    isOutdoor: true,
    createdBy: 'org-1',
  });
  indoor = await Venue.create({
    name: 'Hall',
    address: '2 Hall Rd',
    city: 'Cairo',
    location: { lat: 30, lng: 31 },
    maxCapacity: 500,
    isOutdoor: false,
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
  ses.reset();
  secrets.reset();
  // handlers open the DB via Secrets Manager; hand them the in-memory server URI (same as the open connection)
  secrets.on(GetSecretValueCommand).callsFake(() => ({ SecretString: mongod.getUri() }));
  tables = installFakeTables(ddb);
  ses
    .on(SendEmailCommand)
    .callsFake(() => ({ MessageId: `ses-${Math.random().toString(36).slice(2)}` }));
  await Promise.all([Event.deleteMany({}), Registration.deleteMany({})]);
});

describe('queue consumer: single-recipient messages', () => {
  const payload = {
    registrationId: 'r1',
    eventId: 'e1',
    eventTitle: 'Cloud Day',
    startAt: '2030-03-05T10:00:00Z',
    userId: 'u1',
    userName: 'Alice',
    userEmail: 'alice@example.com',
    ticketCode: 'CE-AAAA-BBBB',
    venue: { name: 'Hall' },
  };

  test('REGISTRATION_CONFIRMED -> one e-mail to the attendee and a `sent` record with the SES id', async () => {
    const res = await processEnvelope(envelope('REGISTRATION_CONFIRMED', payload));
    expect(res).toMatchObject({ type: 'REGISTRATION_CONFIRMED', sent: 1, duplicates: 0 });
    expect(emails()).toHaveLength(1);
    expect(emails()[0]).toMatchObject({
      Source: 'noreply@cloudevents.example',
      Destination: { ToAddresses: ['alice@example.com'] },
    });
    expect(emails()[0].Message.Body.Text.Data).toContain('CE-AAAA-BBBB');
    const rec = [...tables.notifications.values()][0];
    expect(rec).toMatchObject({
      userId: 'u1',
      type: 'REGISTRATION_CONFIRMED',
      status: 'sent',
      eventId: 'e1',
    });
    expect(rec.messageId).toMatch(/^ses-/);
  });

  test('every single-recipient type is delivered', async () => {
    for (const type of ['WAITLISTED', 'WAITLIST_PROMOTED', 'REGISTRATION_CANCELLED']) {
      await processEnvelope(
        envelope(type, { ...payload, waitlistPosition: 2 }, `msg-${type}-0001`),
      );
    }
    expect(emails()).toHaveLength(3);
  });

  test('redelivery of the same SQS message does not e-mail twice (idempotent)', async () => {
    const body = envelope('REGISTRATION_CONFIRMED', payload);
    await processEnvelope(body);
    const again = await processEnvelope(body);
    expect(again).toMatchObject({ sent: 0, duplicates: 1 });
    expect(emails()).toHaveLength(1);
    expect(tables.notifications.size).toBe(1);
  });

  test('SES failure -> record `failed`, error thrown; the retry sends exactly once', async () => {
    const body = envelope('REGISTRATION_CONFIRMED', payload);
    ses.reset();
    ses
      .on(SendEmailCommand)
      .rejectsOnce(Object.assign(new Error('throttled'), { name: 'Throttling' }));
    await expect(processEnvelope(body)).rejects.toThrow(/1 of 1 deliveries failed/);
    expect([...tables.notifications.values()][0]).toMatchObject({
      status: 'failed',
      errorName: 'Throttling',
    });
    ses.on(SendEmailCommand).resolves({ MessageId: 'ok-1' });
    await processEnvelope(body);
    expect([...tables.notifications.values()][0]).toMatchObject({
      status: 'sent',
      messageId: 'ok-1',
    });
    expect(emails()).toHaveLength(2); // 1 failed attempt + 1 successful one
  });

  test('malformed or unknown messages throw (they end up in the DLQ)', async () => {
    await expect(processEnvelope('not json')).rejects.toThrow();
    await expect(processEnvelope(envelope('MYSTERY', {}))).rejects.toThrow();
    await expect(
      processEnvelope(envelope('REGISTRATION_CONFIRMED', { eventId: 'e' })),
    ).rejects.toThrow(/no recipient/);
    expect(emails()).toHaveLength(0);
  });

  test('HTML in user-controlled fields never reaches the e-mail markup', async () => {
    await processEnvelope(
      envelope('REGISTRATION_CONFIRMED', {
        ...payload,
        userName: '<script>x</script>',
        eventTitle: '<b>Boss</b>',
      }),
    );
    expect(emails()[0].Message.Body.Html.Data).not.toMatch(/<script>|<b>Boss/);
  });
});

describe('queue consumer: broadcasts', () => {
  test('EVENT_CANCELLED goes to confirmed + waitlisted attendees only', async () => {
    const ev = await mkEvent();
    await mkReg(ev._id, 'a1');
    await mkReg(ev._id, 'a2', 'waitlisted', { waitlistPosition: 1 });
    await mkReg(ev._id, 'a3', 'cancelled');
    const res = await processEnvelope(
      envelope('EVENT_CANCELLED', {
        eventId: String(ev._id),
        title: 'Cloud Day',
        startAt: ev.startAt,
      }),
    );
    expect(res.sent).toBe(2);
    expect(
      emails()
        .map((e) => e.Destination.ToAddresses[0])
        .sort(),
    ).toEqual(['a1@example.com', 'a2@example.com']);
  });

  test('ANNOUNCEMENT reaches checked-in attendees too; each user gets their own record', async () => {
    const ev = await mkEvent();
    await mkReg(ev._id, 'a1');
    await mkReg(ev._id, 'a2', 'checked_in');
    await mkReg(ev._id, 'a3', 'cancelled');
    const res = await processEnvelope(
      envelope('ANNOUNCEMENT', {
        eventId: String(ev._id),
        eventTitle: 'Cloud Day',
        subject: 'Room change',
        body: 'Now in B',
      }),
    );
    expect(res.sent).toBe(2);
    expect(emails()[0].Message.Subject.Data).toBe('[Cloud Day] Room change');
    expect([...tables.notifications.values()].map((n) => n.userId).sort()).toEqual(['a1', 'a2']);
  });

  test('a partial failure is retried and only the missing recipient is e-mailed', async () => {
    const ev = await mkEvent();
    await mkReg(ev._id, 'a1');
    await mkReg(ev._id, 'a2');
    const body = envelope('EVENT_UPDATED', {
      eventId: String(ev._id),
      title: 'Cloud Day',
      startAt: ev.startAt,
      changes: ['time'],
    });
    ses.reset();
    ses
      .on(SendEmailCommand)
      .resolvesOnce({ MessageId: 'm1' })
      .rejectsOnce(new Error('boom'))
      .resolves({ MessageId: 'm3' });
    await expect(processEnvelope(body)).rejects.toThrow();
    const retry = await processEnvelope(body);
    expect(retry).toMatchObject({ sent: 1, duplicates: 1 });
    expect([...tables.notifications.values()].every((n) => n.status === 'sent')).toBe(true);
  });
});

describe('SQS handler (partial batch response)', () => {
  test('returns only the failed message ids', async () => {
    const good = envelope(
      'REGISTRATION_CONFIRMED',
      { eventId: 'e1', eventTitle: 'T', userId: 'u1', userEmail: 'u1@example.com', userName: 'U' },
      'good-message-1',
    );
    const res = await consumer({
      Records: [
        { messageId: 'sqs-1', body: good },
        { messageId: 'sqs-2', body: '{"broken":true}' },
        { messageId: 'sqs-3', body: 'not json' },
      ],
    });
    expect(res.batchItemFailures).toEqual([
      { itemIdentifier: 'sqs-2' },
      { itemIdentifier: 'sqs-3' },
    ]);
    expect(emails()).toHaveLength(1);
  });
});

describe('reminders', () => {
  const forecast = (pop, conditionId = 500) => [
    {
      at: new Date(Date.now() + 5 * HOUR),
      temp: 20,
      description: 'rain',
      conditionId,
      pop,
      windSpeed: 1,
      rainMm: 2,
    },
  ];

  test('confirmed attendees get one reminder; outdoor + rain adds the warning', async () => {
    const ev = await mkEvent();
    await mkReg(ev._id, 'a1');
    await mkReg(ev._id, 'a2');
    await mkReg(ev._id, 'a3', 'waitlisted', { waitlistPosition: 1 });
    await mkReg(ev._id, 'a4', 'cancelled');
    jest.spyOn(shared, 'fetchForecast').mockResolvedValue(forecast(0.8));
    const res = await sendRemindersForEvent(String(ev._id));
    expect(res).toMatchObject({
      sent: 2,
      duplicates: 0,
      failed: 0,
      weatherWarning: 'OUTDOOR_RAIN_RISK',
    });
    expect(emails()).toHaveLength(2);
    expect(emails()[0].Message.Body.Text.Data).toMatch(/rain or storms/);
    expect(emails()[0].Message.Body.Text.Data).toContain('Open Air Park');
  });

  test('running it twice (schedule + sweep) never e-mails the same person twice', async () => {
    const ev = await mkEvent();
    await mkReg(ev._id, 'a1');
    jest.spyOn(shared, 'fetchForecast').mockResolvedValue(forecast(0));
    await sendRemindersForEvent(String(ev._id));
    const again = await sendRemindersForEvent(String(ev._id));
    expect(again).toMatchObject({ sent: 0, duplicates: 1 });
    expect(emails()).toHaveLength(1);
  });

  test('no warning for fine weather, indoor venues, or when the weather API fails', async () => {
    const outdoor = await mkEvent();
    await mkReg(outdoor._id, 'a1');
    jest.spyOn(shared, 'fetchForecast').mockResolvedValue(forecast(0.05, 800));
    expect((await sendRemindersForEvent(String(outdoor._id))).weatherWarning).toBeNull();

    const hall = await mkEvent({ venueId: indoor._id, title: 'Indoor' });
    await mkReg(hall._id, 'a2');
    shared.fetchForecast.mockClear();
    expect((await sendRemindersForEvent(String(hall._id))).weatherWarning).toBeNull();
    expect(shared.fetchForecast).not.toHaveBeenCalled();

    const broken = await mkEvent({
      title: 'Broken weather',
      startAt: new Date(Date.now() + 6 * HOUR),
      endAt: new Date(Date.now() + 8 * HOUR),
    });
    await mkReg(broken._id, 'a3');
    shared.fetchForecast.mockRejectedValue(new Error('upstream down'));
    const res = await sendRemindersForEvent(String(broken._id));
    expect(res).toMatchObject({ sent: 1, weatherWarning: null }); // reminder still goes out
  });

  test('skips cancelled, started and unknown events', async () => {
    const cancelled = await mkEvent({ status: 'cancelled' });
    const started = await mkEvent({
      startAt: new Date(Date.now() - HOUR),
      endAt: new Date(Date.now() + HOUR),
    });
    await mkReg(cancelled._id, 'a1');
    expect((await sendRemindersForEvent(String(cancelled._id))).skipped).toBe('STATUS_cancelled');
    expect((await sendRemindersForEvent(String(started._id))).skipped).toBe('ALREADY_STARTED');
    expect((await sendRemindersForEvent(String(new mongoose.Types.ObjectId()))).skipped).toBe(
      'EVENT_NOT_FOUND',
    );
    expect(emails()).toHaveLength(0);
  });

  test('sweep: only published events within 24 h whose schedule is missing', async () => {
    jest.spyOn(shared, 'fetchForecast').mockResolvedValue(forecast(0));
    const soon = await mkEvent({ title: 'Soon', reminderScheduled: false });
    const scheduled = await mkEvent({
      title: 'Has schedule',
      reminderScheduled: true,
      startAt: new Date(Date.now() + 6 * HOUR),
      endAt: new Date(Date.now() + 8 * HOUR),
    });
    const far = await mkEvent({
      title: 'Far',
      reminderScheduled: false,
      startAt: new Date(Date.now() + 72 * HOUR),
      endAt: new Date(Date.now() + 74 * HOUR),
    });
    for (const e of [soon, scheduled, far]) await mkReg(e._id, `u${e.title.length}`);
    const res = await sweep();
    expect(res.swept).toBe(1);
    expect(res.results[0].eventId).toBe(String(soon._id));
    expect(emails()).toHaveLength(1);
  });

  test('Lambda handler: {eventId} -> that event, {} -> sweep, bad id rejected', async () => {
    const ev = await mkEvent({ reminderScheduled: true });
    await mkReg(ev._id, 'a1');
    jest.spyOn(shared, 'fetchForecast').mockResolvedValue(forecast(0));
    expect((await reminderHandler({ eventId: String(ev._id) })).sent).toBe(1);
    expect((await reminderHandler({})).swept).toBe(0);
    await expect(reminderHandler({ eventId: { $ne: null } })).rejects.toThrow();
  });
});
