// Scripted security tests against the DEPLOYED stack. Each test sends real requests and records
// scenario / expected / actual / result / evidence. Output: docs/12-security-tests.md
//   usage: bash tests/security/run-all.sh      (or: node tests/security/run.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  ROOT,
  API_URL,
  FLOCI,
  DEMO,
  DEMO_PASSWORD,
  Recorder,
  call,
  createUser,
  iso,
  login,
} from '../lib/index.mjs';

const rec = new Recorder();
const run = Date.now().toString(36);
const rid = (res) => res.body?.requestId || res.headers.get('x-request-id') || '';
const codes = (list) => list.map((r) => r.status).join(', ');
const b64url = (o) =>
  Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

/** Registers a test: `fn` returns { pass, actual, evidence }. */
const test = async (id, scenario, expected, fn) => {
  try {
    const { pass, actual, evidence } = await fn();
    rec.add(id, scenario, expected, actual, pass, evidence);
  } catch (err) {
    rec.add(id, scenario, expected, `test error: ${err.message}`, false);
  }
};

// ---------------------------------------------------------------- fixtures
console.log(`Security run ${run} against ${API_URL}\n`);
const org1 = await login(DEMO('organizer1'));
const org2 = await login(DEMO('organizer2'));
const admin = await login(DEMO('admin'));
const a1 = await createUser('sec-a1');
const a2 = await createUser('sec-a2');
const venues = await call('GET', '/api/venues?pageSize=5', { token: org1.token });
const venueId = venues.body.items[0].id;
const slot = (offsetHours) => ({
  startAt: iso(offsetHours * 3_600_000),
  endAt: iso((offsetHours + 2) * 3_600_000),
});
const farOffset = 24 * 400 + Math.floor(Math.random() * 24 * 2000); // far future, random: avoids venue clashes
const mkEvent = async (token, title, extra = {}, hours = farOffset) => {
  const res = await call('POST', '/api/events', {
    token,
    body: { title, category: 'meetup', venueId, capacity: 5, ...slot(hours), ...extra },
  });
  if (res.status !== 201)
    throw new Error(`fixture event failed: ${res.status} ${res.text.slice(0, 150)}`);
  await call('PATCH', `/api/events/${res.body.id}/status`, {
    token,
    body: { status: 'published' },
  });
  return res.body;
};
const evOrg1 = await mkEvent(org1.token, `SEC owner1 ${run}`, {}, farOffset);
const regA2 = await call('POST', `/api/events/${evOrg1.id}/registrations`, { token: a2.token });

// ---------------------------------------------------------------- tests
await test('ST-01', 'Protected endpoints without a token', '401 on every route', async () => {
  const routes = [
    ['GET', '/api/events'],
    ['POST', '/api/events'],
    ['GET', `/api/events/${evOrg1.id}`],
    ['GET', '/api/venues'],
    ['GET', '/api/registrations/me'],
    ['GET', '/api/notifications/me'],
    ['GET', '/api/admin/stats'],
    ['GET', '/api/auth/me'],
  ];
  const res = await Promise.all(routes.map(([m, p]) => call(m, p)));
  return {
    pass: res.every((r) => r.status === 401),
    actual: `${routes.length} routes -> ${codes(res)}`,
    evidence: `error code ${res[0].body.error.code}; ${rid(res[0])}`,
  };
});

