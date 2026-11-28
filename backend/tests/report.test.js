const t = require('./setup');
const { buildCsv } = require('../utils/csv');

const {
  api,
  createUser,
  createUsers,
  createEvent,
  createRegistration,
  expectError,
  day,
  mocks,
  MISSING_ID,
} = t;
const { Feedback } = t.models;
const it = t.suite('REP');

// 3 confirmed, 2 checked in, 1 waiting, 2 cancelled, capacity 10, ratings 4 and 5.
async function reportedEvent() {
  const organizer = await createUser('organizer');
  const event = await createEvent(organizer, { capacity: 10 });
  const statuses = [
    'confirmed',
    'confirmed',
    'confirmed',
    'checked-in',
    'checked-in',
    'waiting',
    'cancelled',
    'cancelled',
  ];
  const users = await createUsers(statuses.length);
  const registrations = [];
  for (const [i, status] of statuses.entries()) {
    registrations.push(await createRegistration(event, users[i], status));
  }
  for (const [i, rating] of [
    [3, 4],
    [4, 5],
  ]) {
    await Feedback.create({
      eventId: event._id,
      userId: users[i].id,
      registrationId: registrations[i]._id,
      rating,
    });
  }
  return { organizer, event, users };
}

const report = (eventId, user, suffix = '') =>
  api('get', `/api/reports/event/${eventId}${suffix}`, user);

describe('GET /api/reports/event/:eventId', () => {
  it('Event report numbers', '200 with correct counts and percentages', async () => {
    const { organizer, event } = await reportedEvent();
    const res = await report(event.id, organizer);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      capacity: 10,
      confirmed: 3,
      waiting: 1,
      cancelled: 2,
      checkedIn: 2,
      capacityUsagePercent: 50,
      attendanceRatePercent: 40,
      averageRating: 4.5,
      feedbackCount: 2,
    });
  });

  it('Report of an event without registrations', '200 with zeros and null rating', async () => {
    const organizer = await createUser('organizer');
    const event = await createEvent(organizer);
    const res = await report(event.id, organizer);
    expect(res.body.data).toMatchObject({
      confirmed: 0,
      checkedIn: 0,
      capacityUsagePercent: 0,
      attendanceRatePercent: 0,
      averageRating: null,
      feedbackCount: 0,
    });
  });

  it('Report counts only its own event', '200', async () => {
    const { organizer } = await reportedEvent();
    const other = await createEvent(organizer);
    await createRegistration(other, await createUser());
    const res = await report(other.id, organizer);
    expect(res.body.data).toMatchObject({ confirmed: 1, cancelled: 0 });
  });

  it('Admin reads a report', '200', async () => {
    const { event } = await reportedEvent();
    await report(event.id, await createUser('admin')).expect(200);
  });
});

