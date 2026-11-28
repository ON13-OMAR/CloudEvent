const t = require('./setup');
const eventService = require('../services/eventService');

const {
  api,
  createUser,
  createUsers,
  createEvent,
  createRegistration,
  register,
  expectError,
  day,
  MISSING_ID,
} = t;
const { Event, Registration, Notification } = t.models;
const it = t.suite('REG');

async function setup(eventFields) {
  const organizer = await createUser('organizer');
  const event = await createEvent(organizer, eventFields);
  return { organizer, event };
}

const post = (user, body) => api('post', '/api/registrations', user).send(body);
const cancel = (registration, user) =>
  api('patch', `/api/registrations/${registration._id}/cancel`, user);
const checkIn = (registration, user) =>
  api('patch', `/api/registrations/${registration._id}/check-in`, user);
const seats = async (event) => (await Event.findById(event._id)).confirmedCount;
const find = (user) => Registration.findOne({ userId: user.id }).lean();

describe('POST /api/registrations', () => {
  it('Register for an event with free seats', '201 confirmed with a ticket code', async () => {
    const { event } = await setup();
    const attendee = await createUser();
    const res = await post(attendee, { eventId: event.id });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'confirmed', waitlistPosition: null });
    expect(res.body.data.ticketCode).toMatch(/^CE-[A-Z0-9]{8}$/);
    expect(await seats(event)).toBe(1);
    expect(await Notification.countDocuments({ type: 'confirmation', status: 'sent' })).toBe(1);
  });

  it('Register when the event is full', '201 waiting with the next position', async () => {
    const { event } = await setup({ capacity: 1 });
    const [a, b, c] = await createUsers(3);
    await register(event, a);
    const second = await register(event, b);
    const third = await register(event, c);
    expect(second).toMatchObject({ status: 'waiting', waitlistPosition: 1 });
    expect(second.ticketCode).toBeUndefined();
    expect(third).toMatchObject({ status: 'waiting', waitlistPosition: 2 });
    expect(await seats(event)).toBe(1);
    expect(await Notification.countDocuments({ type: 'waitlist' })).toBe(2);
  });

  it.each(
    [
      ['Missing eventId', '400', {}],
      ['Malformed eventId', '400', { eventId: 'abc' }],
      ['Operator injection as eventId', '400', { eventId: { $ne: null } }],
    ],
    async (body) => expectError(await post(await createUser(), body), 400)
  );

  it('Register for a missing event', '404', async () => {
    expectError(await post(await createUser(), { eventId: MISSING_ID }), 404);
  });

  it.each(
    [
      ['Register for a draft event', '409', { status: 'draft' }],
      ['Register for a cancelled event', '409', { status: 'cancelled' }],
      ['Register for a completed event', '409', { status: 'completed' }],
      ['Register for a published event that is over', '409', { date: day(-1) }],
    ],
    async (fields) => {
      const { event } = await setup(fields);
      expectError(await post(await createUser(), { eventId: event.id }), 409);
      expect(await Registration.countDocuments()).toBe(0);
    }
  );

  it('Register twice', '409 and only one seat used', async () => {
    const { event } = await setup();
    const attendee = await createUser();
    await register(event, attendee);
    expectError(await post(attendee, { eventId: event.id }), 409);
    expect(await seats(event)).toBe(1);
  });

  it('Register twice while waiting', '409', async () => {
    const { event } = await setup({ capacity: 1 });
    const [a, b] = await createUsers(2);
    await register(event, a);
    await register(event, b);
    expectError(await post(b, { eventId: event.id }), 409);
  });

  it('Register again after cancelling', 'same document reused with a new ticket', async () => {
    const { event } = await setup();
    const attendee = await createUser();
    const first = await register(event, attendee);
    await cancel(first, attendee).expect(200);
    const again = await register(event, attendee);
    expect(again._id).toBe(first._id);
    expect(again).toMatchObject({ status: 'confirmed', cancelledAt: null });
    expect(again.ticketCode).not.toBe(first.ticketCode);
    expect(await Registration.countDocuments()).toBe(1);
    expect(await seats(event)).toBe(1);
  });

  it('Register again after cancelling when now full', 'waiting at the end of the line, ticket removed', async () => {
    const { event } = await setup({ capacity: 1 });
    const [a, b, c] = await createUsers(3);
    const first = await register(event, a);
    await register(event, b);
    await register(event, c);
    await cancel(first, a).expect(200);
    const again = await register(event, a);
    expect(again).toMatchObject({ _id: first._id, status: 'waiting', waitlistPosition: 2 });
    expect(again.ticketCode).toBeUndefined();
  });

  it('Several cancelled registrations rejoin a full event', 'no unique ticket code clash', async () => {
    const { event } = await setup({ capacity: 1 });
    const [a, b, c] = await createUsers(3);
    await register(event, a);
    const rb = await register(event, b);
    const rc = await register(event, c);
    await cancel(rb, b).expect(200);
    await cancel(rc, c).expect(200);
    await register(event, b);
    await register(event, c);
    expect(await Registration.countDocuments({ status: 'waiting' })).toBe(2);
  });

  it('New person while others are waiting for a free seat', 'queue order respected', async () => {
    const { event } = await setup({ capacity: 1 });
    const [waiting, late] = await createUsers(2);
    await createRegistration(event, waiting, 'waiting', { waitlistPosition: 1 });
    const result = await register(event, late);
    expect(result).toMatchObject({ status: 'waiting', waitlistPosition: 1 });
    expect((await find(waiting)).status).toBe('confirmed');
    expect(await seats(event)).toBe(1);
  });

  it('Race: 12 parallel registrations for 10 seats', 'exactly 10 confirmed and 2 waiting', async () => {
    const { event } = await setup({ capacity: 10 });
    const users = await createUsers(12);
    const results = await Promise.all(users.map((u) => post(u, { eventId: event.id })));

    expect(results.every((r) => r.status === 201)).toBe(true);
    const all = await Registration.find().lean();
    const confirmed = all.filter((r) => r.status === 'confirmed');
    const waiting = all.filter((r) => r.status === 'waiting');
    expect(confirmed).toHaveLength(10);
    expect(new Set(confirmed.map((r) => r.ticketCode)).size).toBe(10);
    expect(waiting.map((r) => r.waitlistPosition).sort()).toEqual([1, 2]);
    expect(await seats(event)).toBe(10);
  });

  it('Race: 25 parallel atomic seat reservations for 5 seats', 'exactly 5 succeed', async () => {
    const { event } = await setup({ capacity: 5 });
    const results = await Promise.all(
      Array.from({ length: 25 }, () => eventService.reserveSeat(event._id))
    );
    expect(results.filter(Boolean)).toHaveLength(5);
    expect(await seats(event)).toBe(5);
  });

  it('Race: one user sends 5 parallel requests', 'one 201, four 409, one seat used', async () => {
    const { event } = await setup({ capacity: 3 });
    const attendee = await createUser();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => post(attendee, { eventId: event.id }))
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await Registration.countDocuments()).toBe(1);
    expect(await seats(event)).toBe(1);
  });

  it('Saving the registration fails after a seat was reserved', '500 and the seat is released', async () => {
    const { event } = await setup();
    jest.spyOn(Registration, 'create').mockRejectedValue(new Error('write failed'));
    expectError(await post(await createUser(), { eventId: event.id }), 500);
    expect(await seats(event)).toBe(0);
  });
});

