const t = require('./setup');
const eventService = require('../services/eventService');
const emailService = require('../services/emailService');

const {
  api,
  createUser,
  createUsers,
  createVenue,
  createEvent,
  createRegistration,
  register,
  expectError,
  day,
  mocks,
  MISSING_ID,
} = t;
const { Event, Registration, Notification } = t.models;
const it = t.suite('EVT');

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64)]);
const JPEG = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(64)]);
const WEBP = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1');

async function organizerAndVenue(venueFields) {
  return { organizer: await createUser('organizer'), venue: await createVenue(venueFields) };
}

const newEvent = (venue, extra = {}) => ({
  title: 'Robotics Day',
  description: 'Robots everywhere',
  category: 'academic',
  date: day(5),
  startTime: '10:00',
  endTime: '12:00',
  venueId: String(venue._id),
  capacity: 50,
  ...extra,
});

const attach = (req, buffer, contentType, filename = 'banner.png', field = 'banner') =>
  req.attach(field, buffer, { filename, contentType });

describe('POST /api/events', () => {
  it('Create an event', '201 draft with city copied from the venue', async () => {
    const { organizer, venue } = await organizerAndVenue({ city: 'Alexandria' });
    const res = await api('post', '/api/events', organizer).send(newEvent(venue));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      status: 'draft',
      city: 'Alexandria',
      date: day(5),
      organizerId: organizer.id,
      confirmedCount: 0,
      seatsLeft: 50,
    });
  });

  it('Client tries to set status and confirmedCount', 'those fields are ignored', async () => {
    const { organizer, venue } = await organizerAndVenue();
    const res = await api('post', '/api/events', organizer).send(
      newEvent(venue, { status: 'published', confirmedCount: 40, organizerId: MISSING_ID })
    );
    expect(res.body.data).toMatchObject({
      status: 'draft',
      confirmedCount: 0,
      organizerId: organizer.id,
    });
  });

  it.each(
    [
      ['Date in the past', '400', { date: '2020-01-01' }],
      ['Impossible date 2027-02-30', '400', { date: '2027-02-30' }],
      ['Date in the wrong format', '400', { date: '01/02/2027' }],
      ['endTime equal to startTime', '400', { endTime: '10:00' }],
      ['endTime before startTime', '400', { endTime: '09:00' }],
      ['Time 25:00', '400', { startTime: '25:00' }],
      ['Unknown category', '400', { category: 'party' }],
      ['Capacity of zero', '400', { capacity: 0 }],
      ['Decimal capacity', '400', { capacity: 2.5 }],
      ['Title of two characters', '400', { title: 'ab' }],
      ['Description over 2000 characters', '400', { description: 'x'.repeat(2001) }],
      ['Malformed venueId', '400', { venueId: '123' }],
    ],
    async (change) => {
      const { organizer, venue } = await organizerAndVenue();
      const res = await api('post', '/api/events', organizer).send(newEvent(venue, change));
      expectError(res, 400);
      expect(await Event.countDocuments()).toBe(0);
    }
  );

  it('Create with an empty body', '400 listing all required fields', async () => {
    const res = await api('post', '/api/events', await createUser('organizer')).send({});
    expectError(res, 400);
    expect(res.body.errors.map((e) => e.field)).toEqual(
      expect.arrayContaining(['title', 'category', 'date', 'startTime', 'endTime', 'venueId', 'capacity'])
    );
  });

  it('Capacity above the venue maximum', '400', async () => {
    const { organizer, venue } = await organizerAndVenue({ maxCapacity: 20 });
    const res = await api('post', '/api/events', organizer).send(newEvent(venue, { capacity: 21 }));
    expectError(res, 400);
    expect(res.body.message).toMatch(/20/);
  });

  it('Venue does not exist', '404', async () => {
    const organizer = await createUser('organizer');
    const res = await api('post', '/api/events', organizer).send(
      newEvent({ _id: MISSING_ID })
    );
    expectError(res, 404);
  });

  it.each(
    [
      ['Same venue, same time', '409 naming the conflicting event', '10:00', '12:00'],
      ['Same venue, partly overlapping start', '409', '09:00', '10:30'],
      ['Same venue, contained inside another event', '409', '10:30', '11:00'],
      ['Same venue, surrounding another event', '409', '09:00', '13:00'],
    ],
    async (startTime, endTime) => {
      const { organizer, venue } = await organizerAndVenue();
      await createEvent(organizer, { venue, title: 'Existing Seminar', status: 'draft' });
      const res = await api('post', '/api/events', organizer).send(
        newEvent(venue, { startTime, endTime })
      );
      expectError(res, 409);
      expect(res.body.message).toContain('Existing Seminar');
    }
  );

  it('Back-to-back events in one venue', '201 (touching times do not overlap)', async () => {
    const { organizer, venue } = await organizerAndVenue();
    await createEvent(organizer, { venue });
    await api('post', '/api/events', organizer)
      .send(newEvent(venue, { startTime: '12:00', endTime: '14:00' }))
      .expect(201);
  });

  it('Overlap with a cancelled event, another day or another venue', '201', async () => {
    const { organizer, venue } = await organizerAndVenue();
    await createEvent(organizer, { venue, status: 'cancelled' });
    await createEvent(organizer, { venue, date: day(6) });
    await createEvent(organizer, { venue: await createVenue() });
    await api('post', '/api/events', organizer).send(newEvent(venue)).expect(201);
  });

  it('Script tags in title and description', 'tags removed', async () => {
    const { organizer, venue } = await organizerAndVenue();
    const res = await api('post', '/api/events', organizer).send(
      newEvent(venue, {
        title: '<script>alert(1)</script>Safe Title',
        description: 'Hi <iframe src="x"></iframe>there',
      })
    );
    expect(res.body.data.title).toBe('Safe Title');
    expect(res.body.data.description).not.toMatch(/<|script|iframe/);
  });
});

