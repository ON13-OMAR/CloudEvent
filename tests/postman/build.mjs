// Generates tests/postman/CloudEvents.postman_collection.json and floci.postman_environment.json.
//   node tests/postman/build.mjs
// The collection is organised in folders (Auth, Event, Registration, Notification, Admin, Security),
// every request asserts status codes (and key fields) in its test script, and tokens are stored in
// collection variables by the login requests at run time. No secret is written to either file:
// the demo password is supplied by tests/postman/run.mjs from the git-ignored infra/.state.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- builders
const status = (code) => `pm.test('Status is ${code}', () => pm.response.to.have.status(${code}));`;
const statusIn = (codes) =>
  `pm.test('Status is one of ${codes.join('/')}', () => pm.expect([${codes.join(',')}]).to.include(pm.response.code));`;
const errCode = (code) =>
  `pm.test('Error code is ${code}', () => pm.expect(pm.response.json().error.code).to.eql('${code}'));`;
const json = (name, body) => `pm.test('${name}', () => { const b = pm.response.json(); ${body} });`;
const setVar = (name, expr) => `pm.collectionVariables.set('${name}', ${expr});`;

const req = (
  name,
  method,
  urlPath,
  { token, body, raw, tests = [], pre = [], headers = [] } = {},
) => ({
  name,
  event: [
    ...(pre.length
      ? [{ listen: 'prerequest', script: { type: 'text/javascript', exec: pre } }]
      : []),
    { listen: 'test', script: { type: 'text/javascript', exec: tests } },
  ],
  request: {
    method,
    header: [
      ...(body !== undefined || raw !== undefined
        ? [{ key: 'Content-Type', value: 'application/json' }]
        : []),
      ...(token ? [{ key: 'Authorization', value: `Bearer {{${token}}}` }] : []),
      ...headers,
    ],
    ...(body !== undefined
      ? {
          body: {
            mode: 'raw',
            raw: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
          },
        }
      : {}),
    ...(raw !== undefined ? { body: { mode: 'raw', raw } } : {}),
    url: `{{baseUrl}}${urlPath}`,
  },
});

const loginReq = (name, emailVar, tokenVar, role) =>
  req(name, 'POST', '/api/auth/login', {
    body: `{"email": "{{${emailVar}}}", "password": "{{password}}"}`,
    tests: [
      status(200),
      json(
        'Returns tokens and the profile',
        `pm.expect(b.accessToken).to.be.a('string'); pm.expect(b.user.role).to.eql('${role}');`,
      ),
      setVar(tokenVar, 'pm.response.json().accessToken'),
    ],
  });

// a far-future, randomised slot so repeated runs never clash at the shared venue
const slotPre = (offsetName) => [
  `const days = 800 + Math.floor(Math.random() * 6000);`,
  `const start = new Date(Date.now() + days * 86400000);`,
  `start.setUTCMinutes(0, 0, 0);`,
  `pm.collectionVariables.set('${offsetName}Start', start.toISOString());`,
  `pm.collectionVariables.set('${offsetName}End', new Date(start.getTime() + 2 * 3600000).toISOString());`,
];

