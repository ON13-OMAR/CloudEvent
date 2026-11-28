const t = require('./setup');

const {
  api,
  createUser,
  createUsers,
  createEvent,
  createRegistration,
  expectError,
  day,
  MISSING_ID,
} = t;
const { Feedback } = t.models;
const it = t.suite('FDB');

// A finished event with one attendee in the given registration state.
async function attended(status = 'checked-in', eventFields = { status: 'completed', date: day(-2) }) {
  const organizer = await createUser('organizer');
  const event = await createEvent(organizer, eventFields);
  const attendee = await createUser();
  if (status) await createRegistration(event, attendee, status);
  return { organizer, event, attendee };
}

const send = (user, body) => api('post', '/api/feedback', user).send(body);

describe('POST /api/feedback', () => {
  it('Checked-in attendee rates a completed event', '201 saved', async () => {
    const { event, attendee } = await attended();
    const res = await send(attendee, { eventId: event.id, rating: 5, comment: 'Great' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ rating: 5, comment: 'Great', userId: attendee.id });
    expect(res.body.data.registrationId).toBeDefined();
  });

  it('Event has ended but is not yet marked completed', '201', async () => {
    const { event, attendee } = await attended('checked-in', { status: 'published', date: day(-1) });
    await send(attendee, { eventId: event.id, rating: 3 }).expect(201);
  });

  it.each(
    [
      ['Rating 0', '400', { rating: 0 }],
      ['Rating 6', '400', { rating: 6 }],
      ['Rating 3.5', '400', { rating: 3.5 }],
      ['Missing rating', '400', { rating: undefined }],
      ['Missing eventId', '400', { eventId: undefined }],
      ['Comment over 500 characters', '400', { comment: 'x'.repeat(501) }],
    ],
    async (change) => {
      const { event, attendee } = await attended();
      expectError(await send(attendee, { eventId: event.id, rating: 4, ...change }), 400);
      expect(await Feedback.countDocuments()).toBe(0);
    }
  );

  it('Script tag in the comment', 'tag removed', async () => {
    const { event, attendee } = await attended();
    const res = await send(attendee, {
      eventId: event.id,
      rating: 4,
      comment: 'Nice<script>document.cookie</script>!',
    });
    expect(res.body.data.comment).toBe('Nice!');
  });

  it.each(
    [
      ['Attendee who never registered', '403', null],
      ['Attendee confirmed but not checked in', '403', 'confirmed'],
      ['Attendee on the waitlist', '403', 'waiting'],
      ['Attendee who cancelled', '403', 'cancelled'],
    ],
    async (status) => {
      const { event, attendee } = await attended(status);
      expectError(await send(attendee, { eventId: event.id, rating: 4 }), 403);
    }
  );

  it('Event not over yet', '409', async () => {
    const { event, attendee } = await attended('checked-in', { status: 'published', date: day(1) });
    expectError(await send(attendee, { eventId: event.id, rating: 4 }), 409);
  });

  it('Second feedback for the same event', '409', async () => {
    const { event, attendee } = await attended();
    await send(attendee, { eventId: event.id, rating: 4 }).expect(201);
    expectError(await send(attendee, { eventId: event.id, rating: 5 }), 409);
    expect(await Feedback.countDocuments()).toBe(1);
  });

  it('Two simultaneous submissions', 'one 201 and one 409', async () => {
    const { event, attendee } = await attended();
    const results = await Promise.all([
      send(attendee, { eventId: event.id, rating: 4 }),
      send(attendee, { eventId: event.id, rating: 4 }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('Feedback for a missing event', '404', async () => {
    expectError(await send(await createUser(), { eventId: MISSING_ID, rating: 4 }), 404);
  });

  it.each(
    ['organizer', 'admin'].map((role) => [`POST /api/feedback as ${role}`, '403', role]),
    async (role) => {
      const res = await send(await createUser(role), { eventId: MISSING_ID, rating: 4 });
      expectError(res, 403);
    }
  );

  it('POST /api/feedback without a token', '401', async () => {
    expectError(await send(null, { eventId: MISSING_ID, rating: 4 }), 401);
  });
});

describe('GET /api/feedback/event/:eventId', () => {
  const read = (eventId, user, query = '') =>
    api('get', `/api/feedback/event/${eventId}${query}`, user);

  async function rated(ratings) {
    const { organizer, event } = await attended(null);
    const users = await createUsers(ratings.length);
    for (const [i, user] of users.entries()) {
      const registration = await createRegistration(event, user, 'checked-in');
      await Feedback.create({
        eventId: event._id,
        userId: user.id,
        registrationId: registration._id,
        rating: ratings[i],
      });
    }
    return { organizer, event };
  }

  it('Owner reads the feedback', '200 with average, count and paginated items', async () => {
    const { organizer, event } = await rated([5, 4, 4]);
    const res = await read(event.id, organizer, '?limit=2');
    expect(res.status).toBe(200);
    expect(res.body.data.averageRating).toBe(4.33);
    expect(res.body.data.count).toBe(3);
    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.items[0].userName).toEqual(expect.any(String));
    expect(res.body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
  });

  it('Event without feedback', '200 with null average and count 0', async () => {
    const { organizer, event } = await rated([]);
    const res = await read(event.id, organizer);
    expect(res.body.data).toEqual({ averageRating: null, count: 0, items: [] });
  });

  it('Admin reads the feedback', '200', async () => {
    const { event } = await rated([2]);
    await read(event.id, await createUser('admin')).expect(200);
  });

  it('Another organizer', '403', async () => {
    const { event } = await rated([2]);
    expectError(await read(event.id, await createUser('organizer')), 403);
  });

  it('Attendee', '403', async () => {
    expectError(await read(MISSING_ID, await createUser('attendee')), 403);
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

  it('Invalid limit', '400', async () => {
    expectError(await read(MISSING_ID, await createUser('organizer'), '?limit=0'), 400);
  });
});
