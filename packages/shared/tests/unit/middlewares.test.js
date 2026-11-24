const express = require('express');
const request = require('supertest');
const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { z } = require('zod');
const {
  requestId,
  authenticate,
  requireRole,
  validate,
  objectId,
  applySecurity,
  notFound,
  errorHandler,
  AppError,
  loginLimiter,
} = require('../../src');
const { createTestAuth } = require('../../../../tests/helpers/jwt');

const ddb = mockClient(DynamoDBDocumentClient);
let auth;

beforeAll(async () => {
  auth = await createTestAuth();
});
beforeEach(() => {
  ddb.reset();
  ddb.on(PutCommand).resolves({});
});

const buildApp = (setup) => {
  const app = express();
  app.use(requestId);
  applySecurity(app, { origins: ['http://allowed.test'] });
  setup(app);
  app.use(notFound);
  app.use(errorHandler);
  return app;
};

describe('requestId', () => {
  test('generates an id and echoes a safe incoming one', async () => {
    const app = buildApp((a) => a.get('/x', (req, res) => res.json({ id: req.id })));
    const gen = await request(app).get('/x');
    expect(gen.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const echo = await request(app).get('/x').set('x-request-id', 'abc-12345678');
    expect(echo.body.id).toBe('abc-12345678');
    const evil = await request(app).get('/x').set('x-request-id', 'bad id <script>');
    expect(evil.headers['x-request-id']).not.toContain('script');
  });
});

describe('authenticate', () => {
  const app = () =>
    buildApp((a) =>
      a.get('/me', authenticate({ verifyToken: auth.verifyToken }), (req, res) =>
        res.json(req.user),
      ),
    );

  test('no token -> 401 and audit record', async () => {
    const res = await request(app()).get('/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(res.body.requestId).toBeDefined();
    expect(ddb.commandCalls(PutCommand)[0].args[0].input.Item).toMatchObject({
      result: 'denied',
      statusCode: 401,
    });
  });
  test('non-Bearer scheme -> 401', async () => {
    expect((await request(app()).get('/me').set('Authorization', 'Basic abc')).status).toBe(401);
  });
  test('garbage token -> 401', async () => {
    const res = await request(app()).get('/me').set('Authorization', 'Bearer not.a.jwt');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });
  test('expired token -> 401', async () => {
    const t = await auth.sign({ exp: Math.floor(Date.now() / 1000) - 60 });
    expect((await request(app()).get('/me').set('Authorization', `Bearer ${t}`)).status).toBe(401);
  });
  test('token signed with another key -> 401', async () => {
    const t = await auth.sign({ key: await auth.generateOtherKey() });
    expect((await request(app()).get('/me').set('Authorization', `Bearer ${t}`)).status).toBe(401);
  });
  test('tampered payload -> 401', async () => {
    const t = await auth.sign();
    const [h, , s] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'x', 'cognito:groups': ['admin'] })).toString(
      'base64url',
    );
    expect(
      (await request(app()).get('/me').set('Authorization', `Bearer ${h}.${forged}.${s}`)).status,
    ).toBe(401);
  });
  test('wrong issuer / client id / token_use -> 401', async () => {
    for (const opts of [
      { issuer: 'http://evil/pool' },
      { clientId: 'other' },
      { tokenUse: 'id' },
    ]) {
      const t = await auth.sign(opts);
      expect((await request(app()).get('/me').set('Authorization', `Bearer ${t}`)).status).toBe(
        401,
      );
    }
  });
  test('valid token -> req.user with role from groups only', async () => {
    const t = await auth.sign({ sub: 'u1', groups: ['attendee', 'organizer'], role: 'admin' });
    const res = await request(app()).get('/me').set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ sub: 'u1', role: 'organizer' });
  });
  test('valid token without a known group -> 403 NO_ROLE', async () => {
    const t = await auth.sign({ groups: [] });
    const res = await request(app()).get('/me').set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NO_ROLE');
  });
});

