const {
  generateTicketCode,
  isWithinCheckInWindow,
  hasEnded,
  averageRating,
  TICKET_PATTERN,
} = require('../../src/utils/rules');
const {
  checkinBody,
  feedbackBody,
  myListQuery,
} = require('../../src/validators/registration.validator');
const { toRegistrationDto } = require('../../src/services/ticket.service');

describe('ticket codes', () => {
  test('format CE-XXXX-XXXX without ambiguous characters', () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateTicketCode();
      expect(code).toMatch(TICKET_PATTERN);
      expect(code).not.toMatch(/[01OI]/);
    }
  });
  test('10,000 codes are all unique (crypto random)', () => {
    const set = new Set(Array.from({ length: 10000 }, generateTicketCode));
    expect(set.size).toBe(10000);
  });
});

describe('check-in window (2 h before start until end)', () => {
  const ev = { startAt: new Date('2030-01-01T12:00:00Z'), endAt: new Date('2030-01-01T14:00:00Z') };
  test.each([
    ['3 h before', '2030-01-01T09:00:00Z', false],
    ['2 h 1 s before', '2030-01-01T09:59:59Z', false],
    ['exactly 2 h before', '2030-01-01T10:00:00Z', true],
    ['at start', '2030-01-01T12:00:00Z', true],
    ['during', '2030-01-01T13:00:00Z', true],
    ['exactly at end', '2030-01-01T14:00:00Z', true],
    ['1 s after end', '2030-01-01T14:00:01Z', false],
  ])('%s -> %s', (_n, now, expected) => {
    expect(isWithinCheckInWindow(ev, new Date(now))).toBe(expected);
  });
  test('accepts ISO strings (as returned by the Lambda)', () => {
    expect(
      isWithinCheckInWindow(
        { startAt: ev.startAt.toISOString(), endAt: ev.endAt.toISOString() },
        new Date('2030-01-01T12:30:00Z'),
      ),
    ).toBe(true);
  });
});

describe('feedback eligibility helpers', () => {
  test('hasEnded', () => {
    const ev = { endAt: new Date('2030-01-01T14:00:00Z') };
    expect(hasEnded(ev, new Date('2030-01-01T13:59:59Z'))).toBe(false);
    expect(hasEnded(ev, new Date('2030-01-01T14:00:01Z'))).toBe(true);
  });
  test('averageRating', () => {
    expect(averageRating([])).toBeNull();
    expect(averageRating([5, 4])).toBe(4.5);
    expect(averageRating([5, 4, 4])).toBe(4.33);
  });
});

describe('validators', () => {
  test('check-in body upper-cases and validates the ticket code', () => {
    expect(checkinBody.parse({ ticketCode: ' ce-ab2c-d3ef ' }).ticketCode).toBe('CE-AB2C-D3EF');
    for (const bad of ['', 'CE-123', 'XX-ABCD-EFGH', 'CE-ABCD-EFGH-IJKL', "CE-AB'-OR1"]) {
      expect(checkinBody.safeParse({ ticketCode: bad }).success).toBe(false);
    }
    expect(checkinBody.safeParse({ ticketCode: { $ne: null } }).success).toBe(false);
    expect(checkinBody.safeParse({ ticketCode: 'CE-ABCD-EFGH', extra: 1 }).success).toBe(false);
  });
  test('feedback body', () => {
    expect(feedbackBody.safeParse({ rating: 5, comment: 'great' }).success).toBe(true);
    expect(feedbackBody.parse({ rating: 3 }).comment).toBe('');
    for (const bad of [
      { rating: 0 },
      { rating: 6 },
      { rating: 2.5 },
      { rating: '5' },
      { rating: 5, comment: 'x'.repeat(501) },
      { rating: 5, comment: '<script>' },
      { rating: 5, userId: 'x' },
    ]) {
      expect(feedbackBody.safeParse(bad).success).toBe(false);
    }
  });
  test('?upcoming is parsed from a string', () => {
    expect(myListQuery.parse({ upcoming: 'true' }).upcoming).toBe(true);
    expect(myListQuery.parse({ upcoming: 'false' }).upcoming).toBe(false);
    expect(myListQuery.safeParse({ upcoming: 'maybe' }).success).toBe(false);
    expect(myListQuery.safeParse({ status: 'deleted' }).success).toBe(false);
  });
});

describe('ticket DTO hides codes that are not valid tickets', () => {
  const base = {
    _id: 'x',
    eventId: 'e',
    eventTitle: 't',
    status: 'confirmed',
    ticketCode: 'CE-AAAA-BBBB',
    waitlistPosition: 2,
  };
  test('confirmed shows ticket, no position', () => {
    const d = toRegistrationDto(base);
    expect(d.ticketCode).toBe('CE-AAAA-BBBB');
    expect(d.waitlistPosition).toBeUndefined();
  });
  test('waitlisted shows position, no ticket', () => {
    const d = toRegistrationDto({ ...base, status: 'waitlisted' });
    expect(d.ticketCode).toBeUndefined();
    expect(d.waitlistPosition).toBe(2);
  });
  test('cancelled shows no ticket; attendee fields only for staff views', () => {
    expect(toRegistrationDto({ ...base, status: 'cancelled' }).ticketCode).toBeUndefined();
    expect(toRegistrationDto({ ...base, userEmail: 'a@b.c' }).userEmail).toBeUndefined();
    expect(
      toRegistrationDto({ ...base, userEmail: 'a@b.c' }, { includeAttendee: true }).userEmail,
    ).toBe('a@b.c');
  });
});
