const t = require('./setup');
const emailService = require('../services/emailService');
const notificationService = require('../services/notificationService');
const registrationService = require('../services/registrationService');
const metricsService = require('../services/metricsService');
const storageService = require('../services/storageService');
const { runReminderJob } = require('../jobs/reminderJob');
const scheduler = require('../jobs/scheduler');
const worker = require('../jobs/queueWorker');

const {
  api,
  createUser,
  createUsers,
  createEvent,
  createRegistration,
  register,
  expectError,
  soon,
  day,
  mocks,
  MISSING_ID,
} = t;
const { Event, Notification } = t.models;
const it = t.suite('NOT');

const QUEUE_URL = 'http://localhost:4566/000000000000/cloudevents';

async function withAttendees(count = 2, eventFields) {
  const organizer = await createUser('organizer');
  const event = await createEvent(organizer, eventFields);
  const attendees = await createUsers(count);
  for (const attendee of attendees) await createRegistration(event, attendee);
  return { organizer, event, attendees };
}

const announce = (user, body) => api('post', '/api/notifications/announce', user).send(body);
const message = (event, extra = {}) => ({
  eventId: event.id,
  subject: 'Room change',
  message: 'Please use the second entrance.',
  ...extra,
});

describe('POST /api/notifications/announce', () => {
  it('Announce to confirmed and checked-in attendees', '202 and one log entry per recipient', async () => {
    const { organizer, event, attendees } = await withAttendees(2);
    await createRegistration(event, await createUser(), 'checked-in');
    await createRegistration(event, await createUser(), 'waiting', { waitlistPosition: 1 });
    await createRegistration(event, await createUser(), 'cancelled');
    const send = jest.spyOn(emailService, 'send');

    const res = await announce(organizer, message(event));
    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({ recipients: 3, queued: 3 });
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[0][0]).toMatchObject({ to: attendees[0].email, subject: 'Room change' });
    expect(send.mock.calls[0][0].text).toContain('second entrance');
    const log = await Notification.find({ type: 'announcement' });
    expect(log).toHaveLength(3);
    expect(log.every((n) => n.status === 'sent' && n.sentAt)).toBe(true);
  });

  it('Email provider fails during an announcement', '202, entries recorded as failed', async () => {
    t.env.emailTransport = 'ses';
    mocks.ses.mockRejectedValue(new Error('Email address is not verified'));
    const { organizer, event } = await withAttendees(2);

    const res = await announce(organizer, message(event));
    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({ recipients: 2, queued: 0 });
    const log = await Notification.find();
    expect(log.map((n) => n.status)).toEqual(['failed', 'failed']);
    expect(log[0].error).toContain('not verified');
    expect(log[0].sentAt).toBeNull();
  });

  it('One recipient fails, the others succeed', 'queued counts only the successful ones', async () => {
    t.env.emailTransport = 'ses';
    mocks.ses.mockRejectedValueOnce(new Error('mailbox full'));
    const { organizer, event } = await withAttendees(3);
    const res = await announce(organizer, message(event));
    expect(res.body.data).toEqual({ recipients: 3, queued: 2 });
  });

  it('Script tag in the message', 'tag removed from the email', async () => {
    const { organizer, event } = await withAttendees(1);
    const send = jest.spyOn(emailService, 'send');
    await announce(organizer, message(event, { message: 'Hi<script>x()</script> all' })).expect(202);
    expect(send.mock.calls[0][0].html).not.toContain('<script');
    expect(send.mock.calls[0][0].text).toContain('Hi all');
  });

  it.each(
    [
      ['Missing subject', '400', { subject: undefined }],
      ['Missing message', '400', { message: undefined }],
      ['Subject with a line break (header injection)', '400', { subject: 'Hi\r\nBcc: x@example.test' }],
      ['Message over 2000 characters', '400', { message: 'x'.repeat(2001) }],
      ['Malformed eventId', '400', { eventId: 'abc' }],
    ],
    async (change) => {
      const { organizer, event } = await withAttendees(1);
      expectError(await announce(organizer, message(event, change)), 400);
      expect(await Notification.countDocuments()).toBe(0);
    }
  );

  it('Unknown event', '404', async () => {
    const res = await announce(await createUser('organizer'), message({ id: MISSING_ID }));
    expectError(res, 404);
  });

  it('No confirmed attendees', '409', async () => {
    const { organizer, event } = await withAttendees(0);
    expectError(await announce(organizer, message(event)), 409);
  });

  it('Another organizer announces', '403', async () => {
    const { event } = await withAttendees(1);
    expectError(await announce(await createUser('organizer'), message(event)), 403);
  });

  it('Attendee announces', '403', async () => {
    expectError(await announce(await createUser('attendee'), {}), 403);
  });

  it('Announce without a token', '401', async () => {
    expectError(await announce(null, {}), 401);
  });
});

