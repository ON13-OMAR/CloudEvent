const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { mockClient } = require('aws-sdk-client-mock');
const {
  CognitoIdentityProviderClient,
  SignUpCommand,
  AdminConfirmSignUpCommand,
  AdminAddUserToGroupCommand,
  AdminDeleteUserCommand,
  InitiateAuthCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { User } = require('@cloudevents/shared');
const { createApp } = require('../../src/app');
const { createTestAuth } = require('../../../../tests/helpers/jwt');

const cognito = mockClient(CognitoIdentityProviderClient);
const ddb = mockClient(DynamoDBDocumentClient);
let mongod;
let app;
let auth;

const awsError = (name, message = name) => Object.assign(new Error(message), { name });

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await User.init();
  auth = await createTestAuth();
  app = createApp({
    verifyToken: auth.verifyToken,
    connectDb: async () => {},
    origins: ['http://allowed.test'],
  });
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  cognito.reset();
  ddb.reset();
  ddb.on(PutCommand).resolves({});
  await User.deleteMany({});
});

const audits = () => ddb.commandCalls(PutCommand).map((c) => c.args[0].input.Item);
const validRegister = { name: 'Alice Doe', email: 'alice@example.com', password: 'Passw0rd!x' };

describe('POST /api/auth/register', () => {
  test('201: creates Cognito user, adds to attendee group, mirrors in Mongo; no tokens returned', async () => {
    cognito.on(SignUpCommand).resolves({ UserSub: 'sub-alice' });
    cognito.on(AdminConfirmSignUpCommand).resolves({});
    cognito.on(AdminAddUserToGroupCommand).resolves({});
    const res = await request(app).post('/api/auth/register').send(validRegister);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      email: 'alice@example.com',
      role: 'attendee',
      sub: 'sub-alice',
    });
    expect(res.body.accessToken).toBeUndefined();
    expect(cognito.commandCalls(AdminAddUserToGroupCommand)[0].args[0].input.GroupName).toBe(
      'attendee',
    );
    expect(await User.countDocuments({ email: 'alice@example.com' })).toBe(1);
    expect(audits().some((a) => a.action === 'register' && a.result === 'success')).toBe(true);
  });

  test('400: cannot self-assign a role (strict schema), bad email, short password, HTML name', async () => {
    for (const body of [
      { ...validRegister, role: 'admin' },
      { ...validRegister, email: 'not-an-email' },
      { ...validRegister, password: 'short' },
      { ...validRegister, name: '<script>alert(1)</script>' },
      { ...validRegister, email: { $ne: null } },
    ]) {
      const res = await request(app).post('/api/auth/register').send(body);
      expect(res.status).toBe(400);
    }
    expect(cognito.commandCalls(SignUpCommand)).toHaveLength(0);
  });

  test('409: duplicate email in Cognito', async () => {
    cognito.on(SignUpCommand).rejects(awsError('UsernameExistsException'));
    const res = await request(app).post('/api/auth/register').send(validRegister);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  test('400: Cognito password policy', async () => {
    cognito.on(SignUpCommand).rejects(awsError('InvalidPasswordException'));
    const res = await request(app).post('/api/auth/register').send(validRegister);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('WEAK_PASSWORD');
  });

  test('409 + compensation: Mongo duplicate deletes the just-created Cognito user', async () => {
    await User.create({ cognitoSub: 'old', name: 'Old', email: 'alice@example.com' });
    cognito.on(SignUpCommand).resolves({ UserSub: 'new-sub' });
    cognito.on(AdminConfirmSignUpCommand).resolves({});
    cognito.on(AdminAddUserToGroupCommand).resolves({});
    cognito.on(AdminDeleteUserCommand).resolves({});
    const res = await request(app).post('/api/auth/register').send(validRegister);
    expect(res.status).toBe(409);
    expect(cognito.commandCalls(AdminDeleteUserCommand)).toHaveLength(1);
  });
});

