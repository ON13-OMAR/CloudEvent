const {
  overlaps,
  validateTimes,
  assertCapacityFitsVenue,
  escapeRegex,
} = require('../../src/utils/timeRules');
const { pickSlot, rainWarning, getWeather } = require('../../src/services/weather.service');
const { atExpression, REMINDER_LEAD_MS } = require('../../src/services/reminder.service');
const { eventBody } = require('../../src/validators/event.validator');
const { canTransition } = require('@cloudevents/shared');

jest.mock('../../src/clients/openWeather.client');
const { fetchForecast } = require('../../src/clients/openWeather.client');

const d = (iso) => new Date(iso);

describe('venue clash overlap rule', () => {
  const a = { startAt: d('2030-01-01T10:00:00Z'), endAt: d('2030-01-01T12:00:00Z') };
  test.each([
    ['identical', '2030-01-01T10:00:00Z', '2030-01-01T12:00:00Z', true],
    ['starts inside', '2030-01-01T11:00:00Z', '2030-01-01T13:00:00Z', true],
    ['ends inside', '2030-01-01T09:00:00Z', '2030-01-01T11:00:00Z', true],
    ['contains', '2030-01-01T09:00:00Z', '2030-01-01T13:00:00Z', true],
    ['contained', '2030-01-01T10:30:00Z', '2030-01-01T11:30:00Z', true],
    ['touching at end (allowed)', '2030-01-01T12:00:00Z', '2030-01-01T14:00:00Z', false],
    ['touching at start (allowed)', '2030-01-01T08:00:00Z', '2030-01-01T10:00:00Z', false],
    ['before', '2030-01-01T06:00:00Z', '2030-01-01T08:00:00Z', false],
    ['after', '2030-01-01T13:00:00Z', '2030-01-01T15:00:00Z', false],
  ])('%s', (_n, s, e, expected) => {
    expect(overlaps(a, { startAt: d(s), endAt: d(e) })).toBe(expected);
    expect(overlaps({ startAt: d(s), endAt: d(e) }, a)).toBe(expected); // symmetric
  });
});

describe('validateTimes', () => {
  const now = d('2030-01-01T00:00:00Z');
  const codeOf = (fn) => {
    try {
      fn();
    } catch (e) {
      return e.code;
    }
    return null;
  };
  test('valid', () => {
    expect(
      codeOf(() =>
        validateTimes(
          { startAt: d('2030-01-02T10:00:00Z'), endAt: d('2030-01-02T12:00:00Z') },
          now,
        ),
      ),
    ).toBeNull();
  });
  test('start in the past / now', () => {
    expect(
      codeOf(() =>
        validateTimes(
          { startAt: d('2029-12-31T10:00:00Z'), endAt: d('2030-01-02T12:00:00Z') },
          now,
        ),
      ),
    ).toBe('START_IN_PAST');
    expect(
      codeOf(() => validateTimes({ startAt: now, endAt: d('2030-01-02T12:00:00Z') }, now)),
    ).toBe('START_IN_PAST');
  });
  test('past start allowed when requireFuture=false', () => {
    expect(
      codeOf(() =>
        validateTimes(
          { startAt: d('2029-12-31T10:00:00Z'), endAt: d('2029-12-31T12:00:00Z') },
          now,
          { requireFuture: false },
        ),
      ),
    ).toBeNull();
  });
  test('end must be after start', () => {
    expect(
      codeOf(() =>
        validateTimes(
          { startAt: d('2030-01-02T10:00:00Z'), endAt: d('2030-01-02T10:00:00Z') },
          now,
        ),
      ),
    ).toBe('END_BEFORE_START');
    expect(
      codeOf(() =>
        validateTimes(
          { startAt: d('2030-01-02T10:00:00Z'), endAt: d('2030-01-02T09:00:00Z') },
          now,
        ),
      ),
    ).toBe('END_BEFORE_START');
  });
  test('duration max 12h (exactly 12h ok, 12h01 not)', () => {
    expect(
      codeOf(() =>
        validateTimes(
          { startAt: d('2030-01-02T00:00:00Z'), endAt: d('2030-01-02T12:00:00Z') },
          now,
        ),
      ),
    ).toBeNull();
    expect(
      codeOf(() =>
        validateTimes(
          { startAt: d('2030-01-02T00:00:00Z'), endAt: d('2030-01-02T12:01:00Z') },
          now,
        ),
      ),
    ).toBe('DURATION_TOO_LONG');
  });
});

describe('capacity vs venue', () => {
  test('equal ok, above rejected', () => {
    expect(() => assertCapacityFitsVenue(100, { maxCapacity: 100 })).not.toThrow();
    expect(() => assertCapacityFitsVenue(101, { maxCapacity: 100 })).toThrow(/exceeds/);
  });
});