describe('GET /api/registrations/me', () => {
  it('List own registrations', '200 with an event summary for each', async () => {
    const { event } = await setup({ title: 'My Talk' });
    const other = await setup({ status: 'published' });
    const attendee = await createUser();
    await createRegistration(event, attendee);
    await createRegistration(other.event, attendee, 'cancelled');
    await createRegistration(event, await createUser());

    const res = await api('get', '/api/registrations/me', attendee);
    expect(res.status).toBe(200);
    expect(res.body.pagination.total).toBe(2);
    const mine = res.body.data.find((r) => r.eventId === event.id);
    expect(mine.event).toMatchObject({
      title: 'My Talk',
      date: day(5),
      status: 'published',
      venue: { city: 'Cairo' },
    });

    const filtered = await api('get', '/api/registrations/me?status=cancelled', attendee);
    expect(filtered.body.data).toHaveLength(1);
  });

  it('Organizer lists own registrations', '200 empty list', async () => {
    const res = await api('get', '/api/registrations/me', await createUser('organizer'));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('Unknown status filter', '400', async () => {
    const res = await api('get', '/api/registrations/me?status=done', await createUser());
    expectError(res, 400);
  });
});

describe('Organizer views', () => {
  async function filled() {
    const { organizer, event } = await setup({ capacity: 2 });
    const zeina = await createUser('attendee', { name: 'Zeina Zaki' });
    const [b, c, d] = await createUsers(3);
    await register(event, zeina);
    await register(event, b);
    await register(event, c);
    await register(event, d);
    return { organizer, event, zeina, b, c, d };
  }

  it('List registrations of an event', '200 with attendee name and email', async () => {
    const { organizer, event, zeina } = await filled();
    const res = await api('get', `/api/registrations/event/${event.id}`, organizer);
    expect(res.status).toBe(200);
    expect(res.body.pagination.total).toBe(4);
    expect(res.body.data[0].user).toMatchObject({ name: 'Zeina Zaki', email: zeina.email });
    expect(res.body.data[0].user.passwordHash).toBeUndefined();
  });

  it('Search registrations by name or email and status', '200 filtered', async () => {
    const { organizer, event, zeina, c } = await filled();
    const url = `/api/registrations/event/${event.id}`;
    const byName = await api('get', `${url}?q=zeina`, organizer);
    expect(byName.body.data).toHaveLength(1);
    expect(byName.body.data[0].userId).toBe(zeina.id);
    const byEmail = await api('get', `${url}?q=${c.email}&status=waiting`, organizer);
    expect(byEmail.body.data).toHaveLength(1);
    const none = await api('get', `${url}?q=nobody`, organizer);
    expect(none.body.data).toHaveLength(0);
  });

  it('Read the waitlist', '200 ordered by position', async () => {
    const { organizer, event, c, d } = await filled();
    const res = await api('get', `/api/registrations/event/${event.id}/waitlist`, organizer);
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => [r.userId, r.waitlistPosition])).toEqual([
      [c.id, 1],
      [d.id, 2],
    ]);
  });

  it('Look up a ticket code in lower case', '200 with attendee and event', async () => {
    const { organizer, zeina } = await filled();
    const { ticketCode } = await find(zeina);
    const res = await api(
      'get',
      `/api/registrations/ticket/${ticketCode.toLowerCase()}`,
      organizer
    );
    expect(res.status).toBe(200);
    expect(res.body.data.user.name).toBe('Zeina Zaki');
    expect(res.body.data.event.title).toBeDefined();
  });

  it('Look up an unknown ticket code', '404', async () => {
    const res = await api('get', '/api/registrations/ticket/CE-ZZZZZZZZ', await createUser('organizer'));
    expectError(res, 404);
  });

  it('Look up a badly formed ticket code', '400', async () => {
    const res = await api('get', '/api/registrations/ticket/hello', await createUser('organizer'));
    expectError(res, 400);
  });

  it('Organizer looks up a ticket of another event', '403', async () => {
    const { zeina } = await filled();
    const { ticketCode } = await find(zeina);
    const res = await api('get', `/api/registrations/ticket/${ticketCode}`, await createUser('organizer'));
    expectError(res, 403);
  });

  it.each(
    [
      ['Registration list of another organizer', '403', ''],
      ['Waitlist of another organizer', '403', '/waitlist'],
    ],
    async (suffix) => {
      const { event } = await setup();
      const res = await api(
        'get',
        `/api/registrations/event/${event.id}${suffix}`,
        await createUser('organizer')
      );
      expectError(res, 403);
    }
  );

  it.each(
    [
      ['Registration list of a missing event', '404', `/api/registrations/event/${MISSING_ID}`, 404],
      ['Waitlist of a missing event', '404', `/api/registrations/event/${MISSING_ID}/waitlist`, 404],
      ['Registration list with a malformed id', '400', '/api/registrations/event/abc', 400],
      ['Waitlist with a malformed id', '400', '/api/registrations/event/abc/waitlist', 400],
      ['Registration list with an invalid status', '400', `/api/registrations/event/${MISSING_ID}?status=x`, 400],
    ],
    async (url, status) => expectError(await api('get', url, await createUser('organizer')), status)
  );
});