// ---------------------------------------------------------------- folders
const auth = [
  loginReq('Login organizer 1', 'organizer1Email', 'organizerToken', 'organizer'),
  loginReq('Login organizer 2', 'organizer2Email', 'organizer2Token', 'organizer'),
  loginReq('Login attendee 1', 'attendee1Email', 'attendeeToken', 'attendee'),
  loginReq('Login attendee 2', 'attendee2Email', 'attendee2Token', 'attendee'),
  loginReq('Login admin', 'adminEmail', 'adminToken', 'admin'),
  req('Login with a wrong password -> 401 (generic message)', 'POST', '/api/auth/login', {
    body: `{"email": "nobody-{{runId}}@cloudevents.example", "password": "Wrong-password-1"}`,
    tests: [status(401), errCode('INVALID_CREDENTIALS')],
  }),
  req('Login with NoSQL injection -> 400', 'POST', '/api/auth/login', {
    raw: '{"email": {"$ne": null}, "password": {"$ne": null}}',
    tests: [status(400), errCode('VALIDATION_ERROR')],
  }),
  req('Register trying to set role=admin -> 400', 'POST', '/api/auth/register', {
    body: `{"name": "Eve Evil", "email": "eve-{{runId}}@cloudevents.example", "password": "Passw0rd1", "role": "admin"}`,
    tests: [status(400), errCode('VALIDATION_ERROR')],
  }),
  req('Who am I (attendee)', 'GET', '/api/auth/me', {
    token: 'attendeeToken',
    tests: [
      status(200),
      json(
        'Role comes from the token',
        `pm.expect(b.role).to.eql('attendee'); pm.expect(b.email).to.include('@');`,
      ),
    ],
  }),
  req('Who am I without a token -> 401', 'GET', '/api/auth/me', {
    tests: [status(401), errCode('UNAUTHENTICATED')],
  }),
];