describe('GET /api/events', () => {
  async function catalogue() {
    const organizer = await createUser('organizer');
    const other = await createUser('organizer');
    const giza = await createVenue({ city: 'Giza' });
    await createEvent(organizer, { title: 'Python Workshop', category: 'workshop', date: day(3) });
    await createEvent(organizer, { title: 'Football Final', category: 'sports', venue: giza, date: day(8) });
    await createEvent(organizer, { title: 'Secret Draft', status: 'draft', date: day(4) });
    await createEvent(other, { title: 'Cancelled Gala', status: 'cancelled', date: day(4) });
    return { organizer, other, attendee: await createUser('attendee') };
  }
  const titles = (res) => res.body.data.map((e) => e.title);

  it('Default list', '200 published only, sorted by date, with seatsLeft', async () => {
    const { attendee } = await catalogue();
    const res = await api('get', '/api/events', attendee);
    expect(res.status).toBe(200);
    expect(titles(res)).toEqual(['Python Workshop', 'Football Final']);
    expect(res.body.data[0].seatsLeft).toBe(10);
    expect(res.body.pagination.total).toBe(2);
  });

  it.each(
    [
      ['Text search', 'matches by word', 'q=python', ['Python Workshop']],
      ['Category filter', 'only sports', 'category=sports', ['Football Final']],
      ['City filter ignoring case', 'only Giza', 'city=giza', ['Football Final']],
      ['Date range', 'only events inside the range', `dateFrom=${day(7)}&dateTo=${day(9)}`, ['Football Final']],
      ['Sort by date descending', 'latest first', 'sort=-date', ['Football Final', 'Python Workshop']],
      ['Sort by title', 'alphabetical', 'sort=title', ['Football Final', 'Python Workshop']],
      ['Second page of size one', 'one item', 'page=2&limit=1', ['Football Final']],
      ['Search that matches nothing', 'empty list', 'q=zebra', []],
    ],
    async (query, expected) => {
      const { attendee } = await catalogue();
      const res = await api('get', `/api/events?${query}`, attendee);
      expect(res.status).toBe(200);
      expect(titles(res)).toEqual(expected);
    }
  );

  it('mine=true as organizer', 'own events including drafts', async () => {
    const { organizer } = await catalogue();
    const res = await api('get', '/api/events?mine=true', organizer);
    expect(titles(res)).toEqual(['Python Workshop', 'Secret Draft', 'Football Final']);
    const drafts = await api('get', '/api/events?mine=true&status=draft', organizer);
    expect(titles(drafts)).toEqual(['Secret Draft']);
  });

  it('Admin filters by status', '200 events with that status', async () => {
    await catalogue();
    const res = await api('get', '/api/events?status=cancelled', await createUser('admin'));
    expect(titles(res)).toEqual(['Cancelled Gala']);
  });

  it('Non-admin asks for drafts of everyone', '403', async () => {
    const { other } = await catalogue();
    expectError(await api('get', '/api/events?status=draft', other), 403);
  });

  it.each(
    [
      ['Unknown sort value', '400', 'sort=random'],
      ['Unknown category', '400', 'category=x'],
      ['Invalid dateFrom', '400', 'dateFrom=yesterday'],
      ['dateTo before dateFrom', '400', 'dateFrom=2027-02-02&dateTo=2027-01-01'],
      ['Invalid page', '400', 'page=abc'],
      ['Operator injection in status', '400', 'status[$ne]=draft'],
    ],
    async (query) => expectError(await api('get', `/api/events?${query}`, await createUser()), 400)
  );
});

