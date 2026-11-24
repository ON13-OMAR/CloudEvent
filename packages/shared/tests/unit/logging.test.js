const express = require('express');
const request = require('supertest');
const pino = require('pino');
const {
  requestId,
  startTimer,
  httpLogger,
  errorHandler,
  AppError,
  REDACT_PATHS,
} = require('../../src');

/** Builds an app whose request log lines are captured as parsed JSON. */
const setup = () => {
  const lines = [];
  const logger = pino(
    {
      base: { service: 'test-service' },
      formatters: { level: (label) => ({ level: label }) },
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    },
    { write: (s) => lines.push(JSON.parse(s)) },
  );
  const app = express();
  app.use(requestId, startTimer, httpLogger(logger));
  app.get('/ok', (req, res) => {
    req.user = { sub: 'user-123' }; // as set by `authenticate`
    res.json({ ok: true });
  });
  app.get('/clash', (_req, _res, next) => next(new AppError(409, 'VENUE_CLASH', 'clash')));
  app.get('/boom', () => {
    throw new Error('internal secret detail');
  });
  app.use(errorHandler);
  return { app, lines };
};

describe('structured request logging (CloudWatch metric-filter contract)', () => {
  test('success line has every field the filters and dashboards rely on', async () => {
    const { app, lines } = setup();
    await request(app).get('/ok?token=abc').set('Authorization', 'Bearer super-secret-jwt');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'info',
      service: 'test-service',
      userId: 'user-123',
      method: 'GET',
      path: '/ok',
      status: 200,
      msg: 'request completed',
    });
    expect(lines[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(typeof lines[0].latencyMs).toBe('number');
    expect(typeof lines[0].time).toBe('number');
  });
  test('query strings, tokens and authorization headers never reach the log', async () => {
    const { app, lines } = setup();
    await request(app)
      .get('/ok?token=abc')
      .set('Authorization', 'Bearer super-secret-jwt')
      .set('Cookie', 'sid=1');
    const text = JSON.stringify(lines);
    expect(text).not.toMatch(/super-secret-jwt|token=abc|sid=1/);
  });
  test('4xx logs at warn with the error code (e.g. VENUE_CLASH) and the status', async () => {
    const { app, lines } = setup();
    await request(app).get('/clash');
    expect(lines[0]).toMatchObject({ level: 'warn', status: 409, errorCode: 'VENUE_CLASH' });
  });
  test('5xx logs at error and never leaks the exception message', async () => {
    const { app, lines } = setup();
    await request(app).get('/boom');
    const line = lines.find((l) => l.msg === 'request completed' || l.msg === 'request failed');
    expect(line).toMatchObject({ level: 'error', status: 500, errorCode: 'INTERNAL_ERROR' });
    expect(JSON.stringify(line)).not.toMatch(/internal secret detail/);
  });
  test('the response carries the same request id that is logged', async () => {
    const { app, lines } = setup();
    const res = await request(app).get('/ok').set('x-request-id', 'trace-1234abcd');
    expect(res.headers['x-request-id']).toBe('trace-1234abcd');
    expect(lines[0].requestId).toBe('trace-1234abcd');
  });
});