describe('POST /api/auth/login', () => {
  const tokensFor = async (groups, sub = 'sub-bob') => ({
    AuthenticationResult: {
      AccessToken: await auth.sign({ sub, groups }),
      IdToken: await auth.sign({ sub, groups, tokenUse: 'id' }),
      RefreshToken: 'refresh-token-value',
      ExpiresIn: 3600,
    },
  });

  test('200: returns tokens and profile with the role from the Cognito group; user mirrored', async () => {
    cognito.on(InitiateAuthCommand).resolves(await tokensFor(['organizer']));
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'Bob@Example.com', password: 'x' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: 'bob@example.com', role: 'organizer' });
    expect(res.body.accessToken).toBeDefined();
    expect(await User.findOne({ cognitoSub: 'sub-bob' })).toMatchObject({ role: 'organizer' });
    expect(audits().some((a) => a.action === 'login' && a.result === 'success')).toBe(true);
  });

  test('role changes in Cognito are synced into Mongo on next login', async () => {
    await User.create({
      cognitoSub: 'sub-bob',
      name: 'Bob',
      email: 'bob@example.com',
      role: 'attendee',
    });
    cognito.on(InitiateAuthCommand).resolves(await tokensFor(['admin']));
    await request(app).post('/api/auth/login').send({ email: 'bob@example.com', password: 'x' });
    expect((await User.findOne({ cognitoSub: 'sub-bob' })).role).toBe('admin');
  });

  test('401: wrong password and unknown user give the same generic error; failures audited', async () => {
    cognito
      .on(InitiateAuthCommand)
      .rejects(awsError('NotAuthorizedException', 'Incorrect username or password.'));
    const a = await request(app)
      .post('/api/auth/login')
      .send({ email: 'wrong@example.com', password: 'x' });
    cognito.on(InitiateAuthCommand).rejects(awsError('UserNotFoundException'));
    const b = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ghost@example.com', password: 'x' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error).toEqual(b.body.error);
    expect(audits().filter((x) => x.action === 'login' && x.result === 'failed')).toHaveLength(2);
  });

  test('403: disabled account', async () => {
    cognito
      .on(InitiateAuthCommand)
      .rejects(awsError('NotAuthorizedException', 'User is disabled.'));
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'off@example.com', password: 'x' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
  });

  test('403: Mongo status=disabled blocks login even if Cognito allows it', async () => {
    await User.create({
      cognitoSub: 'sub-bob',
      name: 'Bob',
      email: 'bob@example.com',
      status: 'disabled',
    });
    cognito.on(InitiateAuthCommand).resolves(await tokensFor(['attendee']));
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'bob@example.com', password: 'x' });
    expect(res.status).toBe(403);
  });

  test('400: NoSQL injection payloads never reach Cognito/Mongo', async () => {
    for (const body of [
      { email: { $ne: null }, password: 'x' },
      { email: 'a@b.co', password: { $gt: '' } },
    ]) {
      expect((await request(app).post('/api/auth/login').send(body)).status).toBe(400);
    }
    expect(cognito.commandCalls(InitiateAuthCommand)).toHaveLength(0);
  });

  test('429: brute force is rate limited per IP+email and the lock-out is audited', async () => {
    cognito.on(InitiateAuthCommand).rejects(awsError('NotAuthorizedException'));
    const send = () =>
      request(app).post('/api/auth/login').send({ email: 'victim@example.com', password: 'bad' });
    for (let i = 0; i < 5; i += 1) expect((await send()).status).toBe(401);
    const blocked = await send();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(audits().some((a) => a.statusCode === 429)).toBe(true);
    // another account from the same IP is unaffected
    expect(
      (
        await request(app)
          .post('/api/auth/login')
          .send({ email: 'other@example.com', password: 'bad' })
      ).status,
    ).toBe(401);
  });
});

describe('POST /api/auth/refresh', () => {
  test('200 with new tokens', async () => {
    cognito
      .on(InitiateAuthCommand)
      .resolves({ AuthenticationResult: { AccessToken: 'a', IdToken: 'i', ExpiresIn: 3600 } });
    const res = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: 'x'.repeat(20) });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ accessToken: 'a', idToken: 'i', expiresIn: 3600 });
  });
  test('401 on invalid refresh token', async () => {
    cognito.on(InitiateAuthCommand).rejects(awsError('NotAuthorizedException'));
    expect(
      (
        await request(app)
          .post('/api/auth/refresh')
          .send({ refreshToken: 'x'.repeat(20) })
      ).status,
    ).toBe(401);
  });
  test('400 on malformed body', async () => {
    expect((await request(app).post('/api/auth/refresh').send({})).status).toBe(400);
  });
});

describe('GET /api/auth/me', () => {
  test('401 without token / with tampered token', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    const t = await auth.sign({ key: await auth.generateOtherKey() });
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${t}`)).status,
    ).toBe(401);
  });
  test("200 returns only the caller's own profile", async () => {
    await User.create({ cognitoSub: 'sub-a', name: 'A', email: 'a@example.com' });
    await User.create({ cognitoSub: 'sub-b', name: 'B', email: 'b@example.com' });
    const t = await auth.sign({ sub: 'sub-a', groups: ['attendee'] });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ email: 'a@example.com', role: 'attendee' });
  });
  test('404 when the profile mirror is missing', async () => {
    const t = await auth.sign({ sub: 'ghost' });
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${t}`)).status,
    ).toBe(404);
  });
});

describe('platform behaviour', () => {
  test('health is public; unknown route is a JSON 404; request id echoed', async () => {
    const h = await request(app).get('/api/auth/health');
    expect(h.status).toBe(200);
    expect(h.headers['x-request-id']).toBeDefined();
    const n = await request(app).get('/api/auth/nope');
    expect(n.status).toBe(404);
    expect(n.body.requestId).toBeDefined();
  });
  test('503 when the database is unreachable', async () => {
    const down = createApp({
      connectDb: async () => {
        throw new Error('boom');
      },
    });
    const res = await request(down).get('/api/auth/me');
    expect(res.status).toBe(503);
  });
});