describe('GET /api/events/:id', () => {
  it('Read a published event', '200 with venue details and seatsLeft', async () => {
    const organizer = await createUser('organizer');
    const event = await createEvent(organizer, { confirmedCount: 4 });
    const res = await api('get', `/api/events/${event.id}`, await createUser());
    expect(res.status).toBe(200);
    expect(res.body.data.seatsLeft).toBe(6);
    expect(res.body.data.venue).toMatchObject({ city: 'Cairo', maxCapacity: 100 });
    expect(res.body.data.bannerUrl).toBeNull();
  });

  it('Draft visibility', 'owner and admin 200, everyone else 404', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner, { status: 'draft' });
    const url = `/api/events/${event.id}`;
    await api('get', url, owner).expect(200);
    await api('get', url, await createUser('admin')).expect(200);
    expectError(await api('get', url, await createUser('organizer')), 404);
    expectError(await api('get', url, await createUser('attendee')), 404);
  });

  it('Read a missing event', '404', async () => {
    expectError(await api('get', `/api/events/${MISSING_ID}`, await createUser()), 404);
  });
});

describe('PUT /api/events/:id', () => {
  const put = (event, user, body) => api('put', `/api/events/${event.id}`, user).send(body);

  it('Owner changes the title', '200 and no notification', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner);
    await createRegistration(event, await createUser());
    const res = await put(event, owner, { title: 'Renamed Event' });
    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe('Renamed Event');
    expect(await Notification.countDocuments()).toBe(0);
  });

  it('Admin changes an event of someone else', '200', async () => {
    const event = await createEvent(await createUser('organizer'));
    await put(event, await createUser('admin'), { title: 'Admin Edit' }).expect(200);
  });

  it('Another organizer tries to change the event', '403', async () => {
    const event = await createEvent(await createUser('organizer'));
    expectError(await put(event, await createUser('organizer'), { title: 'Hijack' }), 403);
  });

  it.each(
    [
      ['Change a cancelled event', '409', 'cancelled'],
      ['Change a completed event', '409', 'completed'],
    ],
    async (status) => {
      const owner = await createUser('organizer');
      const event = await createEvent(owner, { status });
      expectError(await put(event, owner, { title: 'New Title' }), 409);
    }
  );

  it('Lower capacity below confirmed registrations', '409', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner, { capacity: 3 });
    for (const user of await createUsers(3)) await createRegistration(event, user);
    expectError(await put(event, owner, { capacity: 2 }), 409);
    expect((await Event.findById(event._id)).capacity).toBe(3);
  });

  it('Raise capacity above the venue maximum', '400', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner);
    expectError(await put(event, owner, { capacity: 101 }), 400);
  });

  it.each(
    [
      ['Move the event into the past', '400', { date: '2020-01-01' }],
      ['New endTime before the existing startTime', '400', { endTime: '09:00' }],
      ['Empty update body', '400', {}],
      ['Invalid category', '400', { category: 'none' }],
    ],
    async (body) => {
      const owner = await createUser('organizer');
      expectError(await put(await createEvent(owner), owner, body), 400);
    }
  );

  it('Move onto a time already booked', '409', async () => {
    const owner = await createUser('organizer');
    const venue = await createVenue();
    await createEvent(owner, { venue, title: 'Morning Class' });
    const event = await createEvent(owner, { venue, startTime: '14:00', endTime: '15:00' });
    const res = await put(event, owner, { startTime: '11:00' });
    expectError(res, 409);
    expect(res.body.message).toContain('Morning Class');
  });

  it('Keep own time slot while editing', '200 (no conflict with itself)', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner);
    await put(event, owner, { endTime: '12:30' }).expect(200);
  });

  it('Move to a booked venue', '409', async () => {
    const owner = await createUser('organizer');
    const busy = await createVenue();
    await createEvent(owner, { venue: busy });
    const event = await createEvent(owner);
    expectError(await put(event, owner, { venueId: busy.id }), 409);
  });

  it('Move to a venue that does not exist', '404', async () => {
    const owner = await createUser('organizer');
    expectError(await put(await createEvent(owner), owner, { venueId: MISSING_ID }), 404);
  });

  it('Move to a smaller venue than the capacity', '400', async () => {
    const owner = await createUser('organizer');
    const small = await createVenue({ maxCapacity: 5 });
    expectError(await put(await createEvent(owner), owner, { venueId: small.id }), 400);
  });

  it('Change date with registrations', '200, registrants notified and reminder reset', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner, { reminderSentAt: new Date() });
    const [a, b, c] = await createUsers(3);
    await createRegistration(event, a);
    await createRegistration(event, b, 'waiting', { waitlistPosition: 1 });
    await createRegistration(event, c, 'cancelled');

    const res = await put(event, owner, { date: day(9) });
    expect(res.status).toBe(200);
    expect(res.body.data.reminderSentAt).toBeNull();
    const sent = await Notification.find({ eventId: event._id, type: 'event_updated' });
    expect(sent.map((n) => String(n.userId)).sort()).toEqual([a.id, b.id].sort());
  });

  it('Change venue with registrations', '200, city updated and registrants notified', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner);
    await createRegistration(event, await createUser());
    const venue = await createVenue({ city: 'Luxor' });
    const res = await put(event, owner, { venueId: venue.id });
    expect(res.body.data.city).toBe('Luxor');
    expect(await Notification.countDocuments({ type: 'event_updated' })).toBe(1);
  });

  it('Increase capacity with a waitlist', '200 and the first waiting people are promoted', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner, { capacity: 1 });
    const [a, b, c] = await createUsers(3);
    await register(event, a);
    await register(event, b);
    await register(event, c);

    const res = await put(event, owner, { capacity: 2 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ confirmedCount: 2, seatsLeft: 0 });
    const second = await Registration.findOne({ userId: b.id });
    const third = await Registration.findOne({ userId: c.id });
    expect(second.status).toBe('confirmed');
    expect(second.ticketCode).toMatch(/^CE-/);
    expect(third).toMatchObject({ status: 'waiting', waitlistPosition: 1 });
    expect(await Notification.countDocuments({ type: 'promoted', userId: b.id })).toBe(1);
  });

  it('Update a missing event', '404', async () => {
    const res = await api('put', `/api/events/${MISSING_ID}`, await createUser('organizer')).send({
      title: 'Nothing',
    });
    expectError(res, 404);
  });
});