await test('ST-02', 'Tampered / forged / garbage bearer tokens', '401 for all', async () => {
  const [h, p, s] = a1.token.split('.');
  const payload = JSON.parse(Buffer.from(p, 'base64url'));
  const forgedGroups = `${h}.${b64url({ ...payload, 'cognito:groups': ['admin'] })}.${s}`; // payload changed, signature kept
  const algNone = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ ...payload, 'cognito:groups': ['admin'] })}.`;
  const expired = `${h}.${b64url({ ...payload, exp: 1 })}.${s}`;
  const attempts = [forgedGroups, algNone, expired, 'not.a.jwt', `${h}.${p}.AAAA`];
  const res = await Promise.all(attempts.map((t) => call('GET', '/api/admin/stats', { token: t })));
  return {
    pass: res.every((r) => r.status === 401),
    actual: codes(res),
    evidence: "signature, alg, exp and structure are verified against Cognito's JWKS",
  };
});

await test('ST-03', 'Attendee creates an event', 'HTTP 403', async () => {
  const res = await call('POST', '/api/events', {
    token: a1.token,
    body: { title: 'Nope', category: 'meetup', venueId, capacity: 5, ...slot(farOffset + 50) },
  });
  return {
    pass: res.status === 403 && res.body.error.code === 'FORBIDDEN',
    actual: `HTTP ${res.status} ${res.body?.error?.code}`,
    evidence: rid(res),
  };
});

await test(
  'ST-04',
  "Organizer 2 modifies organizer 1's event (PUT, status, DELETE, banner)",
  '403 on every write',
  async () => {
    const put = await call('PUT', `/api/events/${evOrg1.id}`, {
      token: org2.token,
      body: { title: 'Hijacked', category: 'meetup', venueId, capacity: 5, ...slot(farOffset) },
    });
    const st = await call('PATCH', `/api/events/${evOrg1.id}/status`, {
      token: org2.token,
      body: { status: 'cancelled' },
    });
    const del = await call('DELETE', `/api/events/${evOrg1.id}`, { token: org2.token });
    const ban = await call('POST', `/api/events/${evOrg1.id}/banner/upload-url`, {
      token: org2.token,
      body: { contentType: 'image/png' },
    });
    const intact = await call('GET', `/api/events/${evOrg1.id}`, { token: org1.token });
    return {
      pass:
        [put, st, del, ban].every((r) => r.status === 403) &&
        intact.body.title === `SEC owner1 ${run}`,
      actual: `${codes([put, st, del, ban])}; event unchanged: ${intact.body.title === `SEC owner1 ${run}`}`,
      evidence: 'ownership compared with the Cognito sub from the verified token',
    };
  },
);

await test(
  'ST-05',
  "Attendee reads another attendee's registration by id (IDOR)",
  'HTTP 403, no ticket code in the body',
  async () => {
    const res = await call('GET', `/api/registrations/${regA2.body.id}`, { token: a1.token });
    const leaked = res.text.includes(regA2.body.ticketCode);
    const cancel = await call('DELETE', `/api/registrations/${regA2.body.id}`, { token: a1.token });
    return {
      pass: res.status === 403 && !leaked && cancel.status === 403,
      actual: `read HTTP ${res.status}, ticket leaked: ${leaked}, foreign cancel HTTP ${cancel.status}`,
      evidence: rid(res),
    };
  },
);

await test(
  'ST-06',
  'Invalid input: past date, capacity 0, bad e-mail, bad ids',
  '400 VALIDATION_ERROR / domain error',
  async () => {
    const past = await call('POST', '/api/events', {
      token: org1.token,
      body: {
        title: 'Past',
        category: 'meetup',
        venueId,
        capacity: 5,
        startAt: iso(-86_400_000),
        endAt: iso(-82_800_000),
      },
    });
    const zero = await call('POST', '/api/events', {
      token: org1.token,
      body: { title: 'Zero', category: 'meetup', venueId, capacity: 0, ...slot(farOffset + 99) },
    });
    const mail = await call('POST', '/api/auth/register', {
      body: { name: 'Bad Mail', email: 'not-an-email', password: 'Passw0rd1' },
    });
    const id = await call('GET', '/api/events/12345', { token: org1.token });
    return {
      pass: [past, zero, mail, id].every((r) => r.status === 400),
      actual: `past ${past.status} ${past.body.error.code}, capacity0 ${zero.status}, email ${mail.status}, id ${id.status}`,
      evidence: `details: ${JSON.stringify(zero.body.error.details?.[0])}`,
    };
  },
);

await test(
  'ST-07',
  'NoSQL injection in login and search',
  '400, nothing reaches the database',
  async () => {
    const l1 = await call('POST', '/api/auth/login', {
      rawBody: '{"email":{"$ne":null},"password":{"$ne":null}}',
    });
    const l2 = await call('POST', '/api/auth/login', {
      rawBody: '{"email":"a@b.co","password":{"$gt":""}}',
    });
    const s1 = await call('GET', '/api/events?q[$ne]=x', { token: a1.token });
    const s2 = await call('GET', '/api/events?city[$regex]=.*', { token: a1.token });
    const s3 = await call('GET', '/api/events?city=.*', { token: a1.token });
    return {
      pass:
        [l1, l2, s1, s2].every((r) => r.status === 400) && s3.status === 200 && s3.body.total === 0,
      actual: `login ${l1.status}/${l2.status}, search ${s1.status}/${s2.status}, regex-as-text -> ${s3.body.total} results`,
      evidence:
        'zod rejects objects; express-mongo-sanitize strips $ operators; ?city is regex-escaped',
    };
  },
);

await test(
  'ST-08',
  'XSS payloads in event title, venue name and announcement',
  'rejected with 400 (HTML characters not accepted)',
  async () => {
    const xss = '<script>alert(document.cookie)</script>';
    const ev = await call('POST', '/api/events', {
      token: org1.token,
      body: { title: xss, category: 'meetup', venueId, capacity: 5, ...slot(farOffset + 120) },
    });
    const img = await call('POST', '/api/events', {
      token: org1.token,
      body: {
        title: 'x',
        description: '<img src=x onerror=alert(1)>',
        category: 'meetup',
        venueId,
        capacity: 5,
        ...slot(farOffset + 120),
      },
    });
    const ven = await call('POST', '/api/venues', {
      token: org1.token,
      body: { name: xss, address: 'Cairo University, Giza, Egypt', maxCapacity: 10 },
    });
    const ann = await call('POST', `/api/events/${evOrg1.id}/announcements`, {
      token: org1.token,
      body: { subject: 'Hello there', body: xss },
    });
    return {
      pass: [ev, img, ven, ann].every((r) => r.status === 400),
      actual: codes([ev, img, ven, ann]),
      evidence:
        'second layer: React escapes output, e-mail templates HTML-escape every value (unit tests), CSV exports are formula-safe',
    };
  },
);

await test(
  'ST-09',
  'Brute-force login (7 attempts, one account)',
  '5 x 401 then 429; failures and the lock-out audited',
  async () => {
    const email = `victim-${run}@cloudevents.example`;
    const tries = [];
    for (let i = 1; i <= 7; i += 1)
      tries.push(
        await call('POST', '/api/auth/login', { body: { email, password: `Wrong-pass-${i}` } }),
      );
    const statuses = tries.map((t) => t.status);
    const failedRows = (
      await call('GET', '/api/admin/audit?result=failed&limit=200', { token: admin.token })
    ).body.items.filter((r) => r.action === 'login');
    const deniedRows = (
      await call('GET', '/api/admin/audit?result=denied&limit=200', { token: admin.token })
    ).body.items.filter((r) => r.action === 'login_rate_limited');
    const pass =
      statuses.slice(0, 5).every((s) => s === 401) &&
      statuses.slice(5).every((s) => s === 429) &&
      failedRows.length >= 5 &&
      deniedRows.length >= 1 &&
      tries[0].text === tries[1].text.replace(tries[1].body.requestId, tries[0].body.requestId);
    return {
      pass,
      actual: `${statuses.join(',')}; audit: ${failedRows.length} failed-login rows, ${deniedRows.length} rate-limit rows today`,
      evidence:
        'identical generic error for every wrong password; CloudWatch alarm RepeatedLoginFailures fires (docs/11)',
    };
  },
);

await test(
  'ST-10',
  'Attendee and organizer call admin endpoints',
  '403 on every admin route',
  async () => {
    const routes = [
      ['GET', '/api/admin/stats'],
      ['GET', '/api/admin/users'],
      ['GET', '/api/admin/audit'],
      ['PATCH', `/api/admin/users/${'a'.repeat(24)}/role`, { role: 'admin' }],
      ['PATCH', `/api/admin/users/${'a'.repeat(24)}/status`, { status: 'disabled' }],
    ];
    const out = [];
    for (const who of [a1, org1])
      for (const [m, p, b] of routes) out.push(await call(m, p, { token: who.token, body: b }));
    return {
      pass: out.every((r) => r.status === 403),
      actual: `${out.length} calls -> ${codes(out)}`,
      evidence: 'requireRole(admin) in notification-service; 403s are audited',
    };
  },
);

await test(
  'ST-11',
  'IAM least privilege: service roles cannot use services outside their policy',
  'S3/SES/Invoke denied where not granted',
  async () => {
    const cases = [
      ['registration-api', 'sqs:SendMessage,lambda:InvokeFunction'],
      ['notification-api', 'sqs:SendMessage'],
      ['event-api', 'sqs:SendMessage'],
      ['notification-consumer', 'ses:SendEmail'],
    ];
    const lines = [];
    let pass = true;
    for (const [role, allowed] of cases) {
      const r = spawnSync('bash', [path.join(ROOT, 'tests/security/st-11-iam.sh'), role, allowed], {
        cwd: ROOT,
        encoding: 'utf8',
      });
      const ok = /ST-11 PASS/.test(r.stdout);
      pass &&= ok;
      const denied = (r.stdout.match(/expected=denied\s+actual=denied/g) || []).length;
      lines.push(`${role}: ${ok ? 'PASS' : 'FAIL'} (${denied} actions denied)`);
    }
    return {
      pass,
      actual: lines.join('; '),
      evidence:
        'probe Lambda deployed under each role (tests/security/st-11-iam.sh); Floci IAM enforcement on',
    };
  },
);

await test(
  'ST-12',
  'Banner bucket is private; only signed URLs work',
  'anonymous GET/LIST -> 403, presigned GET -> 200',
  async () => {
    const up = await call('POST', `/api/events/${evOrg1.id}/banner/upload-url`, {
      token: org1.token,
      body: { contentType: 'image/png' },
    });
    const form = new FormData();
    Object.entries(up.body.fields).forEach(([k, v]) => form.append(k, v));
    form.append('file', new Blob([Buffer.alloc(400, 7)], { type: 'image/png' }), 'b.png');
    const put = await fetch(up.body.url, { method: 'POST', body: form });
    const conf = await call('PATCH', `/api/events/${evOrg1.id}/banner`, {
      token: org1.token,
      body: { key: up.body.key },
    });
    const signed = conf.body.bannerUrl;
    const objectUrl = signed.split('?')[0];
    const anonGet = await fetch(objectUrl);
    const anonList = await fetch(`${FLOCI}/cloudevents-banners`);
    const signedGet = await fetch(signed);
    return {
      pass:
        put.status === 204 &&
        anonGet.status === 403 &&
        anonList.status === 403 &&
        signedGet.status === 200,
      actual: `upload ${put.status}; anonymous GET ${anonGet.status}; anonymous LIST ${anonList.status}; presigned GET ${signedGet.status}`,
      evidence:
        'Block Public Access + FLOCI_SERVICES_S3_ENFORCE_AUTH; presigned URLs expire after 5 minutes',
    };
  },
);

await test(
  'ST-13',
  'Oversized / wrong-type banner uploads',
  '400 (type), 400 EntityTooLarge (size), 403 (policy), 400 (foreign key)',
  async () => {
    const badType = await call('POST', `/api/events/${evOrg1.id}/banner/upload-url`, {
      token: org1.token,
      body: { contentType: 'text/html' },
    });
    const up = await call('POST', `/api/events/${evOrg1.id}/banner/upload-url`, {
      token: org1.token,
      body: { contentType: 'image/png' },
    });
    const post = async (bytes, type) => {
      const f = new FormData();
      Object.entries(up.body.fields).forEach(([k, v]) =>
        f.append(k, k === 'Content-Type' ? type : v),
      );
      f.append('file', new Blob([Buffer.alloc(bytes, 1)], { type }), 'x.bin');
      const r = await fetch(up.body.url, { method: 'POST', body: f });
      return { status: r.status, text: await r.text() };
    };
    const big = await post(3 * 1024 * 1024, 'image/png');
    const wrongType = await post(300, 'text/html');
    const foreign = await call('PATCH', `/api/events/${evOrg1.id}/banner`, {
      token: org1.token,
      body: { key: `banners/${'0'.repeat(24)}/abcdefgh` },
    });
    return {
      pass:
        badType.status === 400 &&
        big.status === 400 &&
        /EntityTooLarge/.test(big.text) &&
        wrongType.status === 403 &&
        foreign.status === 400,
      actual: `type ${badType.status}; 3 MB -> ${big.status} ${big.text.match(/<Code>(\w+)/)?.[1]}; wrong Content-Type -> ${wrongType.status}; foreign key ${foreign.status}`,
      evidence:
        'presigned POST policy pins type, 1 B-2 MB size range and key prefix; API re-checks the object on confirm',
    };
  },
);

await test(
  'ST-14',
  'Secret exposure: full git history, tracked files and the built frontend',
  '0 findings',
  async () => {
    const gl = spawnSync(
      'gitleaks',
      [
        'detect',
        '--source',
        ROOT,
        '--config',
        path.join(ROOT, '.gitleaks.toml'),
        '--no-banner',
        '--redact',
      ],
      { encoding: 'utf8' },
    );
    const commits = execFileSync('git', ['rev-list', '--all', '--count'], {
      cwd: ROOT,
      encoding: 'utf8',
    }).trim();
    const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split(
      /\r?\n/,
    );
    const envTracked = tracked.filter(
      (f) => /(^|\/)\.env($|\.)/.test(f) && !f.endsWith('.env.example'),
    );
    const pwHits = spawnSync('git', ['grep', '-F', '-l', DEMO_PASSWORD], {
      cwd: ROOT,
      encoding: 'utf8',
    }).stdout.trim();
    const dist = path.join(ROOT, 'frontend', 'dist');
    const bundleHits = [];
    const patterns = [
      /AKIA[0-9A-Z]{16}/,
      /ASIA[0-9A-Z]{16}/,
      /mongodb(\+srv)?:\/\//,
      /BEGIN (RSA |EC )?PRIVATE KEY/,
      /aws_secret_access_key/i,
      /eyJhbGciOi[\w-]{20,}\.[\w-]{20,}/,
    ];
    const walk = (d) =>
      fs.readdirSync(d, { withFileTypes: true }).forEach((e) =>
        e.isDirectory()
          ? walk(path.join(d, e.name))
          : (() => {
              const t = fs.readFileSync(path.join(d, e.name), 'utf8');
              patterns.forEach((p) => p.test(t) && bundleHits.push(`${e.name}: ${p}`));
            })(),
      );
    if (fs.existsSync(dist)) walk(dist);
    const gitleaksOk = gl.status === 0;
    return {
      pass: gitleaksOk && envTracked.length === 0 && !pwHits && bundleHits.length === 0,
      actual: `gitleaks over ${commits} commits: ${gitleaksOk ? '0 leaks' : 'LEAKS FOUND'}; tracked .env files: ${envTracked.length}; demo password in tracked files: ${pwHits ? 'YES' : 'no'}; frontend bundle hits: ${bundleHits.length}`,
      evidence:
        'pre-commit hook blocks commits without a clean gitleaks scan; secrets live only in Secrets Manager',
    };
  },
);

await test(
  'ST-15',
  'Overbooking race: 20 parallel registrations on a 5-seat event',
  'exactly 5 confirmed, 15 waitlisted, seatsTaken 5',
  async () => {
    const ev = await mkEvent(org1.token, `SEC race ${run}`, { capacity: 5 }, farOffset + 300);
    const users = [];
    for (let i = 0; i < 20; i += 5)
      users.push(...(await Promise.all([0, 1, 2, 3, 4].map((n) => createUser(`race${i + n}`)))));
    const results = await Promise.all(
      users.map((u) => call('POST', `/api/events/${ev.id}/registrations`, { token: u.token })),
    );
    const confirmed = results.filter((r) => r.body?.outcome === 'confirmed').length;
    const waitlisted = results.filter((r) => r.body?.outcome === 'waitlisted').length;
    const after = await call('GET', `/api/events/${ev.id}`, { token: org1.token });
    const codesSet = new Set(
      results.filter((r) => r.body?.ticketCode).map((r) => r.body.ticketCode),
    );
    return {
      pass:
        confirmed === 5 && waitlisted === 15 && after.body.seatsTaken === 5 && codesSet.size === 5,
      actual: `confirmed ${confirmed}, waitlisted ${waitlisted}, seatsTaken ${after.body.seatsTaken}, unique tickets ${codesSet.size}`,
      evidence:
        'atomic findOneAndUpdate with $expr (seatsTaken < capacity) in event-internal; unique partial index',
    };
  },
);

await test('ST-16', 'Oversized request body', 'HTTP 413 (limit 100 kb)', async () => {
  const res = await call('POST', '/api/events', {
    token: org1.token,
    body: { title: 'x'.repeat(150 * 1024) },
  });
  return {
    pass: res.status === 413 && res.body.error.code === 'PAYLOAD_TOO_LARGE',
    actual: `HTTP ${res.status} ${res.body?.error?.code}`,
    evidence: rid(res),
  };
});

await test(
  'ST-17',
  'CORS: allowlisted vs foreign origin',
  'allowed origin echoed, foreign origin gets no CORS headers',
  async () => {
    const site = 'http://cloudevents-frontend.s3-website.localhost.floci.io:4566';
    const good = await call('OPTIONS', '/api/events', {
      origin: site,
      headers: {
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization',
      },
    });
    const evil = await call('OPTIONS', '/api/events', {
      origin: 'http://evil.example',
      headers: { 'Access-Control-Request-Method': 'GET' },
    });
    const star = good.headers.get('access-control-allow-origin');
    return {
      pass: star === site && !evil.headers.get('access-control-allow-origin'),
      actual: `allowed origin -> "${star}"; foreign origin -> "${evil.headers.get('access-control-allow-origin') || 'no header'}"`,
      evidence: 'CORS allowlist = S3 website origin + localhost:5173; never *',
    };
  },
);

await test(
  'ST-18',
  'Privilege escalation / mass assignment',
  'role/ownership fields rejected (400), role only from Cognito groups',
  async () => {
    const reg = await call('POST', '/api/auth/register', {
      body: {
        name: 'Eve Evil',
        email: `eve-${run}@cloudevents.example`,
        password: 'Passw0rd1',
        role: 'admin',
      },
    });
    const owner = await call('POST', '/api/events', {
      token: org1.token,
      body: {
        title: 'Mass assign',
        category: 'meetup',
        venueId,
        capacity: 5,
        organizerId: 'someone-else',
        ...slot(farOffset + 777),
      },
    });
    const seats = await call('POST', '/api/events', {
      token: org1.token,
      body: {
        title: 'Mass assign',
        category: 'meetup',
        venueId,
        capacity: 5,
        seatsTaken: 0,
        status: 'published',
        ...slot(farOffset + 777),
      },
    });
    const claim = await call('GET', '/api/admin/stats', { token: a1.token });
    return {
      pass: [reg, owner, seats].every((r) => r.status === 400) && claim.status === 403,
      actual: `register(role) ${reg.status}, organizerId ${owner.status}, seatsTaken/status ${seats.status}; attendee on admin route ${claim.status}`,
      evidence: 'zod .strict() schemas; organizerId/userId always taken from req.user',
    };
  },
);

await test(
  'ST-19',
  'Error responses and headers do not leak internals',
  'JSON errors without stack traces; hardened headers',
  async () => {
    const badJson = await call('POST', '/api/events', { token: org1.token, rawBody: '{"title": ' });
    const notFound = await call('GET', '/api/auth/does-not-exist', { token: org1.token }); // reaches Express
    const gateway = await call('GET', '/api/does-not-exist', { token: org1.token }); // rejected by API Gateway itself
    const ok = await call('GET', '/api/events?pageSize=1', { token: org1.token });
    const leaks = [badJson, notFound, gateway].some((r) =>
      /stack|\bat .*\.js|node_modules|mongoose|C:\\/i.test(r.text),
    );
    const h = ok.headers;
    const headersOk =
      h.get('x-content-type-options') === 'nosniff' &&
      !h.get('x-powered-by') &&
      Boolean(h.get('x-request-id'));
    return {
      pass:
        badJson.status === 400 &&
        notFound.status === 404 &&
        gateway.status === 403 &&
        !leaks &&
        headersOk,
      actual: `bad JSON ${badJson.status} ${badJson.body?.error?.code}; unknown app route ${notFound.status}; unknown gateway path ${gateway.status} (${JSON.stringify(gateway.body)}); internals leaked: ${leaks}; nosniff + no x-powered-by + request id: ${headersOk}`,
      evidence: 'central error handler; helmet',
    };
  },
);

await test(
  'ST-20',
  'Role abuse: organizer registers for an event, attendee manages another attendee',
  '403',
  async () => {
    const orgReg = await call('POST', `/api/events/${evOrg1.id}/registrations`, {
      token: org1.token,
    });
    const attList = await call('GET', `/api/events/${evOrg1.id}/registrations`, {
      token: a1.token,
    });
    const attReport = await call('GET', `/api/events/${evOrg1.id}/report`, { token: a1.token });
    const attCheckin = await call('PATCH', '/api/registrations/checkin', {
      token: a1.token,
      body: { ticketCode: regA2.body.ticketCode },
    });
    return {
      pass: [orgReg, attList, attReport, attCheckin].every((r) => r.status === 403),
      actual: codes([orgReg, attList, attReport, attCheckin]),
      evidence: 'authorize(attendee) / requireEventOwner / service ownership checks',
    };
  },
);

// ---------------------------------------------------------------- report
const passed = rec.rows.filter((r) => r.pass).length;
const control = {
  'ST-01': 'authenticate middleware',
  'ST-02': 'jose + Cognito JWKS verification',
  'ST-03': 'requireRole',
  'ST-04': 'requireEventOwner',
  'ST-05': 'ownership check in registration.service',
  'ST-06': 'zod validate()',
  'ST-07': 'zod + express-mongo-sanitize + regex escaping',
  'ST-08': 'safeText() validation + escaping',
  'ST-09': 'loginLimiter + audit log + CloudWatch alarm',
  'ST-10': 'requireRole(admin)',
  'ST-11': 'one least-privilege IAM role per Lambda',
  'ST-12': 'S3 Block Public Access + presigned URLs',
  'ST-13': 'presigned POST policy + confirm checks',
  'ST-14': 'gitleaks hook, Secrets Manager, bundle scan',
  'ST-15': 'atomic seat reservation',
  'ST-16': 'express.json limit',
  'ST-17': 'cors allowlist',
  'ST-18': 'zod .strict(), token-derived identity',
  'ST-19': 'errorHandler + helmet',
  'ST-20': 'role gates + ownership',
};
const rows = rec.rows.map((r) => ({ ...r, control: control[r.id] || '' }));
rec.rows = rows;
const md = `# 12 - Security tests