describe('GET /api/reports/event/:eventId/csv', () => {
  it('Download the CSV', '200 attachment with a header and one row per registration', async () => {
    const { organizer, event, users } = await reportedEvent();
    const res = await report(event.id, organizer, '/csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toContain(
      `attachment; filename="registrations-${event.id}.csv"`
    );
    const lines = res.text.trim().split('\r\n');
    expect(lines[0]).toBe('name,email,ticketCode,status,registeredAt,checkedInAt');
    expect(lines).toHaveLength(9);
    expect(res.text).toContain(users[0].email);
  });

  it('A copy is stored in S3', 'X-Export-Key header under exports/', async () => {
    const { organizer, event } = await reportedEvent();
    const res = await report(event.id, organizer, '/csv');
    expect(res.headers['x-export-key']).toMatch(new RegExp(`^exports/${event.id}/.+\\.csv$`));
    const { input } = mocks.s3.mock.calls[0][0];
    expect(input.Bucket).toBe('cloudevents-exports');
    expect(input.Body).toBe(res.text);
  });

  it('S3 fails during the export', '200 file without the X-Export-Key header', async () => {
    mocks.s3.mockRejectedValue(new Error('no bucket'));
    const { organizer, event } = await reportedEvent();
    const res = await report(event.id, organizer, '/csv');
    expect(res.status).toBe(200);
    expect(res.headers['x-export-key']).toBeUndefined();
    expect(res.text).toContain('ticketCode');
  });

  it('Names that look like spreadsheet formulas', 'prefixed with a quote and escaped', async () => {
    const organizer = await createUser('organizer');
    const event = await createEvent(organizer);
    const names = ['=HYPERLINK("x")', '+1+1', '-2', '@SUM(A1)', 'Smith, "Sam"'];
    for (const name of names) {
      await createRegistration(event, await createUser('attendee', { name }));
    }
    const res = await report(event.id, organizer, '/csv');
    expect(res.text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(res.text).toContain("'+1+1");
    expect(res.text).toContain("'-2");
    expect(res.text).toContain("'@SUM(A1)");
    expect(res.text).toContain('"Smith, ""Sam"""');
  });

  it('CSV builder edge cases', 'empty values, dates, tabs and new lines handled', async () => {
    const csv = buildCsv(
      [
        { key: 'a', header: 'a' },
        { key: 'b', header: 'b' },
      ],
      [
        { a: null, b: new Date('2027-01-01T00:00:00Z') },
        { a: '\tcmd', b: 'two\nlines' },
      ]
    );
    expect(csv).toBe('a,b\r\n,2027-01-01T00:00:00.000Z\r\n\'\tcmd,"two\nlines"\r\n');
  });
});

describe('GET /api/reports/admin/stats', () => {
  const stats = (user) => api('get', '/api/reports/admin/stats', user);

  it('System statistics', '200 with counts, top 5 events and 7 days', async () => {
    const organizer = await createUser('organizer');
    const admin = await createUser('admin');
    const attendees = await createUsers(6);
    // Event i gets i registrations (1..6), so only the five busiest are listed.
    for (let i = 1; i <= 6; i += 1) {
      const event = await createEvent(organizer, { title: `Ranked ${i}` });
      for (let j = 0; j < i; j += 1) await createRegistration(event, attendees[j]);
    }
    const old = await createEvent(organizer, { status: 'completed', date: day(-20) });
    await createRegistration(old, attendees[0], 'cancelled', {
      registeredAt: new Date(Date.now() - 30 * 24 * 3600 * 1000),
    });

    const res = await stats(admin);
    expect(res.status).toBe(200);
    const { data } = res.body;
    expect(data.usersByRole).toEqual({ admin: 1, organizer: 1, attendee: 6 });
    expect(data.eventsByStatus).toEqual({ draft: 0, published: 6, cancelled: 0, completed: 1 });
    expect(data.registrationsByStatus).toEqual({
      confirmed: 21,
      waiting: 0,
      cancelled: 1,
      'checked-in': 0,
    });
    expect(data.topEvents.map((e) => [e.title, e.registrations])).toEqual([
      ['Ranked 6', 6],
      ['Ranked 5', 5],
      ['Ranked 4', 4],
      ['Ranked 3', 3],
      ['Ranked 2', 2],
    ]);
    expect(data.registrationsLast7Days).toHaveLength(7);
    expect(data.registrationsLast7Days[0].date).toBe(day(-6));
    expect(data.registrationsLast7Days[6]).toEqual({ date: day(0), count: 21 });
  });

  it('Statistics of an empty system', '200 with zeros', async () => {
    const res = await stats(await createUser('admin'));
    expect(res.body.data.topEvents).toEqual([]);
    expect(res.body.data.registrationsLast7Days.every((d) => d.count === 0)).toBe(true);
  });

  it.each(
    ['organizer', 'attendee'].map((role) => [`Statistics as ${role}`, '403', role]),
    async (role) => expectError(await stats(await createUser(role)), 403)
  );
});

describe('Report access rules', () => {
  const endpoints = [
    ['', 'GET /api/reports/event/:eventId'],
    ['/csv', 'GET /api/reports/event/:eventId/csv'],
  ];

  it.each(
    [...endpoints.map(([s, label]) => [`${label} without a token`, '401', s])],
    async (suffix) => expectError(await report(MISSING_ID, null, suffix), 401)
  );

  it('GET /api/reports/admin/stats without a token', '401', async () => {
    expectError(await api('get', '/api/reports/admin/stats'), 401);
  });

  it.each(
    endpoints.map(([s, label]) => [`${label} as attendee`, '403', s]),
    async (suffix) =>
      expectError(await report(MISSING_ID, await createUser('attendee'), suffix), 403)
  );

  it.each(
    endpoints.map(([s, label]) => [`${label} as another organizer`, '403', s]),
    async (suffix) => {
      const event = await createEvent(await createUser('organizer'));
      expectError(await report(event.id, await createUser('organizer'), suffix), 403);
    }
  );

  it.each(
    endpoints.map(([s, label]) => [`${label} for a missing event`, '404', s]),
    async (suffix) =>
      expectError(await report(MISSING_ID, await createUser('organizer'), suffix), 404)
  );

  it.each(
    endpoints.map(([s, label]) => [`${label} with a malformed id`, '400', s]),
    async (suffix) => expectError(await report('abc', await createUser('organizer'), suffix), 400)
  );
});