describe('PATCH /api/events/:id/publish', () => {
  const publish = (event, user) => api('patch', `/api/events/${event.id}/publish`, user);

  it('Publish a draft', '200 published', async () => {
    const owner = await createUser('organizer');
    const res = await publish(await createEvent(owner, { status: 'draft' }), owner);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('published');
  });

  it.each(
    [
      ['Publish an already published event', '409', 'published'],
      ['Publish a cancelled event', '409', 'cancelled'],
      ['Publish a completed event', '409', 'completed'],
    ],
    async (status) => {
      const owner = await createUser('organizer');
      expectError(await publish(await createEvent(owner, { status }), owner), 409);
    }
  );

  it('Publish a draft whose start has passed', '409', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner, { status: 'draft', date: day(-1) });
    expectError(await publish(event, owner), 409);
  });

  it('Publish the event of another organizer', '403', async () => {
    const event = await createEvent(await createUser('organizer'), { status: 'draft' });
    expectError(await publish(event, await createUser('organizer')), 403);
  });

  it('Publish a missing event', '404', async () => {
    expectError(await publish({ id: MISSING_ID }, await createUser('organizer')), 404);
  });
});

describe('PATCH /api/events/:id/cancel', () => {
  const cancel = (event, user, body = {}) =>
    api('patch', `/api/events/${event.id}/cancel`, user).send(body);

  it('Cancel an event with registrations', '200, registrations cancelled and everyone emailed', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner, { capacity: 1 });
    const [a, b] = await createUsers(2);
    await register(event, a);
    await register(event, b);
    const send = jest.spyOn(emailService, 'send');

    const res = await cancel(event, owner, { reason: 'Speaker is ill' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'cancelled', confirmedCount: 0 });
    expect(await Registration.countDocuments({ status: 'cancelled' })).toBe(2);
    expect(await Notification.countDocuments({ type: 'event_cancelled' })).toBe(2);
    expect(send.mock.calls[0][0].text).toContain('Speaker is ill');
  });

  it('Cancel a draft without a reason or body', '200', async () => {
    const owner = await createUser('organizer');
    const event = await createEvent(owner, { status: 'draft' });
    await api('patch', `/api/events/${event.id}/cancel`, owner).expect(200);
  });

  it.each(
    [
      ['Cancel an already cancelled event', '409', 'cancelled'],
      ['Cancel a completed event', '409', 'completed'],
    ],
    async (status) => {
      const owner = await createUser('organizer');
      expectError(await cancel(await createEvent(owner, { status }), owner), 409);
    }
  );

  it('Cancel with a reason over 500 characters', '400', async () => {
    const owner = await createUser('organizer');
    const res = await cancel(await createEvent(owner), owner, { reason: 'x'.repeat(501) });
    expectError(res, 400);
  });

  it('Cancel the event of another organizer', '403', async () => {
    const event = await createEvent(await createUser('organizer'));
    expectError(await cancel(event, await createUser('organizer')), 403);
  });

  it('Cancel a missing event', '404', async () => {
    expectError(await cancel({ id: MISSING_ID }, await createUser('organizer')), 404);
  });
});