const event = [
  req('List venues', 'GET', '/api/venues?pageSize=5', {
    token: 'organizerToken',
    tests: [
      status(200),
      json('Has venues', `pm.expect(b.items.length).to.be.above(0);`),
      setVar('venueId', 'pm.response.json().items[0].id'),
    ],
  }),
  req('Create event (draft)', 'POST', '/api/events', {
    token: 'organizerToken',
    pre: slotPre('ev'),
    body: `{"title": "Postman Summit {{runId}}", "description": "Created by Newman", "category": "conference", "startAt": "{{evStart}}", "endAt": "{{evEnd}}", "venueId": "{{venueId}}", "capacity": 3}`,
    tests: [
      status(201),
      json(
        'Draft owned by the caller',
        `pm.expect(b.status).to.eql('draft'); pm.expect(b.seatsLeft).to.eql(3);`,
      ),
      setVar('eventId', 'pm.response.json().id'),
    ],
  }),
  req('Create a clashing event at the same venue/time -> 409 VENUE_CLASH', 'POST', '/api/events', {
    token: 'organizer2Token',
    body: `{"title": "Clash {{runId}}", "category": "meetup", "startAt": "{{evStart}}", "endAt": "{{evEnd}}", "venueId": "{{venueId}}", "capacity": 2}`,
    tests: [
      status(409),
      errCode('VENUE_CLASH'),
      json(
        'Names the clashing event',
        `pm.expect(b.error.details.title).to.include('Postman Summit');`,
      ),
    ],
  }),
  req('Create event in the past -> 400', 'POST', '/api/events', {
    token: 'organizerToken',
    body: `{"title": "Past event", "category": "meetup", "startAt": "2020-01-01T10:00:00Z", "endAt": "2020-01-01T12:00:00Z", "venueId": "{{venueId}}", "capacity": 2}`,
    tests: [status(400), errCode('START_IN_PAST')],
  }),
  req('Create event with capacity 0 -> 400', 'POST', '/api/events', {
    token: 'organizerToken',
    pre: slotPre('bad'),
    body: `{"title": "No seats", "category": "meetup", "startAt": "{{badStart}}", "endAt": "{{badEnd}}", "venueId": "{{venueId}}", "capacity": 0}`,
    tests: [status(400), errCode('VALIDATION_ERROR')],
  }),
  req('Attendee creates an event -> 403', 'POST', '/api/events', {
    token: 'attendeeToken',
    body: `{"title": "Nope", "category": "meetup", "startAt": "{{evStart}}", "endAt": "{{evEnd}}", "venueId": "{{venueId}}", "capacity": 2}`,
    tests: [status(403), errCode('FORBIDDEN')],
  }),
  req('Attendee cannot see the draft -> 404', 'GET', '/api/events/{{eventId}}', {
    token: 'attendeeToken',
    tests: [status(404)],
  }),
  req('Publish the event', 'PATCH', '/api/events/{{eventId}}/status', {
    token: 'organizerToken',
    body: '{"status": "published"}',
    tests: [status(200), json('Published', `pm.expect(b.status).to.eql('published');`)],
  }),
  req('Invalid status transition -> 409', 'PATCH', '/api/events/{{eventId}}/status', {
    token: 'organizerToken',
    body: '{"status": "completed"}',
    tests: [status(409), errCode('EVENT_NOT_ENDED')],
  }),
  req(
    'Search published events (attendee)',
    'GET',
    '/api/events?q={{runId}}&category=conference&sort=startAt&pageSize=5',
    {
      token: 'attendeeToken',
      tests: [
        status(200),
        json(
          'Finds the event',
          `pm.expect(b.items.map(e => e.id)).to.include(pm.collectionVariables.get('eventId')); pm.expect(b.page).to.eql(1);`,
        ),
      ],
    },
  ),
  req('Search with pageSize 500 -> 400', 'GET', '/api/events?pageSize=500', {
    token: 'attendeeToken',
    tests: [status(400)],
  }),
  req('Get event (attendee)', 'GET', '/api/events/{{eventId}}', {
    token: 'attendeeToken',
    tests: [
      status(200),
      json(
        'Has venue and seats',
        `pm.expect(b.venue.name).to.be.a('string'); pm.expect(b.seatsLeft).to.eql(3);`,
      ),
    ],
  }),
  req('Update event (owner)', 'PUT', '/api/events/{{eventId}}', {
    token: 'organizerToken',
    body: `{"title": "Postman Summit {{runId}}", "description": "Edited by Newman", "category": "conference", "startAt": "{{evStart}}", "endAt": "{{evEnd}}", "venueId": "{{venueId}}", "capacity": 3}`,
    tests: [status(200), json('Updated', `pm.expect(b.description).to.eql('Edited by Newman');`)],
  }),
  req('Another organizer edits the event -> 403 (ownership)', 'PUT', '/api/events/{{eventId}}', {
    token: 'organizer2Token',
    body: `{"title": "Hijack", "category": "conference", "startAt": "{{evStart}}", "endAt": "{{evEnd}}", "venueId": "{{venueId}}", "capacity": 3}`,
    tests: [status(403), errCode('FORBIDDEN')],
  }),
  req(
    'Weather forecast (OpenWeatherMap; 200 with data/reason, or 503 when no API key is configured)',
    'GET',
    '/api/events/{{eventId}}/weather',
    {
      token: 'attendeeToken',
      tests: [
        statusIn([200, 502, 503]),
        `if (pm.response.code === 200) pm.test('Explains availability', () => pm.expect(pm.response.json()).to.have.property('available'));`,
      ],
    },
  ),
  req(
    'Banner upload URL with a disallowed type -> 400',
    'POST',
    '/api/events/{{eventId}}/banner/upload-url',
    {
      token: 'organizerToken',
      body: '{"contentType": "text/html"}',
      tests: [status(400)],
    },
  ),
  req('Banner upload URL (presigned POST)', 'POST', '/api/events/{{eventId}}/banner/upload-url', {
    token: 'organizerToken',
    body: '{"contentType": "image/png"}',
    tests: [
      status(200),
      json(
        'Pins key prefix and size',
        `pm.expect(b.key).to.include('banners/'); pm.expect(b.maxBytes).to.eql(2097152); pm.expect(b.fields.Policy).to.be.a('string');`,
      ),
    ],
  }),
  req('Create a second draft', 'POST', '/api/events', {
    token: 'organizerToken',
    pre: slotPre('draft2'),
    body: `{"title": "Disposable draft {{runId}}", "category": "other", "startAt": "{{draft2Start}}", "endAt": "{{draft2End}}", "venueId": "{{venueId}}", "capacity": 1}`,
    tests: [status(201), setVar('draftId', 'pm.response.json().id')],
  }),
  req('Delete the draft', 'DELETE', '/api/events/{{draftId}}', {
    token: 'organizerToken',
    tests: [status(204)],
  }),
  req('Deleted draft is gone -> 404', 'GET', '/api/events/{{draftId}}', {
    token: 'organizerToken',
    tests: [status(404)],
  }),
  req('Delete a published event -> 409', 'DELETE', '/api/events/{{eventId}}', {
    token: 'organizerToken',
    tests: [status(409), errCode('EVENT_NOT_DELETABLE')],
  }),
];

