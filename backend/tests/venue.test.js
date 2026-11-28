const t = require('./setup');
const geocodingService = require('../services/geocodingService');

const { api, createUser, createVenue, createEvent, expectError, day, mocks, MISSING_ID } = t;
const { Venue, Event } = t.models;
const it = t.suite('VEN');

const newVenue = (extra = {}) => ({
  name: 'Opera Hall',
  address: '1 Opera Square',
  city: 'Cairo',
  maxCapacity: 200,
  ...extra,
});

describe('POST /api/venues', () => {
  it('Create a venue', '201 with coordinates from Nominatim', async () => {
    const organizer = await createUser('organizer');
    const res = await api('post', '/api/venues', organizer).send(newVenue());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ latitude: 30.0444, longitude: 31.2357 });
    expect(res.body.data.createdBy).toBe(organizer.id);
    expect(res.body.data.warning).toBeUndefined();

    const [url, config] = mocks.axios.mock.calls[0];
    expect(url).toBe('https://nominatim.openstreetmap.org/search');
    expect(config.params.q).toBe('1 Opera Square, Cairo');
    expect(config.headers['User-Agent']).toBe(t.env.nominatim.userAgent);
    expect(config.timeout).toBeGreaterThan(0);
  });

  it('Admin creates a venue', '201', async () => {
    const admin = await createUser('admin');
    await api('post', '/api/venues', admin).send(newVenue()).expect(201);
  });

  it.each(
    [
      ['Nominatim is unreachable', '201 saved with null coordinates and a warning', () => Promise.reject(new Error('timeout'))],
      ['Nominatim finds nothing', '201 saved with null coordinates and a warning', () => Promise.resolve({ data: [] })],
      ['Nominatim returns unexpected data', '201 saved with null coordinates and a warning', () => Promise.resolve({ data: '<html>' })],
      ['Nominatim returns non-numeric coordinates', '201 saved with null coordinates and a warning', () => Promise.resolve({ data: [{ lat: 'x', lon: 'y' }] })],
    ],
    async (behaviour) => {
      mocks.axios.mockImplementation(behaviour);
      const res = await api('post', '/api/venues', await createUser('organizer')).send(newVenue());
      expect(res.status).toBe(201);
      expect(res.body.data.latitude).toBeNull();
      expect(res.body.data.longitude).toBeNull();
      expect(res.body.data.warning).toMatch(/coordinates/);
      expect(await Venue.countDocuments()).toBe(1);
    }
  );

  it.each(
    [
      ['Empty body', '400', {}],
      ['maxCapacity of 0', '400', newVenue({ maxCapacity: 0 })],
      ['maxCapacity that is not a number', '400', newVenue({ maxCapacity: 'many' })],
      ['Address too short', '400', newVenue({ address: 'a' })],
      ['Name consisting only of a script tag', '400', newVenue({ name: '<script>x</script>' })],
      ['City sent as an operator object', '400', newVenue({ city: { $gt: '' } })],
    ],
    async (body) => {
      const res = await api('post', '/api/venues', await createUser('organizer')).send(body);
      expectError(res, 400);
      expect(res.body.errors.length).toBeGreaterThan(0);
      expect(mocks.axios).not.toHaveBeenCalled();
    }
  );

  it('Script tags and unknown fields', 'tags removed and unknown fields ignored', async () => {
    const res = await api('post', '/api/venues', await createUser('organizer')).send(
      newVenue({ name: 'Hall <img src=x onerror=alert(1)>B', latitude: 1, createdBy: MISSING_ID })
    );
    expect(res.status).toBe(201);
    expect(res.body.data.name).toBe('Hall B');
    expect(res.body.data.latitude).toBe(30.0444);
    expect(res.body.data.createdBy).not.toBe(MISSING_ID);
  });

  it('Same name and address twice', '409 without calling Nominatim again', async () => {
    const organizer = await createUser('organizer');
    await api('post', '/api/venues', organizer).send(newVenue()).expect(201);
    mocks.axios.mockClear();
    expectError(await api('post', '/api/venues', organizer).send(newVenue()), 409);
    expect(mocks.axios).not.toHaveBeenCalled();
  });
});

