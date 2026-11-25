// Shared helpers for the end-to-end and security test scripts (run against the DEPLOYED Floci stack).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  CognitoIdentityProviderClient,
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  AdminAddUserToGroupCommand,
} from '@aws-sdk/client-cognito-identity-provider';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FLOCI = 'http://localhost:4566';
export const SES_INBOX = `${FLOCI}/_aws/ses`;

const readEnvFile = (file) => {
  const p = path.join(ROOT, 'infra', '.state', file);
  if (!fs.existsSync(p)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(p, 'utf8')
      .split(/\r?\n/)
      .filter((l) => /^[A-Za-z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
};

const state = { ...readEnvFile('api.env'), ...readEnvFile('cognito.env') };
const creds = readEnvFile('demo-credentials.txt');
if (!state.API_URL)
  throw new Error('infra/.state/api.env missing: run infra/scripts/deploy-all.sh');
if (!creds.password) throw new Error('demo credentials missing: run infra/scripts/seed.sh');

export const API_URL = state.API_URL;
export const POOL_ID = state.COGNITO_USER_POOL_ID;
export const DEMO_PASSWORD = creds.password;
export const DEMO = (handle) => `${handle}@cloudevents.example`;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One HTTP call to the API. Never throws on HTTP errors; returns { status, body, headers, text, ms }.
 */
export const call = async (
  method,
  urlPath,
  { token, body, headers = {}, rawBody, origin } = {},
) => {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (origin) h.Origin = origin;
  let payload;
  if (rawBody !== undefined) {
    payload = rawBody;
    h['Content-Type'] ||= 'application/json';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    h['Content-Type'] = 'application/json';
  }
  const started = Date.now();
  const res = await fetch(`${API_URL}${urlPath}`, { method, headers: h, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON (CSV, empty) */
  }
  return { status: res.status, body: json, text, headers: res.headers, ms: Date.now() - started };
};

export const login = async (email, password = DEMO_PASSWORD) => {
  const res = await call('POST', '/api/auth/login', { body: { email, password } });
  if (res.status !== 200)
    throw new Error(`login failed for ${email}: ${res.status} ${res.text.slice(0, 120)}`);
  return { token: res.body.accessToken, refresh: res.body.refreshToken, user: res.body.user };
};

// ---- test accounts created directly in Cognito (as an admin would), bypassing the register rate limit
const cognito = () =>
  new CognitoIdentityProviderClient({
    region: 'us-east-1',
    endpoint: FLOCI,
    credentials: { accessKeyId: 'floci', secretAccessKey: 'floci' },
  });

/**
 * Creates a throw-away user in the given group with a random password (never stored) and logs in.
 * @returns {Promise<{email: string, token: string, sub: string, id: string}>}
 */
export const createUser = async (label, group = 'attendee') => {
  const email = `${label}-${crypto.randomBytes(4).toString('hex')}@cloudevents.example`;
  const password = `Tmp-${crypto.randomBytes(9).toString('hex')}-Aa1`;
  const c = cognito();
  await c.send(
    new AdminCreateUserCommand({
      UserPoolId: POOL_ID,
      Username: email,
      MessageAction: 'SUPPRESS',
      UserAttributes: [
        { Name: 'email', Value: email },
        { Name: 'name', Value: `Test ${label}` },
        { Name: 'email_verified', Value: 'true' },
      ],
    }),
  );
  await c.send(
    new AdminSetUserPasswordCommand({
      UserPoolId: POOL_ID,
      Username: email,
      Password: password,
      Permanent: true,
    }),
  );
  await c.send(
    new AdminAddUserToGroupCommand({ UserPoolId: POOL_ID, Username: email, GroupName: group }),
  );
  const { token, user } = await login(email, password);
  return { email, token, sub: user.sub, id: user.id };
};

/** Captured SES mails (Floci). */
export const sesMessages = async () => (await (await fetch(SES_INBOX)).json()).messages || [];

/** Polls the SES inbox until a message matches. Resolves to the message or null on timeout. */
export const waitForEmail = async (match, timeoutMs = 45000) => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const found = (await sesMessages()).find(match);
    if (found) return found;
    await sleep(1500);
  }
  return null;
};
export const mailTo = (email, subjectPart) => (m) =>
  m.Destination?.ToAddresses?.includes(email) && String(m.Subject).includes(subjectPart);

// ---- result recording ---------------------------------------------------------------------------
export class Recorder {
  constructor() {
    this.rows = [];
  }

  /** Records one check. `actual` is a short human-readable observation. */
  add(id, scenario, expected, actual, pass, evidence = '') {
    this.rows.push({
      id,
      scenario,
      expected,
      actual: String(actual),
      pass: Boolean(pass),
      evidence,
    });
    const mark = pass ? 'PASS' : 'FAIL';
    console.log(
      `${mark}  ${id}  ${scenario}  [expected: ${expected} | actual: ${String(actual).slice(0, 110)}]`,
    );
    return pass;
  }

  /** Checks an HTTP result against an expected status (and optional predicate on the response). */
  status(id, scenario, res, expectedStatus, extra) {
    const okStatus = Array.isArray(expectedStatus)
      ? expectedStatus.includes(res.status)
      : res.status === expectedStatus;
    const okExtra = extra ? extra(res) : true;
    const code = res.body?.error?.code ? ` ${res.body.error.code}` : '';
    return this.add(
      id,
      scenario,
      `HTTP ${expectedStatus}`,
      `HTTP ${res.status}${code}`,
      okStatus && okExtra,
      res.body?.requestId ? `requestId ${res.body.requestId}` : '',
    );
  }

  get failed() {
    return this.rows.filter((r) => !r.pass);
  }

  markdownTable(columns = ['id', 'scenario', 'expected', 'actual', 'result', 'evidence']) {
    const esc = (s) =>
      String(s ?? '')
        .replace(/\|/g, '\\|')
        .replace(/\r?\n/g, ' ');
    const head = `| ${columns.map((c) => c.toUpperCase()).join(' | ')} |\n|${columns.map(() => '---').join('|')}|`;
    const lines = this.rows.map((r) => {
      const cells = { ...r, result: r.pass ? 'PASS' : '**FAIL**' };
      return `| ${columns.map((c) => esc(cells[c])).join(' | ')} |`;
    });
    return [head, ...lines].join('\n');
  }
}

export const iso = (msFromNow) => new Date(Date.now() + msFromNow).toISOString();
