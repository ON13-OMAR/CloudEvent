import { beforeEach, describe, expect, it, vi } from 'vitest';

// minimal browser storage for the node test environment
const store = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const { api, ApiError, clearSession, getSession, qs, setSession, setUnauthorizedHandler } =
  await import('../api/client.js');

const json = (status, body) =>
  Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    blob: () => Promise.resolve(new Blob(['x'])),
  });

beforeEach(() => {
  store.clear();
  clearSession();
  vi.restoreAllMocks();
  setUnauthorizedHandler(() => {});
});

describe('qs', () => {
  it('drops empty values and encodes the rest', () => {
    expect(qs({ q: 'a b', city: '', page: 2, x: undefined, y: null })).toBe('?q=a+b&page=2');
    expect(qs({})).toBe('');
  });
});

describe('request', () => {
  it('sends the Bearer token from the session', async () => {
    setSession({ accessToken: 'tok-1', refreshToken: 'r' });
    const fetchMock = vi.fn(() => json(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    await api.get('/api/events');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer tok-1');
  });

  it('does not send a token when auth is disabled (login)', async () => {
    setSession({ accessToken: 'tok-1' });
    const fetchMock = vi.fn(() => json(200, {}));
    vi.stubGlobal('fetch', fetchMock);
    await api.post('/api/auth/login', { email: 'a@b.c', password: 'x' }, { auth: false });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: 'a@b.c', password: 'x' });
  });

  it("maps the server's error envelope to an ApiError", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        json(409, {
          error: { code: 'VENUE_CLASH', message: 'Venue booked', details: { title: 'X' } },
          requestId: 'req-1',
        }),
      ),
    );
    const err = await api.post('/api/events', {}).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 409,
      code: 'VENUE_CLASH',
      message: 'Venue booked',
      details: { title: 'X' },
      requestId: 'req-1',
    });
  });

  it('reports network failures with a friendly message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('failed to fetch'))),
    );
    const err = await api.get('/api/events').catch((e) => e);
    expect(err).toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });

  it('returns null for 204 responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: true, status: 204 })),
    );
    expect(await api.del('/api/registrations/1')).toBeNull();
  });

  it('on 401 refreshes the token once and retries the request', async () => {
    setSession({ accessToken: 'old', refreshToken: 'refresh-1', user: { name: 'A' } });
    const calls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url, opts) => {
        calls.push([url, opts.headers?.Authorization]);
        if (url.endsWith('/api/auth/refresh'))
          return json(200, { accessToken: 'new', idToken: 'id2' });
        return opts.headers.Authorization === 'Bearer new'
          ? json(200, { items: [] })
          : json(401, { error: { code: 'INVALID_TOKEN', message: 'expired' } });
      }),
    );
    expect(await api.get('/api/events')).toEqual({ items: [] });
    expect(calls.map((c) => c[1])).toEqual(['Bearer old', undefined, 'Bearer new']);
    expect(getSession()).toMatchObject({
      accessToken: 'new',
      refreshToken: 'refresh-1',
      user: { name: 'A' },
    });
  });

  it('when the refresh fails the session is cleared and the unauthorized handler runs', async () => {
    setSession({ accessToken: 'old', refreshToken: 'bad' });
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.stubGlobal(
      'fetch',
      vi.fn((url) =>
        url.endsWith('/api/auth/refresh')
          ? json(401, { error: { code: 'INVALID_REFRESH_TOKEN', message: 'no' } })
          : json(401, { error: { code: 'INVALID_TOKEN', message: 'expired' } }),
      ),
    );
    const err = await api.get('/api/events').catch((e) => e);
    expect(err.status).toBe(401);
    expect(getSession()).toBeNull();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(0);
  });

  it('a wrong password on login is a plain error: no refresh attempt, no forced logout', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    const fetchMock = vi.fn(() =>
      json(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const err = await api.post('/api/auth/login', {}, { auth: false }).catch((e) => e);
    expect(err.code).toBe('INVALID_CREDENTIALS');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('keeps the session in sessionStorage (not localStorage) and clears it on logout', () => {
    setSession({ accessToken: 'abc' });
    expect(store.get('ce.session')).toContain('abc');
    clearSession();
    expect(store.has('ce.session')).toBe(false);
  });
});
