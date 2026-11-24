const { escapeCell, toCsv } = require('../../src/utils/csv');
const { canTransition, ALLOWED_TRANSITIONS } = require('../../src/constants/eventStatus');
const { getPagination, paginated } = require('../../src/utils/pagination');
const { roleFromGroups } = require('../../src/middlewares/authenticate');
const { createLogger } = require('../../src/utils/logger');
const { getEnv, resetEnv } = require('../../src/config/env');

describe('csv', () => {
  test.each(['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tx', '\rx'])('prefixes formula cell %j', (v) => {
    expect(escapeCell(v).replace(/^"/, '')).toMatch(/^'/);
  });
  test('quotes commas, quotes and newlines', () => {
    expect(escapeCell('a,b')).toBe('"a,b"');
    expect(escapeCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCell('l1\nl2')).toBe('"l1\nl2"');
  });
  test('null/undefined become empty and dates ISO', () => {
    expect(escapeCell(null)).toBe('');
    expect(escapeCell(new Date('2030-01-01T00:00:00Z'))).toBe('2030-01-01T00:00:00.000Z');
  });
  test('toCsv builds header + rows with CRLF', () => {
    const csv = toCsv(
      [{ n: '=evil()', c: 3 }],
      [
        { key: 'n', header: 'Name' },
        { key: 'c', header: 'Count' },
      ],
    );
    expect(csv).toBe("Name,Count\r\n'=evil(),3\r\n");
  });
});

describe('event status transitions', () => {
  test.each([
    ['draft', 'published', true],
    ['draft', 'cancelled', true],
    ['published', 'cancelled', true],
    ['published', 'completed', true],
    ['draft', 'completed', false],
    ['published', 'draft', false],
    ['cancelled', 'published', false],
    ['completed', 'cancelled', false],
    ['unknown', 'published', false],
  ])('%s -> %s = %s', (from, to, expected) => {
    expect(canTransition(from, to)).toBe(expected);
  });
  test('terminal states have no exits', () => {
    expect(ALLOWED_TRANSITIONS.cancelled).toEqual([]);
    expect(ALLOWED_TRANSITIONS.completed).toEqual([]);
  });
});

describe('pagination', () => {
  test('computes skip/limit', () => {
    expect(getPagination({ page: 3, pageSize: 10 })).toEqual({
      page: 3,
      pageSize: 10,
      skip: 20,
      limit: 10,
    });
    expect(getPagination()).toMatchObject({ skip: 0, limit: 20 });
  });
  test('envelope', () => {
    expect(paginated([1], 7, { page: 2, pageSize: 5 })).toEqual({
      items: [1],
      page: 2,
      pageSize: 5,
      total: 7,
    });
  });
});

describe('roleFromGroups', () => {
  test('highest privilege wins', () => {
    expect(roleFromGroups(['attendee', 'admin'])).toBe('admin');
    expect(roleFromGroups(['attendee', 'organizer'])).toBe('organizer');
  });
  test('unknown or empty -> undefined', () => {
    expect(roleFromGroups(['hacker'])).toBeUndefined();
    expect(roleFromGroups()).toBeUndefined();
  });
});

describe('logger redaction', () => {
  test('secrets are redacted in JSON output', () => {
    const lines = [];
    const log = createLogger('t');
    // re-create with a capturing destination using the same redact config
    const pino = require('pino');
    const { REDACT_PATHS } = require('../../src/utils/logger');
    const capture = pino(
      { level: 'info', redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } },
      { write: (s) => lines.push(JSON.parse(s)) },
    );
    capture.info(
      {
        password: 'p',
        user: { token: 't', password: 'q' },
        headers: { authorization: 'Bearer x' },
      },
      'x',
    );
    expect(lines[0].password).toBe('[REDACTED]');
    expect(lines[0].user.token).toBe('[REDACTED]');
    expect(lines[0].user.password).toBe('[REDACTED]');
    expect(lines[0].headers.authorization).toBe('[REDACTED]');
    expect(log).toBeDefined();
  });
});

describe('env', () => {
  test('reports missing required keys', () => {
    resetEnv();
    expect(() => getEnv(['SQS_QUEUE_URL'])).toThrow(/SQS_QUEUE_URL/);
  });
});