const registration = [
  req('Attendee registers -> confirmed ticket', 'POST', '/api/events/{{eventId}}/registrations', {
    token: 'attendeeToken',
    tests: [
      status(201),
      json(
        'Confirmed with a ticket',
        `pm.expect(b.outcome).to.eql('confirmed'); pm.expect(b.ticketCode).to.match(/^CE-[A-Z0-9]{4}-[A-Z0-9]{4}$/);`,
      ),
      setVar('registrationId', 'pm.response.json().id'),
      setVar('ticketCode', 'pm.response.json().ticketCode'),
    ],
  }),
  req('Duplicate registration -> 409', 'POST', '/api/events/{{eventId}}/registrations', {
    token: 'attendeeToken',
    tests: [status(409), errCode('ALREADY_REGISTERED')],
  }),
  req('Organizer cannot register -> 403', 'POST', '/api/events/{{eventId}}/registrations', {
    token: 'organizerToken',
    tests: [status(403)],
  }),
  req('Own ticket', 'GET', '/api/registrations/{{registrationId}}', {
    token: 'attendeeToken',
    tests: [
      status(200),
      json(
        'Shows the ticket',
        `pm.expect(b.ticketCode).to.eql(pm.collectionVariables.get('ticketCode'));`,
      ),
    ],
  }),
  req(
    'Another attendee reads the ticket -> 403 (IDOR)',
    'GET',
    '/api/registrations/{{registrationId}}',
    {
      token: 'attendee2Token',
      tests: [
        status(403),
        `pm.test('Ticket code not leaked', () => pm.expect(pm.response.text()).to.not.include(pm.collectionVariables.get('ticketCode')));`,
      ],
    },
  ),
  req(
    'Event organizer reads the ticket (with attendee details)',
    'GET',
    '/api/registrations/{{registrationId}}',
    {
      token: 'organizerToken',
      tests: [status(200), json('Has attendee e-mail', `pm.expect(b.userEmail).to.include('@');`)],
    },
  ),
  req('My registrations (filter upcoming)', 'GET', '/api/registrations/me?upcoming=true', {
    token: 'attendeeToken',
    tests: [
      status(200),
      json(
        'Contains the new registration',
        `pm.expect(b.items.map(r => r.id)).to.include(pm.collectionVariables.get('registrationId'));`,
      ),
    ],
  }),
  req('Organizer lists registrations with counts', 'GET', '/api/events/{{eventId}}/registrations', {
    token: 'organizerToken',
    tests: [status(200), json('Has counts', `pm.expect(b.counts.confirmed).to.be.at.least(1);`)],
  }),
  req(
    'Other organizer lists registrations -> 403',
    'GET',
    '/api/events/{{eventId}}/registrations',
    { token: 'organizer2Token', tests: [status(403)] },
  ),
  req(
    'Check-in too early (event is far in the future) -> 409',
    'PATCH',
    '/api/registrations/checkin',
    {
      token: 'organizerToken',
      body: '{"ticketCode": "{{ticketCode}}"}',
      tests: [status(409), errCode('CHECKIN_WINDOW_CLOSED')],
    },
  ),
  req('Check-in by another organizer -> 403', 'PATCH', '/api/registrations/checkin', {
    token: 'organizer2Token',
    body: '{"ticketCode": "{{ticketCode}}"}',
    tests: [status(403)],
  }),
  req('Check-in with a malformed code -> 400', 'PATCH', '/api/registrations/checkin', {
    token: 'organizerToken',
    body: '{"ticketCode": "hello"}',
    tests: [status(400)],
  }),
  req('Feedback before the event ended -> 409', 'POST', '/api/events/{{eventId}}/feedback', {
    token: 'attendeeToken',
    body: '{"rating": 5, "comment": "too early"}',
    tests: [status(409), errCode('EVENT_NOT_ENDED')],
  }),
  req('Cancel the registration', 'DELETE', '/api/registrations/{{registrationId}}', {
    token: 'attendeeToken',
    tests: [status(204)],
  }),
  req('Cancel again -> 409', 'DELETE', '/api/registrations/{{registrationId}}', {
    token: 'attendeeToken',
    tests: [status(409), errCode('ALREADY_CANCELLED')],
  }),
  req('Register again after cancelling', 'POST', '/api/events/{{eventId}}/registrations', {
    token: 'attendeeToken',
    tests: [
      status(201),
      json(
        'Fresh ticket',
        `pm.expect(b.ticketCode).to.not.eql(pm.collectionVariables.get('ticketCode'));`,
      ),
    ],
  }),
];