describe('PATCH /api/registrations/:id/cancel', () => {
  it('Cancel a confirmed registration without a waitlist', '200 and the seat is released', async () => {
    const { event } = await setup();
    const attendee = await createUser();
    const registration = await register(event, attendee);
    const res = await cancel(registration, attendee);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    expect(res.body.data.cancelledAt).toEqual(expect.any(String));
    expect(await seats(event)).toBe(0);
    expect(await Notification.countDocuments({ type: 'cancellation' })).toBe(1);
  });

  it('Cancellations promote the waitlist first in first out', 'oldest waiter promoted, others renumbered', async () => {
    const { event } = await setup({ capacity: 2 });
    const [a, b, c, d, e] = await createUsers(5);
    const ra = await register(event, a);
    const rb = await register(event, b);
    await register(event, c);
    await register(event, d);
    await register(event, e);

    await cancel(ra, a).expect(200);
    expect(await find(c)).toMatchObject({ status: 'confirmed', waitlistPosition: null });
    expect((await find(c)).ticketCode).toMatch(/^CE-/);
    expect(await find(d)).toMatchObject({ status: 'waiting', waitlistPosition: 1 });
    expect(await find(e)).toMatchObject({ status: 'waiting', waitlistPosition: 2 });

    await cancel(rb, b).expect(200);
    expect((await find(d)).status).toBe('confirmed');
    expect(await find(e)).toMatchObject({ status: 'waiting', waitlistPosition: 1 });
    expect(await seats(event)).toBe(2);
    const promoted = await Notification.find({ type: 'promoted' }).sort({ createdAt: 1, _id: 1 });
    expect(promoted.map((n) => String(n.userId))).toEqual([c.id, d.id]);
  });

  it('Cancel a waiting registration', 'positions renumbered, seats unchanged', async () => {
    const { event } = await setup({ capacity: 1 });
    const [a, b, c, d] = await createUsers(4);
    await register(event, a);
    const rb = await register(event, b);
    await register(event, c);
    await register(event, d);

    await cancel(rb, b).expect(200);
    expect((await find(c)).waitlistPosition).toBe(1);
    expect((await find(d)).waitlistPosition).toBe(2);
    expect(await seats(event)).toBe(1);
    expect(await Notification.countDocuments({ type: 'promoted' })).toBe(0);
  });

  it('Several confirmed attendees cancel at once', 'every freed seat goes to the queue', async () => {
    const { event } = await setup({ capacity: 3 });
    const users = await createUsers(6);
    const registrations = [];
    for (const user of users) registrations.push(await register(event, user));

    await Promise.all([0, 1, 2].map((i) => cancel(registrations[i], users[i]).expect(200)));
    expect(await Registration.countDocuments({ status: 'confirmed' })).toBe(3);
    expect(await Registration.countDocuments({ status: 'waiting' })).toBe(0);
    expect(await seats(event)).toBe(3);
  });

  it('Admin cancels a registration of someone else', '200', async () => {
    const { event } = await setup();
    const registration = await createRegistration(event, await createUser());
    await cancel(registration, await createUser('admin')).expect(200);
  });

  it.each(
    [
      ['Another attendee tries to cancel', '403', 'attendee'],
      ['The event organizer tries to cancel', '403', 'owner'],
    ],
    async (who) => {
      const { organizer, event } = await setup();
      const registration = await createRegistration(event, await createUser());
      const user = who === 'owner' ? organizer : await createUser();
      expectError(await cancel(registration, user), 403);
    }
  );

  it.each(
    [
      ['Cancel an already cancelled registration', '409', 'cancelled'],
      ['Cancel after check-in', '409', 'checked-in'],
    ],
    async (status) => {
      const { event } = await setup();
      const attendee = await createUser();
      const registration = await createRegistration(event, attendee, status);
      expectError(await cancel(registration, attendee), 409);
    }
  );

  it('Cancel a missing registration', '404', async () => {
    expectError(await cancel({ _id: MISSING_ID }, await createUser()), 404);
  });

  it('Cancel with a malformed id', '400', async () => {
    expectError(await cancel({ _id: 'nope' }, await createUser()), 400);
  });
});

