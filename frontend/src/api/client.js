// Fetch wrapper for the CloudEvents API.
//  - adds the Bearer token (kept in memory and mirrored to sessionStorage: see docs/16 for the XSS trade-off)
//  - on 401 tries ONE silent refresh with the refresh token, otherwise logs out
//  - turns every failure into an ApiError carrying the server's code/message/details/requestId
const BASE = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '');
const STORAGE_KEY = 'ce.session';

export class ApiError extends Error {
  constructor(status, code, message, details, requestId) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

// ---------------------------------------------------------------- session (memory + sessionStorage)
let memory = null;
const storage = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);

export const getSession = () => {
  if (memory) return memory;
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    memory = raw ? JSON.parse(raw) : null;
  } catch {
    memory = null;
  }
  return memory;
};
export const setSession = (session) => {
  memory = session;
  storage()?.setItem(STORAGE_KEY, JSON.stringify(session));
};
export const clearSession = () => {
  memory = null;
  storage()?.removeItem(STORAGE_KEY);
};

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};

// ---------------------------------------------------------------- helpers
export const qs = (params = {}) => {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') q.append(k, String(v));
  });
  const s = q.toString();
  return s ? `?${s}` : '';
};

const toError = async (res) => {
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error body */
  }
  const e = body?.error;
  return new ApiError(
    res.status,
    e?.code || `HTTP_${res.status}`,
    e?.message || `Request failed (${res.status})`,
    e?.details,
    body?.requestId,
  );
};

// ---------------------------------------------------------------- silent refresh (single flight)
let refreshing = null;
const refreshTokens = () => {
  const s = getSession();
  if (!s?.refreshToken) return Promise.resolve(false);
  refreshing ||= fetch(`${BASE}/api/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: s.refreshToken }),
  })
    .then(async (res) => {
      if (!res.ok) return false;
      const t = await res.json();
      setSession({ ...getSession(), accessToken: t.accessToken, idToken: t.idToken });
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
};

/**
 * @param {string} path e.g. '/api/events?page=1'
 * @param {{method?: string, body?: unknown, auth?: boolean, as?: 'json'|'blob'}} [opts]
 */
export const request = async (
  path,
  { method = 'GET', body, auth = true, as = 'json' } = {},
  retried = false,
) => {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const session = getSession();
  if (auth && session?.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;

  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Cannot reach the server. Check your connection and try again.',
    );
  }

  if (res.status === 401 && auth) {
    if (!retried && (await refreshTokens())) return request(path, { method, body, auth, as }, true);
    clearSession();
    onUnauthorized();
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return null;
  return as === 'blob' ? res.blob() : res.json();
};

export const api = {
  get: (path, opts) => request(path, opts),
  post: (path, body, opts) => request(path, { ...opts, method: 'POST', body: body ?? {} }),
  put: (path, body) => request(path, { method: 'PUT', body }),
  patch: (path, body) => request(path, { method: 'PATCH', body }),
  del: (path) => request(path, { method: 'DELETE' }),
  blob: (path) => request(path, { as: 'blob' }),
};