const notification = [
  req('My notifications (DynamoDB)', 'GET', '/api/notifications/me?limit=5', {
    token: 'attendeeToken',
    tests: [
      status(200),
      json(
        'Is a page',
        `pm.expect(b.items).to.be.an('array'); pm.expect(b).to.have.property('nextToken');`,
      ),
    ],
  }),
  req('Notifications with a bad limit -> 400', 'GET', '/api/notifications/me?limit=500', {
    token: 'attendeeToken',
    tests: [status(400)],
  }),
  req(
    'Announcement (202 accepted, delivered asynchronously)',
    'POST',
    '/api/events/{{eventId}}/announcements',
    {
      token: 'organizerToken',
      body: '{"subject": "Newman announcement", "body": "Doors open at 9."}',
      tests: [status(202), json('Queued', `pm.expect(b.status).to.eql('queued');`)],
    },
  ),
  req('Announcement with HTML -> 400', 'POST', '/api/events/{{eventId}}/announcements', {
    token: 'organizerToken',
    body: '{"subject": "Newman", "body": "<script>alert(1)</script>"}',
    tests: [status(400)],
  }),
  req('Announcement by an attendee -> 403', 'POST', '/api/events/{{eventId}}/announcements', {
    token: 'attendeeToken',
    body: '{"subject": "Hack", "body": "x"}',
    tests: [status(403)],
  }),
  req('Event report (JSON)', 'GET', '/api/events/{{eventId}}/report', {
    token: 'organizerToken',
    tests: [
      status(200),
      json(
        'Has the figures',
        `pm.expect(b.registrationsByStatus).to.be.an('object'); pm.expect(b.fillRate).to.be.a('number'); pm.expect(b.registrationsPerDay).to.be.an('array');`,
      ),
    ],
  }),
  req('Event report (CSV download)', 'GET', '/api/events/{{eventId}}/report?format=csv', {
    token: 'organizerToken',
    tests: [
      status(200),
      `pm.test('text/csv attachment', () => { pm.expect(pm.response.headers.get('Content-Type')).to.include('text/csv'); pm.expect(pm.response.headers.get('Content-Disposition')).to.include('attachment'); });`,
      `pm.test('Header row', () => pm.expect(pm.response.text()).to.include('Name,Email,Status'));`,
    ],
  }),
  req('Report requested by an attendee -> 403', 'GET', '/api/events/{{eventId}}/report', {
    token: 'attendeeToken',
    tests: [status(403)],
  }),
];