describe('DELETE /api/events/:id', () => {
  const remove = (event, user) => api('delete', `/api/events/${event.id}`, user);

  it.each(
    [
      ['Delete a draft', '204', 'draft'],
      ['Delete a published event without registrations', '204', 'published'],
    ],
    async (status) => {
      const owner = await createUser('organizer');
      const res = await remove(await createEvent(owner, { status }), owner);
      expect(res.status).toBe(204);
      expect(await Event.countDocuments()).toBe(0);
    }
  );

  it.each(
    [
      ['Delete a published event with a registration', '409', 'confirmed'],
      ['Delete an event that only has cancelled registrations', '409', 'cancelled'],
    ],
    async (registrationStatus) => {
      const owner = await createUser('organizer');
      const event = await createEvent(owner);
      await createRegistration(event, await createUser(), registrationStatus);
      expectError(await remove(event, owner), 409);
      expect(await Event.countDocuments()).toBe(1);
    }
  );

  it('Delete the event of another organizer', '403', async () => {
    const event = await createEvent(await createUser('organizer'));
    expectError(await remove(event, await createUser('organizer')), 403);
  });

  it('Delete a missing event', '404', async () => {
    expectError(await remove({ id: MISSING_ID }, await createUser('organizer')), 404);
  });
});

describe('POST /api/events/:id/banner', () => {
  async function bannerRequest(userRole) {
    const owner = await createUser('organizer');
    const event = await createEvent(owner);
    const user = userRole ? await createUser(userRole) : owner;
    return { event, req: api('post', `/api/events/${event.id}/banner`, user) };
  }

  it.each(
    [
      ['Upload a PNG banner', '200 stored in S3', PNG, 'image/png', 'png'],
      ['Upload a JPEG banner', '200 stored in S3', JPEG, 'image/jpeg', 'jpg'],
      ['Upload a WEBP banner', '200 stored in S3', WEBP, 'image/webp', 'webp'],
    ],
    async (buffer, type, extension) => {
      const { event, req } = await bannerRequest();
      const res = await attach(req, buffer, type);
      expect(res.status).toBe(200);
      expect(res.body.data.bannerKey).toMatch(
        new RegExp(`^banners/${event.id}/.+\\.${extension}$`)
      );
      expect(res.body.data.bannerUrl).toContain('cloudevents-banners');
      const command = mocks.s3.mock.calls[0][0];
      expect(command.input).toMatchObject({ Bucket: 'cloudevents-banners', ContentType: type });
      expect((await Event.findById(event._id)).bannerKey).toBe(res.body.data.bannerKey);
    }
  );

  it.each(
    [
      ['Upload a GIF', '400 wrong type', Buffer.from('GIF89a000'), 'image/gif', 400],
      ['Upload a text file labelled as PNG', '400 content check', Buffer.from('<script></script>'), 'image/png', 400],
      ['Upload a file over 2 MB', '413 too large', Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]), 'image/png', 413],
    ],
    async (buffer, type, status) => {
      const { req } = await bannerRequest();
      expectError(await attach(req, buffer, type), status);
      expect(mocks.s3).not.toHaveBeenCalled();
    }
  );

  it('Send no file', '400', async () => {
    const { req } = await bannerRequest();
    expectError(await req, 400);
  });

  it('Use the wrong multipart field name', '400', async () => {
    const { req } = await bannerRequest();
    expectError(await attach(req, PNG, 'image/png', 'a.png', 'image'), 400);
  });

  it('S3 is unavailable', '502 and no key saved', async () => {
    mocks.s3.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const { event, req } = await bannerRequest();
    expectError(await attach(req, PNG, 'image/png'), 502);
    expect((await Event.findById(event._id)).bannerKey).toBeNull();
  });

  it('Upload to the event of another organizer', '403', async () => {
    const { req } = await bannerRequest('organizer');
    expectError(await attach(req, PNG, 'image/png'), 403);
  });

  it('Upload to a missing event', '404', async () => {
    const req = api('post', `/api/events/${MISSING_ID}/banner`, await createUser('organizer'));
    expectError(await attach(req, PNG, 'image/png'), 404);
  });
});