describe('GET /api/notifications/event/:eventId', () => {
  const read = (eventId, user, query = '') =>
    api('get', `/api/notifications/event/${eventId}${query}`, user);

  it('Search the notification log', '200 filtered by type and status with pagination', async () => {
    const { organizer, event, attendees } = await withAttendees(2);
    const entry = (type, status) => ({
      eventId: event._id,
      userId: attendees[0].id,
      type,
      status,
      subject: type,
    });
    await Notification.create([
      entry('announcement', 'sent'),
      entry('announcement', 'failed'),
      entry('reminder', 'sent'),
    ]);

    const all = await read(event.id, organizer, '?limit=2');
    expect(all.status).toBe(200);
    expect(all.body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(all.body.data[0].user.email).toBe(attendees[0].email);
    const filtered = await read(event.id, organizer, '?type=announcement&status=failed');
    expect(filtered.body.data).toHaveLength(1);
  });

  it.each(
    [
      ['Unknown type filter', '400', '?type=sms'],
      ['Unknown status filter', '400', '?status=pending'],
    ],
    async (query) => {
      const { organizer, event } = await withAttendees(0);
      expectError(await read(event.id, organizer, query), 400);
    }
  );

  it('Another organizer', '403', async () => {
    const { event } = await withAttendees(0);
    expectError(await read(event.id, await createUser('organizer')), 403);
  });

  it('Attendee', '403', async () => {
    expectError(await read(MISSING_ID, await createUser()), 403);
  });

  it('Without a token', '401', async () => {
    expectError(await read(MISSING_ID), 401);
  });

  it('Missing event', '404', async () => {
    expectError(await read(MISSING_ID, await createUser('organizer')), 404);
  });

  it('Malformed event id', '400', async () => {
    expectError(await read('abc', await createUser('organizer')), 400);
  });
});

describe('Email failures never fail the main request', () => {
  it('Registration while SES is down', '201 and the notification is recorded as failed', async () => {
    t.env.emailTransport = 'ses';
    mocks.ses.mockRejectedValue(new Error('SES unavailable'));
    const event = await createEvent(await createUser('organizer'));
    const res = await api('post', '/api/registrations', await createUser()).send({
      eventId: event.id,
    });
    expect(res.status).toBe(201);
    expect(await Notification.findOne()).toMatchObject({ type: 'confirmation', status: 'failed' });
  });

  it('Event cancellation while SES is down', '200', async () => {
    t.env.emailTransport = 'ses';
    mocks.ses.mockRejectedValue(new Error('SES unavailable'));
    const { organizer, event } = await withAttendees(1);
    await api('patch', `/api/events/${event.id}/cancel`, organizer).expect(200);
    expect(await Notification.countDocuments({ status: 'failed' })).toBe(1);
  });

  it('Notification database write fails', 'registration still 201', async () => {
    jest.spyOn(Notification, 'create').mockRejectedValue(new Error('disk full'));
    const event = await createEvent(await createUser('organizer'));
    await register(event, await createUser());
  });

  it('Recipient lookup fails while an event is updated', '200', async () => {
    const { organizer, event } = await withAttendees(1);
    jest.spyOn(registrationService, 'getRecipients').mockRejectedValue(new Error('boom'));
    await api('put', `/api/events/${event.id}`, organizer).send({ date: day(8) }).expect(200);
    await api('patch', `/api/events/${event.id}/cancel`, organizer).expect(200);
  });
});

describe('Reminders', () => {
  const run = async () =>
    api('post', '/api/notifications/reminders/run', await createUser('admin'));

  it('Run reminders for an event starting within 24 hours', '200, forecast included in the email', async () => {
    const { event } = await withAttendees(2, soon());
    await createRegistration(event, await createUser(), 'waiting', { waitlistPosition: 1 });
    const send = jest.spyOn(emailService, 'send');

    const res = await run();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ eventsProcessed: 1, emailsSent: 2 });
    expect(send.mock.calls[0][0].text).toContain('Weather forecast: Partly cloudy');
    expect(await Notification.countDocuments({ type: 'reminder' })).toBe(2);
    expect((await Event.findById(event._id)).reminderSentAt).toBeInstanceOf(Date);
  });

  it('Run reminders twice', 'second run sends nothing', async () => {
    await withAttendees(1, soon());
    await run();
    const res = await run();
    expect(res.body.data).toEqual({ eventsProcessed: 0, emailsSent: 0 });
  });

  it('Two runs at the same time', 'each attendee emailed once', async () => {
    await withAttendees(2, soon());
    await Promise.all([runReminderJob(), runReminderJob()]);
    expect(await Notification.countDocuments({ type: 'reminder' })).toBe(2);
  });

  it('Weather service fails', 'reminder sent without a forecast', async () => {
    mocks.axios.mockRejectedValue(new Error('timeout'));
    await withAttendees(1, soon());
    const send = jest.spyOn(emailService, 'send');
    const res = await run();
    expect(res.body.data).toEqual({ eventsProcessed: 1, emailsSent: 1 });
    expect(send.mock.calls[0][0].text).not.toContain('Weather forecast');
  });

  it('Events outside the window, drafts and already started events', 'not processed', async () => {
    await withAttendees(1, { date: day(3) });
    await withAttendees(1, { ...soon(), status: 'draft' });
    await withAttendees(1, { date: day(-1) });
    expect((await run()).body.data).toEqual({ eventsProcessed: 0, emailsSent: 0 });
  });

  it('Exact 24 hour window', 'included at 24 h before start, excluded earlier', async () => {
    const date = day(3);
    await withAttendees(1, { date, startTime: '10:00', endTime: '12:00' });
    const before = new Date(Date.parse(`${date}T10:00:00Z`) - 24 * 3600 * 1000);
    expect((await runReminderJob(new Date(before.getTime() - 60000))).eventsProcessed).toBe(0);
    expect((await runReminderJob(before)).eventsProcessed).toBe(1);
  });

  it('Sending step crashes', 'event stays due for the next run', async () => {
    const { event } = await withAttendees(1, soon());
    jest.spyOn(registrationService, 'getRecipients').mockRejectedValueOnce(new Error('boom'));
    expect(await runReminderJob()).toEqual({ eventsProcessed: 0, emailsSent: 0 });
    expect((await Event.findById(event._id)).reminderSentAt).toBeNull();
    expect((await runReminderJob()).emailsSent).toBe(1);
  });

  it('Run reminders as organizer or attendee', '403', async () => {
    const url = '/api/notifications/reminders/run';
    expectError(await api('post', url, await createUser('organizer')), 403);
    expectError(await api('post', url, await createUser('attendee')), 403);
  });

  it('Run reminders without a token', '401', async () => {
    expectError(await api('post', '/api/notifications/reminders/run'), 401);
  });
});