const admin = [
  req('Platform statistics', 'GET', '/api/admin/stats', {
    token: 'adminToken',
    tests: [
      status(200),
      json(
        'Has totals and security counters',
        `pm.expect(b.usersByRole).to.be.an('object'); pm.expect(b.last24h).to.have.property('failedLogins');`,
      ),
    ],
  }),
  req('User directory (search)', 'GET', '/api/admin/users?q=admin&pageSize=5', {
    token: 'adminToken',
    tests: [
      status(200),
      json('Finds the admin', `pm.expect(b.items.length).to.be.above(0);`),
      setVar('adminUserId', `(pm.response.json().items.find(u => u.role === 'admin') || {}).id`),
    ],
  }),
  req('Admin changes their own role -> 409', 'PATCH', '/api/admin/users/{{adminUserId}}/role', {
    token: 'adminToken',
    body: '{"role": "attendee"}',
    tests: [status(409), errCode('SELF_ROLE_CHANGE')],
  }),
  req('Role change with an unknown role -> 400', 'PATCH', '/api/admin/users/{{adminUserId}}/role', {
    token: 'adminToken',
    body: '{"role": "superuser"}',
    tests: [status(400)],
  }),
  req('Audit log (denied requests today)', 'GET', '/api/admin/audit?result=denied&limit=10', {
    token: 'adminToken',
    tests: [
      status(200),
      json(
        'Lists records',
        `pm.expect(b.items).to.be.an('array'); if (b.items.length) pm.expect(b.items[0].result).to.eql('denied');`,
      ),
    ],
  }),
  req('Attendee calls the statistics -> 403', 'GET', '/api/admin/stats', {
    token: 'attendeeToken',
    tests: [status(403)],
  }),
  req('Organizer calls the user directory -> 403', 'GET', '/api/admin/users', {
    token: 'organizerToken',
    tests: [status(403)],
  }),
];

const security = [
  req('No token -> 401', 'GET', '/api/events', { tests: [status(401)] }),
  req('Tampered token (payload edited, signature kept) -> 401', 'GET', '/api/admin/stats', {
    pre: [
      `const [h, p, s] = pm.collectionVariables.get('attendeeToken').split('.');`,
      `const payload = JSON.parse(Buffer.from(p, 'base64').toString());`,
      `payload['cognito:groups'] = ['admin'];`,
      `pm.collectionVariables.set('forgedToken', h + '.' + Buffer.from(JSON.stringify(payload)).toString('base64').replace(/=+$/, '').replace(/\\+/g, '-').replace(/\\//g, '_') + '.' + s);`,
    ],
    headers: [{ key: 'Authorization', value: 'Bearer {{forgedToken}}' }],
    tests: [status(401), errCode('INVALID_TOKEN')],
  }),
  req('Garbage token -> 401', 'GET', '/api/events', {
    headers: [{ key: 'Authorization', value: 'Bearer not.a.jwt' }],
    tests: [status(401)],
  }),
  req('NoSQL operator in a query string -> 400', 'GET', '/api/events?q[$ne]=x', {
    token: 'attendeeToken',
    tests: [status(400)],
  }),
  req('XSS in the event title -> 400', 'POST', '/api/events', {
    token: 'organizerToken',
    pre: slotPre('xss'),
    body: `{"title": "<script>alert(1)</script>", "category": "meetup", "startAt": "{{xssStart}}", "endAt": "{{xssEnd}}", "venueId": "{{venueId}}", "capacity": 2}`,
    tests: [status(400)],
  }),
  req('Mass assignment (organizerId in the body) -> 400', 'POST', '/api/events', {
    token: 'organizerToken',
    pre: slotPre('mass'),
    body: `{"title": "Mass assign", "category": "meetup", "startAt": "{{massStart}}", "endAt": "{{massEnd}}", "venueId": "{{venueId}}", "capacity": 2, "organizerId": "someone-else"}`,
    tests: [status(400)],
  }),
  req('Malformed ObjectId -> 400', 'GET', '/api/events/not-an-id', {
    token: 'attendeeToken',
    tests: [status(400), errCode('VALIDATION_ERROR')],
  }),
  req('Oversized body (> 100 kb) -> 413', 'POST', '/api/events', {
    token: 'organizerToken',
    pre: [
      `pm.collectionVariables.set('bigBody', JSON.stringify({ title: 'x'.repeat(150 * 1024) }));`,
    ],
    raw: '{{bigBody}}',
    tests: [status(413), errCode('PAYLOAD_TOO_LARGE')],
  }),
  req('CORS: a foreign origin gets no CORS headers', 'OPTIONS', '/api/events', {
    headers: [
      { key: 'Origin', value: 'http://evil.example' },
      { key: 'Access-Control-Request-Method', value: 'GET' },
    ],
    tests: [
      `pm.test('No Access-Control-Allow-Origin for a foreign origin', () => pm.expect(pm.response.headers.has('Access-Control-Allow-Origin')).to.be.false);`,
    ],
  }),
  req('Error responses do not leak internals', 'POST', '/api/events', {
    token: 'organizerToken',
    raw: '{"title": ',
    tests: [
      status(400),
      errCode('INVALID_JSON'),
      `pm.test('No stack trace or paths', () => pm.expect(pm.response.text()).to.not.match(/node_modules|\\.js:\\d+|stack/i));`,
      `pm.test('Hardened headers', () => { pm.expect(pm.response.headers.get('X-Content-Type-Options')).to.eql('nosniff'); pm.expect(pm.response.headers.has('X-Powered-By')).to.be.false; });`,
    ],
  }),
];