describe('GET /api/venues', () => {
  it('List with search, city filter and pagination', '200 filtered and paginated', async () => {
    await createVenue({ name: 'Blue Theatre', city: 'Giza' });
    await createVenue({ name: 'Red Room', city: 'Cairo' });
    await createVenue({ name: 'Green Room', city: 'Cairo' });
    const user = await createUser('attendee');

    const search = await api('get', '/api/venues?q=theatre', user);
    expect(search.body.data.map((v) => v.name)).toEqual(['Blue Theatre']);
    const city = await api('get', '/api/venues?city=cairo&limit=1&page=2', user);
    expect(city.status).toBe(200);
    expect(city.body.data).toHaveLength(1);
    expect(city.body.pagination).toEqual({ page: 2, limit: 1, total: 2, totalPages: 2 });
  });

  it.each(
    [
      ['Invalid limit', '400', '/api/venues?limit=-1'],
      ['Operator injection in the city filter', '400', '/api/venues?city[$ne]=x'],
    ],
    async (url) => expectError(await api('get', url, await createUser()), 400)
  );

  it('Read one venue', '200', async () => {
    const venue = await createVenue();
    const res = await api('get', `/api/venues/${venue.id}`, await createUser());
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe(venue.name);
  });

  it('Read a missing venue', '404', async () => {
    expectError(await api('get', `/api/venues/${MISSING_ID}`, await createUser()), 404);
  });
});