describe('Queue: direct and SQS modes share one handler', () => {
  async function sqsMode() {
    t.env.queueMode = 'sqs';
    t.env.sqsQueueUrl = QUEUE_URL;
    const event = await createEvent(await createUser('organizer'));
    const attendee = await createUser();
    return { event, attendee };
  }

  // Makes the fake queue return the given bodies once and accept deletes.
  function fakeQueue(bodies) {
    const deleted = [];
    mocks.sqs.mockImplementation(async (command) => {
      if (command.constructor.name === 'ReceiveMessageCommand') {
        return {
          Messages: bodies.map((Body, i) => ({ Body, ReceiptHandle: `r${i}`, MessageId: `m${i}` })),
        };
      }
      deleted.push(command.input.ReceiptHandle);
      return {};
    });
    return deleted;
  }

  it('Direct mode', 'handled in process without touching SQS', async () => {
    const handler = jest.spyOn(notificationService, 'handleQueueMessage');
    const event = await createEvent(await createUser('organizer'));
    await register(event, await createUser());
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ type: 'confirmation' }));
    expect(mocks.sqs).not.toHaveBeenCalled();
    expect(await Notification.countDocuments()).toBe(1);
  });

  it('SQS mode from publish to worker', 'message published, then handled and deleted by the worker', async () => {
    const { event, attendee } = await sqsMode();
    await register(event, attendee);

    const published = mocks.sqs.mock.calls[0][0].input;
    expect(published.QueueUrl).toBe(QUEUE_URL);
    expect(JSON.parse(published.MessageBody)).toMatchObject({
      type: 'confirmation',
      payload: { eventId: event.id, userId: attendee.id },
    });
    expect(await Notification.countDocuments()).toBe(0);

    const deleted = fakeQueue([published.MessageBody]);
    expect(await worker.pollOnce()).toBe(1);
    expect(deleted).toEqual(['r0']);
    expect(await Notification.findOne()).toMatchObject({ type: 'confirmation', status: 'sent' });
  });

  it('SQS publish fails', 'registration 201 and notification recorded as failed', async () => {
    const { event, attendee } = await sqsMode();
    mocks.sqs.mockRejectedValue(new Error('queue does not exist'));
    await register(event, attendee);
    expect(await Notification.findOne()).toMatchObject({
      type: 'confirmation',
      status: 'failed',
      error: 'queue does not exist',
    });
  });

  it('Worker receives invalid JSON, an unknown type and a deleted event', 'all removed from the queue', async () => {
    await sqsMode();
    const deleted = fakeQueue([
      'not json',
      JSON.stringify({ type: 'nonsense', payload: {} }),
      JSON.stringify({ type: 'confirmation', payload: { eventId: MISSING_ID, userId: MISSING_ID } }),
    ]);
    expect(await worker.pollOnce()).toBe(3);
    expect(deleted).toEqual(['r0', 'r1', 'r2']);
    expect(await Notification.countDocuments()).toBe(0);
  });

  it('Worker handler throws', 'message kept for redelivery', async () => {
    await sqsMode();
    const deleted = fakeQueue([JSON.stringify({ type: 'confirmation', payload: {} })]);
    jest.spyOn(notificationService, 'handleQueueMessage').mockRejectedValue(new Error('db down'));
    expect(await worker.pollOnce()).toBe(0);
    expect(deleted).toEqual([]);
  });

  it('Worker loop and an empty queue', 'polls until asked to stop', async () => {
    await sqsMode();
    mocks.sqs.mockResolvedValue({});
    let rounds = 0;
    await worker.run(() => {
      rounds += 1;
      return rounds <= 2;
    });
    expect(mocks.sqs).toHaveBeenCalledTimes(2);
  });

  it('Queue message for a user who no longer exists', 'ignored without an error', async () => {
    const event = await createEvent(await createUser('organizer'));
    const result = await notificationService.handleQueueMessage({
      type: 'confirmation',
      payload: { eventId: event.id, userId: MISSING_ID },
    });
    expect(result).toBe(false);
  });
});