describe('GET /api/events/:id/weather', () => {
  const weather = async (event, user) =>
    api('get', `/api/events/${event.id}/weather`, user || (await createUser()));

  it('Forecast for an upcoming event', '200 using the venue coordinates', async () => {
    const event = await createEvent(await createUser('organizer'));
    const res = await weather(event);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      date: day(5),
      tempMax: 28.4,
      tempMin: 18.1,
      precipitationProbability: 10,
      summary: 'Partly cloudy',
    });
    const [url, config] = mocks.axios.mock.calls[0];
    expect(url).toBe('https://api.open-meteo.com/v1/forecast');
    expect(config.params).toMatchObject({
      latitude: 30.04,
      longitude: 31.23,
      start_date: day(5),
      end_date: day(5),
    });
  });

  it.each(
    [
      ['Forecast for an event today', '200', 0],
      ['Forecast exactly 15 days ahead (last day Open-Meteo serves)', '200', 15],
    ],
    async (offset) => {
      const event = await createEvent(await createUser('organizer'), { date: day(offset) });
      expect((await weather(event)).status).toBe(200);
    }
  );

  it.each(
    [
      ['Event 16 days ahead (outside the Open-Meteo range)', '400', 16],
      ['Event more than 16 days ahead', '400', 17],
      ['Event in the past', '400', -1],
    ],
    async (offset) => {
      const event = await createEvent(await createUser('organizer'), { date: day(offset) });
      expectError(await weather(event), 400);
      expect(mocks.axios).not.toHaveBeenCalled();
    }
  );

  it('Venue without coordinates', '422', async () => {
    const venue = await createVenue({ latitude: null, longitude: null });
    const event = await createEvent(await createUser('organizer'), { venue });
    expectError(await weather(event), 422);
  });

  it.each(
    [
      ['Open-Meteo is unreachable', '502', () => Promise.reject(new Error('timeout'))],
      ['Open-Meteo returns no data', '502', () => Promise.resolve({ data: {} })],
    ],
    async (behaviour) => {
      mocks.axios.mockImplementation(behaviour);
      const event = await createEvent(await createUser('organizer'));
      expectError(await weather(event), 502);
    }
  );

  it('Weather of a draft requested by another user', '404', async () => {
    const event = await createEvent(await createUser('organizer'), { status: 'draft' });
    expectError(await weather(event), 404);
  });

  it('Weather of a missing event', '404', async () => {
    expectError(await weather({ id: MISSING_ID }), 404);
  });
});