const folder = (name, item, description) => ({ name, description, item });

const collection = {
  info: {
    name: 'CloudEvents API',
    description:
      'Functional + security checks for the CloudEvents API on Floci. Run with: npm run test:postman',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  event: [
    {
      listen: 'prerequest',
      script: {
        type: 'text/javascript',
        exec: [
          `if (!pm.collectionVariables.get('runId')) pm.collectionVariables.set('runId', Date.now().toString(36));`,
        ],
      },
    },
  ],
  item: [
    folder(
      'Auth',
      auth,
      'Login for every role (tokens are stored at run time), credential and injection checks.',
    ),
    folder(
      'Event',
      event,
      'Event & venue service: clash rule, status workflow, search, banners, weather.',
    ),
    folder(
      'Registration',
      registration,
      'Registration & ticketing service: tickets, ownership (IDOR), check-in window, feedback.',
    ),
    folder(
      'Notification',
      notification,
      'Notification & reporting service: history, announcements, reports and CSV.',
    ),
    folder('Admin', admin, 'Admin-only endpoints and self-protection rules.'),
    folder(
      'Security',
      security,
      'Forged tokens, injection, mass assignment, oversized bodies, CORS, error hygiene.',
    ),
  ],
};

const environment = {
  id: 'cloudevents-floci',
  name: 'Floci (local)',
  values: [
    {
      key: 'baseUrl',
      value: 'http://<api-id>.execute-api.localhost.floci.io:4566/dev',
      type: 'default',
      enabled: true,
    },
    {
      key: 'organizer1Email',
      value: 'organizer1@cloudevents.example',
      type: 'default',
      enabled: true,
    },
    {
      key: 'organizer2Email',
      value: 'organizer2@cloudevents.example',
      type: 'default',
      enabled: true,
    },
    {
      key: 'attendee1Email',
      value: 'attendee1@cloudevents.example',
      type: 'default',
      enabled: true,
    },
    {
      key: 'attendee2Email',
      value: 'attendee2@cloudevents.example',
      type: 'default',
      enabled: true,
    },
    { key: 'adminEmail', value: 'admin@cloudevents.example', type: 'default', enabled: true },
    { key: 'password', value: '', type: 'secret', enabled: true },
  ],
  _postman_variable_scope: 'environment',
};

fs.writeFileSync(
  path.join(here, 'CloudEvents.postman_collection.json'),
  `${JSON.stringify(collection, null, 2)}\n`,
);
fs.writeFileSync(
  path.join(here, 'floci.postman_environment.json'),
  `${JSON.stringify(environment, null, 2)}\n`,
);
const total = collection.item.reduce((n, f) => n + f.item.length, 0);
console.log(`collection written: ${collection.item.length} folders, ${total} requests`);