describe('PUT /api/venues/:id', () => {
  it('Change only the capacity', '200 without geocoding again', async () => {
    const venue = await createVenue();
    const res = await api('put', `/api/venues/${venue.id}`, await createUser('organizer')).send({
      maxCapacity: 150,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.maxCapacity).toBe(150);
    expect(mocks.axios).not.toHaveBeenCalled();
  });

  it('Change the address', '200 with new coordinates', async () => {
    const venue = await createVenue();
    const res = await api('put', `/api/venues/${venue.id}`, await createUser('organizer')).send({
      address: '99 New Road',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.latitude).toBe(30.0444);
    expect(mocks.axios).toHaveBeenCalledTimes(1);
  });

  it('Change the address while Nominatim fails', '200 with null coordinates and a warning', async () => {
    const venue = await createVenue();
    mocks.axios.mockRejectedValue(new Error('down'));
    const res = await api('put', `/api/venues/${venue.id}`, await createUser('organizer')).send({
      address: '99 New Road',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.latitude).toBeNull();
    expect(res.body.data.warning).toBeDefined();
  });

  it('Change the city', '200 and events at the venue get the new city', async () => {
    const organizer = await createUser('organizer');
    const venue = await createVenue();
    const event = await createEvent(organizer, { venue });
    await api('put', `/api/venues/${venue.id}`, organizer).send({ city: 'Giza' }).expect(200);
    expect((await Event.findById(event._id)).city).toBe('Giza');
  });

  it('Reduce capacity below an upcoming event', '409', async () => {
    const organizer = await createUser('organizer');
    const venue = await createVenue();
    await createEvent(organizer, { venue, capacity: 80 });
    const res = await api('put', `/api/venues/${venue.id}`, organizer).send({ maxCapacity: 50 });
    expectError(res, 409);
  });

  it('Reduce capacity to exactly the largest upcoming event', '200', async () => {
    const organizer = await createUser('organizer');
    const venue = await createVenue();
    await createEvent(organizer, { venue, capacity: 80 });
    await api('put', `/api/venues/${venue.id}`, organizer).send({ maxCapacity: 80 }).expect(200);
  });

  it('Reduce capacity when only cancelled and past events are larger', '200', async () => {
    const organizer = await createUser('organizer');
    const venue = await createVenue();
    await createEvent(organizer, { venue, capacity: 90, status: 'cancelled' });
    await createEvent(organizer, { venue, capacity: 90, date: day(-3) });
    await api('put', `/api/venues/${venue.id}`, organizer).send({ maxCapacity: 10 }).expect(200);
  });

  it('Rename to an existing name and address', '409', async () => {
    const first = await createVenue();
    const second = await createVenue();
    const res = await api('put', `/api/venues/${second.id}`, await createUser('organizer')).send({
      name: first.name,
      address: first.address,
    });
    expectError(res, 409);
  });

  it.each(
    [
      ['Update with an empty body', '400', {}],
      ['Update with a negative capacity', '400', { maxCapacity: -5 }],
    ],
    async (body) => {
      const venue = await createVenue();
      const res = await api('put', `/api/venues/${venue.id}`, await createUser('organizer')).send(body);
      expectError(res, 400);
    }
  );

  it('Update a missing venue', '404', async () => {
    const res = await api('put', `/api/venues/${MISSING_ID}`, await createUser('organizer')).send({
      maxCapacity: 5,
    });
    expectError(res, 404);
  });
});

describe('DELETE /api/venues/:id', () => {
  it('Delete an unused venue', '204', async () => {
    const venue = await createVenue();
    const res = await api('delete', `/api/venues/${venue.id}`, await createUser('organizer'));
    expect(res.status).toBe(204);
    expect(await Venue.countDocuments()).toBe(0);
  });

  it.each(
    [
      ['Delete a venue with an upcoming published event', '409', 'published'],
      ['Delete a venue with an upcoming draft event', '409', 'draft'],
    ],
    async (status) => {
      const organizer = await createUser('organizer');
      const venue = await createVenue();
      await createEvent(organizer, { venue, status });
      expectError(await api('delete', `/api/venues/${venue.id}`, organizer), 409);
      expect(await Venue.countDocuments()).toBe(1);
    }
  );

  it('Delete a venue that only has cancelled and past events', '204', async () => {
    const organizer = await createUser('organizer');
    const venue = await createVenue();
    await createEvent(organizer, { venue, status: 'cancelled' });
    await createEvent(organizer, { venue, status: 'completed', date: day(-4) });
    await api('delete', `/api/venues/${venue.id}`, organizer).expect(204);
  });

  it('Delete a missing venue', '404', async () => {
    const res = await api('delete', `/api/venues/${MISSING_ID}`, await createUser('organizer'));
    expectError(res, 404);
  });
});

describe('Venue access rules', () => {
  const one = `/api/venues/${MISSING_ID}`;
  const endpoints = [
    ['post', '/api/venues', 'POST /api/venues'],
    ['get', '/api/venues', 'GET /api/venues'],
    ['get', one, 'GET /api/venues/:id'],
    ['put', one, 'PUT /api/venues/:id'],
    ['delete', one, 'DELETE /api/venues/:id'],
  ];

  it.each(
    endpoints.map(([m, url, label]) => [`${label} without a token`, '401', m, url]),
    async (method, url) => expectError(await api(method, url), 401)
  );

  it.each(
    endpoints
      .filter(([m]) => m !== 'get')
      .map(([m, url, label]) => [`${label} as attendee`, '403', m, url]),
    async (method, url) => expectError(await api(method, url, await createUser('attendee')), 403)
  );

  it.each(
    ['get', 'put', 'delete'].map((m) => [`${m.toUpperCase()} /api/venues/:id with a malformed id`, '400', m]),
    async (method) => {
      const res = await api(method, '/api/venues/xyz', await createUser('organizer'));
      expectError(res, 400);
    }
  );
});

describe('geocodingService', () => {
  it('Nominatim failure inside the service', 'error with status 502', async () => {
    mocks.axios.mockRejectedValue(new Error('ECONNRESET'));
    await expect(geocodingService.geocode('1 Street', 'Cairo')).rejects.toMatchObject({
      status: 502,
    });
  });

  it('Two geocoding calls in a row', 'second call waits for the courtesy interval', async () => {
    const original = t.env.nominatim.minIntervalMs;
    t.env.nominatim.minIntervalMs = 300;
    try {
      await geocodingService.geocode('1 Street', 'Cairo');
      const started = Date.now();
      await Promise.all([
        geocodingService.geocode('2 Street', 'Cairo'),
        geocodingService.geocode('3 Street', 'Cairo'),
      ]);
      expect(Date.now() - started).toBeGreaterThanOrEqual(550);
    } finally {
      t.env.nominatim.minIntervalMs = original;
    }
  });
});