describe('Event access rules', () => {
  const base = `/api/events/${MISSING_ID}`;
  const endpoints = [
    ['post', '/api/events', 'POST /api/events', true],
    ['get', '/api/events', 'GET /api/events', false],
    ['get', base, 'GET /api/events/:id', false],
    ['put', base, 'PUT /api/events/:id', true],
    ['patch', `${base}/publish`, 'PATCH /api/events/:id/publish', true],
    ['patch', `${base}/cancel`, 'PATCH /api/events/:id/cancel', true],
    ['delete', base, 'DELETE /api/events/:id', true],
    ['post', `${base}/banner`, 'POST /api/events/:id/banner', true],
    ['get', `${base}/weather`, 'GET /api/events/:id/weather', false],
  ];

  it.each(
    endpoints.map(([m, url, label]) => [`${label} without a token`, '401', m, url]),
    async (method, url) => expectError(await api(method, url), 401)
  );

  it.each(
    endpoints
      .filter(([, , , managersOnly]) => managersOnly)
      .map(([m, url, label]) => [`${label} as attendee`, '403', m, url]),
    async (method, url) => expectError(await api(method, url, await createUser('attendee')), 403)
  );

  it.each(
    endpoints
      .filter(([, url]) => url.includes(MISSING_ID))
      .map(([m, url, label]) => [`${label} with a malformed id`, '400', m, url.replace(MISSING_ID, 'bad-id')]),
    async (method, url) =>
      expectError(await api(method, url, await createUser('organizer')), 400)
  );
});

describe('eventService.markCompletedEvents', () => {
  it('Run auto-completion', 'only finished published events become completed', async () => {
    const owner = await createUser('organizer');
    const past = await createEvent(owner, { date: day(-1) });
    const future = await createEvent(owner, { date: day(2) });
    const draft = await createEvent(owner, { date: day(-1), status: 'draft' });

    expect(await eventService.markCompletedEvents()).toBe(1);
    expect((await Event.findById(past._id)).status).toBe('completed');
    expect((await Event.findById(future._id)).status).toBe('published');
    expect((await Event.findById(draft._id)).status).toBe('draft');
    expect(await eventService.markCompletedEvents()).toBe(0);
  });

  it('Event ending later today', 'completed only after its end time', async () => {
    const owner = await createUser('organizer');
    const date = day(1);
    await createEvent(owner, { date, startTime: '10:00', endTime: '12:00' });
    expect(await eventService.markCompletedEvents(new Date(`${date}T11:59:00Z`))).toBe(0);
    expect(await eventService.markCompletedEvents(new Date(`${date}T12:00:00Z`))).toBe(1);
  });
});