describe('requireRole', () => {
  const app = () =>
    buildApp((a) =>
      a.get(
        '/admin',
        authenticate({ verifyToken: auth.verifyToken }),
        requireRole('admin'),
        (_r, res) => res.json({ ok: true }),
      ),
    );
  test('allowed role passes', async () => {
    const t = await auth.sign({ groups: ['admin'] });
    expect((await request(app()).get('/admin').set('Authorization', `Bearer ${t}`)).status).toBe(
      200,
    );
  });
  test('other role -> 403 and denied audit', async () => {
    const t = await auth.sign({ groups: ['attendee'] });
    const res = await request(app()).get('/admin').set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(
      ddb.commandCalls(PutCommand).some((c) => c.args[0].input.Item.action === 'forbidden'),
    ).toBe(true);
  });
  test('missing req.user -> 401', async () => {
    const a = buildApp((x) => x.get('/y', requireRole('admin'), (_r, res) => res.end()));
    expect((await request(a).get('/y')).status).toBe(401);
  });
});

describe('validate', () => {
  const app = () =>
    buildApp((a) =>
      a.post(
        '/things/:id',
        validate({
          params: z.object({ id: objectId }),
          query: z.object({ n: z.coerce.number().int().min(1).default(1) }),
          body: z.object({ title: z.string().trim().min(1).max(10) }).strict(),
        }),
        (req, res) => res.json({ params: req.params, query: req.query, body: req.body }),
      ),
    );
  const id = 'a'.repeat(24);
  test('valid input is parsed/trimmed and coerced', async () => {
    const res = await request(app()).post(`/things/${id}?n=3`).send({ title: '  hi  ' });
    expect(res.status).toBe(200);
    expect(res.body.body.title).toBe('hi');
    expect(res.body.query.n).toBe(3);
  });
  test('malformed id, unknown field and bad body -> 400 with details', async () => {
    const res = await request(app()).post('/things/123').send({ title: '', extra: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.in)).toEqual(
      expect.arrayContaining(['params', 'body']),
    );
  });
  test('NoSQL operator object where a string is expected -> 400', async () => {
    const res = await request(app())
      .post(`/things/${id}`)
      .send({ title: { $ne: null } });
    expect(res.status).toBe(400);
  });
});

describe('security + error handling', () => {
  const app = () =>
    buildApp((a) => {
      a.post('/echo', (req, res) => res.json(req.body));
      a.get('/boom', () => {
        throw new Error('secret internals /etc/passwd');
      });
      a.get('/app', () => {
        throw new AppError(409, 'VENUE_CLASH', 'clash', [{ title: 'x' }]);
      });
    });
  test('helmet headers present, x-powered-by removed', async () => {
    const res = await request(app()).get('/boom');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
  test('unknown error -> generic 500 without leaking details', async () => {
    const res = await request(app()).get('/boom');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/passwd|internals|stack/);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
  });
  test('AppError keeps status/code/details', async () => {
    const res = await request(app()).get('/app');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'VENUE_CLASH', details: [{ title: 'x' }] });
  });
  test('404 JSON for unknown route', async () => {
    const res = await request(app()).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
  test('body over 100kb -> 413, malformed JSON -> 400', async () => {
    const big = await request(app())
      .post('/echo')
      .send({ a: 'x'.repeat(150 * 1024) });
    expect(big.status).toBe(413);
    const bad = await request(app())
      .post('/echo')
      .set('Content-Type', 'application/json')
      .send('{oops');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
  });
  test('mongo operators are stripped from the body', async () => {
    const res = await request(app())
      .post('/echo')
      .send({ email: { $ne: null }, 'a.b': 1 });
    expect(res.body).toEqual({ email: {} });
  });
  test('CORS: allowlisted origin gets headers, others do not', async () => {
    const ok = await request(app()).get('/app').set('Origin', 'http://allowed.test');
    expect(ok.headers['access-control-allow-origin']).toBe('http://allowed.test');
    const bad = await request(app()).get('/app').set('Origin', 'http://evil.test');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('rate limiter', () => {
  test('returns 429 after the limit and audits it', async () => {
    const app = buildApp((a) =>
      a.post('/l', loginLimiter({ limit: 2 }), (_r, res) => res.json({})),
    );
    expect((await request(app).post('/l').send({ email: 'a@b.c' })).status).toBe(200);
    expect((await request(app).post('/l').send({ email: 'a@b.c' })).status).toBe(200);
    const res = await request(app).post('/l').send({ email: 'a@b.c' });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(ddb.commandCalls(PutCommand).some((c) => c.args[0].input.Item.statusCode === 429)).toBe(
      true,
    );
    // different email = different key
    expect((await request(app).post('/l').send({ email: 'other@b.c' })).status).toBe(200);
  });
});
