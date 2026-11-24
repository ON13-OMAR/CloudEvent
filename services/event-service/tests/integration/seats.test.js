const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Event = require('../../src/models/event.model');
const Venue = require('../../src/models/venue.model');
const { reserveSeat, releaseSeat, getEventSummary } = require('../../src/services/seat.service');

let mongod;
let venue;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  venue = await Venue.create({
    name: 'V',
    address: 'addr',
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
beforeEach(() => Event.deleteMany({}));

const mkEvent = (over = {}) =>
  Event.create({
    title: 'Seat test',
    category: 'meetup',
    startAt: new Date(Date.now() + 864e5),
    endAt: new Date(Date.now() + 864e5 + 36e5),
    venueId: venue._id,
    organizerId: 'org-1',
    capacity: 5,
    status: 'published',
    ...over,
  });

describe('atomic seat reservation', () => {
  test('20 parallel reservations on a 5-seat event -> exactly 5 reserved, 15 FULL, never overbooked', async () => {
    const ev = await mkEvent();
    const results = await Promise.all(Array.from({ length: 20 }, () => reserveSeat(ev._id)));
    expect(results.filter((r) => r.reserved)).toHaveLength(5);
    expect(results.filter((r) => !r.reserved && r.reason === 'FULL')).toHaveLength(15);
    expect((await Event.findById(ev._id)).seatsTaken).toBe(5);
  });

  test('not open: draft, cancelled and started events cannot be reserved', async () => {
    const draft = await mkEvent({ status: 'draft' });
    const cancelled = await mkEvent({ status: 'cancelled' });
    const started = await mkEvent({
      startAt: new Date(Date.now() - 36e5),
      endAt: new Date(Date.now() + 36e5),
    });
    for (const ev of [draft, cancelled, started]) {
      expect(await reserveSeat(ev._id)).toEqual({ reserved: false, reason: 'NOT_OPEN' });
      expect((await Event.findById(ev._id)).seatsTaken).toBe(0);
    }
  });

  test('unknown event -> NOT_FOUND', async () => {
    expect(await reserveSeat(new mongoose.Types.ObjectId())).toEqual({
      reserved: false,
      reason: 'NOT_FOUND',
    });
  });

  test('release gives a seat back and never goes below zero', async () => {
    const ev = await mkEvent();
    await reserveSeat(ev._id);
    expect(await releaseSeat(ev._id)).toMatchObject({ released: true, seatsTaken: 0 });
    expect(await releaseSeat(ev._id)).toEqual({ released: false });
    expect((await Event.findById(ev._id)).seatsTaken).toBe(0);
  });

  test('release + reserve under concurrency keeps the invariant 0 <= seatsTaken <= capacity', async () => {
    const ev = await mkEvent({ seatsTaken: 5 });
    await Promise.all([
      ...Array.from({ length: 10 }, () => releaseSeat(ev._id)),
      ...Array.from({ length: 10 }, () => reserveSeat(ev._id)),
    ]);
    const { seatsTaken, capacity } = await Event.findById(ev._id);
    expect(seatsTaken).toBeGreaterThanOrEqual(0);
    expect(seatsTaken).toBeLessThanOrEqual(capacity);
  });

  test('getEventSummary returns the fields registration-service needs', async () => {
    const ev = await mkEvent();
    expect(await getEventSummary(ev._id)).toMatchObject({
      eventId: String(ev._id),
      status: 'published',
      capacity: 5,
      organizerId: 'org-1',
      venue: { name: 'V', city: 'Cairo' },
    });
    expect(await getEventSummary(new mongoose.Types.ObjectId())).toBeNull();
  });
});
