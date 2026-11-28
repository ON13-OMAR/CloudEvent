const t = require('./setup');
const jwt = require('jsonwebtoken');
const { createApp } = require('../app');
const userService = require('../services/userService');
const errorHandler = require('../middlewares/errorMiddleware');

const { api, createUser, expectError, MISSING_ID, PASSWORD } = t;
const { User } = t.models;
const it = t.suite('AUTH');

const newAccount = (extra = {}) => ({
  name: 'Sara Student',
  email: 'sara@example.test',
  password: PASSWORD,
  ...extra,
});

describe('POST /api/auth/signup', () => {
  it('Sign up with valid data', '201 with user and token, no password hash', async () => {
    const res = await api('post', '/api/auth/signup').send(newAccount());
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user).toMatchObject({ email: 'sara@example.test', role: 'attendee' });
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(res.body.data.user.password).toBeUndefined();
    expect(res.body.data.token).toEqual(expect.any(String));
    const stored = await User.findOne({ email: 'sara@example.test' }).select('+passwordHash');
    expect(stored.passwordHash).not.toBe(PASSWORD);
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$10\$/);
  });

  it('Sign up as organizer with an upper-case email', '201 organizer, email stored lower-case', async () => {
    const res = await api('post', '/api/auth/signup').send(
      newAccount({ email: 'Boss@Example.Test', role: 'organizer' })
    );
    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({ email: 'boss@example.test', role: 'organizer' });
  });

  it('Try to self-assign the admin role', '400 and no account created', async () => {
    const res = await api('post', '/api/auth/signup').send(newAccount({ role: 'admin' }));
    expectError(res, 400);
    expect(res.body.errors[0].field).toBe('role');
    expect(await User.countDocuments()).toBe(0);
  });

  it('Sign up twice with the same email in different case', '409 duplicate email', async () => {
    await api('post', '/api/auth/signup').send(newAccount());
    const res = await api('post', '/api/auth/signup').send(
      newAccount({ email: 'SARA@example.test' })
    );
    expectError(res, 409);
  });

  it('Two simultaneous sign-ups with one email', 'one 201 and one 409', async () => {
    const results = await Promise.all([
      api('post', '/api/auth/signup').send(newAccount()),
      api('post', '/api/auth/signup').send(newAccount()),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it.each(
    [
      ['Sign up with an empty body', '400 listing name, email and password', {}, ['name', 'email', 'password']],
      ['Password shorter than 8 characters', '400 on password', newAccount({ password: 'ab1' }), ['password']],
      ['Password without a number', '400 on password', newAccount({ password: 'onlyletters' }), ['password']],
      ['Password without a letter', '400 on password', newAccount({ password: '1234567890' }), ['password']],
      ['Invalid email address', '400 on email', newAccount({ email: 'not-an-email' }), ['email']],
      ['Name of one character', '400 on name', newAccount({ name: 'A' }), ['name']],
      ['Name that is only a script tag', '400 because nothing remains after sanitising', newAccount({ name: '<script>alert(1)</script>' }), ['name']],
    ],
    async (body, fields) => {
      const res = await api('post', '/api/auth/signup').send(body);
      expectError(res, 400);
      expect(res.body.errors.map((e) => e.field)).toEqual(expect.arrayContaining(fields));
    }
  );

  it('Script tags inside the name', 'tags removed before saving', async () => {
    const res = await api('post', '/api/auth/signup').send(
      newAccount({ name: '<script>steal()</script><b>Mona</b>' })
    );
    expect(res.status).toBe(201);
    expect(res.body.data.user.name).toBe('Mona');
  });

  it('Password containing HTML characters', 'password is not altered by sanitising', async () => {
    const password = '<b>Pass1word</b>';
    await api('post', '/api/auth/signup').send(newAccount({ password })).expect(201);
    const res = await api('post', '/api/auth/login').send({
      email: 'sara@example.test',
      password,
    });
    expect(res.status).toBe(200);
  });

  it('Malformed JSON body', '400 instead of a crash', async () => {
    const res = await api('post', '/api/auth/signup')
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expectError(res, 400);
  });

  it('JSON body larger than 1 MB', '413', async () => {
    const res = await api('post', '/api/auth/signup').send({ name: 'a'.repeat(1.1 * 1024 * 1024) });
    expectError(res, 413);
  });

  it('JSON array instead of an object', '400', async () => {
    const res = await api('post', '/api/auth/signup').send([1, 2, 3]);
    expectError(res, 400);
  });

  it('JSON nested 200000 levels deep', '400 instead of a stack overflow', async () => {
    const depth = 200000;
    const res = await api('post', '/api/auth/signup')
      .set('Content-Type', 'application/json')
      .send(`{"name":${'['.repeat(depth)}${']'.repeat(depth)}}`);
    expectError(res, 400);
  });
});

describe('POST /api/auth/login', () => {
  it('Log in with correct credentials', '200 with user and token', async () => {
    const user = await createUser('attendee');
    const res = await api('post', '/api/auth/login').send({
      email: user.email,
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.token).toEqual(expect.any(String));
    expect(res.body.data.user.passwordHash).toBeUndefined();
  });

  it('Wrong password and unknown email', 'both 401 with the same message', async () => {
    const user = await createUser('attendee');
    const wrong = await api('post', '/api/auth/login').send({
      email: user.email,
      password: 'Wrong1234',
    });
    const unknown = await api('post', '/api/auth/login').send({
      email: 'nobody@example.test',
      password: PASSWORD,
    });
    expectError(wrong, 401);
    expectError(unknown, 401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('NoSQL injection operator as email and password', '400, nobody is logged in', async () => {
    await createUser('admin');
    const res = await api('post', '/api/auth/login').send({
      email: { $gt: '' },
      password: { $gt: '' },
    });
    expectError(res, 400);
    expect(res.body.data).toBeUndefined();
  });

  it('NoSQL injection operator only in the password', '400', async () => {
    const user = await createUser('admin');
    const res = await api('post', '/api/auth/login').send({
      email: user.email,
      password: { $ne: null },
    });
    expectError(res, 400);
  });

  it('Log in with a missing password', '400', async () => {
    const res = await api('post', '/api/auth/login').send({ email: 'a@example.test' });
    expectError(res, 400);
  });

  it('Disabled account with the right password', '403', async () => {
    const user = await createUser('attendee', { isActive: false });
    const res = await api('post', '/api/auth/login').send({
      email: user.email,
      password: PASSWORD,
    });
    expectError(res, 403);
  });

  it('Disabled account with a wrong password', '401 (account state not revealed)', async () => {
    const user = await createUser('attendee', { isActive: false });
    const res = await api('post', '/api/auth/login').send({
      email: user.email,
      password: 'Wrong1234',
    });
    expectError(res, 401);
  });

  it('More than 20 auth requests in 15 minutes', '429 from the rate limiter', async () => {
    t.env.isTest = false;
    const limited = createApp();
    for (let i = 0; i < 20; i += 1) {
      await api('post', '/api/auth/login', null, limited).send({}).expect(400);
    }
    const res = await api('post', '/api/auth/login', null, limited).send({});
    expectError(res, 429);
  });
});

describe('GET /api/auth/me', () => {
  it('Read own profile', '200 with the current user', async () => {
    const user = await createUser('organizer');
    const res = await api('get', '/api/auth/me', user);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: user.id, role: 'organizer' });
  });

  it('No Authorization header', '401', async () => {
    expectError(await api('get', '/api/auth/me'), 401);
  });

  it('Garbage token', '401', async () => {
    expectError(await api('get', '/api/auth/me', 'not-a-token'), 401);
  });

  it('Expired token', '401', async () => {
    const user = await createUser();
    const expired = jwt.sign(
      { sub: user.id, exp: Math.floor(Date.now() / 1000) - 60 },
      t.env.jwtSecret
    );
    expectError(await api('get', '/api/auth/me', expired), 401);
  });

  it('Token signed with another secret', '401', async () => {
    const user = await createUser();
    const forged = jwt.sign({ sub: user.id, role: 'admin' }, 'some-other-secret-value');
    expectError(await api('get', '/api/auth/me', forged), 401);
  });

  it('Token of a deleted user', '401', async () => {
    const user = await createUser();
    await User.deleteOne({ _id: user.id });
    expectError(await api('get', '/api/auth/me', user), 401);
  });

  it('Token of a user who was disabled afterwards', '403', async () => {
    const user = await createUser();
    await User.updateOne({ _id: user.id }, { isActive: false });
    expectError(await api('get', '/api/auth/me', user), 403);
  });
});

describe('Admin user management /api/users', () => {
  it('List users with search, role and status filters', '200 filtered and paginated', async () => {
    const admin = await createUser('admin');
    await createUser('organizer', { name: 'Findable Fatma' });
    await createUser('attendee', { isActive: false });
    await createUser('attendee');

    const byName = await api('get', '/api/users?q=findable', admin);
    expect(byName.body.data).toHaveLength(1);
    const disabled = await api('get', '/api/users?isActive=false&role=attendee', admin);
    expect(disabled.body.data).toHaveLength(1);
    const page = await api('get', '/api/users?page=2&limit=3', admin);
    expect(page.status).toBe(200);
    expect(page.body.pagination).toEqual({ page: 2, limit: 3, total: 4, totalPages: 2 });
    expect(page.body.data[0].passwordHash).toBeUndefined();
  });

  it('Search text with regular expression characters', '200 treated as plain text', async () => {
    const admin = await createUser('admin');
    const res = await api('get', '/api/users?q=.*(', admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });

  it.each(
    [
      ['Unknown role filter', '400', '/api/users?role=king'],
      ['Limit above 100', '400', '/api/users?limit=1000'],
      ['Page zero', '400', '/api/users?page=0'],
      ['Operator injection in the query string', '400', '/api/users?q[$ne]=x'],
    ],
    async (url) => {
      const admin = await createUser('admin');
      expectError(await api('get', url, admin), 400);
    }
  );

  it('Change another user role', '200 and the new role applies at once', async () => {
    const admin = await createUser('admin');
    const user = await createUser('attendee');
    const res = await api('patch', `/api/users/${user.id}/role`, admin).send({ role: 'organizer' });
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe('organizer');
    const me = await api('get', '/api/auth/me', user);
    expect(me.body.data.role).toBe('organizer');
  });

  it('Admin changes own role', '400', async () => {
    const admin = await createUser('admin');
    const res = await api('patch', `/api/users/${admin.id}/role`, admin).send({ role: 'attendee' });
    expectError(res, 400);
  });

  it('Disable and re-enable a user', '200 both times', async () => {
    const admin = await createUser('admin');
    const user = await createUser('attendee');
    const off = await api('patch', `/api/users/${user.id}/status`, admin).send({ isActive: false });
    expect(off.body.data.isActive).toBe(false);
    expectError(await api('get', '/api/auth/me', user), 403);
    const on = await api('patch', `/api/users/${user.id}/status`, admin).send({ isActive: true });
    expect(on.body.data.isActive).toBe(true);
  });

  it('Admin disables own account', '400', async () => {
    const admin = await createUser('admin');
    const res = await api('patch', `/api/users/${admin.id}/status`, admin).send({ isActive: false });
    expectError(res, 400);
  });

  it.each(
    [
      ['Change role to an unknown value', '400', 'role', { role: 'root' }],
      ['Change role without a body', '400', 'role', {}],
      ['Change status with a non-boolean', '400', 'status', { isActive: 'maybe' }],
      ['Change status without a body', '400', 'status', {}],
    ],
    async (action, body) => {
      const admin = await createUser('admin');
      const user = await createUser();
      const res = await api('patch', `/api/users/${user.id}/${action}`, admin).send(body);
      expectError(res, 400);
    }
  );

  it.each(
    [
      ['Change role of a missing user', '404', `/api/users/${MISSING_ID}/role`, { role: 'attendee' }, 404],
      ['Change status of a missing user', '404', `/api/users/${MISSING_ID}/status`, { isActive: true }, 404],
      ['Change role with a malformed id', '400', '/api/users/abc/role', { role: 'attendee' }, 400],
      ['Change status with a malformed id', '400', '/api/users/123456789012/status', { isActive: true }, 400],
    ],
    async (url, body, status) => {
      const admin = await createUser('admin');
      expectError(await api('patch', url, admin).send(body), status);
    }
  );

  const endpoints = [
    ['get', '/api/users'],
    ['patch', `/api/users/${MISSING_ID}/role`],
    ['patch', `/api/users/${MISSING_ID}/status`],
  ];

  it.each(
    endpoints.map(([m, url]) => [`${m.toUpperCase()} ${url.replace(MISSING_ID, ':id')} without a token`, '401', m, url]),
    async (method, url) => expectError(await api(method, url), 401)
  );

  it.each(
    endpoints.map(([m, url]) => [`${m.toUpperCase()} ${url.replace(MISSING_ID, ':id')} as organizer and attendee`, '403', m, url]),
    async (method, url) => {
      expectError(await api(method, url, await createUser('organizer')), 403);
      expectError(await api(method, url, await createUser('attendee')), 403);
    }
  );
});

describe('Global error handling', () => {
  it('Unknown route', '404 JSON', async () => {
    const res = await api('get', '/api/does-not-exist');
    expectError(res, 404);
    expect(res.headers['content-type']).toMatch(/json/);
  });

  it('Unknown route below a protected router', '404, not 401', async () => {
    expectError(await api('get', '/api/events/a/b/c'), 404);
  });

  it('Badly encoded URL', '400', async () => {
    expectError(await api('get', '/api/events/%E0%A4%A'), 400);
  });

  it('Unexpected internal failure', '500 without message or stack details', async () => {
    const admin = await createUser('admin');
    jest.spyOn(userService, 'listUsers').mockRejectedValue(new Error('secret database detail'));
    const res = await api('get', '/api/users', admin);
    expectError(res, 500);
    expect(res.body.message).toBe('Internal server error');
    expect(JSON.stringify(res.body)).not.toMatch(/secret|at /);
  });

  it('Security headers and request id', 'helmet headers and X-Request-Id present', async () => {
    const res = await api('get', '/api/auth/me').set('x-request-id', 'abc-123');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-request-id']).toBe('abc-123');
  });

  it.each(
    [
      ['Mongoose ValidationError', '400', { name: 'ValidationError', errors: { a: { path: 'a', message: 'bad' } } }, 400],
      ['Mongoose CastError', '400', { name: 'CastError', path: 'eventId' }, 400],
      ['MongoDB duplicate key error', '409', { code: 11000, keyPattern: { email: 1 } }, 409],
      ['Multer size error', '413', { name: 'MulterError', code: 'LIMIT_FILE_SIZE' }, 413],
      ['Multer field error', '400', { name: 'MulterError', code: 'LIMIT_UNEXPECTED_FILE' }, 400],
      ['JWT error', '401', { name: 'JsonWebTokenError' }, 401],
    ],
    async (error, status) => {
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      errorHandler(error, { path: '/x' }, res, () => {});
      expect(res.status).toHaveBeenCalledWith(status);
      expect(res.json.mock.calls[0][0].success).toBe(false);
    }
  );

  it('createApp with an unknown component name', 'throws a clear error', async () => {
    expect(() => createApp({ mount: ['billing'] })).toThrow('Unknown component(s): billing');
  });
});