describe('Email, templates, scheduler and AWS helpers', () => {
  const event = {
    title: 'Expo <Day>',
    date: '2027-03-01',
    startTime: '10:00',
    endTime: '12:00',
    city: 'Cairo',
    venue: { name: 'Hall', address: '1 Road', city: 'Cairo' },
  };

  it.each(
    [
      'confirmationMail',
      'waitlistMail',
      'promotedMail',
      'cancellationMail',
      'eventUpdatedMail',
      'eventCancelledMail',
      'reminderMail',
      'announcementMail',
    ].map((name) => [`Template ${name}`, 'returns subject, escaped html and text', name]),
    async (name) => {
      const mail = require(`../mails/${name}`)({
        name: 'A "B" & <i>C</i>',
        event,
        subject: 'Notice',
        message: 'line one\nline two',
        ticketCode: 'CE-ABCDEFGH',
        waitlistPosition: 2,
      });
      expect(mail.subject).toEqual(expect.any(String));
      expect(mail.text).toContain('Hall, 1 Road, Cairo');
      expect(mail.html).toContain('&lt;i&gt;C&lt;/i&gt;');
      expect(mail.html).not.toContain('<i>');
      expect(mail.html).toContain('Expo &lt;Day&gt;');
    }
  );

  it('Reminder with a forecast lacking rain probability', 'temperatures shown, no rain text', async () => {
    const mail = require('../mails/reminderMail')({
      name: 'A',
      event: { ...event, venue: null },
      forecast: { summary: 'Fog', tempMin: 5, tempMax: 9, precipitationProbability: null },
    });
    expect(mail.text).toContain('Fog, 5°C to 9°C.');
    expect(mail.text).not.toContain('chance of rain');
  });

  it('SES transport', 'sends a SendEmail command with html and text', async () => {
    t.env.emailTransport = 'ses';
    await emailService.send({ to: 'a@example.test', subject: 'S', html: '<p>h</p>', text: 't' });
    const { input } = mocks.ses.mock.calls[0][0];
    expect(input.Source).toBe(t.env.emailFrom);
    expect(input.Destination.ToAddresses).toEqual(['a@example.test']);
    expect(input.Message.Body.Html.Data).toBe('<p>h</p>');
    expect(input.Message.Body.Text.Data).toBe('t');
  });

  it('Console transport', 'SES is not called', async () => {
    await emailService.send({ to: 'a@example.test', subject: 'S', html: 'h', text: 't' });
    expect(mocks.ses).not.toHaveBeenCalled();
  });

  it('CloudWatch metrics disabled and enabled', 'sent only when enabled', async () => {
    await metricsService.record('X');
    expect(mocks.cloudwatch).not.toHaveBeenCalled();
    t.env.enableCloudwatchMetrics = true;
    await metricsService.record('X');
    expect(mocks.cloudwatch.mock.calls[0][0].input.Namespace).toBe('CloudEvents');
  });

  it('CloudWatch failure', 'swallowed', async () => {
    t.env.enableCloudwatchMetrics = true;
    mocks.cloudwatch.mockRejectedValue(new Error('no endpoint'));
    await expect(metricsService.record('X')).resolves.toBeUndefined();
  });

  it('Object URL with and without an emulator endpoint', 'path style for the emulator', async () => {
    expect(storageService.getUrl('b', 'a/b c.png')).toBe(
      'https://b.s3.us-east-1.amazonaws.com/a/b%20c.png'
    );
    t.env.aws = { ...t.env.aws, endpointUrl: 'http://localhost:4566/' };
    expect(storageService.getUrl('b', 'x.png')).toBe('http://localhost:4566/b/x.png');
    expect(storageService.getBannerUrl(null)).toBeNull();
  });

  it('Start the scheduler', 'two cron tasks registered', async () => {
    const tasks = scheduler.startScheduler();
    expect(tasks).toHaveLength(2);
    await Promise.all(tasks.map((task) => task.stop()));
  });

  it('Scheduler inside Lambda', 'disabled', async () => {
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'cloudevents-event';
    try {
      expect(scheduler.startScheduler()).toEqual([]);
    } finally {
      delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    }
  });

  it('Scheduled jobs run', 'reminders sent and finished events completed', async () => {
    await withAttendees(1, soon());
    const past = await createEvent(await createUser('organizer'), { date: day(-1) });
    for (const { job } of scheduler.JOBS) await job();
    expect(await Notification.countDocuments({ type: 'reminder' })).toBe(1);
    expect((await Event.findById(past._id)).status).toBe('completed');
  });

  it('A scheduled job throws', 'error caught so the process keeps running', async () => {
    const job = scheduler.safely('broken', () => Promise.reject(new Error('x')));
    await expect(job()).resolves.toBeUndefined();
  });
});