describe('PATCH /api/registrations/:id/check-in', () => {
  const today = { date: day(0), startTime: '00:00', endTime: '23:59' };

  it('Check in on the event date', '200 checked-in with a timestamp', async () => {
    const { organizer, event } = await setup(today);
    const registration = await createRegistration(event, await createUser());
    const res = await checkIn(registration, organizer);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('checked-in');
    expect(res.body.data.checkedInAt).toEqual(expect.any(String));
    expect(await seats(event)).toBe(1);
  });

  it('Admin checks in an attendee', '200', async () => {
    const { event } = await setup(today);
    const registration = await createRegistration(event, await createUser());
    await checkIn(registration, await createUser('admin')).expect(200);
  });

  it('Check in on a different day', '409', async () => {
    const { organizer, event } = await setup();
    const registration = await createRegistration(event, await createUser());
    expectError(await checkIn(registration, organizer), 409);
  });

  it('Check in on a different day with ALLOW_CHECKIN_ANY_DAY=true', '200', async () => {
    t.env.allowCheckinAnyDay = true;
    const { organizer, event } = await setup();
    const registration = await createRegistration(event, await createUser());
    await checkIn(registration, organizer).expect(200);
  });

  it.each(
    [
      ['Check in a waiting registration', '409', 'waiting'],
      ['Check in a cancelled registration', '409', 'cancelled'],
      ['Check in twice', '409', 'checked-in'],
    ],
    async (status) => {
      const { organizer, event } = await setup(today);
      const registration = await createRegistration(event, await createUser(), status);
      expectError(await checkIn(registration, organizer), 409);
    }
  );

  it('Another organizer tries to check in', '403', async () => {
    const { event } = await setup(today);
    const registration = await createRegistration(event, await createUser());
    expectError(await checkIn(registration, await createUser('organizer')), 403);
  });

  it('Check in a missing registration', '404', async () => {
    expectError(await checkIn({ _id: MISSING_ID }, await createUser('organizer')), 404);
  });

  it('Check in with a malformed id', '400', async () => {
    expectError(await checkIn({ _id: '42' }, await createUser('organizer')), 400);
  });
});