describe('event body schema', () => {
  const base = {
    title: 'Cloud Day',
    category: 'conference',
    startAt: '2030-01-02T10:00:00Z',
    endAt: '2030-01-02T12:00:00Z',
    venueId: 'a'.repeat(24),
    capacity: 10,
  };
  test('accepts valid input and parses dates', () => {
    const r = eventBody.safeParse(base);
    expect(r.success).toBe(true);
    expect(r.data.startAt).toBeInstanceOf(Date);
    expect(r.data.description).toBe('');
  });
  test.each([
    ['capacity 0', { capacity: 0 }],
    ['capacity float', { capacity: 1.5 }],
    ['capacity string', { capacity: '5' }],
    ['bad category', { category: 'party' }],
    ['html title', { title: '<script>alert(1)</script>' }],
    ['short title', { title: 'ab' }],
    ['bad venue id', { venueId: '123' }],
    ['non-ISO date', { startAt: 'tomorrow' }],
    ['unknown field', { organizerId: 'me' }],
  ])('rejects %s', (_n, patch) => {
    expect(eventBody.safeParse({ ...base, ...patch }).success).toBe(false);
  });
});

test('escapeRegex neutralises regex metacharacters', () => {
  expect(escapeRegex('a.b*c(d)|[e]')).toBe('a\\.b\\*c\\(d\\)\\|\\[e\\]');
});

test('status transition map is used by the service', () => {
  expect(canTransition('draft', 'published')).toBe(true);
  expect(canTransition('completed', 'published')).toBe(false);
});

describe('weather rules', () => {
  const slot = (over = {}) => ({
    at: d('2030-01-01T12:00:00Z'),
    temp: 20,
    description: 'x',
    conditionId: 800,
    pop: 0,
    windSpeed: 1,
    rainMm: 0,
    ...over,
  });
  test('pickSlot chooses the closest slot', () => {
    const slots = [
      slot({ at: d('2030-01-01T06:00:00Z') }),
      slot({ at: d('2030-01-01T12:00:00Z') }),
      slot({ at: d('2030-01-01T18:00:00Z') }),
    ];
    expect(pickSlot(slots, d('2030-01-01T13:00:00Z')).at).toEqual(d('2030-01-01T12:00:00Z'));
    expect(pickSlot([], d('2030-01-01T13:00:00Z'))).toBeNull();
  });
  test('rain warning only for outdoor venues with rain/storm risk', () => {
    expect(rainWarning(slot({ pop: 0.6 }), true)).toBe('OUTDOOR_RAIN_RISK');
    expect(rainWarning(slot({ pop: 0.1, conditionId: 501 }), true)).toBe('OUTDOOR_RAIN_RISK');
    expect(rainWarning(slot({ pop: 0.1, conditionId: 211 }), true)).toBe('OUTDOOR_RAIN_RISK');
    expect(rainWarning(slot({ pop: 0.9 }), false)).toBeNull();
    expect(rainWarning(slot({ pop: 0.2, conditionId: 800 }), true)).toBeNull();
  });
  describe('getWeather', () => {
    const now = d('2030-01-01T00:00:00Z');
    const mkEvent = (startAt, endAt) => ({
      startAt,
      endAt,
      weatherCache: undefined,
      save: jest.fn(),
    });
    const venue = { location: { lat: 1, lng: 2 }, isOutdoor: true };
    beforeEach(() => fetchForecast.mockReset());

    test('beyond the 5-day window -> available:false without calling the API', async () => {
      const ev = mkEvent(d('2030-01-10T10:00:00Z'), d('2030-01-10T12:00:00Z'));
      expect(await getWeather(ev, venue, now)).toEqual({
        available: false,
        reason: 'BEYOND_FORECAST_WINDOW',
      });
      expect(fetchForecast).not.toHaveBeenCalled();
    });
    test('past event -> available:false', async () => {
      const ev = mkEvent(d('2029-12-01T10:00:00Z'), d('2029-12-01T12:00:00Z'));
      expect((await getWeather(ev, venue, now)).reason).toBe('EVENT_PAST');
    });
    test('fetches, caches for 1h, then refetches after expiry', async () => {
      fetchForecast.mockResolvedValue([slot({ pop: 0.8 })]);
      const ev = mkEvent(d('2030-01-01T12:00:00Z'), d('2030-01-01T14:00:00Z'));
      const first = await getWeather(ev, venue, now);
      expect(first).toMatchObject({ available: true, warning: 'OUTDOOR_RAIN_RISK', cached: false });
      expect(ev.save).toHaveBeenCalledTimes(1);
      const second = await getWeather(ev, venue, new Date(now.getTime() + 30 * 60 * 1000));
      expect(second.cached).toBe(true);
      expect(fetchForecast).toHaveBeenCalledTimes(1);
      await getWeather(ev, venue, new Date(now.getTime() + 61 * 60 * 1000));
      expect(fetchForecast).toHaveBeenCalledTimes(2);
    });
    test('no slot near the event time -> available:false', async () => {
      fetchForecast.mockResolvedValue([slot({ at: d('2030-01-03T12:00:00Z') })]);
      const ev = mkEvent(d('2030-01-01T12:00:00Z'), d('2030-01-01T14:00:00Z'));
      expect((await getWeather(ev, venue, now)).reason).toBe('NO_FORECAST_FOR_TIME');
    });
  });
});

describe('reminder schedule expression', () => {
  test('at() uses UTC, startAt - 24h, no milliseconds', () => {
    const start = d('2030-05-10T15:30:45.123Z');
    expect(atExpression(new Date(start.getTime() - REMINDER_LEAD_MS))).toBe(
      'at(2030-05-09T15:30:45)',
    );
  });
});