Generated by \`bash tests/security/run-all.sh\` on ${new Date().toISOString()} against the deployed Floci stack
(\`${API_URL}\`). **${passed}/${rec.rows.length} tests passed.** Each test sends real requests (API Gateway -> Lambda -> database / AWS
services); nothing is mocked. The same scenarios are also covered by the Jest integration tests.

${rec.markdownTable(['id', 'scenario', 'expected', 'actual', 'result', 'control', 'evidence'])}

## Notes

- **ST-11** deploys a throw-away probe Lambda under each service role (\`tests/security/st-11-iam.sh\`) and compares what the role
  may do with its policy: the registration role is the only one allowed to invoke \`event-internal\`; none of the roles can write to
  S3 outside its prefix or send e-mail unless the policy says so. Floci evaluates \`ses:SendEmail\` against resource \`*\`, so the
  e-mail roles use \`*\` for that one action (documented in docs/decisions.md).
- **ST-12**: Floci does not verify presigned-URL signatures unless \`FLOCI_AUTH_VALIDATE_SIGNATURES\` is enabled, so tampering with a
  signature is not asserted here; real AWS rejects it.
- **ST-09** consumes the 5-attempt login limit of a throw-away e-mail address; the CloudWatch alarm view of the same attack is
  produced by \`tests/security/generate-suspicious-activity.sh\`.
- Test users are created directly in Cognito with random passwords that are never stored; the demo password is read from the
  git-ignored \`infra/.state/demo-credentials.txt\`.
`;
fs.writeFileSync(path.join(ROOT, 'docs', '12-security-tests.md'), md);
console.log(`\n${passed}/${rec.rows.length} security tests passed -> docs/12-security-tests.md`);
process.exit(rec.failed.length ? 1 : 0);