describe('Registration access rules', () => {
  const endpoints = [
    ['post', '/api/registrations', 'POST /api/registrations'],
    ['get', '/api/registrations/me', 'GET /api/registrations/me'],
    ['get', `/api/registrations/event/${MISSING_ID}`, 'GET /api/registrations/event/:eventId'],
    ['get', `/api/registrations/event/${MISSING_ID}/waitlist`, 'GET /api/registrations/event/:eventId/waitlist'],
    ['get', '/api/registrations/ticket/CE-ABCDEFGH', 'GET /api/registrations/ticket/:ticketCode'],
    ['patch', `/api/registrations/${MISSING_ID}/cancel`, 'PATCH /api/registrations/:id/cancel'],
    ['patch', `/api/registrations/${MISSING_ID}/check-in`, 'PATCH /api/registrations/:id/check-in'],
  ];

  it.each(
    endpoints.map(([m, url, label]) => [`${label} without a token`, '401', m, url]),
    async (method, url) => expectError(await api(method, url), 401)
  );

  it.each(
    ['organizer', 'admin'].map((role) => [`POST /api/registrations as ${role}`, '403', role]),
    async (role) => {
      expectError(await post(await createUser(role), { eventId: MISSING_ID }), 403);
    }
  );

  it.each(
    endpoints
      .slice(2)
      .filter(([, url]) => !url.endsWith('/cancel'))
      .map(([m, url, label]) => [`${label} as attendee`, '403', m, url]),
    async (method, url) => expectError(await api(method, url, await createUser('attendee')), 403)
  );
});
